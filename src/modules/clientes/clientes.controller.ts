import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { PaginacaoDto } from '../../common/paginacao';
import { AtualizarClienteDto, ConsentimentosDto, CriarClienteDto } from './clientes.dto';
import { ClientesService } from './clientes.service';

@ApiTags('Clientes')
@ApiBearerAuth()
@Controller('clientes')
export class ClientesController {
  constructor(private readonly svc: ClientesService) {}

  @Get() @Permissao('cadastros:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: PaginacaoDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get(':id') @Permissao('cadastros:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  @Post() @Permissao('cadastros:escrever')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarClienteDto) {
    return this.svc.criar(u.tenantId, dto);
  }

  @Patch(':id') @Permissao('cadastros:escrever')
  atualizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarClienteDto) {
    return this.svc.atualizar(u.tenantId, id, dto);
  }

  @Delete(':id') @HttpCode(204) @Permissao('cadastros:escrever')
  remover(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remover(u.tenantId, id);
  }

  /** Vendas, OS, orçamentos, agendamentos, feedback e pontos do cliente. */
  @Get(':id/historico') @Permissao('cadastros:ler')
  historico(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.historico(u.tenantId, id);
  }

  @Put(':id/consentimentos') @Permissao('cadastros:escrever')
  consentimentos(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConsentimentosDto) {
    return this.svc.atualizarConsentimentos(u.tenantId, id, dto, u.id);
  }

  /** LGPD: exporta os dados do titular. */
  @Get(':id/dados') @Permissao('lgpd:executar')
  exportar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.exportarDados(u.tenantId, id, u.id);
  }

  /** LGPD: anonimiza o titular, mantendo o que a lei fiscal obriga a guardar. */
  @Delete(':id/dados') @HttpCode(204) @Permissao('lgpd:executar')
  anonimizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.anonimizar(u.tenantId, id, u.id);
  }
}
