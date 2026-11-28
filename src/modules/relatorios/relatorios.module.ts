import { Body, Controller, Get, Injectable, Module, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Matches, Min } from 'class-validator';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { dataPura, diaLocal, localParaUtc, somarDias } from '../../common/datas';
import { DIA_REGEX } from '../../common/dto';
import { PrismaService } from '../../prisma/prisma.service';
import { FinanceiroModule } from '../financeiro/financeiro.module';
import { FinanceiroService } from '../financeiro/financeiro.service';

class PeriodoDto {
  @Matches(DIA_REGEX) de: string;
  @Matches(DIA_REGEX) ate: string;
}

class VendasDto extends PeriodoDto {
  @IsOptional() @IsIn(['dia', 'mes']) agrupar?: 'dia' | 'mes';
}

class ItensDto extends PeriodoDto {
  @IsOptional() @IsIn(['produto', 'servico']) tipo?: 'produto' | 'servico';
}

class InativosDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) dias?: number;
}

const n = (v: unknown) => Number(v ?? 0);

@Injectable()
export class RelatoriosService {
  constructor(private readonly prisma: PrismaService, private readonly financeiro: FinanceiroService) {}

  private async intervalo(tenantId: string, de: string, ate: string) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { fusoHorario: true } });
    return { inicio: localParaUtc(de, '00:00', t.fusoHorario), fim: localParaUtc(diaLocal(somarDias(dataPura(ate), 1), 'UTC'), '00:00', t.fusoHorario), tz: t.fusoHorario };
  }

  /** Painel: números principais do período. */
  async resumo(tenantId: string, de: string, ate: string) {
    const { inicio, fim } = await this.intervalo(tenantId, de, ate);
    const hoje = dataPura(new Date().toISOString().slice(0, 10));
    const [vendas, recebido, vencido, agend, osAbertas, feedback, novosClientes] = await Promise.all([
      this.prisma.venda.aggregate({ where: { tenantId, status: 'FINALIZADA', finalizadaEm: { gte: inicio, lt: fim } }, _sum: { total: true }, _count: true }),
      this.prisma.lancamento.aggregate({ where: { tenantId, tipo: 'RECEBER', status: 'PAGO', pagoEm: { gte: inicio, lt: fim } }, _sum: { valorPago: true } }),
      this.prisma.lancamento.aggregate({ where: { tenantId, tipo: 'RECEBER', status: 'ABERTO', vencimento: { lt: hoje } }, _sum: { valor: true, valorPago: true }, _count: true }),
      this.prisma.agendamento.groupBy({ by: ['status'], where: { tenantId, inicio: { gte: inicio, lt: fim } }, _count: true }),
      this.prisma.ordemServico.count({ where: { tenantId, status: { in: ['ABERTA', 'EM_EXECUCAO', 'AGUARDANDO_PECA'] } } }),
      this.prisma.feedback.aggregate({ where: { tenantId, respondidoEm: { gte: inicio, lt: fim }, nota: { not: null } }, _avg: { nota: true }, _count: true }),
      this.prisma.cliente.count({ where: { tenantId, createdAt: { gte: inicio, lt: fim }, deletedAt: null } }),
    ]);
    const qtd = vendas._count;
    return {
      de,
      ate,
      vendas: { quantidade: qtd, total: vendas._sum.total ?? 0, ticketMedio: qtd ? Math.round((vendas._sum.total ?? 0) / qtd) : 0 },
      recebido: recebido._sum.valorPago ?? 0,
      inadimplencia: { quantidade: vencido._count, valor: (vencido._sum.valor ?? 0) - (vencido._sum.valorPago ?? 0) },
      agendamentos: Object.fromEntries(agend.map((a) => [a.status, a._count])),
      ordensServicoAbertas: osAbertas,
      feedback: { respostas: feedback._count, media: feedback._avg.nota ? Math.round(feedback._avg.nota * 100) / 100 : null },
      novosClientes,
    };
  }

  async vendas(tenantId: string, de: string, ate: string, agrupar: 'dia' | 'mes' = 'dia') {
    const { inicio, fim, tz } = await this.intervalo(tenantId, de, ate);
    const formato = agrupar === 'mes' ? 'YYYY-MM' : 'YYYY-MM-DD';
    const linhas = await this.prisma.$queryRaw<{ periodo: string; quantidade: bigint; total: bigint }[]>`
      SELECT to_char(("finalizadaEm" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, ${formato}) AS periodo, COUNT(*) AS quantidade, SUM(total) AS total
      FROM "Venda" WHERE "tenantId" = ${tenantId} AND status = 'FINALIZADA' AND "finalizadaEm" >= ${inicio} AND "finalizadaEm" < ${fim}
      GROUP BY 1 ORDER BY 1`;
    return linhas.map((l) => ({ periodo: l.periodo, quantidade: n(l.quantidade), total: n(l.total) }));
  }

  async itensMaisVendidos(tenantId: string, de: string, ate: string, tipo?: 'produto' | 'servico') {
    const { inicio, fim } = await this.intervalo(tenantId, de, ate);
    const linhas = await this.prisma.$queryRaw<{ produtoId: string | null; servicoId: string | null; descricao: string; quantidade: string; total: bigint }[]>`
      SELECT i."produtoId", i."servicoId", MIN(i.descricao) AS descricao, SUM(i.quantidade)::text AS quantidade, SUM(i.total) AS total
      FROM "ItemDocumento" i JOIN "Venda" v ON v.id = i."vendaId"
      WHERE v."tenantId" = ${tenantId} AND v.status = 'FINALIZADA' AND v."finalizadaEm" >= ${inicio} AND v."finalizadaEm" < ${fim}
      GROUP BY i."produtoId", i."servicoId" ORDER BY SUM(i.total) DESC LIMIT 100`;
    return linhas
      .filter((l) => !tipo || (tipo === 'produto' ? l.produtoId : l.servicoId))
      .map((l) => ({ ...l, quantidade: Number(l.quantidade), total: n(l.total) }));
  }

  /** Valor do estoque a custo médio. */
  async estoque(tenantId: string) {
    const linhas = await this.prisma.$queryRaw<{ id: string; nome: string; sku: string | null; quantidade: string; custoMedio: number; precoVenda: number }[]>`
      SELECT p.id, p.nome, p.sku, COALESCE(SUM(s.quantidade), 0)::text AS quantidade, p."custoMedio", p."precoVenda"
      FROM "Produto" p LEFT JOIN "SaldoEstoque" s ON s."produtoId" = p.id
      WHERE p."tenantId" = ${tenantId} AND p."deletedAt" IS NULL AND p."controlaEstoque"
      GROUP BY p.id ORDER BY p.nome`;
    const itens = linhas.map((l) => {
      const q = Number(l.quantidade);
      return { produtoId: l.id, nome: l.nome, sku: l.sku, quantidade: q, custoMedio: l.custoMedio, valorCusto: Math.round(q * l.custoMedio), valorVenda: Math.round(q * l.precoVenda) };
    });
    return { valorCusto: itens.reduce((s, i) => s + i.valorCusto, 0), valorVenda: itens.reduce((s, i) => s + i.valorVenda, 0), itens };
  }

  /** Comissão por funcionário sobre os itens de vendas finalizadas (executor do item ou vendedor da venda). */
  async comissoes(tenantId: string, de: string, ate: string) {
    const { inicio, fim } = await this.intervalo(tenantId, de, ate);
    const linhas = await this.prisma.$queryRaw<{ funcionarioId: string; nome: string; percentual: string; base: bigint; itens: bigint }[]>`
      SELECT f.id AS "funcionarioId", f.nome, f."comissaoPercent"::text AS percentual, SUM(i.total) AS base, COUNT(*) AS itens
      FROM "ItemDocumento" i JOIN "Venda" v ON v.id = i."vendaId"
      JOIN "Funcionario" f ON f.id = COALESCE(i."funcionarioId", v."funcionarioId")
      WHERE v."tenantId" = ${tenantId} AND v.status = 'FINALIZADA' AND v."finalizadaEm" >= ${inicio} AND v."finalizadaEm" < ${fim}
      GROUP BY f.id ORDER BY f.nome`;
    return linhas.map((l) => ({
      funcionarioId: l.funcionarioId, nome: l.nome, percentual: Number(l.percentual), itens: n(l.itens), base: n(l.base), comissao: Math.round((n(l.base) * Number(l.percentual)) / 100),
    }));
  }

  /** Gera contas a pagar das comissões do período (uma por funcionário, sem duplicar). */
  async fecharComissoes(tenantId: string, de: string, ate: string) {
    const comissoes = (await this.comissoes(tenantId, de, ate)).filter((c) => c.comissao > 0);
    const criadas = [];
    for (const c of comissoes) {
      const origemId = `${c.funcionarioId}:${de}:${ate}`;
      if (await this.prisma.lancamento.count({ where: { tenantId, origem: 'COMISSAO', origemId } })) continue;
      const [l] = await this.prisma.$transaction((tx) =>
        this.financeiro.criarParcelas(tx, { tenantId, tipo: 'PAGAR', descricao: `Comissão ${c.nome} (${de} a ${ate})`, valor: c.comissao, primeiroVencimento: somarDias(dataPura(ate), 5), origem: 'COMISSAO', origemId, categoriaNome: 'Comissões' }),
      );
      criadas.push(l);
    }
    return { criadas: criadas.length, lancamentos: criadas };
  }

  /** Clientes sem compra nem atendimento há N dias (para campanhas de reativação). */
  async clientesInativos(tenantId: string, dias = 60) {
    const limite = somarDias(new Date(), -dias);
    return this.prisma.$queryRaw<{ id: string; nome: string; telefone: string | null; ultimaVisita: Date | null }[]>`
      SELECT c.id, c.nome, c.telefone, GREATEST(MAX(v."finalizadaEm"), MAX(a.inicio)) AS "ultimaVisita"
      FROM "Cliente" c
      LEFT JOIN "Venda" v ON v."clienteId" = c.id AND v.status = 'FINALIZADA'
      LEFT JOIN "Agendamento" a ON a."clienteId" = c.id AND a.status = 'CONCLUIDO'
      WHERE c."tenantId" = ${tenantId} AND c."deletedAt" IS NULL
      GROUP BY c.id
      HAVING GREATEST(MAX(v."finalizadaEm"), MAX(a.inicio)) < ${limite}
      ORDER BY "ultimaVisita" ASC LIMIT 500`;
  }
}

