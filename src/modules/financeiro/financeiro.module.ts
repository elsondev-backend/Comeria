import { Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import {
  AtualizarLancamentoDto, BaixarDto, CategoriaFinanceiraDto, ContaFinanceiraDto, ConciliacaoDto, CriarLancamentoDto, FiltroLancamentoDto, PeriodoDto,
} from './financeiro.dto';
import { FinanceiroService } from './financeiro.service';

@ApiTags('Financeiro')
@ApiBearerAuth()
@Controller()
export class FinanceiroController {
  constructor(private readonly svc: FinanceiroService) {}

  @Get('contas-receber') @Permissao('financeiro:ler')
  receber(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroLancamentoDto) {
    return this.svc.listar(u.tenantId, 'RECEBER', q);
  }

  @Get('contas-receber/:id') @Permissao('financeiro:ler')
  obterReceber(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id, 'RECEBER');
  }

  @Post('contas-receber') @Permissao('financeiro:escrever')
  criarReceber(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarLancamentoDto) {
    return this.svc.criar(u.tenantId, 'RECEBER', dto);
  }

  @Patch('contas-receber/:id') @Permissao('financeiro:escrever')
  atualizarReceber(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarLancamentoDto) {
    return this.svc.atualizar(u.tenantId, id, 'RECEBER', dto);
  }

  @Post('contas-receber/:id/baixar') @HttpCode(200) @Permissao('financeiro:escrever')
  baixarReceber(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BaixarDto) {
    return this.svc.baixar(u.tenantId, id, dto, u.id);
  }

  @Delete('contas-receber/:id') @Permissao('financeiro:escrever')
  cancelarReceber(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelar(u.tenantId, id, u.id);
  }

  @Get('contas-pagar') @Permissao('financeiro:ler')
  pagar(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroLancamentoDto) {
    return this.svc.listar(u.tenantId, 'PAGAR', q);
  }

  @Get('contas-pagar/:id') @Permissao('financeiro:ler')
  obterPagar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id, 'PAGAR');
  }

  @Post('contas-pagar') @Permissao('financeiro:escrever')
  criarPagar(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarLancamentoDto) {
    return this.svc.criar(u.tenantId, 'PAGAR', dto);
  }

  @Patch('contas-pagar/:id') @Permissao('financeiro:escrever')
  atualizarPagar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarLancamentoDto) {
    return this.svc.atualizar(u.tenantId, id, 'PAGAR', dto);
  }

  @Post('contas-pagar/:id/baixar') @HttpCode(200) @Permissao('financeiro:escrever')
  baixarPagar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BaixarDto) {
    return this.svc.baixar(u.tenantId, id, dto, u.id);
  }

  @Delete('contas-pagar/:id') @Permissao('financeiro:escrever')
  cancelarPagar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelar(u.tenantId, id, u.id);
  }

  @Get('financeiro/fluxo-caixa') @Permissao('financeiro:ler')
  fluxo(@Usuario() u: UsuarioAutenticado, @Query() q: PeriodoDto) {
    return this.svc.fluxoCaixa(u.tenantId, q.de, q.ate);
  }

  @Get('financeiro/dre') @Permissao('financeiro:ler')
  dre(@Usuario() u: UsuarioAutenticado, @Query() q: PeriodoDto) {
    return this.svc.dre(u.tenantId, q.de, q.ate);
  }

  /** Importa um extrato OFX e sugere (ou faz) as baixas. */
  @Post('financeiro/conciliacao') @HttpCode(200) @Permissao('financeiro:escrever')
  conciliacao(@Usuario() u: UsuarioAutenticado, @Body() dto: ConciliacaoDto) {
    return this.svc.conciliar(u.tenantId, dto.ofx, dto.contaFinanceiraId, dto.baixarAutomatico ?? false, u.id);
  }

  @Get('contas-financeiras') @Permissao('financeiro:ler')
  contas(@Usuario() u: UsuarioAutenticado) {
    return this.svc.contas(u.tenantId);
  }

  @Post('contas-financeiras') @Permissao('financeiro:escrever')
  criarConta(@Usuario() u: UsuarioAutenticado, @Body() dto: ContaFinanceiraDto) {
    return this.svc.criarConta(u.tenantId, dto);
  }

  @Get('categorias-financeiras') @Permissao('financeiro:ler')
  categorias(@Usuario() u: UsuarioAutenticado) {
    return this.svc.categorias(u.tenantId);
  }

  @Post('categorias-financeiras') @Permissao('financeiro:escrever')
  criarCategoria(@Usuario() u: UsuarioAutenticado, @Body() dto: CategoriaFinanceiraDto) {
    return this.svc.criarCategoria(u.tenantId, dto);
  }
}

@Module({ controllers: [FinanceiroController], providers: [FinanceiroService], exports: [FinanceiroService] })
export class FinanceiroModule {}
