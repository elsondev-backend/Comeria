import { PartialType } from '@nestjs/swagger';
import { TipoCategoria } from '@prisma/client';
import { IsBoolean, IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { Aparar } from '../../common/dto';
import { PaginacaoDto } from '../../common/paginacao';

export class CriarCategoriaDto {
  @IsString() @IsNotEmpty() @Aparar() nome: string;
  @IsEnum(TipoCategoria) tipo: TipoCategoria;
}

export class CriarProdutoDto {
  @IsString() @IsNotEmpty() @Aparar() nome: string;
  @IsOptional() @IsString() descricao?: string;
  @IsOptional() @IsString() sku?: string;
  @IsOptional() @IsString() ean?: string;
  /** UN, KG, L, M, CX... */
  @IsOptional() @IsString() unidade?: string;
  @IsOptional() @IsUUID() categoriaId?: string;
  /** Preço de venda em centavos */
  @IsInt() @Min(0) precoVenda: number;
  /** Custo de compra em centavos */
  @IsOptional() @IsInt() @Min(0) custo?: number;
  @IsOptional() @IsNumber() @Min(0) estoqueMinimo?: number;
  @IsOptional() @IsBoolean() controlaEstoque?: boolean;
  /** NCM com 8 dígitos (obrigatório para NF-e/NFC-e) */
  @IsOptional() @Matches(/^\d{8}$/, { message: 'NCM deve ter 8 dígitos' }) ncm?: string;
  @IsOptional() @Matches(/^\d{4}$/, { message: 'CFOP deve ter 4 dígitos' }) cfop?: string;
  @IsOptional() @Matches(/^\d{7}$/, { message: 'CEST deve ter 7 dígitos' }) cest?: string;
  /** Origem da mercadoria (0 = nacional) */
  @IsOptional() @IsInt() @Min(0) @Max(8) origem?: number;
  @IsOptional() @IsBoolean() ativo?: boolean;
  /** Incluir no catálogo público e nas redes sociais */
  @IsOptional() @IsBoolean() publicarCatalogo?: boolean;
}

export class AtualizarProdutoDto extends PartialType(CriarProdutoDto) {}

export class CriarServicoDto {
  @IsString() @IsNotEmpty() @Aparar() nome: string;
  @IsOptional() @IsString() descricao?: string;
  @IsOptional() @IsUUID() categoriaId?: string;
  /** Preço em centavos */
  @IsInt() @Min(0) preco: number;
  @IsOptional() @IsInt() @Min(5) @Max(1440) duracaoMinutos?: number;
  /** Dias até convidar o cliente a voltar (ex.: 30 para corte de cabelo) */
  @IsOptional() @IsInt() @Min(1) cicloRetornoDias?: number;
  /** Item da lista de serviços da LC 116 (ex.: 06.01) */
  @IsOptional() @IsString() codigoServico?: string;
  /** Alíquota de ISS em % */
  @IsOptional() @IsNumber() @Min(0) @Max(10) aliquotaIss?: number;
  @IsOptional() @IsBoolean() ativo?: boolean;
  @IsOptional() @IsBoolean() publicarCatalogo?: boolean;
}

export class AtualizarServicoDto extends PartialType(CriarServicoDto) {}

export class FiltroCatalogoDto extends PaginacaoDto {
  @IsOptional() @IsUUID() categoriaId?: string;
  @IsOptional() ativo?: 'true' | 'false';
}

export class ImportarProdutosDto {
  /**
   * CSV com cabeçalho. Colunas aceitas: nome, sku, ean, unidade, precoVenda, custo, estoqueMinimo, ncm, cfop.
   * Separador ";" ou ",". Preços em reais (ex.: 19,90).
   */
  @IsString() @IsNotEmpty() csv: string;
}
