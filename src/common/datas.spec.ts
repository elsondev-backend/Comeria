import { diaLocal, diaSemana, horaLocal, localParaUtc } from './datas';

describe('datas', () => {
  it('converte horário local de São Paulo (UTC-3) para UTC', () => {
    expect(localParaUtc('2026-12-01', '09:00', 'America/Sao_Paulo').toISOString()).toBe('2026-12-01T12:00:00.000Z');
  });

  it('volta para dia e hora locais', () => {
    const d = new Date('2026-12-01T02:30:00.000Z');
    expect(diaLocal(d, 'America/Sao_Paulo')).toBe('2026-11-30');
    expect(horaLocal(d, 'America/Sao_Paulo')).toBe('23:30');
  });

  it('calcula dia da semana', () => {
    expect(diaSemana('2026-11-29')).toBe(0); // domingo
  });
});
