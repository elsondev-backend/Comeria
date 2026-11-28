import { lerCsv, reaisParaCentavos } from './catalogo.service';

describe('catálogo: importação', () => {
  it('converte reais em centavos', () => {
    expect(reaisParaCentavos('19,90')).toBe(1990);
    expect(reaisParaCentavos('1.234,56')).toBe(123456);
    expect(reaisParaCentavos('7.5')).toBe(750);
    expect(reaisParaCentavos('R$ 10')).toBe(1000);
  });

  it('lê CSV com ponto e vírgula', () => {
    expect(lerCsv('nome;sku;precoVenda\nShampoo;SH1;29,90\n')).toEqual([{ nome: 'Shampoo', sku: 'SH1', precoVenda: '29,90' }]);
  });
});
