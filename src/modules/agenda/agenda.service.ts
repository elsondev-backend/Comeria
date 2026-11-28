import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { Agendamento, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { diaLocal, diaSemana, formatarData, horaLocal, localParaUtc, minutosDe, somarDias, somarMinutos } from '../../common/datas';
import { EventosService } from '../../common/eventos.service';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { configDe } from '../empresa/config';
import { EntradaService } from '../mensagens/entrada.service';
import { MensageiroService } from '../mensagens/mensageiro.service';
import { NotificacoesService } from '../mensagens/notificacoes.service';
import { VendasService } from '../vendas/vendas.service';
import { CriarAgendamentoDto, FiltroAgendaDto, RemarcarDto } from './agenda.dto';

const PASSO_MINUTOS = 15;
const ATIVOS = { notIn: ['CANCELADO', 'FALTOU'] as ('CANCELADO' | 'FALTOU')[] };

@Injectable()
export class AgendaService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificacoes: NotificacoesService,
    private readonly mensageiro: MensageiroService,
    private readonly entrada: EntradaService,
    private readonly vendas: VendasService,
    private readonly eventos: EventosService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.entrada.registrar('CONFIRMACAO_AGENDAMENTO', async ({ mensagem, estado, responder, conversa }) => {
      const resp = (mensagem.botaoId ?? mensagem.texto).trim().toLowerCase();
      const id = estado.agendamentoId as string;
      const a = await this.prisma.agendamento.findFirst({ where: { id, tenantId: conversa.tenantId } });
      if (!a || ['CANCELADO', 'CONCLUIDO', 'FALTOU'].includes(a.status)) return false;
      const vars = await this.variaveis(a);
      if (['1', 'sim', 's', 'confirmar', 'confirmo', 'ok'].includes(resp)) {
        await this.confirmar(a.tenantId, id);
        await responder('agendamento_confirmado', vars, {});
        return true;
      }
      if (['2', 'cancelar', 'nao', 'não', 'n'].includes(resp)) {
        await this.cancelar(a.tenantId, id, { motivo: 'Cancelado pelo cliente via WhatsApp', notificar: false });
        await responder('agendamento_cancelado', vars, {});
        return true;
      }
      return false;
    });
    this.eventos.on('agendamento.criado', 'agenda.lembretes', (e) => this.agendarLembretes(e.tenantId, e.agendamentoId, true));
    this.eventos.on('agendamento.alterado', 'agenda.lembretes', (e) => this.agendarLembretes(e.tenantId, e.agendamentoId, true));
  }

  listar(tenantId: string, q: FiltroAgendaDto) {
    const de = q.de ? new Date(q.de) : somarDias(new Date(), -1);
    const ate = q.ate ? new Date(q.ate) : somarDias(de, 8);
    const where: Prisma.AgendamentoWhereInput = { tenantId, inicio: { gte: de, lt: ate } };
    if (q.funcionarioId) where.funcionarioId = q.funcionarioId;
    if (q.clienteId) where.clienteId = q.clienteId;
    if (q.status) where.status = q.status;
    return this.prisma.agendamento.findMany({ where, orderBy: { inicio: 'asc' }, take: 500 });
  }

  async obter(tenantId: string, id: string) {
    const a = await this.prisma.agendamento.findFirst({ where: { id, tenantId } });
    if (!a) throw new NotFoundException('Agendamento não encontrado');
    return a;
  }

  private async funcionariosDoServico(tenantId: string, servicoId: string, funcionarioId?: string) {
    const vinculados = await this.prisma.funcionarioServico.findMany({ where: { servicoId }, select: { funcionarioId: true } });
    const where: Prisma.FuncionarioWhereInput = { tenantId, ativo: true, deletedAt: null };
    if (funcionarioId) where.id = funcionarioId;
    else if (vinculados.length) where.id = { in: vinculados.map((v) => v.funcionarioId) };
    return this.prisma.funcionario.findMany({ where, include: { disponibilidades: true }, orderBy: { nome: 'asc' } });
  }

  /** Horários livres do dia para o serviço, por funcionário. */
  async disponibilidade(tenantId: string, servicoId: string, data: string, funcionarioId?: string) {
    const [tenant, servico] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      this.prisma.servico.findFirst({ where: { id: servicoId, tenantId, ativo: true, deletedAt: null } }),
    ]);
    if (!servico) throw new NotFoundException('Serviço não encontrado');
    const tz = tenant.fusoHorario;
    const funcionarios = await this.funcionariosDoServico(tenantId, servicoId, funcionarioId);
    const inicioDia = localParaUtc(data, '00:00', tz);
    const fimDia = somarDias(inicioDia, 1);
    const ids = funcionarios.map((f) => f.id);
    const [ocupados, bloqueios] = await Promise.all([
      this.prisma.agendamento.findMany({ where: { tenantId, funcionarioId: { in: ids }, status: ATIVOS, inicio: { lt: fimDia }, fim: { gt: inicioDia } } }),
      this.prisma.bloqueio.findMany({ where: { funcionarioId: { in: ids }, inicio: { lt: fimDia }, fim: { gt: inicioDia } } }),
    ]);
    const agora = new Date();
    const dow = diaSemana(data);
    return {
      data,
      servico: { id: servico.id, nome: servico.nome, duracaoMinutos: servico.duracaoMinutos },
      funcionarios: funcionarios.map((f) => {
        const horarios: string[] = [];
        for (const j of f.disponibilidades.filter((d) => d.diaSemana === dow)) {
          for (let m = minutosDe(j.inicio); m + servico.duracaoMinutos <= minutosDe(j.fim); m += PASSO_MINUTOS) {
            const hora = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
            const ini = localParaUtc(data, hora, tz);
            const fim = somarMinutos(ini, servico.duracaoMinutos);
            const conflito =
              ini <= agora ||
              ocupados.some((a) => a.funcionarioId === f.id && a.inicio < fim && a.fim > ini) ||
              bloqueios.some((b) => b.funcionarioId === f.id && b.inicio < fim && b.fim > ini);
            if (!conflito) horarios.push(hora);
          }
        }
        return { funcionarioId: f.id, nome: f.nome, horarios };
      }),
    };
  }

  async criar(tenantId: string, dto: CriarAgendamentoDto, usuarioId?: string) {
    const [cliente, servico] = await Promise.all([
      this.prisma.cliente.findFirst({ where: { id: dto.clienteId, tenantId, deletedAt: null } }),
      this.prisma.servico.findFirst({ where: { id: dto.servicoId, tenantId, deletedAt: null } }),
    ]);
    if (!cliente) throw new BadRequestException('Cliente inexistente');
    if (!servico) throw new BadRequestException('Serviço inexistente');
    const inicio = new Date(dto.inicio);
    const fim = somarMinutos(inicio, servico.duracaoMinutos);
    if (inicio < somarMinutos(new Date(), -5)) throw new BadRequestException('Horário no passado');

    const candidatos = await this.funcionariosDoServico(tenantId, dto.servicoId, dto.funcionarioId);
    if (!candidatos.length) throw new BadRequestException('Nenhum funcionário habilitado para este serviço');
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });

    const agendamento = await this.prisma.$transaction(async (tx) => {
      for (const f of candidatos) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${f.id}))`;
        if (!dto.encaixe && !this.dentroDaGrade(f.disponibilidades, inicio, fim, tenant.fusoHorario)) continue;
        if (await this.temConflito(tx, tenantId, f.id, inicio, fim)) continue;
        return tx.agendamento.create({
          data: { tenantId, clienteId: dto.clienteId, servicoId: dto.servicoId, funcionarioId: f.id, inicio, fim, observacoes: dto.observacoes, origem: dto.origem ?? 'BALCAO' },
        });
      }
      throw new ConflictException(dto.funcionarioId ? 'Funcionário indisponível neste horário' : 'Nenhum funcionário disponível neste horário');
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CRIAR', entidade: 'Agendamento', entidadeId: agendamento.id });
    await this.eventos.emitir('agendamento.criado', { tenantId, agendamentoId: agendamento.id });
    return agendamento;
  }

  async remarcar(tenantId: string, id: string, dto: RemarcarDto, usuarioId?: string) {
    const a = await this.obter(tenantId, id);
    if (!['PENDENTE', 'CONFIRMADO'].includes(a.status)) throw new UnprocessableEntityException(`Agendamento ${a.status} não pode ser remarcado`);
    const duracao = a.fim.getTime() - a.inicio.getTime();
    const inicio = new Date(dto.inicio);
    const fim = new Date(inicio.getTime() + duracao);
    const funcionarioId = dto.funcionarioId ?? a.funcionarioId;
    const [tenant, func] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      this.prisma.funcionario.findFirst({ where: { id: funcionarioId, tenantId }, include: { disponibilidades: true } }),
    ]);
    if (!func) throw new BadRequestException('Funcionário inexistente');
    if (!dto.encaixe && !this.dentroDaGrade(func.disponibilidades, inicio, fim, tenant.fusoHorario)) throw new ConflictException('Fora do horário de trabalho do funcionário');
    const atualizado = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${funcionarioId}))`;
      if (await this.temConflito(tx, tenantId, funcionarioId, inicio, fim, id)) throw new ConflictException('Horário ocupado');
      return tx.agendamento.update({ where: { id }, data: { inicio, fim, funcionarioId, status: 'PENDENTE', confirmadoEm: null } });
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'REMARCAR', entidade: 'Agendamento', entidadeId: id, dados: { de: a.inicio, para: inicio } });
    await this.eventos.emitir('agendamento.alterado', { tenantId, agendamentoId: id });
    return atualizado;
  }

  async confirmar(tenantId: string, id: string) {
    const a = await this.obter(tenantId, id);
    if (a.status !== 'PENDENTE' && a.status !== 'CONFIRMADO') throw new UnprocessableEntityException(`Agendamento ${a.status}`);
    return this.prisma.agendamento.update({ where: { id }, data: { status: 'CONFIRMADO', confirmadoEm: new Date() } });
  }

  async cancelar(tenantId: string, id: string, dto: { motivo?: string; notificar?: boolean }, usuarioId?: string) {
    const a = await this.obter(tenantId, id);
    if (!['PENDENTE', 'CONFIRMADO'].includes(a.status)) throw new UnprocessableEntityException(`Agendamento ${a.status} não pode ser cancelado`);
    const atualizado = await this.prisma.agendamento.update({
      where: { id },
      data: { status: 'CANCELADO', canceladoEm: new Date(), observacoes: dto.motivo ? `${a.observacoes ?? ''}\nCancelamento: ${dto.motivo}`.trim() : undefined },
    });
    await this.notificacoes.cancelar(tenantId, `agendamento:${id}`);
    if (dto.notificar !== false) {
      const destino = await this.mensageiro.canalDoCliente(a.clienteId);
      if (destino) {
        await this.notificacoes.agendar({ tenantId, ...destino, chaveModelo: 'agendamento_cancelado', variaveis: await this.variaveis(a), clienteId: a.clienteId, referencia: `agendamento:${id}` });
      }
    }
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CANCELAR', entidade: 'Agendamento', entidadeId: id, dados: dto });
    await this.eventos.emitir('agendamento.cancelado', { tenantId, agendamentoId: id });
    return atualizado;
  }

  async concluir(tenantId: string, id: string, gerarVenda: boolean, usuarioId?: string) {
    const a = await this.obter(tenantId, id);
    if (!['PENDENTE', 'CONFIRMADO'].includes(a.status)) throw new UnprocessableEntityException(`Agendamento ${a.status} não pode ser concluído`);
    await this.prisma.agendamento.update({ where: { id }, data: { status: 'CONCLUIDO', concluidoEm: new Date() } });
    await this.notificacoes.cancelar(tenantId, `agendamento:${id}`);
    let vendaId: string | undefined;
    if (gerarVenda) {
      vendaId = (await this.vendas.criar(tenantId, { clienteId: a.clienteId, funcionarioId: a.funcionarioId, itens: [{ servicoId: a.servicoId, quantidade: 1, funcionarioId: a.funcionarioId }], observacoes: `Agendamento ${formatarData(a.inicio)}` })).id;
    }
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CONCLUIR', entidade: 'Agendamento', entidadeId: id });
    await this.eventos.emitir('agendamento.concluido', { tenantId, agendamentoId: id });
    return { ...(await this.obter(tenantId, id)), vendaId };
  }

  async falta(tenantId: string, id: string, usuarioId?: string) {
    const a = await this.obter(tenantId, id);
    if (!['PENDENTE', 'CONFIRMADO'].includes(a.status)) throw new UnprocessableEntityException(`Agendamento ${a.status}`);
    await this.notificacoes.cancelar(tenantId, `agendamento:${id}`);
    await this.audit.registrar({ tenantId, usuarioId, acao: 'FALTA', entidade: 'Agendamento', entidadeId: id });
    return this.prisma.agendamento.update({ where: { id }, data: { status: 'FALTOU' } });
  }

  async variaveis(a: Agendamento) {
    const [cliente, servico, funcionario, tenant] = await Promise.all([
      this.prisma.cliente.findUnique({ where: { id: a.clienteId }, select: { nome: true } }),
      this.prisma.servico.findUnique({ where: { id: a.servicoId }, select: { nome: true } }),
      this.prisma.funcionario.findUnique({ where: { id: a.funcionarioId }, select: { nome: true } }),
      this.prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId }, select: { fusoHorario: true } }),
    ]);
    return {
      cliente: cliente?.nome?.split(' ')[0],
      servico: servico?.nome,
      funcionario: funcionario?.nome?.split(' ')[0],
      data: formatarData(a.inicio, tenant.fusoHorario),
      hora: horaLocal(a.inicio, tenant.fusoHorario),
    };
  }

  /** Agenda a confirmação imediata e os lembretes (24h e 2h antes, configurável). */
  async agendarLembretes(tenantId: string, agendamentoId: string, enviarConfirmacao: boolean) {
    const a = await this.obter(tenantId, agendamentoId);
    const ref = `agendamento:${a.id}`;
    await this.notificacoes.cancelar(tenantId, ref);
    const destino = await this.mensageiro.canalDoCliente(a.clienteId);
    if (!destino) return;
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const cfg = configDe(tenant);
    const vars = { ...(await this.variaveis(a)), _contexto: { aguardando: 'CONFIRMACAO_AGENDAMENTO', agendamentoId: a.id } };
    if (enviarConfirmacao && cfg.lembretes.confirmacao) {
      await this.notificacoes.agendar({ tenantId, ...destino, chaveModelo: 'agendamento_confirmacao', variaveis: vars, clienteId: a.clienteId, referencia: ref });
    }
    const agora = Date.now();
    // Um lembrete por antecedência; a referência distingue cada um.
    for (const h of cfg.lembretes.horasAntes) {
      const quando = new Date(a.inicio.getTime() - h * 3600_000);
      if (quando.getTime() > agora + 5 * 60_000) {
        await this.notificacoes.agendar({ tenantId, ...destino, chaveModelo: 'agendamento_lembrete', variaveis: vars, clienteId: a.clienteId, referencia: `${ref}:${h}h`, agendadaPara: quando });
      }
    }
  }

  private dentroDaGrade(janelas: { diaSemana: number; inicio: string; fim: string }[], inicio: Date, fim: Date, tz: string) {
    if (!janelas.length) return true; // sem grade cadastrada: não restringe
    const dia = diaLocal(inicio, tz);
    if (diaLocal(new Date(fim.getTime() - 1), tz) !== dia) return false;
    const ini = minutosDe(horaLocal(inicio, tz));
    const fi = ini + Math.round((fim.getTime() - inicio.getTime()) / 60_000);
    return janelas.some((j) => j.diaSemana === diaSemana(dia) && minutosDe(j.inicio) <= ini && fi <= minutosDe(j.fim));
  }

  private async temConflito(tx: Tx, tenantId: string, funcionarioId: string, inicio: Date, fim: Date, ignorarId?: string) {
    const [ag, bl] = await Promise.all([
      tx.agendamento.count({ where: { tenantId, funcionarioId, status: ATIVOS, inicio: { lt: fim }, fim: { gt: inicio }, ...(ignorarId ? { id: { not: ignorarId } } : {}) } }),
      tx.bloqueio.count({ where: { funcionarioId, inicio: { lt: fim }, fim: { gt: inicio } } }),
    ]);
    return ag + bl > 0;
  }
}
