import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, TipoMovimento } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { paginar, PaginacaoDto } from '../../common/paginacao';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { EmpresaService } from '../empresa/empresa.service';

const D = Prisma.Decimal;

export interface Movimentacao {
  tenantId: string;
  produtoId: string;
  depositoId?: string | null;
  /** Positiva entra, negativa sai */
  quantidade: number | Prisma.Decimal;
  tipo: TipoMovimento;
  origem: string;
  origemId?: string | null;
  custoUnitario?: number | null;
  observacao?: string;
  usuarioId?: string | null;
  /** Sobrepõe a configuração da empresa */
  permitirNegativo?: boolean;
}

@Injectable()
export class EstoqueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly empresa: EmpresaService,
    private readonly audit: AuditService,
  ) {}

  async depositoPadrao(tx: Tx, tenantId: string): Promise<string> {
    const d = await tx.deposito.findFirst({ where: { tenantId }, orderBy: [{ padrao: 'desc' }, { nome: 'asc' }] });
    if (!d) throw new UnprocessableEntityException('Nenhum depósito cadastrado');
    return d.id;
  }

  /**
   * Movimenta o estoque dentro de uma transação: atualiza o saldo de forma atômica,
   * recalcula o custo médio nas entradas com custo e registra o movimento.
   */
  async movimentar(tx: Tx, m: Movimentacao) {
    const produto = await tx.produto.findFirst({ where: { id: m.produtoId, tenantId: m.tenantId } });
    if (!produto) throw new NotFoundException(`Produto ${m.produtoId} não encontrado`);
    if (!produto.controlaEstoque) return null;

    const depositoId = m.depositoId ?? (await this.depositoPadrao(tx, m.tenantId));
    const qtd = new D(m.quantidade);
    if (qtd.isZero()) return null;

    if (qtd.isPositive() && m.custoUnitario != null && m.tipo === 'ENTRADA') {
      const total = await tx.saldoEstoque.aggregate({ where: { produtoId: produto.id }, _sum: { quantidade: true } });
      const atual = D.max(total._sum.quantidade ?? 0, 0);
      const novoTotal = atual.plus(qtd);
      const custoMedio = atual.times(produto.custoMedio).plus(qtd.times(m.custoUnitario)).dividedBy(novoTotal).round().toNumber();
      await tx.produto.update({ where: { id: produto.id }, data: { custoMedio, custo: m.custoUnitario } });
    }

    const saldo = await tx.saldoEstoque.upsert({
      where: { produtoId_depositoId: { produtoId: produto.id, depositoId } },
      create: { tenantId: m.tenantId, produtoId: produto.id, depositoId, quantidade: qtd },
      update: { quantidade: { increment: qtd } },
    });

    if (saldo.quantidade.isNegative()) {
      const permitir = m.permitirNegativo ?? (await this.empresa.config(m.tenantId)).estoque.permitirNegativo;
      if (!permitir) {
        throw new UnprocessableEntityException(
          `Estoque insuficiente para "${produto.nome}": disponível ${saldo.quantidade.minus(qtd).toString()}, solicitado ${qtd.abs().toString()}`,
        );
      }
    }

    return tx.movimentoEstoque.create({
      data: {
        tenantId: m.tenantId,
        produtoId: produto.id,
        depositoId,
        tipo: m.tipo,
        quantidade: qtd,
        saldoApos: saldo.quantidade,
        custoUnitario: m.custoUnitario ?? produto.custoMedio,
        origem: m.origem,
        origemId: m.origemId,
        observacao: m.observacao,
        usuarioId: m.usuarioId,
      },
    });
  }

  // ---- Consultas ----

  async saldos(tenantId: string, q: PaginacaoDto & { depositoId?: string; produtoId?: string }) {
    const where: Prisma.SaldoEstoqueWhereInput = { tenantId };
    if (q.depositoId) where.depositoId = q.depositoId;
    if (q.produtoId) where.produtoId = q.produtoId;
    if (q.busca) where.produto = { nome: { contains: q.busca, mode: 'insensitive' } };
    return paginar(
      q,
      (p) => this.prisma.saldoEstoque.findMany({
        where,
        include: { produto: { select: { id: true, nome: true, sku: true, unidade: true, estoqueMinimo: true, custoMedio: true } }, deposito: { select: { id: true, nome: true } } },
        orderBy: { produto: { nome: 'asc' } },
        ...p,
      }),
      () => this.prisma.saldoEstoque.count({ where }),
    );
  }

  movimentos(tenantId: string, q: PaginacaoDto & { produtoId?: string; origem?: string }) {
    const where: Prisma.MovimentoEstoqueWhereInput = { tenantId };
    if (q.produtoId) where.produtoId = q.produtoId;
    if (q.origem) where.origem = q.origem;
    return paginar(q, (p) => this.prisma.movimentoEstoque.findMany({ where, orderBy: { createdAt: 'desc' }, ...p }), () => this.prisma.movimentoEstoque.count({ where }));
  }

  /** Produtos com saldo total abaixo do estoque mínimo. */
  async alertas(tenantId: string) {
    const linhas = await this.prisma.$queryRaw<{ id: string; nome: string; sku: string | null; estoqueMinimo: Prisma.Decimal; saldo: Prisma.Decimal }[]>`
      SELECT p.id, p.nome, p.sku, p."estoqueMinimo", COALESCE(SUM(s.quantidade), 0) AS saldo
      FROM "Produto" p
      LEFT JOIN "SaldoEstoque" s ON s."produtoId" = p.id
      WHERE p."tenantId" = ${tenantId} AND p."deletedAt" IS NULL AND p.ativo AND p."controlaEstoque" AND p."estoqueMinimo" > 0
      GROUP BY p.id
      HAVING COALESCE(SUM(s.quantidade), 0) < p."estoqueMinimo"
      ORDER BY p.nome`;
    return linhas.map((l) => ({
      produtoId: l.id,
      nome: l.nome,
      sku: l.sku,
      estoqueMinimo: Number(l.estoqueMinimo),
      saldo: Number(l.saldo),
      sugestaoCompra: Number(new D(l.estoqueMinimo).times(2).minus(l.saldo)),
    }));
  }

  // ---- Operações manuais ----

  async entrada(tenantId: string, usuarioId: string, dto: { produtoId: string; depositoId?: string; quantidade: number; custoUnitario?: number; observacao?: string }) {
    if (dto.quantidade <= 0) throw new BadRequestException('Quantidade deve ser positiva');
    return this.prisma.$transaction((tx) =>
      this.movimentar(tx, { tenantId, usuarioId, ...dto, tipo: 'ENTRADA', origem: 'ENTRADA_MANUAL' }),
    );
  }

  /** Ajusta o saldo para a quantidade contada. */
  async ajustar(tenantId: string, usuarioId: string, dto: { produtoId: string; depositoId?: string; quantidadeContada: number; motivo: string }) {
    const mov = await this.prisma.$transaction(async (tx) => {
      const depositoId = dto.depositoId ?? (await this.depositoPadrao(tx, tenantId));
      const saldo = await tx.saldoEstoque.findUnique({ where: { produtoId_depositoId: { produtoId: dto.produtoId, depositoId } } });
      const delta = new D(dto.quantidadeContada).minus(saldo?.quantidade ?? 0);
      return this.movimentar(tx, {
        tenantId, usuarioId, produtoId: dto.produtoId, depositoId, quantidade: delta, tipo: 'AJUSTE', origem: 'AJUSTE', observacao: dto.motivo, permitirNegativo: true,
      });
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'AJUSTE_ESTOQUE', entidade: 'Produto', entidadeId: dto.produtoId, dados: dto });
    return mov;
  }

  async transferir(tenantId: string, usuarioId: string, dto: { produtoId: string; origemId: string; destinoId: string; quantidade: number }) {
    if (dto.origemId === dto.destinoId) throw new BadRequestException('Origem e destino iguais');
    if (dto.quantidade <= 0) throw new BadRequestException('Quantidade deve ser positiva');
    const n = await this.prisma.deposito.count({ where: { tenantId, id: { in: [dto.origemId, dto.destinoId] } } });
    if (n !== 2) throw new BadRequestException('Depósito inexistente');
    return this.prisma.$transaction(async (tx) => {
      const saida = await this.movimentar(tx, { tenantId, usuarioId, produtoId: dto.produtoId, depositoId: dto.origemId, quantidade: -dto.quantidade, tipo: 'TRANSFERENCIA_SAIDA', origem: 'TRANSFERENCIA' });
      const entrada = await this.movimentar(tx, { tenantId, usuarioId, produtoId: dto.produtoId, depositoId: dto.destinoId, quantidade: dto.quantidade, tipo: 'TRANSFERENCIA_ENTRADA', origem: 'TRANSFERENCIA', origemId: saida?.id });
      return { saida, entrada };
    });
  }

  /** Inventário: ajusta vários produtos de um depósito de uma vez. */
  async inventario(tenantId: string, usuarioId: string, dto: { depositoId?: string; itens: { produtoId: string; quantidadeContada: number }[] }) {
    const resultados = [];
    for (const item of dto.itens) {
      resultados.push(await this.ajustar(tenantId, usuarioId, { ...item, depositoId: dto.depositoId, motivo: 'Inventário' }));
    }
    return { ajustados: resultados.filter(Boolean).length };
  }

  // ---- Depósitos ----

  depositos(tenantId: string) {
    return this.prisma.deposito.findMany({ where: { tenantId }, orderBy: { nome: 'asc' } });
  }

  async criarDeposito(tenantId: string, dto: { nome: string; padrao?: boolean }) {
    return this.prisma.$transaction(async (tx) => {
      if (dto.padrao) await tx.deposito.updateMany({ where: { tenantId }, data: { padrao: false } });
      return tx.deposito.create({ data: { tenantId, nome: dto.nome, padrao: dto.padrao ?? false } });
    });
  }

  async atualizarDeposito(tenantId: string, id: string, dto: { nome?: string; padrao?: boolean }) {
    await this.prisma.deposito.findFirstOrThrow({ where: { id, tenantId } });
    return this.prisma.$transaction(async (tx) => {
      if (dto.padrao) await tx.deposito.updateMany({ where: { tenantId }, data: { padrao: false } });
      return tx.deposito.update({ where: { id }, data: dto });
    });
  }
}
