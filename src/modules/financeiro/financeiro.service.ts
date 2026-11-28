import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, TipoLancamento } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { dataPura, diaLocal, somarDias } from '../../common/datas';
import { EventosService } from '../../common/eventos.service';
import { paginar } from '../../common/paginacao';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import {
  AtualizarLancamentoDto, BaixarDto, CategoriaFinanceiraDto, ContaFinanceiraDto, CriarLancamentoDto, FiltroLancamentoDto, FormaPagamento,
} from './financeiro.dto';
import { dividirParcelas, lerOfx } from './ofx';

export interface NovasParcelas {
  tenantId: string;
  tipo: TipoLancamento;
  descricao: string;
  valor: number;
  parcelas?: number;
  primeiroVencimento: Date;
  intervaloDias?: number;
  clienteId?: string | null;
  fornecedorId?: string | null;
  origem?: string;
  origemId?: string;
  formaPagamento?: FormaPagamento;
  categoriaFinanceiraId?: string | null;
  categoriaNome?: string;
  contaFinanceiraId?: string | null;
  /** Já recebido/pago no ato (dinheiro, maquininha) */
  pago?: boolean;
}

@Injectable()
export class FinanceiroService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventos: EventosService,
    private readonly audit: AuditService,
  ) {}

  /** Cria um ou mais lançamentos parcelados. Use dentro da transação do documento de origem. */
  async criarParcelas(tx: Tx, p: NovasParcelas) {
    const n = p.parcelas ?? 1;
    const intervalo = p.intervaloDias ?? 30;
    let categoriaId = p.categoriaFinanceiraId ?? null;
    if (!categoriaId && p.categoriaNome) {
      categoriaId = (await tx.categoriaFinanceira.findFirst({ where: { tenantId: p.tenantId, nome: p.categoriaNome, tipo: p.tipo } }))?.id ?? null;
    }
    const contaId = p.contaFinanceiraId ?? (p.pago ? await this.contaPadrao(tx, p.tenantId) : null);
    const agora = new Date();
    const valores = dividirParcelas(p.valor, n);
    const criados = [];
    for (const [i, valor] of valores.entries()) {
      criados.push(
        await tx.lancamento.create({
          data: {
            tenantId: p.tenantId,
            tipo: p.tipo,
            descricao: n > 1 ? `${p.descricao} (${i + 1}/${n})` : p.descricao,
            clienteId: p.clienteId ?? null,
            fornecedorId: p.fornecedorId ?? null,
            origem: p.origem ?? 'MANUAL',
            origemId: p.origemId,
            parcela: i + 1,
            totalParcelas: n,
            valor,
            vencimento: dataPura(diaLocal(somarDias(p.primeiroVencimento, i * intervalo), 'UTC')),
            formaPagamento: p.formaPagamento,
            categoriaFinanceiraId: categoriaId,
            contaFinanceiraId: contaId,
            ...(p.pago ? { status: 'PAGO' as const, valorPago: valor, pagoEm: agora } : {}),
          },
        }),
      );
    }
    return criados;
  }

  private async contaPadrao(tx: Tx, tenantId: string) {
    const c = await tx.contaFinanceira.findFirst({ where: { tenantId }, orderBy: [{ padrao: 'desc' }, { nome: 'asc' }] });
    return c?.id ?? null;
  }

  listar(tenantId: string, tipo: TipoLancamento, q: FiltroLancamentoDto) {
    const where: Prisma.LancamentoWhereInput = { tenantId, tipo };
    if (q.status) where.status = q.status;
    if (q.clienteId) where.clienteId = q.clienteId;
    if (q.fornecedorId) where.fornecedorId = q.fornecedorId;
    if (q.de || q.ate) where.vencimento = { ...(q.de ? { gte: dataPura(q.de) } : {}), ...(q.ate ? { lte: dataPura(q.ate) } : {}) };
    if (q.vencidos === 'true') {
      where.status = 'ABERTO';
      where.vencimento = { lt: dataPura(diaLocal(new Date(), 'America/Sao_Paulo')) };
    }
    if (q.busca) where.descricao = { contains: q.busca, mode: 'insensitive' };
    return paginar(
      q,
      (p) => this.prisma.lancamento.findMany({ where, orderBy: [{ vencimento: 'asc' }, { parcela: 'asc' }], ...p }),
      () => this.prisma.lancamento.count({ where }),
    );
  }

  async obter(tenantId: string, id: string, tipo?: TipoLancamento) {
    const l = await this.prisma.lancamento.findFirst({ where: { id, tenantId, ...(tipo ? { tipo } : {}) }, include: { pagamentos: true } });
    if (!l) throw new NotFoundException('Lançamento não encontrado');
    return l;
  }

  async criar(tenantId: string, tipo: TipoLancamento, dto: CriarLancamentoDto) {
    if (tipo === 'RECEBER' && dto.fornecedorId) throw new BadRequestException('Conta a receber não tem fornecedor');
    return this.prisma.$transaction((tx) =>
      this.criarParcelas(tx, {
        tenantId,
        tipo,
        descricao: dto.descricao,
        valor: dto.valor,
        parcelas: dto.parcelas,
        intervaloDias: dto.intervaloDias,
        primeiroVencimento: dataPura(dto.vencimento),
        clienteId: dto.clienteId,
        fornecedorId: dto.fornecedorId,
        categoriaFinanceiraId: dto.categoriaFinanceiraId,
        contaFinanceiraId: dto.contaFinanceiraId,
        formaPagamento: dto.formaPagamento,
      }),
    );
  }

  async atualizar(tenantId: string, id: string, tipo: TipoLancamento, dto: AtualizarLancamentoDto) {
    const l = await this.obter(tenantId, id, tipo);
    if (l.status !== 'ABERTO') throw new UnprocessableEntityException('Só é possível alterar lançamentos em aberto');
    return this.prisma.lancamento.update({
      where: { id },
      data: { ...dto, vencimento: dto.vencimento ? dataPura(dto.vencimento) : undefined },
    });
  }

  /** Registra pagamento/recebimento total ou parcial. */
  async baixar(tenantId: string, id: string, dto: BaixarDto, usuarioId?: string | null) {
    const l = await this.obter(tenantId, id);
    if (l.status !== 'ABERTO') throw new UnprocessableEntityException(`Lançamento já está ${l.status}`);
    const restante = l.valor - l.valorPago;
    const valor = dto.valor ?? restante;
    if (valor > restante) throw new BadRequestException(`Valor maior que o saldo em aberto (${restante})`);
    const quitado = l.valorPago + valor >= l.valor;
    const atualizado = await this.prisma.lancamento.update({
      where: { id },
      data: {
        valorPago: { increment: valor },
        formaPagamento: dto.formaPagamento,
        contaFinanceiraId: dto.contaFinanceiraId ?? l.contaFinanceiraId ?? (await this.contaPadrao(this.prisma, tenantId)),
        ...(quitado ? { status: 'PAGO', pagoEm: dto.pagoEm ? new Date(`${dto.pagoEm}T12:00:00.000Z`) : new Date() } : {}),
      },
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'BAIXAR', entidade: 'Lancamento', entidadeId: id, dados: { valor, formaPagamento: dto.formaPagamento } });
    if (quitado) await this.eventos.emitir('lancamento.pago', { tenantId, lancamentoId: id });
    return atualizado;
  }

  async cancelar(tenantId: string, id: string, usuarioId: string) {
    const l = await this.obter(tenantId, id);
    if (l.status === 'PAGO' || l.valorPago > 0) throw new UnprocessableEntityException('Lançamento com pagamento não pode ser cancelado; estorne antes');
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CANCELAR', entidade: 'Lancamento', entidadeId: id });
    return this.prisma.lancamento.update({ where: { id }, data: { status: 'CANCELADO' } });
  }

  /** Realizado (pagos por dia de pagamento) e previsto (em aberto por vencimento). */
  async fluxoCaixa(tenantId: string, de: string, ate: string) {
    const inicio = dataPura(de);
    const fim = somarDias(dataPura(ate), 1);
    const [pagos, abertos] = await Promise.all([
      this.prisma.lancamento.findMany({ where: { tenantId, status: 'PAGO', pagoEm: { gte: inicio, lt: fim } } }),
      this.prisma.lancamento.findMany({ where: { tenantId, status: 'ABERTO', vencimento: { gte: inicio, lt: fim } } }),
    ]);
    const dias = new Map<string, { dia: string; entradas: number; saidas: number; previstoEntradas: number; previstoSaidas: number }>();
    const dia = (d: string) => {
      if (!dias.has(d)) dias.set(d, { dia: d, entradas: 0, saidas: 0, previstoEntradas: 0, previstoSaidas: 0 });
      return dias.get(d)!;
    };
    for (const l of pagos) {
      const d = dia(diaLocal(l.pagoEm!, 'America/Sao_Paulo'));
      if (l.tipo === 'RECEBER') d.entradas += l.valorPago;
      else d.saidas += l.valorPago;
    }
    for (const l of abertos) {
      const d = dia(l.vencimento.toISOString().slice(0, 10));
      if (l.tipo === 'RECEBER') d.previstoEntradas += l.valor - l.valorPago;
      else d.previstoSaidas += l.valor - l.valorPago;
    }
    const porDia = [...dias.values()].sort((a, b) => a.dia.localeCompare(b.dia));
    const soma = (k: keyof (typeof porDia)[number]) => porDia.reduce((s, d) => s + (d[k] as number), 0);
    return {
      de,
      ate,
      totais: { entradas: soma('entradas'), saidas: soma('saidas'), saldoRealizado: soma('entradas') - soma('saidas'), previstoEntradas: soma('previstoEntradas'), previstoSaidas: soma('previstoSaidas') },
      porDia,
    };
  }

  /** DRE gerencial simplificada pelo regime de caixa. */
  async dre(tenantId: string, de: string, ate: string) {
    const inicio = dataPura(de);
    const fim = somarDias(dataPura(ate), 1);
    const [pagos, categorias, cmv] = await Promise.all([
      this.prisma.lancamento.findMany({ where: { tenantId, status: 'PAGO', pagoEm: { gte: inicio, lt: fim } } }),
      this.prisma.categoriaFinanceira.findMany({ where: { tenantId } }),
      this.prisma.$queryRaw<{ total: bigint | null }[]>`
        SELECT SUM(-m.quantidade * COALESCE(m."custoUnitario", 0))::bigint AS total
        FROM "MovimentoEstoque" m
        WHERE m."tenantId" = ${tenantId} AND m.origem = 'VENDA' AND m."createdAt" >= ${inicio} AND m."createdAt" < ${fim}`,
    ]);
    const nomes = new Map(categorias.map((c) => [c.id, c.nome]));
    const agrupar = (tipo: TipoLancamento) => {
      const m = new Map<string, number>();
      for (const l of pagos.filter((x) => x.tipo === tipo)) {
        const nome = (l.categoriaFinanceiraId && nomes.get(l.categoriaFinanceiraId)) || 'Sem categoria';
        m.set(nome, (m.get(nome) ?? 0) + l.valorPago);
      }
      return [...m.entries()].map(([categoria, valor]) => ({ categoria, valor }));
    };
    const receitas = agrupar('RECEBER');
    const despesas = agrupar('PAGAR');
    const totalReceitas = receitas.reduce((s, r) => s + r.valor, 0);
    const totalDespesas = despesas.reduce((s, r) => s + r.valor, 0);
    const custoMercadorias = Number(cmv[0]?.total ?? 0);
    return {
      de,
      ate,
      receitas,
      totalReceitas,
      custoMercadoriasVendidas: custoMercadorias,
      lucroBruto: totalReceitas - custoMercadorias,
      despesas,
      totalDespesas,
      resultado: totalReceitas - totalDespesas,
      observacao: 'Regime de caixa. Compras de mercadoria aparecem em despesas; o CMV é informativo (custo médio das saídas por venda).',
    };
  }

  // ---- Contas e categorias ----

  async contas(tenantId: string) {
    const [contas, movimentos] = await Promise.all([
      this.prisma.contaFinanceira.findMany({ where: { tenantId }, orderBy: { nome: 'asc' } }),
      this.prisma.lancamento.groupBy({ by: ['contaFinanceiraId', 'tipo'], where: { tenantId, valorPago: { gt: 0 } }, _sum: { valorPago: true } }),
    ]);
    return contas.map((c) => {
      const ent = movimentos.find((m) => m.contaFinanceiraId === c.id && m.tipo === 'RECEBER')?._sum.valorPago ?? 0;
      const sai = movimentos.find((m) => m.contaFinanceiraId === c.id && m.tipo === 'PAGAR')?._sum.valorPago ?? 0;
      return { ...c, saldo: c.saldoInicial + ent - sai };
    });
  }

  async criarConta(tenantId: string, dto: ContaFinanceiraDto) {
    return this.prisma.$transaction(async (tx) => {
      if (dto.padrao) await tx.contaFinanceira.updateMany({ where: { tenantId }, data: { padrao: false } });
      return tx.contaFinanceira.create({ data: { ...dto, tenantId } });
    });
  }

  categorias(tenantId: string) {
    return this.prisma.categoriaFinanceira.findMany({ where: { tenantId }, orderBy: [{ tipo: 'asc' }, { nome: 'asc' }] });
  }

  criarCategoria(tenantId: string, dto: CategoriaFinanceiraDto) {
    return this.prisma.categoriaFinanceira.create({ data: { ...dto, tenantId } });
  }

  /**
   * Conciliação bancária: para cada transação do extrato, sugere lançamentos em aberto
   * com o mesmo valor e vencimento até 5 dias de distância.
   */
  async conciliar(tenantId: string, ofx: string, contaFinanceiraId: string | undefined, baixarAutomatico: boolean, usuarioId: string) {
    const transacoes = lerOfx(ofx);
    if (!transacoes.length) throw new BadRequestException('Nenhuma transação encontrada no OFX');
    const resultado = [];
    for (const t of transacoes) {
      const tipo: TipoLancamento = t.valor >= 0 ? 'RECEBER' : 'PAGAR';
      const data = dataPura(t.data);
      const candidatos = await this.prisma.lancamento.findMany({
        where: { tenantId, tipo, status: 'ABERTO', valor: Math.abs(t.valor), vencimento: { gte: somarDias(data, -5), lte: somarDias(data, 5) } },
        select: { id: true, descricao: true, valor: true, vencimento: true },
      });
      let baixado: string | null = null;
      if (baixarAutomatico && candidatos.length === 1) {
        await this.baixar(tenantId, candidatos[0].id, { formaPagamento: 'TRANSFERENCIA', pagoEm: t.data, contaFinanceiraId }, usuarioId);
        baixado = candidatos[0].id;
      }
      resultado.push({ transacao: t, candidatos, baixado });
    }
    return { total: transacoes.length, conciliadas: resultado.filter((r) => r.baixado).length, resultado };
  }
}