@ApiTags('Relatórios')
@ApiBearerAuth()
@Controller('relatorios')
export class RelatoriosController {
  constructor(private readonly svc: RelatoriosService) {}

  @Get('resumo') @Permissao('relatorios:ler')
  resumo(@Usuario() u: UsuarioAutenticado, @Query() q: PeriodoDto) {
    return this.svc.resumo(u.tenantId, q.de, q.ate);
  }

  @Get('vendas') @Permissao('relatorios:ler')
  vendas(@Usuario() u: UsuarioAutenticado, @Query() q: VendasDto) {
    return this.svc.vendas(u.tenantId, q.de, q.ate, q.agrupar);
  }

  @Get('itens-mais-vendidos') @Permissao('relatorios:ler')
  itens(@Usuario() u: UsuarioAutenticado, @Query() q: ItensDto) {
    return this.svc.itensMaisVendidos(u.tenantId, q.de, q.ate, q.tipo);
  }

  @Get('estoque') @Permissao('relatorios:ler')
  estoque(@Usuario() u: UsuarioAutenticado) {
    return this.svc.estoque(u.tenantId);
  }

  @Get('comissoes') @Permissao('relatorios:ler')
  comissoes(@Usuario() u: UsuarioAutenticado, @Query() q: PeriodoDto) {
    return this.svc.comissoes(u.tenantId, q.de, q.ate);
  }

  @Post('comissoes/fechar') @Permissao('financeiro:escrever')
  fechar(@Usuario() u: UsuarioAutenticado, @Body() dto: PeriodoDto) {
    return this.svc.fecharComissoes(u.tenantId, dto.de, dto.ate);
  }

  @Get('clientes-inativos') @Permissao('relatorios:ler')
  inativos(@Usuario() u: UsuarioAutenticado, @Query() q: InativosDto) {
    return this.svc.clientesInativos(u.tenantId, q.dias);
  }
}

@Module({ imports: [FinanceiroModule], controllers: [RelatoriosController], providers: [RelatoriosService] })
export class RelatoriosModule {}
