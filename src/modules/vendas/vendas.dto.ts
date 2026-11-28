import { StatusVenda } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Matches, Max, Min, ValidateNested } from 'class-validator';
import { DIA_REGEX } from '../../common/dto';
import { ItemDto } from '../../common/itens';
import { PaginacaoDto } from '../../common/paginacao';
import { FORMAS_PAGAMENTO, FormaPagamento } from '../financeiro/financeiro.dto';

export class CriarVendaDto {
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @IsUUID() funcionarioId?: string;
  /** Depósito de onde sai o estoque (padrão: depósito principal) */
  @IsOptional() @IsUUID() depositoId?: string;
  /** Desconto geral em centavos */
  @IsOptional() @IsInt() @Min(0) desconto?: number;
  @IsOptional() @IsString() observacoes?: string;
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemDto) itens: ItemDto[];
}

export class AtualizarVendaDto {
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @IsUUID() funcionarioId?: string;
  @IsOptional() @IsUUID() depositoId?: string;
  @IsOptional() @IsInt() @Min(0) desconto?: number;
  @IsOptional() @IsString() observacoes?: string;
  @IsOptional() @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemDto) itens?: ItemDto[];
}

export class CondicaoPagamentoDto {
  @IsIn(FORMAS_PAGAMENTO) forma: FormaPagamento;
  /** Valor em centavos (padrão: total da venda) */
  @IsOptional() @IsInt() @IsPositive() valor?: number;
  @IsOptional() @IsInt() @Min(1) @Max(48) parcelas?: number;
  /** YYYY-MM-DD (padrão: hoje) */
  @IsOptional() @Matches(DIA_REGEX) primeiroVencimento?: string;
  @IsOptional() @IsInt() @Min(1) intervaloDias?: number;
  /** Recebido no ato (dinheiro, maquininha). Pix e link de cartão: deixe false e gere a cobrança. */
  @IsOptional() @IsBoolean() pago?: boolean;
}

export class FinalizarVendaDto {
  /** Uma ou mais formas de pagamento; a soma deve ser o total. Vazio = conta a receber à vista em aberto. */
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => CondicaoPagamentoDto) pagamentos?: CondicaoPagamentoDto[];
}

export class ItemDevolucaoDto {
  @IsUUID() itemId: string;
  @IsNumber() @IsPositive() quantidade: number;
}

export class DevolucaoDto {
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemDevolucaoDto) itens: ItemDevolucaoDto[];
  @IsOptional() @IsString() motivo?: string;
  /** Gera conta a pagar de reembolso ao cliente */
  @IsOptional() @IsBoolean() reembolsar?: boolean;
}

export class FiltroVendaDto extends PaginacaoDto {
  @IsOptional() @IsEnum(StatusVenda) status?: StatusVenda;
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @Matches(DIA_REGEX) de?: string;
  @IsOptional() @Matches(DIA_REGEX) ate?: string;
}
