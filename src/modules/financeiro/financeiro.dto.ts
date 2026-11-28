import { StatusLancamento, TipoLancamento } from '@prisma/client';
import { IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { DIA_REGEX } from '../../common/dto';
import { PaginacaoDto } from '../../common/paginacao';

export const FORMAS_PAGAMENTO = ['PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'DINHEIRO', 'BOLETO', 'TRANSFERENCIA', 'OUTRO'] as const;
export type FormaPagamento = (typeof FORMAS_PAGAMENTO)[number];

export class FiltroLancamentoDto extends PaginacaoDto {
  @IsOptional() @IsEnum(StatusLancamento) status?: StatusLancamento;
  /** Vencimento a partir de (YYYY-MM-DD) */
  @IsOptional() @Matches(DIA_REGEX) de?: string;
  @IsOptional() @Matches(DIA_REGEX) ate?: string;
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @IsUUID() fornecedorId?: string;
  /** Somente vencidos e em aberto */
  @IsOptional() @IsIn(['true', 'false']) vencidos?: string;
}

export class CriarLancamentoDto {
  @IsString() @IsNotEmpty() descricao: string;
  /** Valor total em centavos (dividido entre as parcelas) */
  @IsInt() @Min(1) valor: number;
  /** Primeiro vencimento (YYYY-MM-DD) */
  @Matches(DIA_REGEX) vencimento: string;
  @IsOptional() @IsInt() @Min(1) @Max(48) parcelas?: number;
  @IsOptional() @IsInt() @Min(1) intervaloDias?: number;
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @IsUUID() fornecedorId?: string;
  @IsOptional() @IsUUID() categoriaFinanceiraId?: string;
  @IsOptional() @IsUUID() contaFinanceiraId?: string;
  @IsOptional() @IsIn(FORMAS_PAGAMENTO) formaPagamento?: FormaPagamento;
}

export class AtualizarLancamentoDto {
  @IsOptional() @IsString() descricao?: string;
  @IsOptional() @IsInt() @Min(1) valor?: number;
  @IsOptional() @Matches(DIA_REGEX) vencimento?: string;
  @IsOptional() @IsUUID() categoriaFinanceiraId?: string;
  @IsOptional() @IsUUID() contaFinanceiraId?: string;
}

export class BaixarDto {
  /** Valor pago em centavos (padrão: o saldo em aberto). Valor menor gera baixa parcial. */
  @IsOptional() @IsInt() @Min(1) valor?: number;
  @IsOptional() @Matches(DIA_REGEX) pagoEm?: string;
  @IsIn(FORMAS_PAGAMENTO) formaPagamento: FormaPagamento;
  @IsOptional() @IsUUID() contaFinanceiraId?: string;
}

export class PeriodoDto {
  @Matches(DIA_REGEX) de: string;
  @Matches(DIA_REGEX) ate: string;
}

export class ContaFinanceiraDto {
  @IsString() @IsNotEmpty() nome: string;
  /** CAIXA, BANCO, CARTEIRA_DIGITAL */
  @IsOptional() @IsString() tipo?: string;
  @IsOptional() @IsInt() saldoInicial?: number;
  @IsOptional() @IsBoolean() padrao?: boolean;
}

export class CategoriaFinanceiraDto {
  @IsString() @IsNotEmpty() nome: string;
  @IsEnum(TipoLancamento) tipo: TipoLancamento;
}

export class ConciliacaoDto {
  /** Conteúdo do arquivo OFX exportado do banco */
  @IsString() @IsNotEmpty() ofx: string;
  @IsOptional() @IsUUID() contaFinanceiraId?: string;
  /** Baixar automaticamente quando houver exatamente um lançamento compatível */
  @IsOptional() @IsBoolean() baixarAutomatico?: boolean;
}
