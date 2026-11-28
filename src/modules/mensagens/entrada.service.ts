import { Injectable, Logger } from '@nestjs/common';
import { Conversa, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MensageiroService } from './mensageiro.service';

export interface MensagemRecebida {
  tenantId: string;
  canal: 'WHATSAPP' | 'EMAIL';
  de: string;
  texto: string;
  /** id do botão de resposta rápida, quando houver */
  botaoId?: string;
  externoId?: string;
  nomeContato?: string;
}

export interface ContextoEntrada {
  conversa: Conversa;
  mensagem: MensagemRecebida;
  /** Estado guardado na conversa (ex.: { aguardando: 'FEEDBACK_NOTA', feedbackId }) */
  estado: Record<string, unknown>;
  /** Responde ao cliente na mesma conversa */
  responder: (chaveModelo: string, variaveis?: Record<string, unknown>, novoEstado?: Record<string, unknown>) => Promise<void>;
}

/** Retorna true se tratou a mensagem. */
export type Interpretador = (ctx: ContextoEntrada) => Promise<boolean>;

/**
 * Recebe mensagens dos clientes, registra na conversa e aciona as respostas automáticas.
 * Outros módulos registram interpretadores para o estado que eles criaram
 * (confirmação de agendamento, nota de feedback).
 */
@Injectable()
export class EntradaService {
  private readonly log = new Logger('Entrada');
  private readonly interpretadores = new Map<string, Interpretador>();

  constructor(private readonly prisma: PrismaService, private readonly mensageiro: MensageiroService) {}

  registrar(aguardando: string, fn: Interpretador) {
    this.interpretadores.set(aguardando, fn);
  }

  async receber(m: MensagemRecebida) {
    const contato = m.canal === 'EMAIL' ? m.de.toLowerCase() : m.de.replace(/\D/g, '');
    if (m.externoId && (await this.prisma.mensagem.findUnique({ where: { externoId: m.externoId } }))) {
      return { duplicada: true };
    }
    const cliente = await this.prisma.cliente.findFirst({
      where: { tenantId: m.tenantId, deletedAt: null, ...(m.canal === 'EMAIL' ? { email: contato } : { telefone: contato }) },
      select: { id: true },
    });
    const agora = new Date();
    const conversa = await this.prisma.conversa.upsert({
      where: { tenantId_canal_contato: { tenantId: m.tenantId, canal: m.canal, contato } },
      create: { tenantId: m.tenantId, canal: m.canal, contato, clienteId: cliente?.id, ultimaEntradaEm: agora, ultimaMensagemEm: agora, naoLidas: 1 },
      update: { ultimaEntradaEm: agora, ultimaMensagemEm: agora, naoLidas: { increment: 1 }, ...(cliente ? { clienteId: cliente.id } : {}) },
    });
    await this.prisma.mensagem.create({
      data: { tenantId: m.tenantId, conversaId: conversa.id, direcao: 'ENTRADA', texto: m.texto, status: 'RECEBIDA', externoId: m.externoId },
    });

    const estado = (conversa.contexto ?? {}) as Record<string, unknown>;
    const responder: ContextoEntrada['responder'] = async (chaveModelo, variaveis = {}, novoEstado = {}) => {
      await this.mensageiro.enviar({ tenantId: m.tenantId, canal: m.canal, destino: contato, chaveModelo, variaveis, clienteId: conversa.clienteId, contexto: novoEstado });
    };
    const ctx: ContextoEntrada = { conversa, mensagem: m, estado, responder };

    const comando = m.texto.trim().toUpperCase();
    if (['SAIR', 'PARAR', 'STOP', 'DESCADASTRAR'].includes(comando)) {
      await this.optOut(conversa, false);
      await responder('sair_confirmado');
      return { tratada: 'OPT_OUT' };
    }
    if (comando === 'VOLTAR') {
      await this.optOut(conversa, true);
      return { tratada: 'OPT_IN' };
    }

    const aguardando = estado.aguardando as string | undefined;
    const fn = aguardando ? this.interpretadores.get(aguardando) : undefined;
    if (fn) {
      try {
        if (await fn(ctx)) {
          await this.prisma.conversa.update({ where: { id: conversa.id }, data: { naoLidas: { decrement: 1 } } });
          return { tratada: aguardando };
        }
      } catch (e) {
        this.log.error(`Interpretador ${aguardando} falhou: ${(e as Error).message}`);
      }
    }
    // Sem automação: fica na caixa de entrada para um atendente.
    return { tratada: null, conversaId: conversa.id };
  }

  private async optOut(conversa: Conversa, aceito: boolean) {
    if (!conversa.clienteId) return;
    const c = await this.prisma.cliente.findUniqueOrThrow({ where: { id: conversa.clienteId } });
    const cons = (c.consentimentos ?? {}) as Record<string, unknown>;
    const registro = { aceito, em: new Date().toISOString(), origem: conversa.canal.toLowerCase() };
    cons[conversa.canal === 'EMAIL' ? 'email' : 'whatsapp'] = registro;
    if (!aceito) cons.marketing = registro;
    await this.prisma.cliente.update({ where: { id: c.id }, data: { consentimentos: cons as Prisma.InputJsonValue } });
  }
}
