import { BadRequestException, Body, Controller, Get, Injectable, Logger, Module, OnModuleInit, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Canal, Prisma } from '@prisma/client';
import { IsEnum, IsOptional, IsUUID, Matches } from 'class-validator';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { dataPura, somarDias } from '../../common/datas';
import { DIA_REGEX } from '../../common/dto';
import { EventosService } from '../../common/eventos.service';
import { PaginacaoDto, paginar } from '../../common/paginacao';
import { PrismaService } from '../../prisma/prisma.service';
import { configDe } from '../empresa/config';
import { EntradaService } from '../mensagens/entrada.service';
import { MensageiroService } from '../mensagens/mensageiro.service';
import { NotificacoesService } from '../mensagens/notificacoes.service';

class SolicitarFeedbackDto {
  @IsUUID() clienteId: string;
  @IsOptional() @IsUUID() ordemServicoId?: string;
  @IsOptional() @IsUUID() agendamentoId?: string;
  @IsOptional() @IsEnum(Canal) canal?: Canal;
}

class FiltroFeedbackDto extends PaginacaoDto {
  @IsOptional() @IsUUID() funcionarioId?: string;
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @Matches(DIA_REGEX) de?: string;
  @IsOptional() @Matches(DIA_REGEX) ate?: string;
}

