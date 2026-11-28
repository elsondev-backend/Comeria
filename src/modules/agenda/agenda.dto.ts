import { StatusAgendamento } from '@prisma/client';
import { IsBoolean, IsDateString, IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { Aparar, DIA_REGEX } from '../../common/dto';
import { Telefone } from '../clientes/clientes.dto';

export class DisponibilidadeQueryDto {
  @IsUUID() servicoId: string;
  @IsOptional() @IsUUID() funcionarioId?: string;
  /** YYYY-MM-DD (horário local da empresa) */
  @Matches(DIA_REGEX) data: string;
}

export class CriarAgendamentoDto {
  @IsUUID() clienteId: string;
  @IsUUID() servicoId: string;
  /** Sem funcionário: escolhe o primeiro livre no horário */
  @IsOptional() @IsUUID() funcionarioId?: string;
  /** Início em ISO 8601 (ex.: 2026-12-01T09:00:00-03:00) */
  @IsDateString() inicio: string;
  @IsOptional() @IsString() observacoes?: string;
  /** BALCAO, WHATSAPP, LINK, API */
  @IsOptional() @IsString() origem?: string;
  /** Ignora a grade de horários do funcionário (encaixe) */
  @IsOptional() @IsBoolean() encaixe?: boolean;
}

export class RemarcarDto {
  @IsDateString() inicio: string;
  @IsOptional() @IsUUID() funcionarioId?: string;
  @IsOptional() @IsBoolean() encaixe?: boolean;
}

export class CancelarAgendamentoDto {
  @IsOptional() @IsString() motivo?: string;
  /** Avisar o cliente (padrão: sim) */
  @IsOptional() @IsBoolean() notificar?: boolean;
}

export class ConcluirAgendamentoDto {
  /** Cria uma venda aberta com o serviço para cobrança */
  @IsOptional() @IsBoolean() gerarVenda?: boolean;
}

export class FiltroAgendaDto {
  @IsOptional() @IsDateString() de?: string;
  @IsOptional() @IsDateString() ate?: string;
  @IsOptional() @IsUUID() funcionarioId?: string;
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @IsEnum(StatusAgendamento) status?: StatusAgendamento;
}

export class AutoAgendamentoDto {
  @IsString() @IsNotEmpty() @Aparar() nome: string;
  @Telefone() @Matches(/^\d{12,15}$/, { message: 'Telefone inválido' }) telefone: string;
  @IsUUID() servicoId: string;
  @IsOptional() @IsUUID() funcionarioId?: string;
  @IsDateString() inicio: string;
  @IsOptional() @IsString() observacoes?: string;
  /** Aceite para receber confirmação e lembretes por WhatsApp */
  @IsOptional() @IsBoolean() aceitaWhatsapp?: boolean;
}
