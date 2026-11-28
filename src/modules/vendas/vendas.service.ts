import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { dataPura, diaLocal, somarDias } from '../../common/datas';
import { EventosService } from '../../common/eventos.service';
import { ItensService, totalComDesconto } from '../../common/itens';
import { paginar } from '../../common/paginacao';
import { SequenciaService } from '../../common/sequencia.service';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { EstoqueService } from '../estoque/estoque.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { AtualizarVendaDto, CriarVendaDto, DevolucaoDto, FiltroVendaDto, FinalizarVendaDto } from './vendas.dto';

const D = Prisma.Decimal;

@Injectable()
export class VendasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly itens: ItensService,
    private readonly sequencia: SequenciaService,
    private readonly estoque: EstoqueService,
    private readonly financeiro: FinanceiroService,
    private readonly eventos: EventosService,
    private readonly audit: AuditService,
  ) {}

  listar(tenantId: string, q: FiltroVendaDto) {
    const where: Prisma.VendaWhereInput = { tenantId };
    if (q.status) where.status = q.status;
    if (q.clienteId) where.clienteId = q.clienteId;
    if (q.de || q.ate) where.createdAt = { ...(q.de ? { gte: dataPura(q.de) } : {}), ...(q.ate ? { lt: somarDias(dataPura(q.ate), 1) } : {}) };
    if (q.busca && /^\d+$/.test(q.busca)) where.numero = Number(q.busca);
    return paginar(q, (p) => this.prisma.venda.findMany({ where, orderBy: { createdAt: 'desc' }, ...p }), () => this.prisma.venda.count({ where }));
  }

  async obter(tenantId: string, id: string) {
    const v = await this.prisma.venda.findFirst({ where: { id, tenantId }, include: { itens: { orderBy: { ordem: 'asc' } } } });
    if (!v) throw new NotFoundException('Venda não encontrada');
    const lancamentos = await this.prisma.lancamento.findMany({ where: { tenantId, origem: 'VENDA', origemId: id }, orderBy: { parcela: 'asc' } });
    return { ...v, lancamentos };
  }

  async criar(tenantId: string, dto: CriarVendaDto) {
    await this.validarRefs(tenantId, dto);
    const id = await this.prisma.$transaction(async (tx) => {
      const { itens, subtotal } = await this.itens.montar(tx, tenantId, dto.itens);
      return this.criarComItens(tx, tenantId, { ...dto, itens, subtotal });
    });
    return this.obter(tenantId, id);
  }

  /** Usado também na conversão de orçamento e no faturamento de OS. */
  async criarComItens(
    tx: Tx,
    tenantId: string,
    d: { clienteId?: string | null; funcionarioId?: string | null; depositoId?: string | null; orcamentoId?: string | null; desconto?: number; observacoes?: string | null; itens: Omit<Prisma.ItemDocumentoCreateManyInput, 'vendaId'>[]; subtotal: number },
  ) {
    const numero = await this.sequencia.proximo(tx, tenantId, 'venda');
    const venda = await tx.venda.create({
      data: {
        tenantId,
        numero,
        clienteId: d.clienteId ?? null,
        funcionarioId: d.funcionarioId ?? null,
        depositoId: d.depositoId ?? null,
        orcamentoId: d.orcamentoId ?? null,
        observacoes: d.observacoes ?? null,
        subtotal: d.subtotal,
        desconto: d.desconto ?? 0,
        total: totalComDesconto(d.subtotal, d.desconto),
      },
    });
    await tx.itemDocumento.createMany({ data: d.itens.map((i) => ({ ...i, tenantId, vendaId: venda.id, orcamentoId: null, ordemServicoId: null })) });
    return venda.id;
  }

  async atualizar(tenantId: string, id: string, dto: AtualizarVendaDto) {
    const v = await this.obter(tenantId, id);
    if (v.status !== 'ABERTA') throw new UnprocessableEntityException('Só vendas abertas podem ser alteradas');
    await this.validarRefs(tenantId, dto);
    await this.prisma.$transaction(async (tx) => {
      let subtotal = v.subtotal;
      if (dto.itens) {
        const m = await this.itens.montar(tx, tenantId, dto.itens);
        subtotal = m.subtotal;
        await tx.itemDocumento.deleteMany({ where: { vendaId: id } });
        await tx.itemDocumento.createMany({ data: m.itens.map((i) => ({ ...i, vendaId: id })) });
      }
      const desconto = dto.desconto ?? v.desconto;
      const { itens: _i, ...resto } = dto;
      await tx.venda.update({ where: { id }, data: { ...resto, subtotal, desconto, total: totalComDesconto(subtotal, desconto) } });
    });
    return this.obter(tenantId, id);
  }

  /** Fecha a venda: baixa o estoque dos produtos e gera as contas a receber. */
  async finalizar(tenantId: string, id: string, dto: FinalizarVendaDto, usuarioId?: string) {
    const venda = await this.obter(tenantId, id);
    if (venda.status !== 'ABERTA') throw new UnprocessableEntityException(`Venda já está ${venda.status}`);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const hoje = diaLocal(new Date(), tenant.fusoHorario);

    const condicoes = dto.pagamentos?.length ? dto.pagamentos : [{ forma: 'DINHEIRO' as const, valor: venda.total, pago: false }];
    if (condicoes.length === 1 && !condicoes[0].valor) condicoes[0].valor = venda.total;
    const soma = condicoes.reduce((s, c) => s + (c.valor ?? 0), 0);
    if (venda.total > 0 && soma !== venda.total) throw new BadRequestException(`A soma dos pagamentos (${soma}) difere do total (${venda.total})`);
    if (condicoes.some((c) => (c.parcelas ?? 1) > 1 && c.pago)) throw new BadRequestException('Parcelado não pode ser marcado como pago no ato');

    const pagosNoAto: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      const atual = await tx.venda.updateMany({ where: { id, status: 'ABERTA' }, data: { status: 'FINALIZADA', finalizadaEm: new Date() } });
      if (!atual.count) throw new UnprocessableEntityException('Venda já finalizada');
      for (const item of venda.itens.filter((i) => i.produtoId)) {
        await this.estoque.movimentar(tx, {
          tenantId, produtoId: item.produtoId!, depositoId: venda.depositoId, quantidade: new D(item.quantidade).negated(), tipo: 'SAIDA', origem: 'VENDA', origemId: id, usuarioId,
        });
      }
      const temServico = venda.itens.some((i) => i.servicoId);
      for (const c of venda.total > 0 ? condicoes : []) {
        const lancs = await this.financeiro.criarParcelas(tx, {
          tenantId,
          tipo: 'RECEBER',
          descricao: `Venda nº ${venda.numero}`,
          valor: c.valor!,
          parcelas: c.parcelas,
          intervaloDias: c.intervaloDias,
          primeiroVencimento: dataPura(c.primeiroVencimento ?? hoje),
          clienteId: venda.clienteId,
          origem: 'VENDA',
          origemId: id,
          formaPagamento: c.forma,
          categoriaNome: temServico && !venda.itens.some((i) => i.produtoId) ? 'Serviços' : 'Vendas',
          pago: c.pago,
        });
        if (c.pago) pagosNoAto.push(...lancs.map((l) => l.id));
      }
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'FINALIZAR', entidade: 'Venda', entidadeId: id, dados: { total: venda.total } });
    await this.eventos.emitir('venda.finalizada', { tenantId, vendaId: id });
    for (const lancamentoId of pagosNoAto) await this.eventos.emitir('lancamento.pago', { tenantId, lancamentoId });
    return this.obter(tenantId, id);
  }

  /** Cancela a venda. Se finalizada, devolve o estoque e cancela as contas em aberto. */
  async cancelar(tenantId: string, id: string, motivo: string | undefined, usuarioId: string) {
    const venda = await this.obter(tenantId, id);
    if (venda.status === 'CANCELADA') throw new UnprocessableEntityException('Venda já cancelada');
    if (venda.lancamentos.some((l) => l.valorPago > 0)) {
      throw new UnprocessableEntityException('Venda com pagamento recebido: estorne os pagamentos ou faça uma devolução');
    }
    const notas = await this.prisma.notaFiscal.count({ where: { tenantId, vendaId: id, status: 'AUTORIZADA' } });
    if (notas) throw new UnprocessableEntityException('Cancele a nota fiscal autorizada antes de cancelar a venda');
    await this.prisma.$transaction(async (tx) => {
      if (venda.status === 'FINALIZADA') {
        for (const item of venda.itens.filter((i) => i.produtoId)) {
          await this.estoque.movimentar(tx, { tenantId, produtoId: item.produtoId!, depositoId: venda.depositoId, quantidade: item.quantidade, tipo: 'ENTRADA', origem: 'CANCELAMENTO_VENDA', origemId: id, usuarioId });
        }
        await tx.lancamento.updateMany({ where: { tenantId, origem: 'VENDA', origemId: id, status: 'ABERTO' }, data: { status: 'CANCELADO' } });
        await tx.pagamento.updateMany({ where: { tenantId, status: 'PENDENTE', lancamento: { origem: 'VENDA', origemId: id } }, data: { status: 'EXPIRADO' } });
      }
      await tx.venda.update({ where: { id }, data: { status: 'CANCELADA', canceladaEm: new Date(), observacoes: motivo ? `${venda.observacoes ?? ''}\nCancelamento: ${motivo}`.trim() : venda.observacoes } });
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CANCELAR', entidade: 'Venda', entidadeId: id, dados: { motivo } });
    await this.eventos.emitir('venda.cancelada', { tenantId, vendaId: id });
    return this.obter(tenantId, id);
  }

  /** Devolução parcial ou total de produtos de uma venda finalizada. */
  async devolver(tenantId: string, id: string, dto: DevolucaoDto, usuarioId: string) {
    const venda = await this.obter(tenantId, id);
    if (venda.status !== 'FINALIZADA') throw new UnprocessableEntityException('Só vendas finalizadas aceitam devolução');
    const anteriores = await this.prisma.movimentoEstoque.findMany({ where: { tenantId, origem: 'DEVOLUCAO', origemId: id } });
    let valor = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const d of dto.itens) {
        const item = venda.itens.find((i) => i.id === d.itemId);
        if (!item) throw new BadRequestException(`Item ${d.itemId} não pertence à venda`);
        const jaDevolvido = anteriores.filter((m) => m.produtoId === item.produtoId).reduce((s, m) => s.plus(m.quantidade), new D(0));
        if (jaDevolvido.plus(d.quantidade).greaterThan(item.quantidade)) throw new BadRequestException(`Quantidade devolvida maior que a vendida em "${item.descricao}"`);
        valor += Math.round((item.total / Number(item.quantidade)) * d.quantidade);
        if (item.produtoId) {
          await this.estoque.movimentar(tx, { tenantId, produtoId: item.produtoId, depositoId: venda.depositoId, quantidade: d.quantidade, tipo: 'ENTRADA', origem: 'DEVOLUCAO', origemId: id, observacao: dto.motivo, usuarioId });
        }
      }
      if (dto.reembolsar && valor > 0) {
        await this.financeiro.criarParcelas(tx, {
          tenantId, tipo: 'PAGAR', descricao: `Reembolso da venda nº ${venda.numero}`, valor, primeiroVencimento: new Date(), clienteId: venda.clienteId, origem: 'DEVOLUCAO', origemId: id, categoriaNome: 'Despesas gerais',
        });
      }
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'DEVOLUCAO', entidade: 'Venda', entidadeId: id, dados: { ...dto, valor } });
    return { vendaId: id, valorDevolvido: valor };
  }

  private async validarRefs(tenantId: string, dto: { clienteId?: string; funcionarioId?: string; depositoId?: string }) {
    if (dto.clienteId && !(await this.prisma.cliente.count({ where: { id: dto.clienteId, tenantId, deletedAt: null } }))) throw new BadRequestException('Cliente inexistente');
    if (dto.funcionarioId && !(await this.prisma.funcionario.count({ where: { id: dto.funcionarioId, tenantId } }))) throw new BadRequestException('Funcionário inexistente');
    if (dto.depositoId && !(await this.prisma.deposito.count({ where: { id: dto.depositoId, tenantId } }))) throw new BadRequestException('Depósito inexistente');
  }
}
