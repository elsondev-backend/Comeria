import { Injectable, Logger } from '@nestjs/common';
import { Canal, Prisma } from '@prisma/client';
import { horaLocal, localParaUtc, diaLocal, minutosDe, somarDias } from '../../common/datas';
import { PrismaService } from '../../prisma/prisma.service';
import { configDe } from '../empresa/config';
import { MensageiroService } from './mensageiro.service';
import { MODELOS_PADRAO } from './modelos-padrao';

export interface NovaNotificacao {
  tenantId: string;
  canal: Canal;
  destino: string;
  chaveModelo: string;
  variaveis?: Record<string, unknown>;
  anexos?: { nome: string; chave: string; tipo: string }[];
  clienteId?: string | null;
  /** Identifica a origem (ex.: "agendamento:<id>") para reagendar ou cancelar; única por modelo */
  referencia?: string;
  agendadaPara?: Date;
}

const MAX_TENTATIVAS = 5;

/** Fila persistente de mensagens. O job "processar" envia as que venceram. */
@Injectable()
export class NotificacoesService {
  private readonly log = new Logger('Notificacoes');

  constructor(private readonly prisma: PrismaService, private readonly mensageiro: MensageiroService) {}

  async agendar(n: NovaNotificacao) {
    const dados = {
      canal: n.canal,
      destino: n.destino,
      variaveis: (n.variaveis ?? {}) as Prisma.InputJsonValue,
      anexos: n.anexos ? (n.anexos as Prisma.InputJsonValue) : undefined,
      clienteId: n.clienteId ?? null,
      agendadaPara: n.agendadaPara ?? new Date(),
      status: 'AGENDADA' as const,
      tentativas: 0,
      erro: null,
    };
    if (!n.referencia) {
      return this.prisma.notificacao.create({ data: { tenantId: n.tenantId, chaveModelo: n.chaveModelo, ...dados } });
    }
    return this.prisma.notificacao.upsert({
      where: { tenantId_referencia_chaveModelo: { tenantId: n.tenantId, referencia: n.referencia, chaveModelo: n.chaveModelo } },
      create: { tenantId: n.tenantId, chaveModelo: n.chaveModelo, referencia: n.referencia, ...dados },
      update: dados,
    });
  }

  /** Agenda e já tenta enviar (para envios imediatos como orçamento e Pix). */
  async enviarAgora(n: NovaNotificacao) {
    const notif = await this.agendar({ ...n, agendadaPara: new Date() });
    await this.processarUma(notif.id);
    return this.prisma.notificacao.findUniqueOrThrow({ where: { id: notif.id } });
  }

  async cancelar(tenantId: string, referencia: string, chaves?: string[]) {
    await this.prisma.notificacao.updateMany({
      where: {
        tenantId,
        OR: [{ referencia }, { referencia: { startsWith: `${referencia}:` } }],
        status: 'AGENDADA',
        ...(chaves ? { chaveModelo: { in: chaves } } : {}),
      },
      data: { status: 'CANCELADA' },
    });
  }

  /** Envia as notificações vencidas. Chamado pelo job a cada minuto. */
  async processarPendentes(limite = 100) {
    const pendentes = await this.prisma.notificacao.findMany({
      where: { status: 'AGENDADA', agendadaPara: { lte: new Date() } },
      orderBy: { agendadaPara: 'asc' },
      take: limite,
      select: { id: true },
    });
    let enviadas = 0;
    for (const p of pendentes) if (await this.processarUma(p.id)) enviadas++;
    return { processadas: pendentes.length, enviadas };
  }

  private async processarUma(id: string): Promise<boolean> {
    // Trava otimista: só um processo pega a notificação.
    const pega = await this.prisma.notificacao.updateMany({ where: { id, status: 'AGENDADA' }, data: { tentativas: { increment: 1 } } });
    if (!pega.count) return false;
    const n = await this.prisma.notificacao.findUniqueOrThrow({ where: { id } });

    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: n.tenantId } });
    const cfg = configDe(tenant);
    if (MODELOS_PADRAO[n.chaveModelo]?.respeitarHorario) {
      const agora = new Date();
      const hora = minutosDe(horaLocal(agora, tenant.fusoHorario));
      const ini = minutosDe(cfg.horarioMensagens.inicio);
      const fim = minutosDe(cfg.horarioMensagens.fim);
      if (hora < ini || hora >= fim) {
        const dia = diaLocal(hora < ini ? agora : somarDias(agora, 1), tenant.fusoHorario);
        await this.prisma.notificacao.update({
          where: { id },
          data: { agendadaPara: localParaUtc(dia, cfg.horarioMensagens.inicio, tenant.fusoHorario), tentativas: { decrement: 1 } },
        });
        return false;
      }
    }
    if (!n.destino) {
      await this.prisma.notificacao.update({ where: { id }, data: { status: 'CANCELADA', erro: 'Sem destino' } });
      return false;
    }

    try {
      const contexto = (n.variaveis as Record<string, unknown>)?._contexto as Record<string, unknown> | undefined;
      await this.mensageiro.enviar({
        tenantId: n.tenantId,
        canal: n.canal,
        destino: n.destino,
        chaveModelo: n.chaveModelo,
        variaveis: n.variaveis as Record<string, unknown>,
        anexos: (n.anexos as { nome: string; chave: string; tipo: string }[] | null) ?? undefined,
        clienteId: n.clienteId,
        contexto,
      });
      await this.prisma.notificacao.update({ where: { id }, data: { status: 'ENVIADA', enviadaEm: new Date(), erro: null } });
      return true;
    } catch (e) {
      const falhou = n.tentativas >= MAX_TENTATIVAS;
      await this.prisma.notificacao.update({
        where: { id },
        data: {
          erro: (e as Error).message,
          status: falhou ? 'FALHOU' : 'AGENDADA',
          // backoff: 1, 2, 4, 8 minutos
          agendadaPara: new Date(Date.now() + 60_000 * 2 ** (n.tentativas - 1)),
        },
      });
      if (falhou) this.log.error(`Notificação ${id} falhou após ${n.tentativas} tentativas: ${(e as Error).message}`);
      return false;
    }
  }

  listar(tenantId: string, filtro: { status?: string; referencia?: string; clienteId?: string }, take = 50) {
    return this.prisma.notificacao.findMany({
      where: {
        tenantId,
        ...(filtro.status ? { status: filtro.status as never } : {}),
        ...(filtro.referencia ? { referencia: filtro.referencia } : {}),
        ...(filtro.clienteId ? { clienteId: filtro.clienteId } : {}),
      },
      orderBy: { agendadaPara: 'desc' },
      take,
    });
  }
}
