import { PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches, ValidateNested } from 'class-validator';
import { Aparar, DIA_REGEX, EnderecoDto, SoDigitos } from '../../common/dto';
import { IsCpfCnpj } from '../../common/documentos';

/** Normaliza telefone brasileiro para E.164 sem "+": 11 dígitos viram 55 + DDD + número. */
export function normalizarTelefone(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const d = v.replace(/\D/g, '');
  if (!d) return undefined;
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
}

export const Telefone = () => Transform(({ value }) => normalizarTelefone(value));

export class CriarClienteDto {
  @IsString() @IsNotEmpty() @Aparar() nome: string;
  @IsOptional() @SoDigitos() @IsCpfCnpj() cpfCnpj?: string;
  @IsOptional() @IsEmail() email?: string;
  /** Celular com DDD; vira 55DDDNUMERO */
  @IsOptional() @Telefone() @Matches(/^\d{12,15}$/, { message: 'Telefone inválido' }) telefone?: string;
  /** YYYY-MM-DD */
  @IsOptional() @Matches(DIA_REGEX) dataNascimento?: string;
  @IsOptional() @ValidateNested() @Type(() => EnderecoDto) endereco?: EnderecoDto;
  @IsOptional() @IsString() observacoes?: string;
}

export class AtualizarClienteDto extends PartialType(CriarClienteDto) {}

export class ConsentimentosDto {
  /** Aceita receber mensagens de atendimento por WhatsApp */
  @IsOptional() @IsBoolean() whatsapp?: boolean;
  /** Aceita receber emails de atendimento */
  @IsOptional() @IsBoolean() email?: boolean;
  /** Aceita receber ofertas e campanhas */
  @IsOptional() @IsBoolean() marketing?: boolean;
  /** Participa do programa de fidelidade */
  @IsOptional() @IsBoolean() fidelidade?: boolean;
  /** De onde veio o consentimento (balcão, whatsapp, site) */
  @IsOptional() @IsString() origem?: string;
}
