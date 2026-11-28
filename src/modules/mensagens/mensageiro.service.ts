import { Inject, Injectable, Logger } from '@nestjs/common';
import { Canal, Prisma } from '@prisma/client';
import { StorageService } from '../../common/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { configDe } from '../empresa/config';
import { Anexo, EMAIL_PROVIDER, EmailProvider, WHATSAPP_PROVIDER, WhatsAppProvider } from './canais/canais';
import { MODELOS_PADRAO, renderizar } from './modelos-padrao';

export interface EnvioMensagem {
  tenantId: string;
  canal: Canal;
  /** Telefone (WhatsApp) ou email */
  destino: string;
  /** Chave do modelo (ver modelos-padrao.ts); ou use "texto" */
  chaveModelo?: string;
  texto?: string;
  variaveis?: Record<string, unknown>;
  /** Arquivos já gravados no storage */
  anexos?: { nome: string; chave: string; tipo: string }[];
  clienteId?: string | null;
  /** Estado a guardar na conversa para interpretar a resposta do cliente */
  contexto?: Record<string, unknown>;
  botoes?: { id: string; titulo: string }[];
  usuarioId?: string | null;
}

const JANELA_24H = 24 * 3600 * 1000;

/** Renderiza e envia mensagens por WhatsApp ou email, registrando a conversa. */
@Injectable()
export class MensageiroService {
  private readonly log = new Logger('Mensageiro');

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    @Inject(WHATSAPP_PROVIDER) private readonly whatsapp: WhatsAppProvider,
  ) {}

  async renderizarModelo(tenantId: string, canal: Canal, chave: string, variaveis: Record<string, unknown>) {
    const [personalizado, tenant] = await Promise.all([
      this.prisma.modeloMensagem.findUnique({ where: { tenantId_chave_canal: { tenantId, chave, canal } } }),
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { nome: true, nomeFantasia: true } }),
    ]);
    const padrao = MODELOS_PADRAO[chave];
    if (!personalizado && !padrao) throw new Error(`Modelo de mensagem desconhecido: ${chave}`);
    const vars = { empresa: tenant?.nomeFantasia || tenant?.nome, ...variaveis };
    const ativo = personalizado?.ativo !== false;
    return {
      ativo,
      assunto: renderizar(personalizado?.assunto ?? padrao?.assunto ?? String(vars.empresa ?? ''), vars),
      texto: renderizar(personalizado?.corpo ?? padrao.corpo, vars),
      modeloExterno: personalizado?.modeloExterno
        ? { nome: personalizado.modeloExterno, idioma: personalizado.idioma, parametros: (padrao?.parametros ?? []).map((p) => renderizar(`{{${p}}}`, vars)) }
        : undefined,
    };
  }

  async enviar(m: EnvioMensagem) {
    let texto = m.texto ?? '';
    let assunto = '';
    let modeloExterno: { nome: string; idioma: string; parametros: string[] } | undefined;
    if (m.chaveModelo) {
      const r = await this.renderizarModelo(m.tenantId, m.canal, m.chaveModelo, m.variaveis ?? {});
      if (!r.ativo) return null;
      ({ texto, assunto, modeloExterno } = r);
    }
    const destino = m.canal === 'EMAIL' ? m.destino.toLowerCase() : m.destino.replace(/\D/g, '');
    const conversa = await this.prisma.conversa.upsert({
      where: { tenantId_canal_contato: { tenantId: m.tenantId, canal: m.canal, contato: destino } },
      create: { tenantId: m.tenantId, canal: m.canal, contato: destino, clienteId: m.clienteId ?? null },
      update: m.clienteId ? { clienteId: m.clienteId } : {},
    });
    const mensagem = await this.prisma.mensagem.create({
      data: {
        tenantId: m.tenantId,
        conversaId: conversa.id,
        direcao: 'SAIDA',
        texto,
        anexo: m.anexos ? (m.anexos as Prisma.InputJsonValue) : undefined,
        usuarioId: m.usuarioId,
      },
    });

    try {
      let externoId: string;
      if (m.canal === 'EMAIL') {
        const anexos: Anexo[] = [];
        for (const a of m.anexos ?? []) anexos.push({ nome: a.nome, tipo: a.tipo, conteudo: await this.storage.ler(a.chave) });
        ({ externoId } = await this.email.enviar({ para: destino, assunto, texto, anexos }));
      } else {
        const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: m.tenantId }, select: { config: true } });
        const dentroDaJanela = !!conversa.ultimaEntradaEm && Date.now() - conversa.ultimaEntradaEm.getTime() < JANELA_24H;
        const anexoTexto = m.anexos?.length ? `\n\n${m.anexos.map((a) => a.nome).join(', ')} enviado(s) por email.` : '';
        ({ externoId } = await this.whatsapp.enviar({
          phoneNumberId: configDe(tenant).whatsappPhoneNumberId,
          para: destino,
          // Fora da janela de 24h a Meta só entrega modelos aprovados.
          ...(modeloExterno && !dentroDaJanela ? { modelo: modeloExterno } : { texto: texto + (m.anexos?.length ? '' : anexoTexto), botoes: dentroDaJanela ? m.botoes : undefined }),
        }));
      }
      await this.prisma.$transaction([
        this.prisma.mensagem.update({ where: { id: mensagem.id }, data: { status: 'ENVIADA', externoId } }),
        this.prisma.conversa.update({
          where: { id: conversa.id },
          data: { ultimaMensagemEm: new Date(), ...(m.contexto ? { contexto: m.contexto as Prisma.InputJsonValue } : {}) },
        }),
      ]);
      return { mensagemId: mensagem.id, conversaId: conversa.id, externoId };
    } catch (e) {
      const erro = (e as Error).message;
      this.log.warn(`Falha ao enviar ${m.canal} para ${destino}: ${erro}`);
      await this.prisma.mensagem.update({ where: { id: mensagem.id }, data: { status: 'FALHOU', erro } });
      throw e;
    }
  }

  /** Escolhe o canal do cliente: WhatsApp se houver telefone e consentimento; senão email. */
  async canalDoCliente(clienteId: string, preferencia?: Canal): Promise<{ canal: Canal; destino: string } | null> {
    const c = await this.prisma.cliente.findUnique({ where: { id: clienteId } });
    if (!c || c.anonimizadoEm) return null;
    const cons = (c.consentimentos ?? {}) as Record<string, { aceito?: boolean }>;
    const zap = c.telefone && cons.whatsapp?.aceito !== false ? { canal: 'WHATSAPP' as const, destino: c.telefone } : null;
    const mail = c.email && cons.email?.aceito !== false ? { canal: 'EMAIL' as const, destino: c.email } : null;
    if (preferencia === 'EMAIL') return mail ?? zap;
    return zap ?? mail;
  }
}
