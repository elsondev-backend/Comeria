import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { dataPura } from '../../common/datas';
import { PaginacaoDto, paginar } from '../../common/paginacao';
import { PrismaService } from '../../prisma/prisma.service';
import { AtualizarClienteDto, ConsentimentosDto, CriarClienteDto } from './clientes.dto';

@Injectable()
export class ClientesService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  listar(tenantId: string, q: PaginacaoDto) {
    const where: Prisma.ClienteWhereInput = { tenantId, deletedAt: null };
    if (q.busca) {
      const digitos = q.busca.replace(/\D/g, '');
      where.OR = [
        { nome: { contains: q.busca, mode: 'insensitive' } },
        { email: { contains: q.busca, mode: 'insensitive' } },
        ...(digitos ? [{ cpfCnpj: { contains: digitos } }, { telefone: { contains: digitos } }] : []),
      ];
    }
    return paginar(q, (p) => this.prisma.cliente.findMany({ where, orderBy: { nome: 'asc' }, ...p }), () => this.prisma.cliente.count({ where }));
  }

  async obter(tenantId: string, id: string) {
    const c = await this.prisma.cliente.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!c) throw new NotFoundException('Cliente não encontrado');
    return c;
  }

  criar(tenantId: string, dto: CriarClienteDto) {
    return this.prisma.cliente.create({ data: this.dados(tenantId, dto) as Prisma.ClienteUncheckedCreateInput });
  }

  async atualizar(tenantId: string, id: string, dto: AtualizarClienteDto) {
    await this.obter(tenantId, id);
    return this.prisma.cliente.update({ where: { id }, data: this.dados(tenantId, dto) });
  }

  async remover(tenantId: string, id: string) {
    await this.obter(tenantId, id);
    await this.prisma.cliente.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  async atualizarConsentimentos(tenantId: string, id: string, dto: ConsentimentosDto, usuarioId?: string) {
    const c = await this.obter(tenantId, id);
    const atuais = (c.consentimentos ?? {}) as Record<string, unknown>;
    const agora = new Date().toISOString();
    for (const tipo of ['whatsapp', 'email', 'marketing', 'fidelidade'] as const) {
      if (dto[tipo] !== undefined) atuais[tipo] = { aceito: dto[tipo], em: agora, origem: dto.origem ?? 'api' };
    }
    const atualizado = await this.prisma.cliente.update({ where: { id }, data: { consentimentos: atuais as Prisma.InputJsonValue } });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CONSENTIMENTO', entidade: 'Cliente', entidadeId: id, dados: dto });
    return atualizado.consentimentos;
  }

  async historico(tenantId: string, id: string) {
    await this.obter(tenantId, id);
    const [vendas, ordensServico, orcamentos, agendamentos, feedbacks, pontos] = await Promise.all([
      this.prisma.venda.findMany({ where: { tenantId, clienteId: id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.ordemServico.findMany({ where: { tenantId, clienteId: id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.orcamento.findMany({ where: { tenantId, clienteId: id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.agendamento.findMany({ where: { tenantId, clienteId: id }, orderBy: { inicio: 'desc' }, take: 50 }),
      this.prisma.feedback.findMany({ where: { tenantId, clienteId: id }, orderBy: { solicitadoEm: 'desc' }, take: 50 }),
      this.prisma.movimentoPontos.aggregate({ where: { tenantId, clienteId: id }, _sum: { pontos: true } }),
    ]);
    const totalGasto = vendas.filter((v) => v.status === 'FINALIZADA').reduce((s, v) => s + v.total, 0);
    return { totalGasto, saldoPontos: pontos._sum.pontos ?? 0, vendas, ordensServico, orcamentos, agendamentos, feedbacks };
  }

  /** LGPD: exporta todos os dados pessoais e o histórico do titular. */
  async exportarDados(tenantId: string, id: string, usuarioId: string) {
    const cliente = await this.prisma.cliente.findFirst({ where: { id, tenantId } });
    if (!cliente) throw new NotFoundException('Cliente não encontrado');
    const [historico, conversas, notificacoes, pontos, resgates] = await Promise.all([
      this.historico(tenantId, id).catch(() => null),
      this.prisma.conversa.findMany({ where: { tenantId, clienteId: id }, include: { mensagens: true } }),
      this.prisma.notificacao.findMany({ where: { tenantId, clienteId: id } }),
      this.prisma.movimentoPontos.findMany({ where: { tenantId, clienteId: id } }),
      this.prisma.resgate.findMany({ where: { tenantId, clienteId: id } }),
    ]);
    await this.audit.registrar({ tenantId, usuarioId, acao: 'LGPD_EXPORTAR', entidade: 'Cliente', entidadeId: id });
    return { geradoEm: new Date(), cliente, historico, conversas, notificacoes, pontos, resgates };
  }

  /**
   * LGPD: anonimiza o titular. Mantém vendas e notas (obrigação fiscal), mas remove
   * identificação, conversas e mensagens agendadas.
   */
  async anonimizar(tenantId: string, id: string, usuarioId: string) {
    await this.prisma.cliente.findFirstOrThrow({ where: { id, tenantId } });
    await this.prisma.$transaction(async (tx) => {
      await tx.cliente.update({
        where: { id },
        data: {
          nome: 'Cliente anonimizado',
          cpfCnpj: null,
          email: null,
          telefone: null,
          dataNascimento: null,
          endereco: Prisma.DbNull,
          observacoes: null,
          consentimentos: {},
          anonimizadoEm: new Date(),
          deletedAt: new Date(),
        },
      });
      await tx.conversa.deleteMany({ where: { tenantId, clienteId: id } });
      await tx.notificacao.updateMany({ where: { tenantId, clienteId: id, status: 'AGENDADA' }, data: { status: 'CANCELADA' } });
      await tx.notificacao.updateMany({ where: { tenantId, clienteId: id }, data: { destino: '', variaveis: {} } });
      await tx.feedback.updateMany({ where: { tenantId, clienteId: id }, data: { comentario: null } });
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'LGPD_ANONIMIZAR', entidade: 'Cliente', entidadeId: id });
  }

  private dados(tenantId: string, dto: AtualizarClienteDto) {
    const { dataNascimento, endereco, ...resto } = dto;
    return {
      ...resto,
      tenantId,
      ...(dataNascimento !== undefined ? { dataNascimento: dataNascimento ? dataPura(dataNascimento) : null } : {}),
      ...(endereco !== undefined ? { endereco: endereco as Prisma.InputJsonValue } : {}),
    };
  }
}
