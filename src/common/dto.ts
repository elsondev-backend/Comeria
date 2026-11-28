import { Transform } from 'class-transformer';
import { IsObject, IsOptional, IsString, Length, Matches } from 'class-validator';

/** Remove tudo que não for dígito (CPF, CNPJ, telefone, CEP). */
export const SoDigitos = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '') || undefined : value));

export const Aparar = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class EnderecoDto {
  @IsOptional() @IsString() logradouro?: string;
  @IsOptional() @IsString() numero?: string;
  @IsOptional() @IsString() complemento?: string;
  @IsOptional() @IsString() bairro?: string;
  @IsOptional() @IsString() cidade?: string;
  @IsOptional() @IsString() @Length(2, 2) uf?: string;
  @IsOptional() @SoDigitos() @Matches(/^\d{8}$/, { message: 'CEP deve ter 8 dígitos' }) cep?: string;
  /** Código IBGE do município (necessário para nota fiscal) */
  @IsOptional() @IsString() codigoMunicipio?: string;
}

export const DIA_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const HORA_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export { IsObject };
