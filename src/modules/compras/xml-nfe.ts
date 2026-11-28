/** Leitura do XML de NF-e de entrada (procNFe/NFe 4.00) sem dependências. */
export interface NfeEntrada {
  chave?: string;
  numero: string;
  serie: string;
  emitente: { cnpj: string; nome: string; nomeFantasia?: string };
  itens: { codigo: string; descricao: string; ean?: string; ncm?: string; cfop?: string; unidade: string; quantidade: number; valorUnitario: number; valorTotal: number }[];
  valorTotal: number;
  duplicatas: { numero: string; vencimento: string; valor: number }[];
}

function tag(xml: string, nome: string): string | undefined {
  const m = xml.match(new RegExp(`<${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</${nome}>`));
  return m?.[1]?.trim();
}

function todas(xml: string, nome: string): string[] {
  return [...xml.matchAll(new RegExp(`<${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</${nome}>`, 'g'))].map((m) => m[1]);
}

const centavos = (v?: string) => Math.round(Number(v ?? 0) * 100);

export function lerNfe(xml: string): NfeEntrada {
  const inf = tag(xml, 'infNFe');
  if (!inf) throw new Error('XML não parece uma NF-e (infNFe ausente)');
  const chave = xml.match(/<infNFe[^>]*Id="NFe(\d{44})"/)?.[1];
  const ide = tag(inf, 'ide') ?? '';
  const emit = tag(inf, 'emit') ?? '';
  const ean = (v?: string) => (v && /^\d{8,14}$/.test(v) ? v : undefined);
  return {
    chave,
    numero: tag(ide, 'nNF') ?? '',
    serie: tag(ide, 'serie') ?? '',
    emitente: { cnpj: tag(emit, 'CNPJ') ?? tag(emit, 'CPF') ?? '', nome: tag(emit, 'xNome') ?? '', nomeFantasia: tag(emit, 'xFant') },
    itens: todas(inf, 'det').map((det) => {
      const p = tag(det, 'prod') ?? '';
      return {
        codigo: tag(p, 'cProd') ?? '',
        descricao: tag(p, 'xProd') ?? '',
        ean: ean(tag(p, 'cEAN')),
        ncm: tag(p, 'NCM'),
        cfop: tag(p, 'CFOP'),
        unidade: tag(p, 'uCom') ?? 'UN',
        quantidade: Number(tag(p, 'qCom') ?? 0),
        valorUnitario: centavos(tag(p, 'vUnCom')),
        valorTotal: centavos(tag(p, 'vProd')),
      };
    }),
    valorTotal: centavos(tag(tag(inf, 'ICMSTot') ?? '', 'vNF')),
    duplicatas: todas(inf, 'dup').map((d) => ({ numero: tag(d, 'nDup') ?? '', vencimento: tag(d, 'dVenc') ?? '', valor: centavos(tag(d, 'vDup')) })),
  };
}
