import { randomUUID } from 'crypto';
import * as QRCode from 'qrcode';
import { gerarBrCode } from './brcode';

export interface CobrancaPix {
  recebedor: { chave?: string | null; nome: string; cidade?: string | null };
  valor: number;
  txid: string;
  descricao?: string;
  expiraEm: Date;
}

export interface ResultadoPix {
  provedorId: string;
  copiaECola: string;
  qrCodeBase64: string;
  /** true se o provedor avisa o pagamento por webhook; false = baixa manual ou por conciliação */
  confirmacaoAutomatica: boolean;
}

export interface PixProvider {
  readonly nome: string;
  criarCobranca(c: CobrancaPix): Promise<ResultadoPix>;
}

export interface CobrancaCartao {
  valor: number;
  parcelas: number;
  /** Token gerado no front pelo SDK do gateway (o número do cartão nunca passa pela API) */
  token: string;
  descricao: string;
  idempotencyKey: string;
}

export interface ResultadoCartao {
  provedorId: string;
  status: 'CONFIRMADO' | 'FALHOU';
  taxa: number;
  mensagem?: string;
}

export interface CardGateway {
  readonly nome: string;
  cobrar(c: CobrancaCartao): Promise<ResultadoCartao>;
  estornar(provedorId: string, valor: number): Promise<void>;
  criarLink(p: { valor: number; descricao: string; referencia: string; urlBase: string }): Promise<{ provedorId: string; url: string }>;
}

export const PIX_PROVIDER = Symbol('PIX_PROVIDER');
export const CARD_GATEWAY = Symbol('CARD_GATEWAY');

async function qr(texto: string) {
  return (await QRCode.toDataURL(texto, { margin: 1, width: 300 })).replace(/^data:image\/png;base64,/, '');
}

/**
 * Pix estático com valor: BR Code válido gerado a partir da chave Pix da empresa.
 * Funciona em produção sem contrato com PSP, mas sem aviso automático de pagamento:
 * a baixa é manual (POST /pagamentos/:id/confirmar) ou pela conciliação do extrato.
 */
export class PixEstaticoProvider implements PixProvider {
  readonly nome = 'estatico';

  async criarCobranca(c: CobrancaPix): Promise<ResultadoPix> {
    if (!c.recebedor.chave) throw new Error('Cadastre a chave Pix da empresa (PATCH /empresa { chavePix })');
    const copiaECola = gerarBrCode({ chave: c.recebedor.chave, nome: c.recebedor.nome, cidade: c.recebedor.cidade ?? 'BRASIL', valorCentavos: c.valor, txid: c.txid, descricao: c.descricao });
    return { provedorId: c.txid, copiaECola, qrCodeBase64: await qr(copiaECola), confirmacaoAutomatica: false };
  }
}

/**
 * PSP simulado: gera BR Code como o estático e aceita confirmação pelo webhook
 * /webhooks/pagamentos/mock ou por POST /pagamentos/:id/simular. Para testes e desenvolvimento.
 */
export class PixMockProvider implements PixProvider {
  readonly nome = 'mock';

  async criarCobranca(c: CobrancaPix): Promise<ResultadoPix> {
    const copiaECola = gerarBrCode({ chave: c.recebedor.chave || 'pix-mock@comeria.dev', nome: c.recebedor.nome, cidade: c.recebedor.cidade ?? 'BRASIL', valorCentavos: c.valor, txid: c.txid, unicoUso: true });
    return { provedorId: c.txid, copiaECola, qrCodeBase64: await qr(copiaECola), confirmacaoAutomatica: true };
  }
}

/**
 * Gateway de cartão simulado. Tokens que começam com "tok_recusado" são recusados;
 * qualquer outro é aprovado. Taxa simulada de 3,99% + 2,49% por parcela adicional.
 */
export class CartaoMockGateway implements CardGateway {
  readonly nome = 'mock';

  async cobrar(c: CobrancaCartao): Promise<ResultadoCartao> {
    const provedorId = `ch_mock_${randomUUID()}`;
    if (c.token.startsWith('tok_recusado')) return { provedorId, status: 'FALHOU', taxa: 0, mensagem: 'Cartão recusado (simulado)' };
    const taxa = Math.round(c.valor * (0.0399 + 0.0249 * (c.parcelas - 1)));
    return { provedorId, status: 'CONFIRMADO', taxa };
  }

  async estornar() {}

  async criarLink(p: { valor: number; descricao: string; referencia: string; urlBase: string }) {
    return { provedorId: `link_mock_${p.referencia}`, url: `${p.urlBase}/api/v1/public/pagamentos/${p.referencia}` };
  }
}
