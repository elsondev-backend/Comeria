import { crc16, gerarBrCode } from './brcode';

describe('BR Code Pix', () => {
  it('calcula CRC16-CCITT', () => {
    expect(crc16('123456789')).toBe('29B1');
  });

  it('gera payload com campos obrigatórios e CRC válido', () => {
    const p = gerarBrCode({ chave: '+5511999998888', nome: 'Salão Bela Vista', cidade: 'São Paulo', valorCentavos: 1990, txid: 'VENDA42' });
    expect(p.startsWith('000201')).toBe(true);
    expect(p).toContain('0014br.gov.bcb.pix');
    expect(p).toContain('540519.90');
    expect(p).toContain('5916SALAO BELA VISTA');
    expect(p).toContain('6009SAO PAULO');
    expect(p).toContain('0507VENDA42');
    expect(crc16(p.slice(0, -4))).toBe(p.slice(-4));
  });
});
