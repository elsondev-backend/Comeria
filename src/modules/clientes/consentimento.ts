export type TipoConsentimento = 'whatsapp' | 'email' | 'marketing' | 'fidelidade';

/**
 * Mensagens de atendimento (lembrete, orçamento, cobrança) usam base legal de execução de contrato
 * e saem salvo recusa explícita. Marketing e fidelidade exigem aceite explícito.
 */
export function podeContatar(consentimentos: unknown, tipo: TipoConsentimento): boolean {
  const c = (consentimentos ?? {}) as Record<string, { aceito?: boolean } | undefined>;
  const registro = c[tipo];
  if (tipo === 'marketing' || tipo === 'fidelidade') return registro?.aceito === true;
  return registro?.aceito !== false;
}
