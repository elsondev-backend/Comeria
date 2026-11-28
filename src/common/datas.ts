/** Utilitários de data com fuso horário do tenant (sem dependências externas). */

function partes(data: Date, tz: string) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const p: Record<string, number> = {};
  for (const { type, value } of fmt.formatToParts(data)) {
    if (type !== 'literal') p[type] = Number(value);
  }
  return p as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/** Diferença em ms entre o horário local do fuso e UTC naquele instante. */
export function offsetMs(data: Date, tz: string): number {
  const p = partes(data, tz);
  const comoUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return comoUtc - Math.floor(data.getTime() / 1000) * 1000;
}

/** Converte "YYYY-MM-DD" + "HH:MM" no fuso informado para um instante UTC. */
export function localParaUtc(dia: string, hora: string, tz: string): Date {
  const [y, m, d] = dia.split('-').map(Number);
  const [h, min] = hora.split(':').map(Number);
  const palpite = Date.UTC(y, m - 1, d, h, min);
  let r = palpite - offsetMs(new Date(palpite), tz);
  r = palpite - offsetMs(new Date(r), tz);
  return new Date(r);
}

/** Data local (YYYY-MM-DD) de um instante no fuso informado. */
export function diaLocal(data: Date, tz: string): string {
  const p = partes(data, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Hora local (HH:MM) de um instante no fuso informado. */
export function horaLocal(data: Date, tz: string): string {
  const p = partes(data, tz);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** Dia da semana (0 = domingo) de uma data "YYYY-MM-DD". */
export function diaSemana(dia: string): number {
  const [y, m, d] = dia.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function somarDias(data: Date, dias: number): Date {
  return new Date(data.getTime() + dias * 86_400_000);
}

export function somarMinutos(data: Date, min: number): Date {
  return new Date(data.getTime() + min * 60_000);
}

/** Data (sem hora) em UTC a partir de "YYYY-MM-DD", para colunas @db.Date. */
export function dataPura(dia: string): Date {
  return new Date(`${dia}T00:00:00.000Z`);
}

export function minutosDe(hora: string): number {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

export function formatarData(data: Date, tz = 'America/Sao_Paulo'): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: tz, dateStyle: 'short' }).format(data);
}

export function formatarDataHora(data: Date, tz = 'America/Sao_Paulo'): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(data);
}

export function formatarMoeda(centavos: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(centavos / 100);
}
