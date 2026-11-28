import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EMAIL_PROVIDER, WHATSAPP_PROVIDER } from './canais/canais';
import { LogEmailProvider, SmtpEmailProvider } from './canais/email';
import { CloudWhatsAppProvider, LogWhatsAppProvider } from './canais/whatsapp';
import { EntradaService } from './entrada.service';
import { MensageiroService } from './mensageiro.service';
import { MensagensController } from './mensagens.controller';
import { NotificacoesService } from './notificacoes.service';
import { WebhookWhatsAppController } from './webhook-whatsapp.controller';

@Global()
@Module({
  controllers: [MensagensController, WebhookWhatsAppController],
  providers: [
    {
      provide: EMAIL_PROVIDER,
      inject: [ConfigService],
      useFactory: (c: ConfigService) =>
        c.get('EMAIL_PROVIDER') === 'smtp'
          ? new SmtpEmailProvider({
              host: c.getOrThrow('SMTP_HOST'),
              port: Number(c.get('SMTP_PORT') ?? 587),
              user: c.get('SMTP_USER'),
              pass: c.get('SMTP_PASS'),
              from: c.get('SMTP_FROM') ?? 'Comeria <nao-responda@example.com>',
            })
          : new LogEmailProvider(),
    },
    {
      provide: WHATSAPP_PROVIDER,
      inject: [ConfigService],
      useFactory: (c: ConfigService) =>
        c.get('WHATSAPP_PROVIDER') === 'cloud'
          ? new CloudWhatsAppProvider({ token: c.getOrThrow('WHATSAPP_TOKEN'), versao: c.get('WHATSAPP_API_VERSION') ?? 'v21.0', phoneNumberId: c.get('WHATSAPP_PHONE_NUMBER_ID') })
          : new LogWhatsAppProvider(),
    },
    MensageiroService,
    NotificacoesService,
    EntradaService,
    WebhookWhatsAppController,
  ],
  exports: [MensageiroService, NotificacoesService, EntradaService, EMAIL_PROVIDER, WHATSAPP_PROVIDER, WebhookWhatsAppController],
})
export class MensagensModule {}
