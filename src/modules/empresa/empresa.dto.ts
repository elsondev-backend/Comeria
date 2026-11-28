import { RegimeTributario } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEmail, IsEnum, IsObject, IsOptional, IsString, ValidateNested } from 'class-validator';
import { EnderecoDto, SoDigitos } from '../../common/dto';

export class AtualizarEmpresaDto {
  @IsOptional() @IsString() nome?: string;
  @IsOptional() @IsString() nomeFantasia?: string;
  @IsOptional() @IsString() inscricaoEstadual?: string;
  @IsOptional() @IsString() inscricaoMunicipal?: string;
  @IsOptional() @IsEnum(RegimeTributario) regimeTributario?: RegimeTributario;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @SoDigitos() @IsString() telefone?: string;
  @IsOptional() @IsString() fusoHorario?: string;
  @IsOptional() @ValidateNested() @Type(() => EnderecoDto) endereco?: EnderecoDto;
  /** Chave Pix (CPF, CNPJ, email, telefone +55... ou aleatória) */
  @IsOptional() @IsString() chavePix?: string;
  /** Cidade do recebedor no BR Code do Pix */
  @IsOptional() @IsString() cidadePix?: string;
}

/** Atualização parcial da configuração (ver ConfigEmpresa). */
export class AtualizarConfigDto {
  @IsObject() config: Record<string, unknown>;
}

/** Segredos da empresa, guardados criptografados (nunca retornados pela API). */
export class SegredosDto {
  /** Certificado A1 (.pfx) em base64 */
  @IsOptional() @IsString() certificadoA1Base64?: string;
  @IsOptional() @IsString() certificadoSenha?: string;
  /** Tokens de provedores específicos desta empresa */
  @IsOptional() @IsObject() tokens?: Record<string, string>;
}
