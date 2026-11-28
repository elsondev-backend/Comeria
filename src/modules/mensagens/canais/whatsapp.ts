import { Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EnvioWhatsApp, WhatsAppProvider } from './canais';

/** Não envia: só registra no log. Padrão em desenvolvimento. */
export class LogWhatsAppProvider implements WhatsAppProvider {
  readonly nome = 'log';
  private readonly log = new Logger('WhatsApp');
  readonly enviados: EnvioWhatsApp[] = [];

  async enviar(e: EnvioWhatsApp) {
    this.enviados.push(e);
    const conteudo = e.modelo ? `modelo=${e.modelo.nome}(${e.modelo.parametros.join(' | ')})` : e.texto;
    this.log.log(`[simulado] para=${e.para} ${conteudo}`);
    return { externoId: `wamid.log-${randomUUID()}` };
  }
}

/** WhatsApp Cloud API (Meta). Documentação: developers.facebook.com/docs/whatsapp/cloud-api */
export class CloudWhatsAppProvider implements WhatsAppProvider {
  readonly nome = 'cloud';

  constructor(private readonly cfg: { token: string; versao: string; phoneNumberId?: string }) {}

  async enviar(e: EnvioWhatsApp) {
    const phoneId = e.phoneNumberId ?? this.cfg.phoneNumberId;
    if (!phoneId) throw new Error('WhatsApp: phone number ID não configurado');
    let corpo: Record<string, unknown>;
    if (e.modelo) {
      corpo = {
        type: 'template',
        template: {
          name: e.modelo.nome,
          language: { code: e.modelo.idioma },
          components: e.modelo.parametros.length
            ? [{ type: 'body', parameters: e.modelo.parametros.map((text) => ({ type: 'text', text })) }]
            : [],
        },
      };
    } else if (e.botoes?.length) {
      corpo = {
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: e.texto },
          action: { buttons: e.botoes.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: b.titulo.slice(0, 20) } })) },
        },
      };
    } else {
      corpo = { type: 'text', text: { body: e.texto, preview_url: true } };
    }
    const resp = await fetch(`https://graph.facebook.com/${this.cfg.versao}/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.cfg.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: e.para, ...corpo }),
    });
    const json = (await resp.json()) as { messages?: { id: string }[]; error?: { message: string; code: number } };
    if (!resp.ok || !json.messages?.[0]) {
      throw new Error(`WhatsApp ${resp.status}: ${json.error?.message ?? 'erro desconhecido'}`);
    }
    return { externoId: json.messages[0].id };
  }
}
