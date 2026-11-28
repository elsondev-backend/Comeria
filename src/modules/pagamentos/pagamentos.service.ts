import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Canal, Lancamento, Pagamento, Prisma } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'crypto';
import { AuditService } from '../../common/audit.service';
import { CriptoService } from '../../common/cripto.service';
import { dataPura, diaLocal, formatarData, formatarMoeda, somarDias } from '../../common/datas';
import { PrismaService } from '../../prisma/prisma.service';
import { configDe } from '../empresa/config';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { MensageiroService } from '../mensagens/mensageiro.service';
import { NotificacoesService } from '../mensagens/notificacoes.service';
import { CARD_GATEWAY, CardGateway, PIX_PROVIDER, PixProvider } from './provedores/provedores';

export interface AlvoCobranca {
  lancamentoId?: string;
  vendaId?: string;
}

@Injectable()
export class PagamentosService {
  private readonly log = new Logger('Pagamentos');

  constructor(
    private readonly prisma: PrismaService,
    private readonly financeiro: FinanceiroService,
    private readonly mensageiro: MensageiroService,
    private readonly notificacoes: NotificacoesService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    @Inject(PIX_PROVIDER) private readonly pix: PixProvider,
    @Inject(CARD_GATEWAY) private readonly cartao: CardGateway,
  ) {}

  /** Encontra a conta a receber a cobrar: informada diretamente ou a primeira em aberto da venda. */
  private async alvo(tenantId: string, a: AlvoCobranca): Promise<Lancamento> {
    if (!a.lancamentoId && !a.vendaId) throw new BadRequestException('Informe lancamentoId ou vendaId');
    const l = await this.prisma.lancamento.findFirst({
      where: { tenantId, tipo: 'RECEBER', status: 'ABERTO', ...(a.lancamentoId ? { id: a.lancamentoId } : { origem: 'VENDA', origemId: a.vendaId }) },
      orderBy: { vencimento: 'asc' },
    });
    if (!l) throw new UnprocessableEntityException('Nenhuma conta a receber em aberto (finalize a venda antes de cobrar)');
    return l;
  }

  async obter(tenantId: string, id: string) {
    const p = await this.prisma.pagamento.findFirst({ where: { id, tenantId } });
    if (!p) throw new NotFoundException('Pagamento não encontrado');
    return p;
  }

