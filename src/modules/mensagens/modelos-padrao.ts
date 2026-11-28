/**
 * Textos padrão das mensagens automáticas. Cada empresa pode sobrescrever em /modelos-mensagem.
 * Variáveis: {{caminho.da.variavel}}. Para WhatsApp fora da janela de 24h, configure "modeloExterno"
 * com o nome do modelo aprovado na Meta; os parâmetros seguem a ordem de "parametros".
 */
export interface ModeloPadrao {
  assunto?: string;
  corpo: string;
  /** Ordem das variáveis passadas ao modelo aprovado na Meta ({{1}}, {{2}}, ...) */
  parametros: string[];
  /** Mensagens não urgentes respeitam o horário comercial configurado */
  respeitarHorario?: boolean;
}

export const MODELOS_PADRAO: Record<string, ModeloPadrao> = {
  agendamento_confirmacao: {
    assunto: 'Agendamento: {{servico}} em {{data}}',
    corpo: 'Olá, {{cliente}}! Seu horário de {{servico}} com {{funcionario}} está marcado para {{data}} às {{hora}}.\nResponda 1 para CONFIRMAR ou 2 para CANCELAR.',
    parametros: ['cliente', 'servico', 'funcionario', 'data', 'hora'],
  },
  agendamento_lembrete: {
    assunto: 'Lembrete: {{servico}} em {{data}} às {{hora}}',
    corpo: 'Oi, {{cliente}}! Lembrando do seu horário de {{servico}} em {{data}} às {{hora}} com {{funcionario}}.\nResponda 1 para CONFIRMAR ou 2 para CANCELAR.',
    parametros: ['cliente', 'servico', 'data', 'hora', 'funcionario'],
  },
  agendamento_confirmado: {
    corpo: 'Obrigado, {{cliente}}! Seu horário de {{data}} às {{hora}} está confirmado.',
    parametros: ['cliente', 'data', 'hora'],
  },
  agendamento_cancelado: {
    assunto: 'Agendamento cancelado',
    corpo: '{{cliente}}, seu horário de {{servico}} em {{data}} às {{hora}} foi cancelado. Se quiser remarcar, é só responder esta mensagem.',
    parametros: ['cliente', 'servico', 'data', 'hora'],
  },
  feedback_solicitacao: {
    assunto: 'Como foi seu atendimento?',
    corpo: 'Oi, {{cliente}}! Como foi seu atendimento de {{servico}} hoje? Responda com uma nota de 1 a 5 (5 = excelente).',
    parametros: ['cliente', 'servico'],
  },
  feedback_comentario: {
    corpo: 'Obrigado pela nota {{nota}}! Quer deixar um comentário? É só escrever aqui (ou responda NÃO).',
    parametros: ['nota'],
  },
  feedback_agradecimento: {
    corpo: 'Muito obrigado pelo seu retorno, {{cliente}}! Ele nos ajuda a melhorar.',
    parametros: ['cliente'],
  },
  orcamento_envio: {
    assunto: 'Orçamento nº {{numero}} - {{empresa}}',
    corpo: 'Olá, {{cliente}}! Segue o orçamento nº {{numero}} no valor de {{total}}, válido até {{validade}}.\nVeja e aprove por aqui: {{link}}',
    parametros: ['cliente', 'numero', 'total', 'validade', 'link'],
  },
  orcamento_followup: {
    assunto: 'Seu orçamento nº {{numero}} vence em {{validade}}',
    corpo: 'Oi, {{cliente}}! Seu orçamento nº {{numero}} ({{total}}) vale até {{validade}}. Ficou alguma dúvida? {{link}}',
    parametros: ['cliente', 'numero', 'total', 'validade', 'link'],
    respeitarHorario: true,
  },
  cobranca_lembrete: {
    assunto: 'Lembrete de pagamento: {{descricao}}',
    corpo: 'Olá, {{cliente}}! Lembrete: {{descricao}} no valor de {{valor}} vence em {{vencimento}}.{{pagamento}}',
    parametros: ['cliente', 'descricao', 'valor', 'vencimento', 'pagamento'],
    respeitarHorario: true,
  },
  cobranca_vencida: {
    assunto: 'Pagamento em aberto: {{descricao}}',
    corpo: 'Olá, {{cliente}}. Consta em aberto {{descricao}} no valor de {{valor}}, vencido em {{vencimento}}.{{pagamento}}\nSe já pagou, desconsidere.',
    parametros: ['cliente', 'descricao', 'valor', 'vencimento', 'pagamento'],
    respeitarHorario: true,
  },
  pagamento_pix: {
    assunto: 'Pagamento via Pix - {{valor}}',
    corpo: 'Olá, {{cliente}}! Para pagar {{valor}} via Pix, use o código copia e cola abaixo:\n\n{{copiaECola}}',
    parametros: ['cliente', 'valor', 'copiaECola'],
  },
  pagamento_link: {
    assunto: 'Link de pagamento - {{valor}}',
    corpo: 'Olá, {{cliente}}! Pague {{valor}} no cartão pelo link: {{link}}',
    parametros: ['cliente', 'valor', 'link'],
  },
  pagamento_confirmado: {
    assunto: 'Pagamento recebido',
    corpo: 'Recebemos seu pagamento de {{valor}}. Obrigado, {{cliente}}!',
    parametros: ['valor', 'cliente'],
  },
  nota_fiscal: {
    assunto: 'Nota fiscal nº {{numero}} - {{empresa}}',
    corpo: 'Olá, {{cliente}}! Segue sua nota fiscal nº {{numero}} no valor de {{valor}}. Chave: {{chave}}',
    parametros: ['cliente', 'numero', 'valor', 'chave'],
  },
  os_concluida: {
    assunto: 'Ordem de serviço nº {{numero}} concluída',
    corpo: 'Olá, {{cliente}}! Sua ordem de serviço nº {{numero}} foi concluída e está pronta. Total: {{total}}.',
    parametros: ['cliente', 'numero', 'total'],
  },
  aniversario: {
    assunto: 'Feliz aniversário, {{cliente}}!',
    corpo: 'Feliz aniversário, {{cliente}}! 🎉 A equipe {{empresa}} deseja um ótimo dia.',
    parametros: ['cliente', 'empresa'],
    respeitarHorario: true,
  },
  retorno_servico: {
    assunto: 'Que tal agendar seu próximo {{servico}}?',
    corpo: 'Oi, {{cliente}}! Já faz {{dias}} dias do seu último {{servico}}. Quer agendar um horário? É só responder esta mensagem.',
    parametros: ['cliente', 'dias', 'servico'],
    respeitarHorario: true,
  },
  pontos_expirando: {
    assunto: 'Seus pontos vão expirar',
    corpo: 'Oi, {{cliente}}! Você tem {{pontos}} pontos que expiram em {{data}}. Aproveite para trocar por recompensas!',
    parametros: ['cliente', 'pontos', 'data'],
    respeitarHorario: true,
  },
  pontos_creditados: {
    corpo: 'Você ganhou {{pontos}} pontos na {{empresa}}! Saldo atual: {{saldo}} pontos.',
    parametros: ['pontos', 'empresa', 'saldo'],
    respeitarHorario: true,
  },
  cotacao_fornecedor: {
    assunto: 'Cotação de compra nº {{numero}} - {{empresa}}',
    corpo: 'Olá, {{fornecedor}}! A {{empresa}} solicita cotação nº {{numero}}:\n{{itens}}\nResponda pelo link: {{link}}',
    parametros: ['fornecedor', 'empresa', 'numero', 'itens', 'link'],
  },
  estoque_minimo: {
    assunto: 'Produtos abaixo do estoque mínimo',
    corpo: 'Os seguintes produtos estão abaixo do estoque mínimo:\n{{itens}}',
    parametros: ['itens'],
  },
  feedback_negativo: {
    assunto: 'Feedback negativo recebido',
    corpo: '{{cliente}} avaliou o atendimento de {{servico}} com nota {{nota}}. Comentário: {{comentario}}',
    parametros: ['cliente', 'servico', 'nota', 'comentario'],
  },
  sair_confirmado: {
    corpo: 'Pronto, você não receberá mais mensagens automáticas da {{empresa}}. Para voltar, responda VOLTAR.',
    parametros: ['empresa'],
  },
};

export function renderizar(texto: string, variaveis: Record<string, unknown>): string {
  return texto.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, caminho: string) => {
    const v = caminho.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), variaveis);
    return v === undefined || v === null ? '' : String(v);
  });
}
