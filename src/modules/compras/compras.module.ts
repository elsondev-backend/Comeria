import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsBoolean, IsDateString, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Matches, Max, Min, ValidateNested } from 'class-validator';
import { Permissao, Publico, Usuario, UsuarioAutenticado } from '../../common/auth';
import { DIA_REGEX } from '../../common/dto';
import { PaginacaoDto } from '../../common/paginacao';
import { EstoqueModule } from '../estoque/estoque.module';
import { FinanceiroModule } from '../financeiro/financeiro.module';
import { ComprasService } from './compras.service';

class ItemCotacaoDto {
  @IsUUID() produtoId: string;
  @IsNumber() @IsPositive() quantidade: number;
}

class CriarCotacaoDto {
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemCotacaoDto) itens: ItemCotacaoDto[];
  @IsArray() @ArrayNotEmpty() @IsUUID('all', { each: true }) fornecedorIds: string[];
  @IsOptional() @IsDateString() prazoResposta?: string;
  @IsOptional() @IsString() observacoes?: string;
}

class PrecoDto {
  @IsUUID() itemId: string;
  /** Centavos */
  @IsInt() @Min(0) precoUnitario: number;
}

class RespostaCotacaoDto {
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => PrecoDto) itens: PrecoDto[];
  @IsOptional() @IsInt() @Min(0) prazoEntregaDias?: number;
}

class RespostaDto extends RespostaCotacaoDto {
  @IsUUID() fornecedorId: string;
}

class VencedoraDto {
  @IsUUID() fornecedorId: string;
}

class ItemPedidoDto {
  @IsUUID() produtoId: string;
  @IsNumber() @IsPositive() quantidade: number;
  @IsInt() @Min(0) precoUnitario: number;
}

class CriarPedidoDto {
  @IsUUID() fornecedorId: string;
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemPedidoDto) itens: ItemPedidoDto[];
}

class ReceberDto {
  @IsOptional() @IsUUID() depositoId?: string;
  /** Primeiro vencimento a pagar (padrão: hoje + 30 dias) */
  @IsOptional() @Matches(DIA_REGEX) vencimento?: string;
  @IsOptional() @IsInt() @Min(1) @Max(24) parcelas?: number;
  @IsOptional() @IsInt() @Min(1) intervaloDias?: number;
}

class ImportarXmlDto {
  /** Conteúdo do XML da NF-e (procNFe) */
  @IsString() @IsNotEmpty() xml: string;
  @IsOptional() @IsUUID() depositoId?: string;
  /** Cadastra produtos não encontrados por EAN/SKU (padrão: sim) */
  @IsOptional() @IsBoolean() criarProdutos?: boolean;
}

@ApiTags('Compras')
@ApiBearerAuth()
@Controller()
export class ComprasController {
  constructor(private readonly svc: ComprasService) {}

  @Get('cotacoes-compra') @Permissao('compras:ler')
  cotacoes(@Usuario() u: UsuarioAutenticado, @Query() q: PaginacaoDto) {
    return this.svc.listarCotacoes(u.tenantId, q);
  }

  /** Inclui comparativo de preços por item e ranking de fornecedores. */
  @Get('cotacoes-compra/:id') @Permissao('compras:ler')
  cotacao(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obterCotacao(u.tenantId, id);
  }

  @Post('cotacoes-compra') @Permissao('compras:escrever')
  criarCotacao(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarCotacaoDto) {
    return this.svc.criarCotacao(u.tenantId, dto);
  }

  /** Envia aos fornecedores por WhatsApp ou email, com link para responder. */
  @Post('cotacoes-compra/:id/enviar') @HttpCode(200) @Permissao('compras:escrever')
  enviar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.enviarCotacao(u.tenantId, id);
  }

  /** Registra a resposta recebida por telefone ou email. */
  @Post('cotacoes-compra/:id/respostas') @Permissao('compras:escrever')
  resposta(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RespostaDto) {
    return this.svc.registrarResposta(u.tenantId, id, dto);
  }

  @Post('cotacoes-compra/:id/vencedora') @Permissao('compras:escrever')
  vencedora(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VencedoraDto) {
    return this.svc.escolherVencedora(u.tenantId, id, dto.fornecedorId, u.id);
  }

  @Get('pedidos-compra') @Permissao('compras:ler')
  pedidos(@Usuario() u: UsuarioAutenticado, @Query() q: PaginacaoDto) {
    return this.svc.listarPedidos(u.tenantId, q);
  }

  @Get('pedidos-compra/:id') @Permissao('compras:ler')
  pedido(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obterPedido(u.tenantId, id);
  }

  @Post('pedidos-compra') @Permissao('compras:escrever')
  criarPedido(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarPedidoDto) {
    return this.svc.criarPedido(u.tenantId, dto);
  }

  @Post('pedidos-compra/:id/receber') @HttpCode(200) @Permissao('compras:escrever')
  receber(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReceberDto) {
    return this.svc.receberPedido(u.tenantId, id, dto, u.id);
  }

  @Post('pedidos-compra/:id/cancelar') @HttpCode(200) @Permissao('compras:escrever')
  cancelar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelarPedido(u.tenantId, id, u.id);
  }

  /** Entrada de mercadoria pelo XML da NF-e do fornecedor. */
  @Post('pedidos-compra/importar-xml') @Permissao('compras:escrever')
  importar(@Usuario() u: UsuarioAutenticado, @Body() dto: ImportarXmlDto) {
    return this.svc.importarXml(u.tenantId, dto, u.id);
  }
}

/** Link enviado ao fornecedor para informar preços. */
@ApiTags('Público')
@Publico()
@Throttle({ default: { limit: 20, ttl: 60_000 } })
@Controller('public/cotacoes')
export class CotacaoPublicaController {
  constructor(private readonly svc: ComprasService) {}

  @Get(':token')
  ver(@Param('token') token: string) {
    return this.svc.cotacaoPublica(token);
  }

  @Post(':token/responder')
  @HttpCode(200)
  responder(@Param('token') token: string, @Body() dto: RespostaCotacaoDto) {
    return this.svc.responderPublico(token, dto.itens, dto.prazoEntregaDias);
  }
}

@Module({
  imports: [EstoqueModule, FinanceiroModule],
  controllers: [ComprasController, CotacaoPublicaController],
  providers: [ComprasService],
})
export class ComprasModule {}
