import { TipoNota } from '@prisma/client';

export interface EnderecoFiscal {
  logradouro?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  cep?: string;
  codigoMunicipio?: string;
}

/** Dados da nota em formato neutro; cada adaptador traduz para a API do seu emissor. */
export interface DadosNota {
  tipo: TipoNota;
  ambiente: 'homologacao' | 'producao';
  numero: number;
  serie: string;
  emitente: { cnpj: string; nome: string; nomeFantasia?: string | null; inscricaoEstadual?: string | null; inscricaoMunicipal?: string | null; regimeTributario: string; endereco?: EnderecoFiscal | null };
  destinatario?: { cpfCnpj?: string | null; nome: string; email?: string | null; endereco?: EnderecoFiscal | null } | null;
  produtos: { codigo: string; descricao: string; ncm: string; cfop: string; cest?: string | null; unidade: string; quantidade: number; valorUnitario: number; desconto: number; valorTotal: number; origem: number; ean?: string | null }[];
  servicos: { codigoServico: string; aliquotaIss: number; discriminacao: string; valor: number }[];
  valorTotal: number;
  formaPagamento?: string | null;
}

export interface RetornoNota {
  status: 'PROCESSANDO' | 'AUTORIZADA' | 'REJEITADA';
  numero?: string;
  serie?: string;
  chave?: string;
  protocolo?: string;
  mensagem?: string;
  xml?: string;
}

export interface FiscalProvider {
  readonly nome: string;
  emitir(referencia: string, dados: DadosNota): Promise<RetornoNota>;
  consultar(referencia: string): Promise<RetornoNota>;
  cancelar(referencia: string, justificativa: string): Promise<{ ok: boolean; mensagem?: string; xml?: string }>;
  cartaCorrecao(referencia: string, texto: string): Promise<{ ok: boolean; mensagem?: string; xml?: string }>;
}

export const FISCAL_PROVIDER = Symbol('FISCAL_PROVIDER');

const UF_IBGE: Record<string, string> = {
  RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27', SE: '28', BA: '29',
  MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41', SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53',
};

/** Dígito verificador da chave de acesso (módulo 11, pesos 2 a 9). */
export function dvChave(chave43: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = chave43.length - 1; i >= 0; i--) {
    soma += Number(chave43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
}

export function montarChave(p: { uf?: string; data: Date; cnpj: string; modelo: '55' | '65'; serie: string; numero: number; codigo: number }): string {
  const aamm = `${String(p.data.getUTCFullYear()).slice(2)}${String(p.data.getUTCMonth() + 1).padStart(2, '0')}`;
  const base = `${UF_IBGE[p.uf ?? 'SP'] ?? '35'}${aamm}${p.cnpj.padStart(14, '0')}${p.modelo}${p.serie.padStart(3, '0')}${String(p.numero).padStart(9, '0')}1${String(p.codigo).padStart(8, '0')}`;
  return base + dvChave(base);
}

/**
 * Emissor simulado: autoriza na hora, gera chave de acesso com DV válido e um XML de exemplo.
 * Nada é enviado à SEFAZ ou à prefeitura. Para produção, implemente FiscalProvider para o
 * emissor escolhido (Focus NFe, PlugNotas, NFE.io...) e selecione em FISCAL_PROVIDER.
 */
export class FiscalMockProvider implements FiscalProvider {
  readonly nome = 'mock';
  private readonly notas = new Map<string, RetornoNota>();

  async emitir(ref: string, d: DadosNota): Promise<RetornoNota> {
    const agora = new Date();
    const chave =
      d.tipo === 'NFSE'
        ? undefined
        : montarChave({ uf: d.emitente.endereco?.uf, data: agora, cnpj: d.emitente.cnpj, modelo: d.tipo === 'NFE' ? '55' : '65', serie: d.serie, numero: d.numero, codigo: Math.floor(Math.random() * 1e8) });
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!-- SIMULADO: sem valor fiscal -->
<notaSimulada tipo="${d.tipo}" ambiente="${d.ambiente}">
  <numero>${d.numero}</numero><serie>${d.serie}</serie>${chave ? `<chave>${chave}</chave>` : ''}
  <emitente cnpj="${d.emitente.cnpj}">${escapar(d.emitente.nome)}</emitente>
  ${d.destinatario ? `<destinatario doc="${d.destinatario.cpfCnpj ?? ''}">${escapar(d.destinatario.nome)}</destinatario>` : ''}
  ${d.produtos.map((p) => `<produto ncm="${p.ncm}" cfop="${p.cfop}" qtd="${p.quantidade}" valor="${p.valorTotal}">${escapar(p.descricao)}</produto>`).join('\n  ')}
  ${d.servicos.map((s) => `<servico codigo="${s.codigoServico}" iss="${s.aliquotaIss}" valor="${s.valor}">${escapar(s.discriminacao)}</servico>`).join('\n  ')}
  <total>${d.valorTotal}</total><emitidaEm>${agora.toISOString()}</emitidaEm>
</notaSimulada>`;
    const r: RetornoNota = { status: 'AUTORIZADA', numero: String(d.numero), serie: d.serie, chave, protocolo: `MOCK${Date.now()}`, mensagem: 'Autorizada (simulação)', xml };
    this.notas.set(ref, r);
    return r;
  }

  async consultar(ref: string) {
    return this.notas.get(ref) ?? { status: 'AUTORIZADA' as const, mensagem: 'Simulação' };
  }

  async cancelar() {
    return { ok: true, mensagem: 'Cancelada (simulação)' };
  }

  async cartaCorrecao() {
    return { ok: true, mensagem: 'Carta de correção registrada (simulação)' };
  }
}

function escapar(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
