export interface TransacaoOfx {
  id: string;
  data: string; // YYYY-MM-DD
  valor: number; // centavos, negativo = débito
  descricao: string;
}

/** Leitor simples de OFX (SGML ou XML): extrai as transações STMTTRN. */
export function lerOfx(ofx: string): TransacaoOfx[] {
  const blocos = ofx.split(/<STMTTRN>/i).slice(1);
  const campo = (b: string, nome: string) => {
    const m = b.match(new RegExp(`<${nome}>([^<\\r\\n]*)`, 'i'));
    return m ? m[1].trim() : '';
  };
  return blocos.map((b) => {
    const dt = campo(b, 'DTPOSTED');
    const valor = Math.round(Number(campo(b, 'TRNAMT').replace(',', '.')) * 100);
    return {
      id: campo(b, 'FITID'),
      data: `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}`,
      valor,
      descricao: campo(b, 'MEMO') || campo(b, 'NAME'),
    };
  });
}

/** Divide um valor em parcelas; a diferença de arredondamento vai para a primeira. */
export function dividirParcelas(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const resto = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i === 0 ? resto : 0));
}
