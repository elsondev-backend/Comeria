import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, RawBodyRequest, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Canal } from '@prisma/client';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { Request } from 'express';
import { Permissao, Publico, Usuario, UsuarioAutenticado } from '../../common/auth';
import { formatarMoeda } from '../../common/datas';
import { PrismaService } from '../../prisma/prisma.service';
import { FinanceiroModule } from '../financeiro/financeiro.module';
import { PagamentosService } from './pagamentos.service';
import { CARD_GATEWAY, CartaoMockGateway, PIX_PROVIDER, PixEstaticoProvider, PixMockProvider } from './provedores/provedores';

class AlvoDto {
  /** Conta a receber (ou use vendaId para a primeira parcela em aberto da venda) */
  @IsOptional() @IsUUID() lancamentoId?: string;
  @IsOptional() @IsUUID() vendaId?: string;
}

class PixDto extends AlvoDto {
  @IsOptional() @IsInt() @Min(5) @Max(60 * 24 * 30) expiraEmMinutos?: number;
  /** Envia o copia e cola ao cliente por este canal */
  @IsOptional() @IsEnum(Canal) enviarPor?: Canal;
}

class CartaoDto extends AlvoDto {
  /** Token do cartão gerado no front pelo SDK do gateway */
  @IsString() @IsNotEmpty() token: string;
  @IsOptional() @IsInt() @Min(1) @Max(12) parcelas?: number;
}

class LinkDto extends AlvoDto {
  @IsOptional() @IsEnum(Canal) enviarPor?: Canal;
}

class PagarLinkMockDto {
  @IsOptional() @IsString() token?: string;
  @IsOptional() @IsInt() @Min(1) @Max(12) parcelas?: number;
}

@ApiTags('Pagamentos')
@ApiBearerAuth()
@Controller('pagamentos')
export class PagamentosController {
  constructor(private readonly svc: PagamentosService) {}

  @Get() @Permissao('pagamentos:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query('lancamentoId') lancamentoId?: string, @Query('status') status?: string) {
    return this.svc.listar(u.tenantId, { lancamentoId, status });
  }

  @Get(':id') @Permissao('pagamentos:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  /** Gera QR Code Pix. Envie o cabeçalho Idempotency-Key para evitar cobranças duplicadas. */
  @Post('pix') @Permissao('pagamentos:criar')
  pix(@Usuario() u: UsuarioAutenticado, @Body() dto: PixDto, @Headers('idempotency-key') chave?: string) {
    return this.svc.gerarPix(u.tenantId, { ...dto, enviar: dto.enviarPor, idempotencyKey: chave });
  }

  @Post('cartao') @Permissao('pagamentos:criar')
  cartao(@Usuario() u: UsuarioAutenticado, @Body() dto: CartaoDto, @Headers('idempotency-key') chave?: string) {
    return this.svc.cobrarCartao(u.tenantId, { ...dto, idempotencyKey: chave }, u.id);
  }

  @Post('link') @Permissao('pagamentos:criar')
  link(@Usuario() u: UsuarioAutenticado, @Body() dto: LinkDto) {
    return this.svc.gerarLink(u.tenantId, { ...dto, enviar: dto.enviarPor });
  }

  /** Baixa manual (ex.: Pix estático conferido no extrato). */
  @Post(':id/confirmar') @HttpCode(200) @Permissao('pagamentos:confirmar')
  async confirmar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    await this.svc.obter(u.tenantId, id);
    return this.svc.confirmar(id, u.id);
  }

  /** Simula a confirmação do provedor (desenvolvimento e provedor mock). */
  @Post(':id/simular') @HttpCode(200) @Permissao('pagamentos:criar')
  async simular(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    if (!this.svc.podeSimular()) throw new ForbiddenException('Simulação desativada em produção');
    await this.svc.obter(u.tenantId, id);
    return this.svc.confirmar(id, u.id);
  }

  @Post(':id/estornar') @HttpCode(200) @Permissao('pagamentos:estornar')
  estornar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.estornar(u.tenantId, id, u.id);
  }
}

@ApiTags('Webhooks')
@Controller('webhooks/pagamentos')
export class WebhookPagamentosController {
  constructor(private readonly svc: PagamentosService) {}

  /** Notificação do provedor. Mock: corpo { provedorId, status } assinado em X-Signature (HMAC SHA-256 do corpo). */
  @Publico()
  @Post(':provedor')
  @HttpCode(200)
  receber(@Param('provedor') provedor: string, @Req() req: RawBodyRequest<Request>, @Headers('x-signature') assinatura: string, @Body() body: { provedorId?: string; status?: string }) {
    return this.svc.webhook(provedor, req.rawBody, assinatura, body);
  }
}

/** Página do link de pagamento (versão simulada: em produção, o gateway hospeda a página). */
@ApiTags('Público')
@Publico()
@Throttle({ default: { limit: 20, ttl: 60_000 } })
@Controller('public/pagamentos')
export class PagamentoPublicoController {
  constructor(private readonly prisma: PrismaService, private readonly svc: PagamentosService) {}

  @Get(':id')
  async ver(@Param('id', ParseUUIDPipe) id: string) {
    const p = await this.prisma.pagamento.findUnique({ where: { id }, include: { lancamento: true } });
    if (!p || p.meio !== 'LINK') throw new NotFoundException();
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: p.tenantId }, select: { nome: true, nomeFantasia: true } });
    return { empresa: t.nomeFantasia || t.nome, descricao: p.lancamento.descricao, valor: p.valor, valorFormatado: formatarMoeda(p.valor), status: p.status, expiraEm: p.expiraEm };
  }

  @Post(':id/pagar')
  @HttpCode(200)
  async pagar(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PagarLinkMockDto) {
    const p = await this.prisma.pagamento.findUnique({ where: { id } });
    if (!p || p.meio !== 'LINK' || p.provedor !== 'mock') throw new NotFoundException();
    if (p.status !== 'PENDENTE' || (p.expiraEm && p.expiraEm < new Date())) throw new ForbiddenException('Link expirado ou já pago');
    const r = await this.svc.cobrarCartao(p.tenantId, { lancamentoId: p.lancamentoId, token: dto.token ?? 'tok_mock', parcelas: dto.parcelas });
    await this.prisma.pagamento.update({ where: { id }, data: { status: 'CONFIRMADO', confirmadoEm: new Date(), dados: { cobrancaId: r.id } } });
    return { status: 'CONFIRMADO' };
  }
}

@Module({
  imports: [FinanceiroModule],
  controllers: [PagamentosController, WebhookPagamentosController, PagamentoPublicoController],
  providers: [
    PagamentosService,
    {
      provide: PIX_PROVIDER,
      inject: [ConfigService],
      useFactory: (c: ConfigService) => (c.get('PIX_PROVIDER') === 'mock' ? new PixMockProvider() : new PixEstaticoProvider()),
    },
    { provide: CARD_GATEWAY, useFactory: () => new CartaoMockGateway() },
  ],
  exports: [PagamentosService],
})
export class PagamentosModule {}
