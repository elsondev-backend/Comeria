import { BadRequestException, forwardRef, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Canal, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { CriptoService } from '../../common/cripto.service';
import { dataPura, diaLocal, formatarData, formatarMoeda, somarDias } from '../../common/datas';
import { EventosService } from '../../common/eventos.service';
import { ItensService, totalComDesconto } from '../../common/itens';
import { paginar } from '../../common/paginacao';
import { gerarPdf } from '../../common/pdf';
import { SequenciaService } from '../../common/sequencia.service';
import { StorageService } from '../../common/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { configDe } from '../empresa/config';
import { MensageiroService } from '../mensagens/mensageiro.service';
import { NotificacoesService } from '../mensagens/notificacoes.service';
import { OrdensServicoService } from '../ordens-servico/ordens-servico.service';
import { VendasService } from '../vendas/vendas.service';
import { AtualizarOrcamentoDto, CriarOrcamentoDto, FiltroOrcamentoDto } from './orcamentos.dto';

@Injectable()
export class OrcamentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly itens: ItensService,
    private readonly sequencia: SequenciaService,
    private readonly storage: StorageService,
    private readonly mensageiro: MensageiroService,
    private readonly notificacoes: NotificacoesService,
    private readonly vendas: VendasService,
    @Inject(forwardRef(() => OrdensServicoService)) private readonly os: OrdensServicoService,
    private readonly eventos: EventosService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  listar(tenantId: string, q: FiltroOrcamentoDto) {
    const where: Prisma.OrcamentoWhereInput = { tenantId };
    if (q.status) where.status = q.status;
    if (q.clienteId) where.clienteId = q.clienteId;
    if (q.busca && /^\d+$/.test(q.busca)) where.numero = Number(q.busca);
    return paginar(q, (p) => this.prisma.orcamento.findMany({ where, orderBy: { createdAt: 'desc' }, ...p }), () => this.prisma.orcamento.count({ where }));
  }

  async obter(tenantId: string, id: string) {
    const o = await this.prisma.orcamento.findFirst({ where: { id, tenantId }, include: { itens: { orderBy: { ordem: 'asc' } } } });
    if (!o) throw new NotFoundException('Orçamento não encontrado');
    return o;
  }

  async criar(tenantId: string, dto: CriarOrcamentoDto) {
    const [cliente, tenant] = await Promise.all([
      this.prisma.cliente.findFirst({ where: { id: dto.clienteId, tenantId, deletedAt: null } }),
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
    ]);
    if (!cliente) throw new BadRequestException('Cliente inexistente');
    const validoAte = dto.validoAte ?? diaLocal(somarDias(new Date(), configDe(tenant).orcamento.validadeDias), tenant.fusoHorario);
    const id = await this.prisma.$transaction(async (tx) => {
      const { itens, subtotal } = await this.itens.montar(tx, tenantId, dto.itens);
      const numero = await this.sequencia.proximo(tx, tenantId, 'orcamento');
      const o = await tx.orcamento.create({
        data: {
          tenantId,
          numero,
          clienteId: dto.clienteId,
          funcionarioId: dto.funcionarioId,
          validoAte: dataPura(validoAte),
          observacoes: dto.observacoes,
          subtotal,
          desconto: dto.desconto ?? 0,
          total: totalComDesconto(subtotal, dto.desconto),
          tokenPublico: CriptoService.token(18),
        },
      });
      await tx.itemDocumento.createMany({ data: itens.map((i) => ({ ...i, orcamentoId: o.id })) });
      return o.id;
    });
    return this.obter(tenantId, id);
  }

  async atualizar(tenantId: string, id: string, dto: AtualizarOrcamentoDto) {
    const o = await this.obter(tenantId, id);
    if (!['RASCUNHO', 'ENVIADO'].includes(o.status)) throw new UnprocessableEntityException(`Orçamento ${o.status} não pode ser alterado`);
    await this.prisma.$transaction(async (tx) => {
      let subtotal = o.subtotal;
      if (dto.itens) {
        const m = await this.itens.montar(tx, tenantId, dto.itens);
        subtotal = m.subtotal;
        await tx.itemDocumento.deleteMany({ where: { orcamentoId: id } });
        await tx.itemDocumento.createMany({ data: m.itens.map((i) => ({ ...i, orcamentoId: id })) });
      }
      const desconto = dto.desconto ?? o.desconto;
      await tx.orcamento.update({
        where: { id },
        data: {
          funcionarioId: dto.funcionarioId,
          observacoes: dto.observacoes,
          validoAte: dto.validoAte ? dataPura(dto.validoAte) : undefined,
          subtotal,
          desconto,
          total: totalComDesconto(subtotal, desconto),
        },
      });
    });
    return this.obter(tenantId, id);
  }

  async pdf(tenantId: string, id: string): Promise<Buffer> {
    const o = await this.obter(tenantId, id);
    const [tenant, cliente] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      this.prisma.cliente.findUnique({ where: { id: o.clienteId } }),
    ]);
    return gerarPdf({
      titulo: `Orçamento nº ${o.numero}`,
      empresa: { nome: tenant.nomeFantasia || tenant.nome, cpfCnpj: tenant.cpfCnpj, telefone: tenant.telefone, email: tenant.email },
      cliente,
      linhas: [
        ['Emitido em', formatarData(o.createdAt, tenant.fusoHorario)],
        ['Válido até', formatarData(o.validoAte, 'UTC')],
      ],
      itens: o.itens.map((i) => ({ ...i, quantidade: Number(i.quantidade) })),
      subtotal: o.subtotal,
      desconto: o.desconto,
      total: o.total,
      observacoes: o.observacoes,
      rodape: `Aprove online: ${this.linkPublico(o.tokenPublico)}`,
    });
  }

  linkPublico(token: string) {
    return `${this.config.get('PUBLIC_URL') ?? 'http://localhost:3000'}/api/v1/public/orcamentos/${token}`;
  }

  /** Envia o orçamento ao cliente (WhatsApp com link; email com PDF anexo) e agenda o follow-up. */
  async enviar(tenantId: string, id: string, canal: Canal | undefined, usuarioId?: string) {
    const o = await this.obter(tenantId, id);
    if (!['RASCUNHO', 'ENVIADO'].includes(o.status)) throw new UnprocessableEntityException(`Orçamento ${o.status} não pode ser enviado`);
    const destino = await this.mensageiro.canalDoCliente(o.clienteId, canal);
    if (!destino) throw new UnprocessableEntityException('Cliente sem telefone ou email (ou recusou contato)');
    const cliente = await this.prisma.cliente.findUniqueOrThrow({ where: { id: o.clienteId } });
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });

    const variaveis = this.variaveis(o, cliente.nome);
    const anexos = [];
    if (destino.canal === 'EMAIL') {
      const chave = await this.storage.salvar(`${tenantId}/orcamentos/${o.id}.pdf`, await this.pdf(tenantId, id));
      anexos.push({ nome: `orcamento-${o.numero}.pdf`, chave, tipo: 'application/pdf' });
    }
    const notif = await this.notificacoes.enviarAgora({ tenantId, ...destino, chaveModelo: 'orcamento_envio', variaveis, anexos, clienteId: o.clienteId, referencia: `orcamento:${o.id}` });
    if (notif.status !== 'ENVIADA') throw new UnprocessableEntityException(`Falha ao enviar: ${notif.erro}`);

    const cfg = configDe(tenant);
    const followup = somarDias(new Date(), cfg.orcamento.followupDias);
    if (followup < o.validoAte) {
      await this.notificacoes.agendar({ tenantId, ...destino, chaveModelo: 'orcamento_followup', variaveis, clienteId: o.clienteId, referencia: `orcamento:${o.id}`, agendadaPara: followup });
    }
    await this.prisma.orcamento.update({ where: { id }, data: { status: 'ENVIADO', enviadoEm: new Date(), followupEm: followup } });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'ENVIAR', entidade: 'Orcamento', entidadeId: id, dados: { canal: destino.canal } });
    await this.eventos.emitir('orcamento.enviado', { tenantId, orcamentoId: id });
    return { ...(await this.obter(tenantId, id)), enviadoPor: destino.canal, link: this.linkPublico(o.tokenPublico) };
  }

  private variaveis(o: { numero: number; total: number; validoAte: Date; tokenPublico: string }, cliente: string) {
    return { cliente, numero: o.numero, total: formatarMoeda(o.total), validade: formatarData(o.validoAte, 'UTC'), link: this.linkPublico(o.tokenPublico) };
  }

  async responder(tenantId: string, id: string, aprovado: boolean, comentario?: string, usuarioId?: string) {
    const o = await this.obter(tenantId, id);
    if (!['RASCUNHO', 'ENVIADO'].includes(o.status)) throw new UnprocessableEntityException(`Orçamento já está ${o.status}`);
    if (o.validoAte < dataPura(new Date().toISOString().slice(0, 10))) throw new UnprocessableEntityException('Orçamento expirado');
    await this.prisma.orcamento.update({
      where: { id },
      data: {
        status: aprovado ? 'APROVADO' : 'RECUSADO',
        respondidoEm: new Date(),
        observacoes: comentario ? `${o.observacoes ?? ''}\nResposta do cliente: ${comentario}`.trim() : undefined,
      },
    });
    await this.notificacoes.cancelar(tenantId, `orcamento:${id}`, ['orcamento_followup']);
    await this.audit.registrar({ tenantId, usuarioId, acao: aprovado ? 'APROVAR' : 'RECUSAR', entidade: 'Orcamento', entidadeId: id });
    return this.obter(tenantId, id);
  }

  /** Converte o orçamento aprovado em venda e/ou ordem de serviço. */
  async converter(tenantId: string, id: string, destino: 'VENDA' | 'ORDEM_SERVICO' | 'AUTOMATICO', usuarioId?: string) {
    const o = await this.obter(tenantId, id);
    if (!['APROVADO', 'ENVIADO', 'RASCUNHO'].includes(o.status)) throw new UnprocessableEntityException(`Orçamento ${o.status} não pode ser convertido`);
    const copia = this.itens.copiar(o.itens);
    const resultado: { vendaId?: string; ordemServicoId?: string } = {};
    await this.prisma.$transaction(async (tx) => {
      const temServico = copia.some((i) => i.servicoId);
      const irParaOs = destino === 'ORDEM_SERVICO' || (destino === 'AUTOMATICO' && temServico);
      if (irParaOs) {
        resultado.ordemServicoId = await this.os.criarComItens(tx, tenantId, {
          clienteId: o.clienteId, funcionarioId: o.funcionarioId, orcamentoId: o.id, desconto: o.desconto, descricao: o.observacoes, itens: copia, subtotal: o.subtotal,
        });
      } else {
        resultado.vendaId = await this.vendas.criarComItens(tx, tenantId, {
          clienteId: o.clienteId, funcionarioId: o.funcionarioId, orcamentoId: o.id, desconto: o.desconto, observacoes: o.observacoes, itens: copia, subtotal: o.subtotal,
        });
      }
      await tx.orcamento.update({ where: { id }, data: { status: 'CONVERTIDO', respondidoEm: o.respondidoEm ?? new Date() } });
    });
    await this.notificacoes.cancelar(tenantId, `orcamento:${id}`, ['orcamento_followup']);
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CONVERTER', entidade: 'Orcamento', entidadeId: id, dados: resultado });
    return resultado;
  }

  /** Marca como expirados os orçamentos vencidos. Chamado pelo job diário. */
  async expirarVencidos() {
    const hoje = dataPura(new Date().toISOString().slice(0, 10));
    const r = await this.prisma.orcamento.updateMany({ where: { status: { in: ['RASCUNHO', 'ENVIADO'] }, validoAte: { lt: hoje } }, data: { status: 'EXPIRADO' } });
    return { expirados: r.count };
  }

  // ---- Acesso público pelo link ----

  async porToken(token: string) {
    const o = await this.prisma.orcamento.findUnique({ where: { tokenPublico: token }, include: { itens: { orderBy: { ordem: 'asc' } } } });
    if (!o) throw new NotFoundException('Orçamento não encontrado');
    return o;
  }

  async publico(token: string) {
    const o = await this.porToken(token);
    const [tenant, cliente] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: o.tenantId }, select: { nome: true, nomeFantasia: true, telefone: true, email: true } }),
      this.prisma.cliente.findUnique({ where: { id: o.clienteId }, select: { nome: true } }),
    ]);
    return {
      empresa: { nome: tenant.nomeFantasia || tenant.nome, telefone: tenant.telefone, email: tenant.email },
      cliente: cliente?.nome,
      numero: o.numero,
      status: o.status,
      validoAte: o.validoAte,
      itens: o.itens.map((i) => ({ descricao: i.descricao, quantidade: Number(i.quantidade), precoUnitario: i.precoUnitario, desconto: i.desconto, total: i.total })),
      subtotal: o.subtotal,
      desconto: o.desconto,
      total: o.total,
      observacoes: o.observacoes,
    };
  }
}
