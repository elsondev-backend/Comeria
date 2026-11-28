import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Canal, StatusNota, TipoNota } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Response } from 'express';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { PaginacaoDto } from '../../common/paginacao';
import { FiscalService } from './fiscal.service';
import { FISCAL_PROVIDER, FiscalMockProvider } from './provedor';

class EmitirDto {
  @IsUUID() vendaId: string;
  /** Força um tipo (padrão: NFC-e/NF-e para produtos e NFS-e para serviços) */
  @IsOptional() @IsEnum(TipoNota) tipo?: TipoNota;
}

class JustificativaDto {
  @IsString() @MinLength(15) @MaxLength(255) justificativa: string;
}

class CartaCorrecaoDto {
  @IsString() @MinLength(15) @MaxLength(1000) texto: string;
}

class EnviarNotaDto {
  @IsOptional() @IsEnum(Canal) canal?: Canal;
}

class FiltroNotaDto extends PaginacaoDto {
  @IsOptional() @IsUUID() vendaId?: string;
  @IsOptional() @IsEnum(StatusNota) status?: StatusNota;
  @IsOptional() @IsEnum(TipoNota) tipo?: TipoNota;
}

@ApiTags('Nota fiscal')
@ApiBearerAuth()
@Controller('notas-fiscais')
export class FiscalController {
  constructor(private readonly svc: FiscalService) {}

  @Get() @Permissao('fiscal:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroNotaDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get(':id') @Permissao('fiscal:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  /** Emite NF-e/NFC-e (produtos) e/ou NFS-e (serviços) de uma venda finalizada. */
  @Post() @Permissao('fiscal:emitir')
  emitir(@Usuario() u: UsuarioAutenticado, @Body() dto: EmitirDto) {
    return this.svc.emitirDaVenda(u.tenantId, dto.vendaId, dto.tipo, u.id);
  }

  @Post(':id/consultar') @HttpCode(200) @Permissao('fiscal:ler')
  consultar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.consultar(u.tenantId, id);
  }

  @Post(':id/cancelar') @HttpCode(200) @Permissao('fiscal:cancelar')
  cancelar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: JustificativaDto) {
    return this.svc.cancelar(u.tenantId, id, dto.justificativa, u.id);
  }

  @Post(':id/carta-correcao') @HttpCode(200) @Permissao('fiscal:emitir')
  carta(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CartaCorrecaoDto) {
    return this.svc.cartaCorrecao(u.tenantId, id, dto.texto, u.id);
  }

  @Post(':id/enviar') @HttpCode(200) @Permissao('fiscal:ler')
  enviar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EnviarNotaDto) {
    return this.svc.enviar(u.tenantId, id, dto.canal);
  }

  @Get(':id/xml') @Permissao('fiscal:ler')
  async xml(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const a = await this.svc.arquivo(u.tenantId, id, 'xml');
    res.set({ 'Content-Type': 'application/xml', 'Content-Disposition': `attachment; filename="${a.nome}"` }).send(a.conteudo);
  }

  @Get(':id/pdf') @Permissao('fiscal:ler')
  async pdf(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const a = await this.svc.arquivo(u.tenantId, id, 'pdf');
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${a.nome}"` }).send(a.conteudo);
  }
}

@Module({
  controllers: [FiscalController],
  // FISCAL_PROVIDER=mock é o único disponível até a escolha do emissor (ver README).
  providers: [FiscalService, { provide: FISCAL_PROVIDER, useFactory: () => new FiscalMockProvider() }],
  exports: [FiscalService],
})
export class FiscalModule {}
