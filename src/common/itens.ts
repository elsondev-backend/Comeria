import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsInt, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Min, ValidateNested } from 'class-validator';
import { Tx } from '../prisma/prisma.service';

export class ItemDto {
  /** Produto (informe produtoId OU servicoId; sem nenhum dos dois, é um item avulso) */
  @IsOptional() @IsUUID() produtoId?: string;
  @IsOptional() @IsUUID() servicoId?: string;
  /** Obrigatória para item avulso; senão usa o nome do produto/serviço */
  @IsOptional() @IsString() descricao?: string;
  @IsNumber() @IsPositive() quantidade: number;
  /** Em centavos; padrão = preço do cadastro */
  @IsOptional() @IsInt() @Min(0) precoUnitario?: number;
  /** Desconto do item em centavos */
  @IsOptional() @IsInt() @Min(0) desconto?: number;
  /** Quem executa/vende o item (comissão) */
  @IsOptional() @IsUUID() funcionarioId?: string;
}

export class ItensDto {
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemDto)
  itens: ItemDto[];
}

export interface ItensMontados {
  itens: Omit<Prisma.ItemDocumentoCreateManyInput, 'orcamentoId' | 'ordemServicoId' | 'vendaId'>[];
  subtotal: number;
}

export function totalItem(quantidade: number | Prisma.Decimal, precoUnitario: number, desconto = 0): number {
  return Math.round(new Prisma.Decimal(quantidade).times(precoUnitario).toNumber()) - desconto;
}

/** Monta os itens de orçamento/OS/venda: valida referências, aplica preço do cadastro e calcula totais. */
@Injectable()
export class ItensService {
  async montar(tx: Tx, tenantId: string, itens: ItemDto[]): Promise<ItensMontados> {
    const produtoIds = itens.map((i) => i.produtoId).filter(Boolean) as string[];
    const servicoIds = itens.map((i) => i.servicoId).filter(Boolean) as string[];
    const funcionarioIds = itens.map((i) => i.funcionarioId).filter(Boolean) as string[];
    const [produtos, servicos, funcionarios] = await Promise.all([
      tx.produto.findMany({ where: { tenantId, id: { in: produtoIds }, deletedAt: null } }),
      tx.servico.findMany({ where: { tenantId, id: { in: servicoIds }, deletedAt: null } }),
      tx.funcionario.findMany({ where: { tenantId, id: { in: funcionarioIds } }, select: { id: true } }),
    ]);
    const pMap = new Map(produtos.map((p) => [p.id, p]));
    const sMap = new Map(servicos.map((s) => [s.id, s]));
    const fSet = new Set(funcionarios.map((f) => f.id));

    const montados = itens.map((i, ordem) => {
      if (i.produtoId && i.servicoId) throw new BadRequestException(`Item ${ordem + 1}: informe produto ou serviço, não ambos`);
      if (i.funcionarioId && !fSet.has(i.funcionarioId)) throw new BadRequestException(`Item ${ordem + 1}: funcionário inexistente`);
      let descricao = i.descricao;
      let preco = i.precoUnitario;
      if (i.produtoId) {
        const p = pMap.get(i.produtoId);
        if (!p) throw new BadRequestException(`Item ${ordem + 1}: produto inexistente`);
        descricao ??= p.nome;
        preco ??= p.precoVenda;
      } else if (i.servicoId) {
        const s = sMap.get(i.servicoId);
        if (!s) throw new BadRequestException(`Item ${ordem + 1}: serviço inexistente`);
        descricao ??= s.nome;
        preco ??= s.preco;
      } else if (!descricao || preco === undefined) {
        throw new BadRequestException(`Item ${ordem + 1}: item avulso precisa de descrição e preço`);
      }
      const desconto = i.desconto ?? 0;
      const total = totalItem(i.quantidade, preco!, desconto);
      if (total < 0) throw new BadRequestException(`Item ${ordem + 1}: desconto maior que o valor`);
      return {
        tenantId,
        produtoId: i.produtoId ?? null,
        servicoId: i.servicoId ?? null,
        descricao: descricao!,
        quantidade: new Prisma.Decimal(i.quantidade),
        precoUnitario: preco!,
        desconto,
        total,
        funcionarioId: i.funcionarioId ?? null,
        ordem,
      };
    });
    return { itens: montados, subtotal: montados.reduce((s, i) => s + i.total, 0) };
  }

  /** Copia itens já gravados de um documento para outro. */
  copiar(itens: Prisma.ItemDocumentoGetPayload<object>[]) {
    return itens.map(({ id: _id, orcamentoId: _o, ordemServicoId: _s, vendaId: _v, ...resto }) => resto);
  }
}

export function totalComDesconto(subtotal: number, desconto = 0): number {
  if (desconto > subtotal) throw new BadRequestException('Desconto maior que o subtotal');
  return subtotal - desconto;
}
