import { dvChave, montarChave } from './provedor';

describe('chave de acesso', () => {
  it('calcula o DV pelo módulo 11', () => {
    // Exemplo do Manual de Orientação do Contribuinte
    expect(dvChave('5206043300991100250655012000000780026730161')).toBe(5);
  });

  it('monta chave com 44 dígitos', () => {
    const c = montarChave({ uf: 'SP', data: new Date('2026-12-01T00:00:00Z'), cnpj: '11222333000181', modelo: '65', serie: '1', numero: 42, codigo: 12345678 });
    expect(c).toHaveLength(44);
    expect(c.startsWith('352612')).toBe(true);
    expect(dvChave(c.slice(0, 43))).toBe(Number(c[43]));
  });
});