/** Pede nota de 1 a 5 pelo WhatsApp depois do atendimento e interpreta a resposta. */
@Injectable()
export class FeedbackService implements OnModuleInit {
  private readonly log = new Logger('Feedback');

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventos: EventosService,
    private readonly entrada: EntradaService,
    private readonly mensageiro: MensageiroService,
    private readonly notificacoes: NotificacoesService,
  ) {}

  onModuleInit() {
    this.eventos.on('os.concluida', 'feedback', async ({ tenantId, ordemServicoId }) => {
      const os = await this.prisma.ordemServico.findUniqueOrThrow({ where: { id: ordemServicoId }, include: { itens: true } });
      await this.solicitar(tenantId, { clienteId: os.clienteId, ordemServicoId, funcionarioId: os.funcionarioId, servicoId: os.itens.find((i) => i.servicoId)?.servicoId ?? null }, true);
    });
    this.eventos.on('agendamento.concluido', 'feedback', async ({ tenantId, agendamentoId }) => {
      const a = await this.prisma.agendamento.findUniqueOrThrow({ where: { id: agendamentoId } });
      await this.solicitar(tenantId, { clienteId: a.clienteId, agendamentoId, funcionarioId: a.funcionarioId, servicoId: a.servicoId }, true);
    });

    this.entrada.registrar('FEEDBACK_NOTA', async ({ mensagem, estado, responder, conversa }) => {
      const nota = Number((mensagem.texto.match(/[1-5]/) ?? [])[0]);
      if (!nota || mensagem.texto.trim().length > 20) return false;
      const fb = await this.prisma.feedback.update({ where: { id: estado.feedbackId as string }, data: { nota, respondidoEm: new Date() } });
      await responder('feedback_comentario', { nota }, { aguardando: 'FEEDBACK_COMENTARIO', feedbackId: fb.id });
      if (nota <= 2) await this.alertarNegativo(conversa.tenantId, fb.id);
      return true;
    });

    this.entrada.registrar('FEEDBACK_COMENTARIO', async ({ mensagem, estado, responder }) => {
      const texto = mensagem.texto.trim();
      const fb = await this.prisma.feedback.findUniqueOrThrow({ where: { id: estado.feedbackId as string } });
      if (!/^(n[aã]o|nao obrigad[oa]|n)$/i.test(texto)) {
        await this.prisma.feedback.update({ where: { id: fb.id }, data: { comentario: texto.slice(0, 2000) } });
        if ((fb.nota ?? 5) <= 2) await this.alertarNegativo(fb.tenantId, fb.id);
      }
      const cliente = await this.prisma.cliente.findUnique({ where: { id: fb.clienteId }, select: { nome: true } });
      await responder('feedback_agradecimento', { cliente: cliente?.nome.split(' ')[0] }, {});
      return true;
    });
  }

  async solicitar(
    tenantId: string,
    d: { clienteId: string; ordemServicoId?: string; agendamentoId?: string; funcionarioId?: string | null; servicoId?: string | null; canal?: Canal },
    automatico = false,
  ) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const cfg = configDe(tenant);
    if (automatico && !cfg.feedback.ativo) return null;
    const destino = await this.mensageiro.canalDoCliente(d.clienteId, d.canal);
    if (!destino) return null;
    const [cliente, servico] = await Promise.all([
      this.prisma.cliente.findUniqueOrThrow({ where: { id: d.clienteId } }),
      d.servicoId ? this.prisma.servico.findUnique({ where: { id: d.servicoId } }) : null,
    ]);
    const fb = await this.prisma.feedback.create({
      data: { tenantId, clienteId: d.clienteId, ordemServicoId: d.ordemServicoId, agendamentoId: d.agendamentoId, funcionarioId: d.funcionarioId, servicoId: d.servicoId, canal: destino.canal },
    });
    await this.notificacoes.agendar({
      tenantId,
      ...destino,
      chaveModelo: 'feedback_solicitacao',
      variaveis: { cliente: cliente.nome.split(' ')[0], servico: servico?.nome ?? 'hoje', _contexto: { aguardando: 'FEEDBACK_NOTA', feedbackId: fb.id } },
      clienteId: d.clienteId,
      referencia: `feedback:${fb.id}`,
      agendadaPara: automatico ? new Date(Date.now() + cfg.feedback.horasDepois * 3600_000) : new Date(),
    });
    return fb;
  }

  private async alertarNegativo(tenantId: string, feedbackId: string) {
    const fb = await this.prisma.feedback.findUniqueOrThrow({ where: { id: feedbackId } });
    const [tenant, cliente, servico] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      this.prisma.cliente.findUnique({ where: { id: fb.clienteId } }),
      fb.servicoId ? this.prisma.servico.findUnique({ where: { id: fb.servicoId } }) : null,
    ]);
    if (!tenant.email) return;
    await this.notificacoes.agendar({
      tenantId,
      canal: 'EMAIL',
      destino: tenant.email,
      chaveModelo: 'feedback_negativo',
      variaveis: { cliente: cliente?.nome, servico: servico?.nome ?? '-', nota: fb.nota, comentario: fb.comentario ?? '(sem comentário)' },
      referencia: `feedback-alerta:${fb.id}`,
    });
  }

  listar(tenantId: string, q: FiltroFeedbackDto) {
    const where = this.filtro(tenantId, q);
    return paginar(q, (p) => this.prisma.feedback.findMany({ where, orderBy: { solicitadoEm: 'desc' }, ...p }), () => this.prisma.feedback.count({ where }));
  }

  /** Nota média, distribuição, taxa de resposta e ranking por funcionário e serviço. */
  async indicadores(tenantId: string, q: FiltroFeedbackDto) {
    const where = this.filtro(tenantId, q);
    const todos = await this.prisma.feedback.findMany({ where });
    const respondidos = todos.filter((f) => f.nota);
    const media = (fs: typeof todos) => (fs.length ? Math.round((fs.reduce((s, f) => s + f.nota!, 0) / fs.length) * 100) / 100 : null);
    const agrupar = async (campo: 'funcionarioId' | 'servicoId') => {
      const ids = [...new Set(respondidos.map((f) => f[campo]).filter(Boolean))] as string[];
      const nomes = campo === 'funcionarioId'
        ? await this.prisma.funcionario.findMany({ where: { id: { in: ids } }, select: { id: true, nome: true } })
        : await this.prisma.servico.findMany({ where: { id: { in: ids } }, select: { id: true, nome: true } });
      return ids
        .map((id) => {
          const fs = respondidos.filter((f) => f[campo] === id);
          return { id, nome: nomes.find((n) => n.id === id)?.nome, respostas: fs.length, media: media(fs) };
        })
        .sort((a, b) => (b.media ?? 0) - (a.media ?? 0));
    };
    const promotores = respondidos.filter((f) => f.nota! >= 5).length;
    const detratores = respondidos.filter((f) => f.nota! <= 3).length;
    return {
      solicitados: todos.length,
      respondidos: respondidos.length,
      taxaResposta: todos.length ? Math.round((respondidos.length / todos.length) * 1000) / 10 : 0,
      media: media(respondidos),
      distribuicao: [1, 2, 3, 4, 5].map((n) => ({ nota: n, total: respondidos.filter((f) => f.nota === n).length })),
      /** NPS adaptado à escala 1–5: % de notas 5 menos % de notas 1–3 */
      nps: respondidos.length ? Math.round(((promotores - detratores) / respondidos.length) * 100) : null,
      porFuncionario: await agrupar('funcionarioId'),
      porServico: await agrupar('servicoId'),
    };
  }

  private filtro(tenantId: string, q: FiltroFeedbackDto): Prisma.FeedbackWhereInput {
    const where: Prisma.FeedbackWhereInput = { tenantId };
    if (q.funcionarioId) where.funcionarioId = q.funcionarioId;
    if (q.clienteId) where.clienteId = q.clienteId;
    if (q.de || q.ate) where.solicitadoEm = { ...(q.de ? { gte: dataPura(q.de) } : {}), ...(q.ate ? { lt: somarDias(dataPura(q.ate), 1) } : {}) };
    return where;
  }
}

@ApiTags('Feedback')
@ApiBearerAuth()
@Controller('feedbacks')
export class FeedbackController {
  constructor(private readonly svc: FeedbackService) {}

  @Get() @Permissao('feedback:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroFeedbackDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get('indicadores') @Permissao('feedback:ler')
  indicadores(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroFeedbackDto) {
    return this.svc.indicadores(u.tenantId, q);
  }

  /** Pede avaliação manualmente (normalmente é automático ao concluir OS ou atendimento). */
  @Post('solicitar') @Permissao('mensagens:escrever')
  async solicitar(@Usuario() u: UsuarioAutenticado, @Body() dto: SolicitarFeedbackDto) {
    const fb = await this.svc.solicitar(u.tenantId, dto);
    if (!fb) throw new BadRequestException('Cliente sem canal de contato disponível');
    return fb;
  }
}

@Module({ controllers: [FeedbackController], providers: [FeedbackService], exports: [FeedbackService] })
export class FeedbackModule {}
