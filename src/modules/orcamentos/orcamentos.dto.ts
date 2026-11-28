import { Canal, StatusOrcamento } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Min, ValidateNested } from 'class-validator';
import { DIA_REGEX } from '../../common/dto';
import { ItemDto } from '../../common/itens';
import { PaginacaoDto } from '../../common/paginacao';

export class CriarOrcamentoDto {
  @IsUUID() clienteId: string;
  @IsOptional() @IsUUID() funcionarioId?: string;
  /** YYYY-MM-DD (padrão: hoje + validade configurada) */
  @IsOptional() @Matches(DIA_REGEX) validoAte?: string;
  @IsOptional() @IsInt() @Min(0) desconto?: number;
  @IsOptional() @IsString() observacoes?: string;
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemDto) itens: ItemDto[];
}

export class AtualizarOrcamentoDto {
  @IsOptional() @IsUUID() funcionarioId?: string;
  @IsOptional() @Matches(DIA_REGEX) validoAte?: string;
  @IsOptional() @IsInt() @Min(0) desconto?: number;
  @IsOptional() @IsString() observacoes?: string;
  @IsOptional() @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemDto) itens?: ItemDto[];
}

export class EnviarOrcamentoDto {
  /** Padrão: WhatsApp se o cliente tiver telefone, senão email */
  @IsOptional() @IsEnum(Canal) canal?: Canal;
}

export class ConverterOrcamentoDto {
  /** VENDA: gera venda aberta. ORDEM_SERVICO: gera OS. AUTOMATICO: serviços viram OS e só produtos viram venda. */
  @IsIn(['VENDA', 'ORDEM_SERVICO', 'AUTOMATICO']) destino: 'VENDA' | 'ORDEM_SERVICO' | 'AUTOMATICO';
}

export class FiltroOrcamentoDto extends PaginacaoDto {
  @IsOptional() @IsEnum(StatusOrcamento) status?: StatusOrcamento;
  @IsOptional() @IsUUID() clienteId?: string;
}

export class RespostaPublicaDto {
  @IsOptional() @IsString() comentario?: string;
}
