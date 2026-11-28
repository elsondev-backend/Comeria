import { IsEmail, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';
import { Aparar, SoDigitos } from '../../common/dto';
import { IsCpfCnpj } from '../../common/documentos';

export class RegistrarDto {
  /** Razão social ou nome da empresa */
  @IsString() @IsNotEmpty() @Aparar()
  empresa: string;

  @SoDigitos() @IsCpfCnpj()
  cpfCnpj: string;

  @IsString() @IsNotEmpty() @Aparar()
  nome: string;

  @IsEmail()
  email: string;

  @IsString() @MinLength(8)
  senha: string;

  @IsOptional() @SoDigitos() @IsString()
  telefone?: string;
}

export class LoginDto {
  @IsEmail()
  email: string;

  @IsString() @IsNotEmpty()
  senha: string;
}

export class RefreshDto {
  @IsString() @IsNotEmpty()
  refreshToken: string;
}
