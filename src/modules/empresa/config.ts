/** Configuração por empresa, guardada em Tenant.config (JSON) e mesclada com os padrões. */
export interface ConfigEmpresa {
  lembretes: {
    /** Enviar confirmação logo após o agendamento */
    confirmacao: boolean;
    /** Horas antes do atendimento para enviar lembretes */
    horasAntes: number[];
  };
  /** Janela em que mensagens automáticas podem sair (horário local) */
  horarioMensagens: { inicio: string; fim: string };
  feedback: { ativo: boolean; horasDepois: number };
  cobranca: { ativo: boolean; diasAntes: number; diasDepois: number[] };
  orcamento: { validadeDias: number; followupDias: number };
  fidelidade: { ativo: boolean; pontosPorReal: number; validadeDias: number; avisoDiasAntes: number };
  fiscal: { emitirAutomatico: boolean; serieNfe: string; serieNfce: string; ambiente: 'homologacao' | 'producao' };
  estoque: { permitirNegativo: boolean };
  aniversario: { ativo: boolean };
  retorno: { ativo: boolean };
  /** Phone number ID do WhatsApp Cloud API desta empresa */
  whatsappPhoneNumberId?: string;
}

export const CONFIG_PADRAO: ConfigEmpresa = {
  lembretes: { confirmacao: true, horasAntes: [24, 2] },
  horarioMensagens: { inicio: '08:00', fim: '20:00' },
  feedback: { ativo: true, horasDepois: 2 },
  cobranca: { ativo: true, diasAntes: 1, diasDepois: [3] },
  orcamento: { validadeDias: 7, followupDias: 3 },
  fidelidade: { ativo: false, pontosPorReal: 1, validadeDias: 365, avisoDiasAntes: 7 },
  fiscal: { emitirAutomatico: false, serieNfe: '1', serieNfce: '1', ambiente: 'homologacao' },
  estoque: { permitirNegativo: false },
  aniversario: { ativo: false },
  retorno: { ativo: true },
};

function mesclar<T>(base: T, extra: unknown): T {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(extra as Record<string, unknown>)) {
    const b = out[k];
    out[k] = b && typeof b === 'object' && !Array.isArray(b) ? mesclar(b, v) : v;
  }
  return out as T;
}

export function configDe(tenant: { config: unknown }): ConfigEmpresa {
  return mesclar(CONFIG_PADRAO, tenant.config);
}

export { mesclar };
