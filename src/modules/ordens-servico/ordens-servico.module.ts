import { Body, Controller, forwardRef, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags, PartialType } from '@nestjs/swagger';
import { StatusOS } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Min, ValidateNested } from 'class-validator';
import { Response } from 'express';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { ItemDto } from '../../common/itens';
import { PaginacaoDto } from '../../common/paginacao';
import { VendasModule } from '../vendas/vendas.module';
import { OrdensServicoService } from './ordens-servico.service';

class ChecklistItemDto {
  @IsString() @IsNotEmpty() item: string;
  @IsBoolean() feito: boolean;
}

class CriarOSDto {
  @IsUUID() clienteId: string;
  @IsOptional() @IsUUID() funcionarioId?: string;
  @IsOptional() @IsUUID() agendamentoId?: string;
  /** Problema relatado / serviço a executar */
  @IsOptional() @IsString() descricao?: string;
  /** Equipamento, veículo ou objeto (ex.: "Notebook Dell, nº série X") */
  @IsOptional() @IsString() equipamento?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ChecklistItemDto) checklist?: ChecklistItemDto[];
  @IsOptional() @IsDateString() previsaoEntrega?: string;
  @IsOptional() @IsInt() @Min(0) desconto?: number;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ItemDto) itens?: ItemDto[];
}

class AtualizarOSDto extends PartialType(CriarOSDto) {}

class StatusDto {
  @IsEnum(StatusOS) status: StatusOS;
  @IsOptional() @IsString() observacao?: string;
  /** Avisar o cliente quando concluída (padrão: sim) */
  @IsOptional() @IsBoolean() notificarCliente?: boolean;
}

class AssinaturaDto {
  /** PNG em base64 (pode incluir o prefixo data:image/png;base64,) */
  @IsString() @IsNotEmpty() imagemBase64: string;
}

class FiltroOSDto extends PaginacaoDto {
  @IsOptional() @IsEnum(StatusOS) status?: StatusOS;
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @IsUUID() funcionarioId?: string;
}

@ApiTags('Ordens de serviço')
@ApiBearerAuth()
@Controller('ordens-servico')
export class OrdensServicoController {
  constructor(private readonly svc: OrdensServicoService) {}

  @Get() @Permissao('os:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroOSDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get(':id') @Permissao('os:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  @Get(':id/pdf') @Permissao('os:ler')
  async pdf(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    res.set({ 'Content-Type': 'application/pdf' }).send(await this.svc.pdf(u.tenantId, id));
  }

  @Post() @Permissao('os:escrever')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarOSDto) {
    return this.svc.criar(u.tenantId, dto);
  }

  @Patch(':id') @Permissao('os:escrever')
  atualizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarOSDto) {
    return this.svc.atualizar(u.tenantId, id, dto);
  }

  /** ABERTA → EM_EXECUCAO → AGUARDANDO_PECA → CONCLUIDA → ENTREGUE (ou CANCELADA). Concluir pede feedback ao cliente. */
  @Post(':id/status') @HttpCode(200) @Permissao('os:escrever')
  status(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) {
    return this.svc.mudarStatus(u.tenantId, id, dto.status, dto.observacao, dto.notificarCliente ?? true, u.id);
  }

  @Post(':id/fotos') @Permissao('os:escrever')
  @UseInterceptors(FileInterceptor('arquivo', { limits: { fileSize: 8 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { arquivo: { type: 'string', format: 'binary' } } } })
  foto(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() arquivo: Express.Multer.File) {
    return this.svc.adicionarFoto(u.tenantId, id, arquivo);
  }

  @Post(':id/assinatura') @Permissao('os:escrever')
  assinatura(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssinaturaDto) {
    return this.svc.assinar(u.tenantId, id, dto.imagemBase64);
  }

  /** Gera a venda para cobrança (depois: POST /vendas/:id/finalizar). */
  @Post(':id/faturar') @Permissao('vendas:escrever')
  faturar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.faturar(u.tenantId, id, u.id);
  }
}

@Module({
  imports: [forwardRef(() => VendasModule)],
  controllers: [OrdensServicoController],
  providers: [OrdensServicoService],
  exports: [OrdensServicoService],
})
export class OrdensServicoModule {}
