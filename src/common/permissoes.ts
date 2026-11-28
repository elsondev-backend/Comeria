import { Papel } from '@prisma/client';

/**
 * Permissões no formato "recurso:acao". Um papel concede padrões como "vendas:*" ou "*".
 * Recursos: empresa, usuarios, cadastros, catalogo, estoque, compras, orcamentos, os, vendas,
 * agenda, financeiro, pagamentos, fiscal, mensagens, feedback, fidelidade, marketing, relatorios, lgpd.
 */
export const PERMISSOES_POR_PAPEL: Record<Papel, string[]> = {
  DONO: ['*'],
  GERENTE: [
    'empresa:ler', 'usuarios:ler', 'cadastros:*', 'catalogo:*', 'estoque:*', 'compras:*', 'orcamentos:*',
    'os:*', 'vendas:*', 'agenda:*', 'financeiro:*', 'pagamentos:*', 'fiscal:*', 'mensagens:*',
    'feedback:*', 'fidelidade:*', 'marketing:*', 'relatorios:*', 'lgpd:*',
  ],
  ATENDENTE: [
    'cadastros:*', 'catalogo:ler', 'estoque:ler', 'orcamentos:*', 'os:*', 'vendas:*', 'agenda:*',
    'pagamentos:criar', 'pagamentos:ler', 'mensagens:*', 'feedback:ler', 'fidelidade:*', 'fiscal:ler',
  ],
  TECNICO: ['cadastros:ler', 'catalogo:ler', 'estoque:ler', 'os:*', 'agenda:ler', 'orcamentos:ler'],
  FINANCEIRO: [
    'cadastros:ler', 'catalogo:ler', 'estoque:ler', 'compras:*', 'vendas:ler', 'orcamentos:ler',
    'financeiro:*', 'pagamentos:*', 'fiscal:*', 'relatorios:*',
  ],
};

export function temPermissao(papel: Papel, permissao: string): boolean {
  const [recurso] = permissao.split(':');
  return PERMISSOES_POR_PAPEL[papel].some(
    (p) => p === '*' || p === permissao || p === `${recurso}:*`,
  );
}
