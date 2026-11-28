import { Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as nodemailer from 'nodemailer';
import { EmailProvider, EnvioEmail } from './canais';

/** Não envia: só registra no log. Padrão em desenvolvimento. */
export class LogEmailProvider implements EmailProvider {
  readonly nome = 'log';
  private readonly log = new Logger('Email');
  readonly enviados: EnvioEmail[] = [];

  async enviar(e: EnvioEmail) {
    this.enviados.push(e);
    this.log.log(`[simulado] para=${e.para} assunto="${e.assunto}" anexos=${e.anexos?.length ?? 0}`);
    return { externoId: `log-${randomUUID()}` };
  }
}

/** SMTP (Amazon SES, Resend, SendGrid, Gmail etc. expõem SMTP). */
export class SmtpEmailProvider implements EmailProvider {
  readonly nome = 'smtp';
  private readonly transporte: nodemailer.Transporter;

  constructor(cfg: { host: string; port: number; user?: string; pass?: string; from: string }) {
    this.transporte = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.port === 465,
      auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    });
    this.from = cfg.from;
  }

  private readonly from: string;

  async enviar(e: EnvioEmail) {
    const r = await this.transporte.sendMail({
      from: this.from,
      to: e.para,
      subject: e.assunto,
      text: e.texto,
      html: e.html,
      attachments: e.anexos?.map((a) => ({ filename: a.nome, content: a.conteudo, contentType: a.tipo })),
    });
    return { externoId: r.messageId };
  }
}
