import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, StatusOS } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { CriptoService } from '../../common/cripto.service';
import { formatarMoeda } from '../../common/datas';
import { EventosService } from '../../common/eventos.service';
import { ItemDto, ItensService, totalComDesconto } from '../../common/itens';
import { paginar, PaginacaoDto } from '../../common/paginacao';
import { gerarPdf } from '../../common/pdf';
import { SequenciaService } from '../../common/sequencia.service';
import { StorageService } from '../../common/storage.service';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { MensageiroService } from '../mensagens/mensageiro.service';
import { NotificacoesService } from '../mensagens/notificacoes.service';
import { VendasService } from '../vendas/vendas.service';

/** Transições permitidas entre status da OS. */
export const TRANSICOES_OS: Record<StatusOS, StatusOS[]> = {
  ABERTA: ['EM_EXECUCAO', 'AGUARDANDO_PECA', 'CONCLUIDA', 'CANCELADA'],
  EM_EXECUCAO: ['AGUARDANDO_PECA', 'CONCLUIDA', 'CANCELADA'],
  AGUARDANDO_PECA: ['EM_EXECUCAO', 'CANCELADA'],
  CONCLUIDA: ['ENTREGUE', 'EM_EXECUCAO'],
  ENTREGUE: [],
  CANCELADA: [],
};

export interface DadosOS {
  clienteId: string;
  funcionarioId?: string;
  agendamentoId?: string;
  descricao?: string;
  equipamento?: string;
  checklist?: { item: string; feito: boolean }[];
  previsaoEntrega?: string;
  desconto?: number;
  itens?: ItemDto[];
}