  listar(tenantId: string, filtro: { lancamentoId?: string; status?: string }) {
    return this.prisma.pagamento.findMany({
      where: { tenantId, ...(filtro.lancamentoId ? { lancamentoId: filtro.lancamentoId } : {}), ...(filtro.status ? { status: filtro.status as never } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  private async reaproveitar(tenantId: string, idempotencyKey?: string) {
    if (!idempotencyKey) return null;
    return this.prisma.pagamento.findUnique({ where: { tenantId_idempotencyKey: { tenantId, idempotencyKey } } });
  }

  /** Gera cobrança Pix (QR Code + copia e cola) e, se pedido, envia ao cliente. */
  async gerarPix(tenantId: string, a: AlvoCobranca & { expiraEmMinutos?: number; enviar?: Canal | boolean; idempotencyKey?: string }) {
    const existente = await this.reaproveitar(tenantId, a.idempotencyKey);
    if (existente) return existente;
    const l = await this.alvo(tenantId, a);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const valor = l.valor - l.valorPago;
    const txid = CriptoService.token(18).replace(/[^A-Za-z0-9]/g, '').slice(0, 25);
    const expiraEm = new Date(Date.now() + (a.expiraEmMinutos ?? 60 * 24) * 60_000);
    let r;
    try {
      r = await this.pix.criarCobranca({
        recebedor: { chave: tenant.chavePix, nome: tenant.nomeFantasia || tenant.nome, cidade: tenant.cidadePix ?? (tenant.endereco as { cidade?: string } | null)?.cidade },
        valor,
        txid,
        descricao: l.descricao,
        expiraEm,
      });
    } catch (e) {
      throw new UnprocessableEntityException((e as Error).message);
    }
    const p = await this.prisma.pagamento.create({
      data: {
        tenantId, lancamentoId: l.id, meio: 'PIX', provedor: this.pix.nome, provedorId: r.provedorId, valor, expiraEm,
        pixCopiaECola: r.copiaECola, qrCodeBase64: r.qrCodeBase64, idempotencyKey: a.idempotencyKey,
        dados: { confirmacaoAutomatica: r.confirmacaoAutomatica },
      },
    });
    if (a.enviar && l.clienteId) await this.enviarAoCliente(p, l, a.enviar === true ? undefined : a.enviar);
    return p;
  }

  /** Cobra no cartão com token gerado no front pelo SDK do gateway. */
  async cobrarCartao(tenantId: string, a: AlvoCobranca & { token: string; parcelas?: number; idempotencyKey?: string }, usuarioId?: string) {
    const existente = await this.reaproveitar(tenantId, a.idempotencyKey);
    if (existente) return existente;
    const l = await this.alvo(tenantId, a);
    const valor = l.valor - l.valorPago;
    const parcelas = a.parcelas ?? 1;
    const chave = a.idempotencyKey ?? CriptoService.token(16);
    const r = await this.cartao.cobrar({ valor, parcelas, token: a.token, descricao: l.descricao, idempotencyKey: chave });
    const p = await this.prisma.pagamento.create({
      data: {
        tenantId, lancamentoId: l.id, meio: 'CARTAO_CREDITO', provedor: this.cartao.nome, provedorId: r.provedorId, valor, parcelas, taxa: r.taxa,
        status: r.status === 'CONFIRMADO' ? 'PENDENTE' : 'FALHOU', idempotencyKey: a.idempotencyKey, dados: r.mensagem ? { mensagem: r.mensagem } : undefined,
      },
    });
    if (r.status === 'CONFIRMADO') return this.confirmar(p.id, usuarioId);
    throw new UnprocessableEntityException({ message: r.mensagem ?? 'Pagamento recusado', pagamentoId: p.id });
  }

  /** Link de pagamento para o cliente pagar no cartão (enviado por WhatsApp ou email). */
  async gerarLink(tenantId: string, a: AlvoCobranca & { enviar?: Canal | boolean }) {
    const l = await this.alvo(tenantId, a);
    const valor = l.valor - l.valorPago;
    const p = await this.prisma.pagamento.create({ data: { tenantId, lancamentoId: l.id, meio: 'LINK', provedor: this.cartao.nome, valor, expiraEm: somarDias(new Date(), 7) } });
    const link = await this.cartao.criarLink({ valor, descricao: l.descricao, referencia: p.id, urlBase: this.config.get('PUBLIC_URL') ?? 'http://localhost:3000' });
    const atualizado = await this.prisma.pagamento.update({ where: { id: p.id }, data: { provedorId: link.provedorId, linkPagamento: link.url } });
    if (a.enviar && l.clienteId) await this.enviarAoCliente(atualizado, l, a.enviar === true ? undefined : a.enviar);
    return atualizado;
  }

  private async enviarAoCliente(p: Pagamento, l: Lancamento, canal?: Canal) {
    const destino = await this.mensageiro.canalDoCliente(l.clienteId!, canal);
    if (!destino) return;
    const cliente = await this.prisma.cliente.findUniqueOrThrow({ where: { id: l.clienteId! } });
    const variaveis = { cliente: cliente.nome.split(' ')[0], valor: formatarMoeda(p.valor), copiaECola: p.pixCopiaECola, link: p.linkPagamento };
    await this.notificacoes.enviarAgora({ tenantId: p.tenantId, ...destino, chaveModelo: p.meio === 'PIX' ? 'pagamento_pix' : 'pagamento_link', variaveis, clienteId: l.clienteId, referencia: `pagamento:${p.id}` });
  }

  /** Confirma o pagamento e dá baixa na conta a receber (idempotente). */
  async confirmar(pagamentoId: string, usuarioId?: string | null) {
    const p = await this.prisma.pagamento.findUniqueOrThrow({ where: { id: pagamentoId } });
    if (p.status === 'CONFIRMADO') return p;
    const ok = await this.prisma.pagamento.updateMany({ where: { id: p.id, status: 'PENDENTE' }, data: { status: 'CONFIRMADO', confirmadoEm: new Date() } });
    if (!ok.count) throw new UnprocessableEntityException(`Pagamento ${p.status} não pode ser confirmado`);
    const l = await this.prisma.lancamento.findUniqueOrThrow({ where: { id: p.lancamentoId } });
    if (l.status === 'ABERTO') {
      await this.financeiro.baixar(p.tenantId, l.id, { formaPagamento: p.meio === 'PIX' ? 'PIX' : 'CARTAO_CREDITO', valor: Math.min(p.valor, l.valor - l.valorPago) }, usuarioId);
    }
    // Outras cobranças pendentes da mesma conta deixam de valer.
    await this.prisma.pagamento.updateMany({ where: { lancamentoId: l.id, status: 'PENDENTE', id: { not: p.id } }, data: { status: 'EXPIRADO' } });
    await this.notificacoes.cancelar(p.tenantId, `lancamento:${l.id}`);
    if (l.clienteId) {
      const destino = await this.mensageiro.canalDoCliente(l.clienteId);
      const cliente = await this.prisma.cliente.findUnique({ where: { id: l.clienteId } });
      if (destino && cliente) {
        await this.notificacoes.agendar({ tenantId: p.tenantId, ...destino, chaveModelo: 'pagamento_confirmado', variaveis: { cliente: cliente.nome.split(' ')[0], valor: formatarMoeda(p.valor) }, clienteId: l.clienteId, referencia: `pagamento:${p.id}` });
      }
    }
    await this.audit.registrar({ tenantId: p.tenantId, usuarioId, acao: 'CONFIRMAR', entidade: 'Pagamento', entidadeId: p.id, dados: { valor: p.valor, meio: p.meio } });
    return this.prisma.pagamento.findUniqueOrThrow({ where: { id: p.id } });
  }

  async estornar(tenantId: string, id: string, usuarioId: string) {
    const p = await this.obter(tenantId, id);
    if (p.status !== 'CONFIRMADO') throw new UnprocessableEntityException('Só pagamentos confirmados podem ser estornados');
    if (p.meio !== 'PIX' && p.provedorId) await this.cartao.estornar(p.provedorId, p.valor);
    await this.prisma.$transaction(async (tx) => {
      await tx.pagamento.update({ where: { id }, data: { status: 'ESTORNADO' } });
      const l = await tx.lancamento.findUniqueOrThrow({ where: { id: p.lancamentoId } });
      await tx.lancamento.update({ where: { id: l.id }, data: { valorPago: Math.max(0, l.valorPago - p.valor), status: 'ABERTO', pagoEm: null } });
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'ESTORNAR', entidade: 'Pagamento', entidadeId: id, dados: { valor: p.valor } });
    return this.obter(tenantId, id);
  }

  /** Webhook genérico dos provedores. O mock assina o corpo com HMAC SHA-256 (WEBHOOK_SECRET). */
  async webhook(provedor: string, corpo: Buffer | undefined, assinatura: string | undefined, payload: { provedorId?: string; status?: string }) {
    if (provedor !== 'mock') throw new NotFoundException('Provedor sem webhook configurado');
    const segredo = this.config.get<string>('WEBHOOK_SECRET') ?? '';
    const esperada = createHmac('sha256', segredo).update(corpo ?? Buffer.from('')).digest('hex');
    if (!segredo || !assinatura || assinatura.length !== esperada.length || !timingSafeEqual(Buffer.from(assinatura), Buffer.from(esperada))) {
      throw new ForbiddenException('Assinatura inválida');
    }
    const registro = await this.prisma.webhookRecebido.create({ data: { provedor: `pagamento:${provedor}`, evento: payload.status, payload: payload as Prisma.InputJsonValue } });
    const p = payload.provedorId ? await this.prisma.pagamento.findFirst({ where: { provedorId: payload.provedorId } }) : null;
    if (!p) throw new NotFoundException('Pagamento não encontrado');
    if (payload.status === 'CONFIRMADO') await this.confirmar(p.id);
    else if (payload.status === 'FALHOU' && p.status === 'PENDENTE') await this.prisma.pagamento.update({ where: { id: p.id }, data: { status: 'FALHOU' } });
    await this.prisma.webhookRecebido.update({ where: { id: registro.id }, data: { processado: true, processadoEm: new Date(), tentativas: 1 } });
    return { ok: true };
  }

  podeSimular() {
    return this.config.get('NODE_ENV') !== 'production' || this.pix.nome === 'mock';
  }

  // ---- Jobs ----

  async expirarPendentes() {
    const r = await this.prisma.pagamento.updateMany({ where: { status: 'PENDENTE', expiraEm: { lt: new Date() } }, data: { status: 'EXPIRADO' } });
    return { expirados: r.count };
  }

  /** Lembretes antes do vencimento e cobranças de atraso, com Pix copia e cola. Job diário. */
  async enviarCobrancas() {
    const tenants = await this.prisma.tenant.findMany();
    let agendadas = 0;
    for (const t of tenants) {
      const cfg = configDe(t);
      if (!cfg.cobranca.ativo) continue;
      const hoje = diaLocal(new Date(), t.fusoHorario);
      const alvos: { dia: string; chave: string }[] = [
        { dia: diaLocal(somarDias(dataPura(hoje), cfg.cobranca.diasAntes), 'UTC'), chave: 'cobranca_lembrete' },
        ...cfg.cobranca.diasDepois.map((d) => ({ dia: diaLocal(somarDias(dataPura(hoje), -d), 'UTC'), chave: 'cobranca_vencida' })),
      ];
      for (const alvo of alvos) {
        const lancs = await this.prisma.lancamento.findMany({ where: { tenantId: t.id, tipo: 'RECEBER', status: 'ABERTO', clienteId: { not: null }, vencimento: dataPura(alvo.dia) } });
        for (const l of lancs) {
          const destino = await this.mensageiro.canalDoCliente(l.clienteId!);
          if (!destino) continue;
          const cliente = await this.prisma.cliente.findUniqueOrThrow({ where: { id: l.clienteId! } });
          let pagamento = '';
          try {
            const pix = await this.gerarPix(t.id, { lancamentoId: l.id, expiraEmMinutos: 60 * 24 * 3 });
            pagamento = `\n\nPix copia e cola:\n${pix.pixCopiaECola}`;
          } catch (e) {
            this.log.warn(`Cobrança sem Pix (${t.slug}): ${(e as Error).message}`);
          }
          await this.notificacoes.agendar({
            tenantId: t.id,
            ...destino,
            chaveModelo: alvo.chave,
            variaveis: { cliente: cliente.nome.split(' ')[0], descricao: l.descricao, valor: formatarMoeda(l.valor - l.valorPago), vencimento: formatarData(l.vencimento, 'UTC'), pagamento },
            clienteId: l.clienteId,
            referencia: `lancamento:${l.id}:${alvo.dia}`,
          });
          await this.prisma.lancamento.update({ where: { id: l.id }, data: { ultimaCobrancaEm: new Date() } });
          agendadas++;
        }
      }
    }
    return { agendadas };
  }
}
