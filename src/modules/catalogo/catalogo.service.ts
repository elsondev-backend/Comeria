import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CriptoService } from '../../common/cripto.service';
import { paginar } from '../../common/paginacao';
import { StorageService } from '../../common/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AtualizarProdutoDto, AtualizarServicoDto, CriarCategoriaDto, CriarProdutoDto, CriarServicoDto, FiltroCatalogoDto,
} from './catalogo.dto';

/** "19,90" ou "19.90" → 1990 */
export function reaisParaCentavos(v: string): number {
  const limpo = v.trim().replace(/[R$\s]/g, '');
  const normal = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  const n = Number(normal);
  if (Number.isNaN(n)) throw new Error(`Valor inválido: ${v}`);
  return Math.round(n * 100);
}

export function lerCsv(csv: string): Record<string, string>[] {
  const linhas = csv.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (linhas.length < 2) return [];
  const sep = linhas[0].includes(';') ? ';' : ',';
  const cab = linhas[0].split(sep).map((c) => c.trim());
  return linhas.slice(1).map((l) => {
    const cols = l.split(sep);
    return Object.fromEntries(cab.map((c, i) => [c, (cols[i] ?? '').trim()]));
  });
}

@Injectable()
export class CatalogoService {
  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService) {}

  // Categorias
  listarCategorias(tenantId: string) {
    return this.prisma.categoria.findMany({ where: { tenantId }, orderBy: { nome: 'asc' } });
  }

  criarCategoria(tenantId: string, dto: CriarCategoriaDto) {
    return this.prisma.categoria.create({ data: { ...dto, tenantId } });
  }

  async removerCategoria(tenantId: string, id: string) {
    await this.prisma.categoria.deleteMany({ where: { id, tenantId } });
  }

  // Produtos
  listarProdutos(tenantId: string, q: FiltroCatalogoDto) {
    const where: Prisma.ProdutoWhereInput = { tenantId, deletedAt: null };
    if (q.categoriaId) where.categoriaId = q.categoriaId;
    if (q.ativo) where.ativo = q.ativo === 'true';
    if (q.busca) where.OR = [{ nome: { contains: q.busca, mode: 'insensitive' } }, { sku: q.busca }, { ean: q.busca }];
    return paginar(
      q,
      (p) => this.prisma.produto.findMany({ where, orderBy: { nome: 'asc' }, include: { saldos: { select: { depositoId: true, quantidade: true } } }, ...p }),
      () => this.prisma.produto.count({ where }),
    );
  }

  async obterProduto(tenantId: string, id: string) {
    const p = await this.prisma.produto.findFirst({ where: { id, tenantId, deletedAt: null }, include: { categoria: true, saldos: true } });
    if (!p) throw new NotFoundException('Produto não encontrado');
    return p;
  }

  async criarProduto(tenantId: string, dto: CriarProdutoDto) {
    await this.validarCategoria(tenantId, dto.categoriaId);
    return this.prisma.produto.create({ data: { ...dto, tenantId, custoMedio: dto.custo ?? 0 } });
  }

  async atualizarProduto(tenantId: string, id: string, dto: AtualizarProdutoDto) {
    await this.obterProduto(tenantId, id);
    await this.validarCategoria(tenantId, dto.categoriaId);
    return this.prisma.produto.update({ where: { id }, data: dto });
  }

  async removerProduto(tenantId: string, id: string) {
    await this.obterProduto(tenantId, id);
    await this.prisma.produto.update({ where: { id }, data: { deletedAt: new Date(), ativo: false, sku: null } });
  }

  async adicionarImagem(tenantId: string, id: string, arquivo: { buffer: Buffer; mimetype: string; originalname: string }) {
    const p = await this.obterProduto(tenantId, id);
    if (!/^image\/(png|jpe?g|webp)$/.test(arquivo.mimetype)) throw new BadRequestException('Envie PNG, JPG ou WEBP');
    const ext = arquivo.mimetype.split('/')[1].replace('jpeg', 'jpg');
    const chave = await this.storage.salvar(`${tenantId}/produtos/${id}/${CriptoService.token(8)}.${ext}`, arquivo.buffer);
    return this.prisma.produto.update({ where: { id }, data: { imagens: [...p.imagens, chave] } });
  }

  /** Importa ou atualiza (por SKU) produtos a partir de um CSV. */
  async importarProdutos(tenantId: string, csv: string) {
    const linhas = lerCsv(csv);
    const resultado = { criados: 0, atualizados: 0, erros: [] as { linha: number; erro: string }[] };
    for (const [i, l] of linhas.entries()) {
      try {
        if (!l.nome) throw new Error('nome é obrigatório');
        if (!l.precoVenda) throw new Error('precoVenda é obrigatório');
        const dados = {
          nome: l.nome,
          ean: l.ean || undefined,
          unidade: l.unidade || undefined,
          precoVenda: reaisParaCentavos(l.precoVenda),
          custo: l.custo ? reaisParaCentavos(l.custo) : undefined,
          estoqueMinimo: l.estoqueMinimo ? Number(l.estoqueMinimo.replace(',', '.')) : undefined,
          ncm: l.ncm || undefined,
          cfop: l.cfop || undefined,
        };
        const existente = l.sku ? await this.prisma.produto.findFirst({ where: { tenantId, sku: l.sku } }) : null;
        if (existente) {
          await this.prisma.produto.update({ where: { id: existente.id }, data: dados });
          resultado.atualizados++;
        } else {
          await this.prisma.produto.create({ data: { ...dados, sku: l.sku || undefined, tenantId, custoMedio: dados.custo ?? 0 } });
          resultado.criados++;
        }
      } catch (e) {
        resultado.erros.push({ linha: i + 2, erro: (e as Error).message });
      }
    }
    return resultado;
  }

  // Serviços
  listarServicos(tenantId: string, q: FiltroCatalogoDto) {
    const where: Prisma.ServicoWhereInput = { tenantId, deletedAt: null };
    if (q.categoriaId) where.categoriaId = q.categoriaId;
    if (q.ativo) where.ativo = q.ativo === 'true';
    if (q.busca) where.nome = { contains: q.busca, mode: 'insensitive' };
    return paginar(q, (p) => this.prisma.servico.findMany({ where, orderBy: { nome: 'asc' }, ...p }), () => this.prisma.servico.count({ where }));
  }

  async obterServico(tenantId: string, id: string) {
    const s = await this.prisma.servico.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: { categoria: true, funcionarios: { include: { funcionario: { select: { id: true, nome: true } } } } },
    });
    if (!s) throw new NotFoundException('Serviço não encontrado');
    return s;
  }

  async criarServico(tenantId: string, dto: CriarServicoDto) {
    await this.validarCategoria(tenantId, dto.categoriaId);
    return this.prisma.servico.create({ data: { ...dto, tenantId } });
  }

  async atualizarServico(tenantId: string, id: string, dto: AtualizarServicoDto) {
    await this.obterServico(tenantId, id);
    await this.validarCategoria(tenantId, dto.categoriaId);
    return this.prisma.servico.update({ where: { id }, data: dto });
  }

  async removerServico(tenantId: string, id: string) {
    await this.obterServico(tenantId, id);
    await this.prisma.servico.update({ where: { id }, data: { deletedAt: new Date(), ativo: false } });
  }

  private async validarCategoria(tenantId: string, categoriaId?: string) {
    if (categoriaId && !(await this.prisma.categoria.count({ where: { id: categoriaId, tenantId } }))) {
      throw new BadRequestException('Categoria inexistente');
    }
  }
}