@Injectable()
export class OrdensServicoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly itens: ItensService,
    private readonly sequencia: SequenciaService,
    private readonly storage: StorageService,
    private readonly vendas: VendasService,
    private readonly mensageiro: MensageiroService,
    private readonly notificacoes: NotificacoesService,
    private readonly eventos: EventosService,
    private readonly audit: AuditService,
  ) {}

  listar(tenantId: string, q: PaginacaoDto & { status?: StatusOS; clienteId?: string; funcionarioId?: string }) {
    const where: Prisma.OrdemServicoWhereInput = { tenantId };
    if (q.status) where.status = q.status;
    if (q.clienteId) where.clienteId = q.clienteId;
    if (q.funcionarioId) where.funcionarioId = q.funcionarioId;
    if (q.busca) where.OR = [...(/^\d+$/.test(q.busca) ? [{ numero: Number(q.busca) }] : []), { equipamento: { contains: q.busca, mode: 'insensitive' } }];
    return paginar(q, (p) => this.prisma.ordemServico.findMany({ where, orderBy: { createdAt: 'desc' }, ...p }), () => this.prisma.ordemServico.count({ where }));
  }

  async obter(tenantId: string, id: string) {
    const os = await this.prisma.ordemServico.findFirst({ where: { id, tenantId }, include: { itens: { orderBy: { ordem: 'asc' } } } });
    if (!os) throw new NotFoundException('Ordem de serviço não encontrada');
    return os;
  }

  async criar(tenantId: string, dto: DadosOS) {
    if (!(await this.prisma.cliente.count({ where: { id: dto.clienteId, tenantId, deletedAt: null } }))) throw new BadRequestException('Cliente inexistente');
    const id = await this.prisma.$transaction(async (tx) => {
      const m = dto.itens?.length ? await this.itens.montar(tx, tenantId, dto.itens) : { itens: [], subtotal: 0 };
      return this.criarComItens(tx, tenantId, { ...dto, itens: m.itens, subtotal: m.subtotal });
    });
    return this.obter(tenantId, id);
  }

  async criarComItens(
    tx: Tx,
    tenantId: string,
    d: Omit<DadosOS, 'itens' | 'funcionarioId' | 'descricao'> & { funcionarioId?: string | null; descricao?: string | null; orcamentoId?: string; itens: Omit<Prisma.ItemDocumentoCreateManyInput, 'ordemServicoId'>[]; subtotal: number },
  ) {
    const numero = await this.sequencia.proximo(tx, tenantId, 'os');
    const os = await tx.ordemServico.create({
      data: {
        tenantId,
        numero,
        clienteId: d.clienteId,
        funcionarioId: d.funcionarioId ?? null,
        orcamentoId: d.orcamentoId,
        agendamentoId: d.agendamentoId,
        descricao: d.descricao ?? null,
        equipamento: d.equipamento,
        checklist: (d.checklist ?? []) as Prisma.InputJsonValue,
        previsaoEntrega: d.previsaoEntrega ? new Date(d.previsaoEntrega) : undefined,
        subtotal: d.subtotal,
        desconto: d.desconto ?? 0,
        total: totalComDesconto(d.subtotal, d.desconto),
      },
    });
    if (d.itens.length) await tx.itemDocumento.createMany({ data: d.itens.map((i) => ({ ...i, tenantId, ordemServicoId: os.id, orcamentoId: null, vendaId: null })) });
    return os.id;
  }

  async atualizar(tenantId: string, id: string, dto: Partial<DadosOS>) {
    const os = await this.obter(tenantId, id);
    if (['ENTREGUE', 'CANCELADA'].includes(os.status) || os.vendaId) throw new UnprocessableEntityException('OS encerrada ou faturada não pode ser alterada');
    await this.prisma.$transaction(async (tx) => {
      let subtotal = os.subtotal;
      if (dto.itens) {
        const m = await this.itens.montar(tx, tenantId, dto.itens);
        subtotal = m.subtotal;
        await tx.itemDocumento.deleteMany({ where: { ordemServicoId: id } });
        if (m.itens.length) await tx.itemDocumento.createMany({ data: m.itens.map((i) => ({ ...i, ordemServicoId: id })) });
      }
      const desconto = dto.desconto ?? os.desconto;
      await tx.ordemServico.update({
        where: { id },
        data: {
          funcionarioId: dto.funcionarioId,
          descricao: dto.descricao,
          equipamento: dto.equipamento,
          checklist: dto.checklist as Prisma.InputJsonValue | undefined,
          previsaoEntrega: dto.previsaoEntrega ? new Date(dto.previsaoEntrega) : undefined,
          subtotal,
          desconto,
          total: totalComDesconto(subtotal, desconto),
        },
      });
    });
    return this.obter(tenantId, id);
  }

  async mudarStatus(tenantId: string, id: string, status: StatusOS, observacao: string | undefined, notificarCliente: boolean, usuarioId?: string) {
    const os = await this.obter(tenantId, id);
    if (!TRANSICOES_OS[os.status].includes(status)) throw new UnprocessableEntityException(`Não é possível ir de ${os.status} para ${status}`);
    if (status === 'CANCELADA' && os.vendaId) throw new UnprocessableEntityException('OS faturada: cancele a venda primeiro');
    await this.prisma.ordemServico.update({
      where: { id },
      data: {
        status,
        concluidaEm: status === 'CONCLUIDA' ? new Date() : undefined,
        descricao: observacao ? `${os.descricao ?? ''}\n[${status}] ${observacao}`.trim() : undefined,
      },
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: `STATUS_${status}`, entidade: 'OrdemServico', entidadeId: id, dados: { de: os.status, observacao } });
    if (status === 'CONCLUIDA') {
      if (notificarCliente) {
        const destino = await this.mensageiro.canalDoCliente(os.clienteId);
        const cliente = await this.prisma.cliente.findUnique({ where: { id: os.clienteId } });
        if (destino && cliente) {
          await this.notificacoes.agendar({ tenantId, ...destino, chaveModelo: 'os_concluida', variaveis: { cliente: cliente.nome, numero: os.numero, total: formatarMoeda(os.total) }, clienteId: os.clienteId, referencia: `os:${id}` });
        }
      }
      await this.eventos.emitir('os.concluida', { tenantId, ordemServicoId: id });
    }
    return this.obter(tenantId, id);
  }

  async adicionarFoto(tenantId: string, id: string, arquivo: { buffer: Buffer; mimetype: string }) {
    const os = await this.obter(tenantId, id);
    if (!/^image\/(png|jpe?g|webp)$/.test(arquivo.mimetype)) throw new BadRequestException('Envie PNG, JPG ou WEBP');
    const chave = await this.storage.salvar(`${tenantId}/os/${id}/${CriptoService.token(8)}.${arquivo.mimetype.split('/')[1]}`, arquivo.buffer);
    return this.prisma.ordemServico.update({ where: { id }, data: { fotos: [...os.fotos, chave] } });
  }

  /** Assinatura do cliente (imagem PNG em base64) na entrega. */
  async assinar(tenantId: string, id: string, imagemBase64: string) {
    await this.obter(tenantId, id);
    const dados = Buffer.from(imagemBase64.replace(/^data:image\/png;base64,/, ''), 'base64');
    if (dados.length < 100 || dados.length > 2_000_000) throw new BadRequestException('Assinatura inválida');
    const chave = await this.storage.salvar(`${tenantId}/os/${id}/assinatura.png`, dados);
    return this.prisma.ordemServico.update({ where: { id }, data: { assinatura: chave } });
  }

  /** Gera uma venda aberta com os itens da OS (serviços e peças) para cobrar o cliente. */
  async faturar(tenantId: string, id: string, usuarioId?: string) {
    const os = await this.obter(tenantId, id);
    if (os.vendaId) throw new UnprocessableEntityException('OS já faturada');
    if (os.status === 'CANCELADA') throw new UnprocessableEntityException('OS cancelada');
    if (!os.itens.length) throw new UnprocessableEntityException('OS sem itens');
    const vendaId = await this.prisma.$transaction(async (tx) => {
      const vendaId = await this.vendas.criarComItens(tx, tenantId, {
        clienteId: os.clienteId, funcionarioId: os.funcionarioId, orcamentoId: os.orcamentoId, desconto: os.desconto, observacoes: `OS nº ${os.numero}`, itens: this.itens.copiar(os.itens), subtotal: os.subtotal,
      });
      await tx.ordemServico.update({ where: { id }, data: { vendaId } });
      return vendaId;
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'FATURAR', entidade: 'OrdemServico', entidadeId: id, dados: { vendaId } });
    return this.vendas.obter(tenantId, vendaId);
  }

  async pdf(tenantId: string, id: string) {
    const os = await this.obter(tenantId, id);
    const [tenant, cliente] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      this.prisma.cliente.findUnique({ where: { id: os.clienteId } }),
    ]);
    const checklist = (os.checklist as { item: string; feito: boolean }[]).map((c) => `${c.feito ? '[x]' : '[ ]'} ${c.item}`).join('  ');
    return gerarPdf({
      titulo: `Ordem de serviço nº ${os.numero}`,
      empresa: { nome: tenant.nomeFantasia || tenant.nome, cpfCnpj: tenant.cpfCnpj, telefone: tenant.telefone, email: tenant.email },
      cliente,
      linhas: [['Status', os.status], ...(os.equipamento ? [['Equipamento', os.equipamento] as [string, string]] : []), ...(checklist ? [['Checklist', checklist] as [string, string]] : [])],
      itens: os.itens.map((i) => ({ ...i, quantidade: Number(i.quantidade) })),
      subtotal: os.subtotal,
      desconto: os.desconto,
      total: os.total,
      observacoes: os.descricao,
    });
  }
}
