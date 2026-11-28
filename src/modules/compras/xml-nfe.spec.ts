import { lerNfe } from './xml-nfe';

const XML = `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe35261211222333000181550010000012341000012345" versao="4.00">
<ide><serie>1</serie><nNF>1234</nNF></ide>
<emit><CNPJ>11222333000181</CNPJ><xNome>Distribuidora Exemplo LTDA</xNome><xFant>Distrib</xFant></emit>
<det nItem="1"><prod><cProd>A1</cProd><cEAN>7891234567895</cEAN><xProd>Shampoo 1L</xProd><NCM>33051000</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10.0000</qCom><vUnCom>12.5000</vUnCom><vProd>125.00</vProd></prod></det>
<det nItem="2"><prod><cProd>B2</cProd><cEAN>SEM GTIN</cEAN><xProd>Toalha</xProd><NCM>63026000</NCM><CFOP>5102</CFOP><uCom>PC</uCom><qCom>5</qCom><vUnCom>8.00</vUnCom><vProd>40.00</vProd></prod></det>
<total><ICMSTot><vNF>165.00</vNF></ICMSTot></total>
<cobr><dup><nDup>001</nDup><dVenc>2026-12-28</dVenc><vDup>82.50</vDup></dup><dup><nDup>002</nDup><dVenc>2027-01-27</dVenc><vDup>82.50</vDup></dup></cobr>
</infNFe></NFe></nfeProc>`;

describe('leitura de NF-e de entrada', () => {
  it('extrai emitente, itens e duplicatas', () => {
    const n = lerNfe(XML);
    expect(n.chave).toBe('35261211222333000181550010000012341000012345');
    expect(n.emitente.cnpj).toBe('11222333000181');
    expect(n.itens).toHaveLength(2);
    expect(n.itens[0]).toMatchObject({ codigo: 'A1', ean: '7891234567895', quantidade: 10, valorUnitario: 1250, valorTotal: 12500 });
    expect(n.itens[1].ean).toBeUndefined();
    expect(n.valorTotal).toBe(16500);
    expect(n.duplicatas).toEqual([
      { numero: '001', vencimento: '2026-12-28', valor: 8250 },
      { numero: '002', vencimento: '2027-01-27', valor: 8250 },
    ]);
  });
});
