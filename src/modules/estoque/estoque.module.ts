import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsBoolean, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Min, ValidateNested } from 'class-validator';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { PaginacaoDto } from '../../common/paginacao';
import { EstoqueService } from './estoque.service';

class FiltroSaldoDto extends PaginacaoDto {
  @IsOptional() @IsUUID() depositoId?: string;
  @IsOptional() @IsUUID() produtoId?: string;
}

class FiltroMovimentoDto extends PaginacaoDto {
  @IsOptional() @IsUUID() produtoId?: string;
  /** VENDA, COMPRA, AJUSTE, TRANSFERENCIA, OS, DEVOLUCAO, ENTRADA_MANUAL */
  @IsOptional() @IsString() origem?: string;
}

class EntradaDto {
  @IsUUID() produtoId: string;
  @IsOptional() @IsUUID() depositoId?: string;
  @IsNumber() @IsPositive() quantidade: number;
  /** Custo unitário em centavos (atualiza o custo médio) */
  @IsOptional() @IsInt() @Min(0) custoUnitario?: number;
  @IsOptional() @IsString() observacao?: string;
}

class AjusteDto {
  @IsUUID() produtoId: string;
  @IsOptional() @IsUUID() depositoId?: string;
  /** Quantidade contada fisicamente (o sistema calcula a diferença) */
  @IsNumber() @Min(0) quantidadeContada: number;
  @IsString() @IsNotEmpty() motivo: string;
}

class TransferenciaDto {
  @IsUUID() produtoId: string;
  @IsUUID() origemId: string;
  @IsUUID() destinoId: string;
  @IsNumber() @IsPositive() quantidade: number;
}

class ItemInventarioDto {
  @IsUUID() produtoId: string;
  @IsNumber() @Min(0) quantidadeContada: number;
}

class InventarioDto {
  @IsOptional() @IsUUID() depositoId?: string;
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemInventarioDto) itens: ItemInventarioDto[];
}

class DepositoDto {
  @IsString() @IsNotEmpty() nome: string;
  @IsOptional() @IsBoolean() padrao?: boolean;
}

@ApiTags('Estoque')
@ApiBearerAuth()
@Controller()
export class EstoqueController {
  constructor(private readonly svc: EstoqueService) {}

  @Get('depositos') @Permissao('estoque:ler')
  depositos(@Usuario() u: UsuarioAutenticado) {
    return this.svc.depositos(u.tenantId);
  }

  @Post('depositos') @Permissao('estoque:escrever')
  criarDeposito(@Usuario() u: UsuarioAutenticado, @Body() dto: DepositoDto) {
    return this.svc.criarDeposito(u.tenantId, dto);
  }

  @Patch('depositos/:id') @Permissao('estoque:escrever')
  atualizarDeposito(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DepositoDto) {
    return this.svc.atualizarDeposito(u.tenantId, id, dto);
  }

  @Get('estoque/saldos') @Permissao('estoque:ler')
  saldos(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroSaldoDto) {
    return this.svc.saldos(u.tenantId, q);
  }

  @Get('estoque/movimentos') @Permissao('estoque:ler')
  movimentos(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroMovimentoDto) {
    return this.svc.movimentos(u.tenantId, q);
  }

  /** Produtos abaixo do estoque mínimo, com sugestão de compra. */
  @Get('estoque/alertas') @Permissao('estoque:ler')
  alertas(@Usuario() u: UsuarioAutenticado) {
    return this.svc.alertas(u.tenantId);
  }

  @Post('estoque/entradas') @Permissao('estoque:escrever')
  entrada(@Usuario() u: UsuarioAutenticado, @Body() dto: EntradaDto) {
    return this.svc.entrada(u.tenantId, u.id, dto);
  }

  @Post('estoque/ajustes') @Permissao('estoque:escrever')
  ajuste(@Usuario() u: UsuarioAutenticado, @Body() dto: AjusteDto) {
    return this.svc.ajustar(u.tenantId, u.id, dto);
  }

  @Post('estoque/transferencias') @Permissao('estoque:escrever')
  transferencia(@Usuario() u: UsuarioAutenticado, @Body() dto: TransferenciaDto) {
    return this.svc.transferir(u.tenantId, u.id, dto);
  }

  @Post('estoque/inventarios') @Permissao('estoque:escrever')
  inventario(@Usuario() u: UsuarioAutenticado, @Body() dto: InventarioDto) {
    return this.svc.inventario(u.tenantId, u.id, dto);
  }
}

@Module({ controllers: [EstoqueController], providers: [EstoqueService], exports: [EstoqueService] })
export class EstoqueModule {}
