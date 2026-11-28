import { Body, Controller, ForbiddenException, Get, HttpCode, Logger, Post, Query, RawBodyRequest, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'crypto';
import { Request } from 'express';
import { Publico } from '../../common/auth';
import { PrismaService } from '../../prisma/prisma.service';
import { EntradaService } from './entrada.service';

interface PayloadMeta {
  entry?: {
    changes?: {
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: { profile?: { name?: string }; wa_id?: string }[];
        messages?: {
          id: string;
          from: string;
          type: string;
          text?: { body: string };
          button?: { text: string; payload?: string };
          interactive?: { button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
        }[];
        statuses?: { id: string; status: string; errors?: { title?: string }[] }[];
      };
    }[];
  }[];
}

const STATUS: Record<string, 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU'> = { sent: 'ENVIADA', delivered: 'ENTREGUE', read: 'LIDA', failed: 'FALHOU' };

/** Webhook do WhatsApp Cloud API: mensagens recebidas e status de entrega. */
@ApiTags('Webhooks')
@Controller('webhooks/whatsapp')
export class WebhookWhatsAppController {
  private readonly log = new Logger('WebhookWhatsApp');

  constructor(
    private readonly prisma: PrismaService,
    private readonly entrada: EntradaService,
    private readonly config: ConfigService,
  ) {}

  /** Verificação do webhook pela Meta. */
  @Publico()
  @Get()
  verificar(@Query('hub.mode') modo: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') desafio: string) {
    const esperado = this.config.get<string>('WHATSAPP_VERIFY_TOKEN');
    if (modo === 'subscribe' && esperado && token === esperado) return desafio;
    throw new ForbiddenException();
  }

  @Publico()
  @Post()
  @HttpCode(200)
  async receber(@Req() req: RawBodyRequest<Request>, @Body() body: PayloadMeta) {
    this.validarAssinatura(req);
    const registro = await this.prisma.webhookRecebido.create({ data: { provedor: 'whatsapp', payload: body as Prisma.InputJsonValue } });
    try {
      await this.processar(body);
      await this.prisma.webhookRecebido.update({ where: { id: registro.id }, data: { processado: true, processadoEm: new Date(), tentativas: 1 } });
    } catch (e) {
      this.log.error(`Falha ao processar webhook: ${(e as Error).message}`);
      await this.prisma.webhookRecebido.update({ where: { id: registro.id }, data: { erro: (e as Error).message, tentativas: 1 } });
    }
    return { ok: true };
  }

  async processar(body: PayloadMeta) {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const v = change.value;
        if (!v) continue;
        for (const s of v.statuses ?? []) {
          const status = STATUS[s.status];
          if (status) await this.prisma.mensagem.updateMany({ where: { externoId: s.id }, data: { status, erro: s.errors?.[0]?.title } });
        }
        if (!v.messages?.length) continue;
        const tenantId = await this.tenantDoNumero(v.metadata?.phone_number_id);
        if (!tenantId) {
          this.log.warn(`Nenhuma empresa para o phone_number_id ${v.metadata?.phone_number_id}`);
          continue;
        }
        for (const m of v.messages) {
          const texto = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? `[${m.type}]`;
          const botaoId = m.interactive?.button_reply?.id ?? m.button?.payload;
          await this.entrada.receber({ tenantId, canal: 'WHATSAPP', de: m.from, texto, botaoId, externoId: m.id, nomeContato: v.contacts?.[0]?.profile?.name });
        }
      }
    }
  }

  private async tenantDoNumero(phoneNumberId?: string): Promise<string | null> {
    if (phoneNumberId) {
      const t = await this.prisma.tenant.findFirst({ where: { config: { path: ['whatsappPhoneNumberId'], equals: phoneNumberId } }, select: { id: true } });
      if (t) return t.id;
    }
    // Instalação de uma empresa só: usa o número padrão do .env
    const slug = this.config.get<string>('WHATSAPP_TENANT_SLUG');
    if (slug && (!phoneNumberId || phoneNumberId === this.config.get('WHATSAPP_PHONE_NUMBER_ID'))) {
      return (await this.prisma.tenant.findUnique({ where: { slug }, select: { id: true } }))?.id ?? null;
    }
    return null;
  }

  private validarAssinatura(req: RawBodyRequest<Request>) {
    const segredo = this.config.get<string>('WHATSAPP_APP_SECRET');
    if (!segredo) {
      if (this.config.get('NODE_ENV') === 'production') throw new ForbiddenException('WHATSAPP_APP_SECRET não configurado');
      return;
    }
    const recebida = String(req.headers['x-hub-signature-256'] ?? '');
    const esperada = 'sha256=' + createHmac('sha256', segredo).update(req.rawBody ?? Buffer.from('')).digest('hex');
    const a = Buffer.from(recebida);
    const b = Buffer.from(esperada);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ForbiddenException('Assinatura inválida');
  }
}
