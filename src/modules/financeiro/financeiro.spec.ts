import { dividirParcelas, lerOfx } from './ofx';

describe('financeiro', () => {
  it('divide parcelas sem perder centavos', () => {
    expect(dividirParcelas(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(dividirParcelas(10000, 3).reduce((a, b) => a + b)).toBe(10000);
  });

  it('lê transações de OFX', () => {
    const ofx = `<OFX><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261201120000[-3:BRT]<TRNAMT>150.00<FITID>abc1<MEMO>PIX RECEBIDO
</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202<TRNAMT>-89,90<FITID>abc2<NAME>FORNECEDOR X
</STMTTRN></BANKTRANLIST></OFX>`;
    expect(lerOfx(ofx)).toEqual([
      { id: 'abc1', data: '2026-12-01', valor: 15000, descricao: 'PIX RECEBIDO' },
      { id: 'abc2', data: '2026-12-02', valor: -8990, descricao: 'FORNECEDOR X' },
    ]);
  });
});
