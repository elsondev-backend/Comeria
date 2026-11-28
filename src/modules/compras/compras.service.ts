import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { CriptoService } from '../../common/cripto.service';
import { dataPura, diaLocal, somarDias } from '../../common/datas';
import { PaginacaoDto, paginar } from '../../common/paginacao';
import { SequenciaService } from '../../common/sequencia.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EstoqueService } from '../estoque/estoque.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { MensageiroService } from '../mensagens/mensageiro.service';
import { NotificacoesService } from '../mensagens/notificacoes.service';
import { lerNfe } from './xml-nfe';

type ItemPedido = { produtoId: string; quantidade: number; precoUnitario: number };

@Injectable()
export class ComprasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequencia: SequenciaService,
    private readonly estoque: EstoqueService,
    private readonly financeiro: FinanceiroService,
    private readonly mensageiro: MensageiroService,
    private readonly notificacoes: NotificacoesService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  // ---------------- Cotações ----------------

  listarCotacoes(tenantId: string, q: PaginacaoDto) {
    const where = { tenantId };
    return paginar(q, (p) => this.prisma.cotacaoCompra.findMany({ where, orderBy: { createdAt: 'desc' }, include: { fornecedores: { select: { fornecedorId: true, respondidaEm: true, valorTotal: true, vencedora: true } } }, ...p }), () => this.prisma.cotacaoCompra.count({ where }));
  }

  async obterCotacao(tenantId: string, id: string) {
    const c = await this.prisma.cotacaoCompra.findFirst({ where: { id, tenantId }, include: { itens: true, fornecedores: true } });
    if (!c) throw new NotFoundException('Cotação não encontrada');
    const produtos = await this.prisma.produto.findMany({ where: { id: { in: c.itens.map((i) => i.produtoId) } }, select: { id: true, nome: true, unidade: true } });
    const fornecedores = await this.prisma.fornecedor.findMany({ where: { id: { in: c.fornecedores.map((f) => f.fornecedorId) } }, select: { id: true, nome: true } });
    // Comparativo: melhor preço por item entre as respostas.
    const comparativo = c.itens.map((item) => {
      const ofertas = c.fornecedores
        .filter((f) => f.resposta)
        .map((f) => {
          const r = (f.resposta as { itemId: string; precoUnitario: number }[]).find((x) => x.itemId === item.id);
          return r ? { fornecedorId: f.fornecedorId, fornecedor: fornecedores.find((x) => x.id === f.fornecedorId)?.nome, precoUnitario: r.precoUnitario } : null;
        })
        .filter(Boolean) as { fornecedorId: string; fornecedor?: string; precoUnitario: number }[];
      ofertas.sort((a, b) => a.precoUnitario - b.precoUnitario);
      return { itemId: item.id, produto: produtos.find((p) => p.id === item.produtoId), quantidade: Number(item.quantidade), ofertas, melhor: ofertas[0] ?? null };
    });
    const ranking = c.fornecedores
      .filter((f) => f.valorTotal != null)
      .map((f) => ({ fornecedorId: f.fornecedorId, fornecedor: fornecedores.find((x) => x.id === f.fornecedorId)?.nome, valorTotal: f.valorTotal, prazoEntregaDias: f.prazoEntregaDias }))
      .sort((a, b) => a.valorTotal! - b.valorTotal!);
    return { ...c, fornecedores: c.fornecedores.map(({ token: _t, ...f }) => ({ ...f, nome: fornecedores.find((x) => x.id === f.fornecedorId)?.nome })), comparativo, ranking };
  }

  async criarCotacao(tenantId: string, dto: { itens: { produtoId: string; quantidade: number }[]; fornecedorIds: string[]; prazoResposta?: string; observacoes?: string }) {
    const [np, nf] = await Promise.all([
      this.prisma.produto.count({ where: { tenantId, id: { in: dto.itens.map((i) => i.produtoId) } } }),
      this.prisma.fornecedor.count({ where: { tenantId, id: { in: dto.fornecedorIds }, deletedAt: null } }),
    ]);
    if (np !== new Set(dto.itens.map((i) => i.produtoId)).size) throw new BadRequestException('Produto inexistente na lista');
    if (nf !== new Set(dto.fornecedorIds).size) throw new BadRequestException('Fornecedor inexistente na lista');
    const id = await this.prisma.$transaction(async (tx) => {
      const numero = await this.sequencia.proximo(tx, tenantId, 'cotacao');
      const c = await tx.cotacaoCompra.create({
        data: {
          tenantId, numero, observacoes: dto.observacoes, prazoResposta: dto.prazoResposta ? new Date(dto.prazoResposta) : undefined,
          itens: { create: dto.itens.map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade })) },
          fornecedores: { create: [...new Set(dto.fornecedorIds)].map((fornecedorId) => ({ fornecedorId, token: CriptoService.token(18) })) },
        },
      });
      return c.id;
    });
    return this.obterCotacao(tenantId, id);
  }

  /** Envia a cotação a cada fornecedor (WhatsApp ou email) com link para responder os preços. */
  async enviarCotacao(tenantId: string, id: string) {
    const c = await this.prisma.cotacaoCompra.findFirst({ where: { id, tenantId }, include: { itens: true, fornecedores: true } });
    if (!c) throw new NotFoundException('Cotação não encontrada');
    if (c.status === 'FINALIZADA' || c.status === 'CANCELADA') throw new UnprocessableEntityException(`Cotação ${c.status}`);
    const produtos = await this.prisma.produto.findMany({ where: { id: { in: c.itens.map((i) => i.produtoId) } } });
    const itensTexto = c.itens.map((i) => `- ${Number(i.quantidade)} ${produtos.find((p) => p.id === i.produtoId)?.unidade ?? 'UN'} ${produtos.find((p) => p.id === i.produtoId)?.nome}`).join('\n');
    const resultado = [];
    for (const cf of c.fornecedores) {
      const f = await this.prisma.fornecedor.findUniqueOrThrow({ where: { id: cf.fornecedorId } });
      const destino = f.telefone ? { canal: 'WHATSAPP' as const, destino: f.telefone } : f.email ? { canal: 'EMAIL' as const, destino: f.email } : null;
      if (!destino) {
        resultado.push({ fornecedor: f.nome, enviado: false, motivo: 'sem telefone ou email' });
        continue;
      }
      const link = `${this.config.get('PUBLIC_URL') ?? 'http://localhost:3000'}/api/v1/public/cotacoes/${cf.token}`;
      const n = await this.notificacoes.enviarAgora({ tenantId, ...destino, chaveModelo: 'cotacao_fornecedor', variaveis: { fornecedor: f.contato || f.nome, numero: c.numero, itens: itensTexto, link }, referencia: `cotacao:${c.id}:${f.id}` });
      if (n.status === 'ENVIADA') await this.prisma.cotacaoFornecedor.update({ where: { id: cf.id }, data: { enviadaEm: new Date() } });
      resultado.push({ fornecedor: f.nome, enviado: n.status === 'ENVIADA', canal: destino.canal, erro: n.erro ?? undefined });
    }
    await this.prisma.cotacaoCompra.update({ where: { id }, data: { status: 'ENVIADA' } });
    return resultado;
  }

  async registrarResposta(tenantId: string, id: string, dto: { fornecedorId: string; itens: { itemId: string; precoUnitario: number }[]; prazoEntregaDias?: number }) {
    const cf = await this.prisma.cotacaoFornecedor.findFirst({ where: { cotacaoId: id, fornecedorId: dto.fornecedorId, cotacao: { tenantId } } });
    if (!cf) throw new NotFoundException('Fornecedor não participa desta cotação');
    return this.salvarResposta(cf.id, dto.itens, dto.prazoEntregaDias);
  }

  private async salvarResposta(cotacaoFornecedorId: string, itens: { itemId: string; precoUnitario: number }[], prazoEntregaDias?: number) {
    const cf = await this.prisma.cotacaoFornecedor.findUniqueOrThrow({ where: { id: cotacaoFornecedorId }, include: { cotacao: { include: { itens: true } } } });
    if (cf.cotacao.status === 'FINALIZADA' || cf.cotacao.status === 'CANCELADA') throw new UnprocessableEntityException('Cotação encerrada');
    let total = 0;
    for (const r of itens) {
      const item = cf.cotacao.itens.find((i) => i.id === r.itemId);
      if (!item) throw new BadRequestException(`Item ${r.itemId} não pertence à cotação`);
      total += Math.round(Number(item.quantidade) * r.precoUnitario);
    }
    return this.prisma.cotacaoFornecedor.update({
      where: { id: cf.id },
      data: { resposta: itens as Prisma.InputJsonValue, valorTotal: total, prazoEntregaDias, respondidaEm: new Date() },
      select: { id: true, fornecedorId: true, valorTotal: true, prazoEntregaDias: true, respondidaEm: true },
    });
  }

  /** Fecha a cotação com o fornecedor escolhido e gera o pedido de compra. */
  async escolherVencedora(tenantId: string, id: string, fornecedorId: string, usuarioId: string) {
    const c = await this.prisma.cotacaoCompra.findFirst({ where: { id, tenantId }, include: { itens: true, fornecedores: true } });
    if (!c) throw new NotFoundException('Cotação não encontrada');
    if (c.status === 'FINALIZADA') throw new UnprocessableEntityException('Cotação já finalizada');
    const cf = c.fornecedores.find((f) => f.fornecedorId === fornecedorId);
    if (!cf?.resposta) throw new UnprocessableEntityException('Fornecedor sem resposta registrada');
    const precos = cf.resposta as { itemId: string; precoUnitario: number }[];
    const itens: ItemPedido[] = c.itens
      .map((i) => ({ produtoId: i.produtoId, quantidade: Number(i.quantidade), precoUnitario: precos.find((p) => p.itemId === i.id)?.precoUnitario ?? -1 }))
      .filter((i) => i.precoUnitario >= 0);
    const pedido = await this.prisma.$transaction(async (tx) => {
      await tx.cotacaoFornecedor.update({ where: { id: cf.id }, data: { vencedora: true } });
      await tx.cotacaoCompra.update({ where: { id }, data: { status: 'FINALIZADA' } });
      const numero = await this.sequencia.proximo(tx, tenantId, 'pedido-compra');
      return tx.pedidoCompra.create({ data: { tenantId, numero, fornecedorId, cotacaoId: id, itens: itens as Prisma.InputJsonValue, valorTotal: itens.reduce((s, i) => s + Math.round(i.quantidade * i.precoUnitario), 0) } });
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'VENCEDORA', entidade: 'CotacaoCompra', entidadeId: id, dados: { fornecedorId, pedidoId: pedido.id } });
    return pedido;
  }

  // Acesso público do fornecedor
  async cotacaoPublica(token: string) {
    const cf = await this.prisma.cotacaoFornecedor.findUnique({ where: { token }, include: { cotacao: { include: { itens: true } } } });
    if (!cf) throw new NotFoundException('Cotação não encontrada');
    const [tenant, produtos] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: cf.cotacao.tenantId }, select: { nome: true, nomeFantasia: true } }),
      this.prisma.produto.findMany({ where: { id: { in: cf.cotacao.itens.map((i) => i.produtoId) } }, select: { id: true, nome: true, unidade: true, ean: true } }),
    ]);
    return {
      empresa: tenant.nomeFantasia || tenant.nome,
      numero: cf.cotacao.numero,
      status: cf.cotacao.status,
      prazoResposta: cf.cotacao.prazoResposta,
      observacoes: cf.cotacao.observacoes,
      itens: cf.cotacao.itens.map((i) => ({ itemId: i.id, quantidade: Number(i.quantidade), produto: produtos.find((p) => p.id === i.produtoId) })),
      resposta: cf.resposta,
      respondidaEm: cf.respondidaEm,
    };
  }

  async responderPublico(token: string, itens: { itemId: string; precoUnitario: number }[], prazoEntregaDias?: number) {
    const cf = await this.prisma.cotacaoFornecedor.findUnique({ where: { token } });
    if (!cf) throw new NotFoundException('Cotação não encontrada');
    await this.salvarResposta(cf.id, itens, prazoEntregaDias);
    return this.cotacaoPublica(token);
  }

  // ---------------- Pedidos ----------------

  listarPedidos(tenantId: string, q: PaginacaoDto & { status?: string; fornecedorId?: string }) {
    const where: Prisma.PedidoCompraWhereInput = { tenantId, ...(q.status ? { status: q.status as never } : {}), ...(q.fornecedorId ? { fornecedorId: q.fornecedorId } : {}) };
    return paginar(q, (p) => this.prisma.pedidoCompra.findMany({ where, orderBy: { createdAt: 'desc' }, ...p }), () => this.prisma.pedidoCompra.count({ where }));
  }

  async obterPedido(tenantId: string, id: string) {
    const p = await this.prisma.pedidoCompra.findFirst({ where: { id, tenantId } });
    if (!p) throw new NotFoundException('Pedido não encontrado');
    return p;
  }

  async criarPedido(tenantId: string, dto: { fornecedorId: string; itens: ItemPedido[] }) {
    if (!(await this.prisma.fornecedor.count({ where: { id: dto.fornecedorId, tenantId } }))) throw new BadRequestException('Fornecedor inexistente');
    if ((await this.prisma.produto.count({ where: { tenantId, id: { in: dto.itens.map((i) => i.produtoId) } } })) !== new Set(dto.itens.map((i) => i.produtoId)).size) {
      throw new BadRequestException('Produto inexistente na lista');
    }
    return this.prisma.$transaction(async (tx) => {
      const numero = await this.sequencia.proximo(tx, tenantId, 'pedido-compra');
      return tx.pedidoCompra.create({
        data: { tenantId, numero, fornecedorId: dto.fornecedorId, itens: dto.itens as unknown as Prisma.InputJsonValue, valorTotal: dto.itens.reduce((s, i) => s + Math.round(i.quantidade * i.precoUnitario), 0) },
      });
    });
  }

  /** Recebe a mercadoria: entrada no estoque (atualiza custo médio) e contas a pagar. */
  async receberPedido(tenantId: string, id: string, dto: { depositoId?: string; vencimento?: string; parcelas?: number; intervaloDias?: number }, usuarioId: string) {
    const p = await this.obterPedido(tenantId, id);
    if (p.status !== 'ABERTO') throw new UnprocessableEntityException(`Pedido ${p.status}`);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    await this.prisma.$transaction(async (tx) => {
      const ok = await tx.pedidoCompra.updateMany({ where: { id, status: 'ABERTO' }, data: { status: 'RECEBIDO', recebidoEm: new Date() } });
      if (!ok.count) throw new ConflictException('Pedido já recebido');
      for (const i of p.itens as ItemPedido[]) {
        await this.estoque.movimentar(tx, { tenantId, produtoId: i.produtoId, depositoId: dto.depositoId, quantidade: i.quantidade, custoUnitario: i.precoUnitario, tipo: 'ENTRADA', origem: 'COMPRA', origemId: id, usuarioId });
      }
      if (p.valorTotal > 0) {
        await this.financeiro.criarParcelas(tx, {
          tenantId, tipo: 'PAGAR', descricao: `Pedido de compra nº ${p.numero}`, valor: p.valorTotal, parcelas: dto.parcelas, intervaloDias: dto.intervaloDias,
          primeiroVencimento: dataPura(dto.vencimento ?? diaLocal(somarDias(new Date(), 30), tenant.fusoHorario)), fornecedorId: p.fornecedorId, origem: 'COMPRA', origemId: id, categoriaNome: 'Compras',
        });
      }
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'RECEBER', entidade: 'PedidoCompra', entidadeId: id });
    return this.obterPedido(tenantId, id);
  }

  async cancelarPedido(tenantId: string, id: string, usuarioId: string) {
    const p = await this.obterPedido(tenantId, id);
    if (p.status !== 'ABERTO') throw new UnprocessableEntityException('Só pedidos abertos podem ser cancelados');
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CANCELAR', entidade: 'PedidoCompra', entidadeId: id });
    return this.prisma.pedidoCompra.update({ where: { id }, data: { status: 'CANCELADO' } });
  }

  /**
   * Importa o XML da NF-e do fornecedor: cadastra o fornecedor se preciso, casa os produtos
   * por EAN ou SKU (cria os que faltam), dá entrada no estoque e lança as duplicatas a pagar.
   */
  async importarXml(tenantId: string, dto: { xml: string; depositoId?: string; criarProdutos?: boolean }, usuarioId: string) {
    let nfe;
    try {
      nfe = lerNfe(dto.xml);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    if (nfe.chave && (await this.prisma.pedidoCompra.findUnique({ where: { tenantId_chaveNfe: { tenantId, chaveNfe: nfe.chave } } }))) {
      throw new ConflictException('Esta NF-e já foi importada');
    }
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const criados: { id: string; nome: string }[] = [];
    const naoEncontrados: string[] = [];

    const pedido = await this.prisma.$transaction(async (tx) => {
      let fornecedor = await tx.fornecedor.findFirst({ where: { tenantId, cpfCnpj: nfe.emitente.cnpj } });
      fornecedor ??= await tx.fornecedor.create({ data: { tenantId, nome: nfe.emitente.nomeFantasia || nfe.emitente.nome, cpfCnpj: nfe.emitente.cnpj } });

      const itens: ItemPedido[] = [];
      for (const it of nfe.itens) {
        let produto =
          (it.ean && (await tx.produto.findFirst({ where: { tenantId, ean: it.ean, deletedAt: null } }))) ||
          (await tx.produto.findFirst({ where: { tenantId, sku: it.codigo, deletedAt: null } }));
        if (!produto) {
          if (dto.criarProdutos === false) {
            naoEncontrados.push(`${it.codigo} - ${it.descricao}`);
            continue;
          }
          const skuLivre = !(await tx.produto.count({ where: { tenantId, sku: it.codigo } }));
          produto = await tx.produto.create({
            data: { tenantId, nome: it.descricao, sku: skuLivre ? it.codigo : null, ean: it.ean, unidade: it.unidade, ncm: it.ncm, precoVenda: it.valorUnitario, custo: it.valorUnitario, custoMedio: 0 },
          });
          criados.push({ id: produto.id, nome: produto.nome });
        }
        const custo = it.quantidade ? Math.round(it.valorTotal / it.quantidade) : it.valorUnitario;
        await this.estoque.movimentar(tx, { tenantId, produtoId: produto.id, depositoId: dto.depositoId, quantidade: it.quantidade, custoUnitario: custo, tipo: 'ENTRADA', origem: 'COMPRA', observacao: `NF-e ${nfe.numero}`, usuarioId });
        itens.push({ produtoId: produto.id, quantidade: it.quantidade, precoUnitario: custo });
      }
      const numero = await this.sequencia.proximo(tx, tenantId, 'pedido-compra');
      const pedido = await tx.pedidoCompra.create({
        data: { tenantId, numero, fornecedorId: fornecedor.id, status: 'RECEBIDO', recebidoEm: new Date(), itens: itens as unknown as Prisma.InputJsonValue, valorTotal: nfe.valorTotal, chaveNfe: nfe.chave },
      });
      await tx.movimentoEstoque.updateMany({ where: { tenantId, origem: 'COMPRA', origemId: null, observacao: `NF-e ${nfe.numero}` }, data: { origemId: pedido.id } });

      const duplicatas = nfe.duplicatas.length ? nfe.duplicatas : [{ numero: '1', vencimento: diaLocal(somarDias(new Date(), 30), tenant.fusoHorario), valor: nfe.valorTotal }];
      for (const d of duplicatas) {
        await this.financeiro.criarParcelas(tx, {
          tenantId, tipo: 'PAGAR', descricao: `NF-e ${nfe.numero} ${fornecedor.nome} dup. ${d.numero}`, valor: d.valor, primeiroVencimento: dataPura(d.vencimento),
          fornecedorId: fornecedor.id, origem: 'COMPRA', origemId: pedido.id, categoriaNome: 'Compras', formaPagamento: 'BOLETO',
        });
      }
      return pedido;
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'IMPORTAR_XML', entidade: 'PedidoCompra', entidadeId: pedido.id, dados: { chave: nfe.chave } });
    return { pedido, produtosCriados: criados, naoEncontrados, aviso: criados.length ? 'Revise o preço de venda dos produtos criados (foi usado o custo)' : undefined };
  }
}
