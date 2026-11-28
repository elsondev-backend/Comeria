import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { Permissao, Publico, Usuario, UsuarioAutenticado } from '../../common/auth';
import { OrdensServicoModule } from '../ordens-servico/ordens-servico.module';
import { VendasModule } from '../vendas/vendas.module';
import {
  AtualizarOrcamentoDto, ConverterOrcamentoDto, CriarOrcamentoDto, EnviarOrcamentoDto, FiltroOrcamentoDto, RespostaPublicaDto,
} from './orcamentos.dto';
import { OrcamentosService } from './orcamentos.service';

@ApiTags('Orçamentos')
@ApiBearerAuth()
@Controller('orcamentos')
export class OrcamentosController {
  constructor(private readonly svc: OrcamentosService) {}

  @Get() @Permissao('orcamentos:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroOrcamentoDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get(':id') @Permissao('orcamentos:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  @Get(':id/pdf') @Permissao('orcamentos:ler')
  async pdf(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const pdf = await this.svc.pdf(u.tenantId, id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="orcamento-${id}.pdf"` }).send(pdf);
  }

  @Post() @Permissao('orcamentos:escrever')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarOrcamentoDto) {
    return this.svc.criar(u.tenantId, dto);
  }

  @Patch(':id') @Permissao('orcamentos:escrever')
  atualizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarOrcamentoDto) {
    return this.svc.atualizar(u.tenantId, id, dto);
  }

  /** Envia por WhatsApp (link) ou email (PDF anexo) e agenda o follow-up. */
  @Post(':id/enviar') @HttpCode(200) @Permissao('orcamentos:escrever')
  enviar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EnviarOrcamentoDto) {
    return this.svc.enviar(u.tenantId, id, dto.canal, u.id);
  }

  @Post(':id/aprovar') @HttpCode(200) @Permissao('orcamentos:escrever')
  aprovar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.responder(u.tenantId, id, true, undefined, u.id);
  }

  @Post(':id/recusar') @HttpCode(200) @Permissao('orcamentos:escrever')
  recusar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RespostaPublicaDto) {
    return this.svc.responder(u.tenantId, id, false, dto.comentario, u.id);
  }

  /** Gera venda e/ou ordem de serviço a partir do orçamento. */
  @Post(':id/converter') @Permissao('orcamentos:escrever')
  converter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConverterOrcamentoDto) {
    return this.svc.converter(u.tenantId, id, dto.destino, u.id);
  }
}

/** Link enviado ao cliente para ver e aprovar o orçamento, sem login. */
@ApiTags('Público')
@Publico()
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@Controller('public/orcamentos')
export class OrcamentosPublicoController {
  constructor(private readonly svc: OrcamentosService) {}

  @Get(':token')
  ver(@Param('token') token: string) {
    return this.svc.publico(token);
  }

  @Get(':token/pdf')
  async pdf(@Param('token') token: string, @Res() res: Response) {
    const o = await this.svc.porToken(token);
    const pdf = await this.svc.pdf(o.tenantId, o.id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="orcamento-${o.numero}.pdf"` }).send(pdf);
  }

  @Post(':token/aprovar') @HttpCode(200)
  async aprovar(@Param('token') token: string, @Body() dto: RespostaPublicaDto) {
    const o = await this.svc.porToken(token);
    await this.svc.responder(o.tenantId, o.id, true, dto.comentario);
    return this.svc.publico(token);
  }

  @Post(':token/recusar') @HttpCode(200)
  async recusar(@Param('token') token: string, @Body() dto: RespostaPublicaDto) {
    const o = await this.svc.porToken(token);
    await this.svc.responder(o.tenantId, o.id, false, dto.comentario);
    return this.svc.publico(token);
  }
}

@Module({
  imports: [VendasModule, OrdensServicoModule],
  controllers: [OrcamentosController, OrcamentosPublicoController],
  providers: [OrcamentosService],
  exports: [OrcamentosService],
})
export class OrcamentosModule {}
