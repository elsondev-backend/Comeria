export interface Anexo {
  nome: string;
  conteudo: Buffer;
  tipo: string;
}

export interface EnvioEmail {
  para: string;
  assunto: string;
  texto: string;
  html?: string;
  anexos?: Anexo[];
}

export interface EmailProvider {
  readonly nome: string;
  enviar(e: EnvioEmail): Promise<{ externoId: string }>;
}

export interface EnvioWhatsApp {
  phoneNumberId?: string;
  para: string;
  /** Texto livre: só é entregue dentro da janela de 24h após a última mensagem do cliente */
  texto?: string;
  /** Modelo aprovado na Meta: obrigatório para iniciar conversa fora da janela de 24h */
  modelo?: { nome: string; idioma: string; parametros: string[] };
  /** Botões de resposta rápida (até 3), dentro da janela de 24h */
  botoes?: { id: string; titulo: string }[];
}

export interface WhatsAppProvider {
  readonly nome: string;
  enviar(e: EnvioWhatsApp): Promise<{ externoId: string }>;
}

export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');
export const WHATSAPP_PROVIDER = Symbol('WHATSAPP_PROVIDER');
