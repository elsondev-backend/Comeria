import { BadRequestException, Body, Controller, Get, HttpCode, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { Permissao, Publico, Usuario, UsuarioAutenticado } from '../../common/auth';
import { PrismaService } from '../../prisma/prisma.service';
import { VendasModule } from '../vendas/vendas.module';
import {
  AutoAgendamentoDto, CancelarAgendamentoDto, ConcluirAgendamentoDto, CriarAgendamentoDto, DisponibilidadeQueryDto, FiltroAgendaDto, RemarcarDto,
} from './agenda.dto';
import { AgendaService } from './agenda.service';

@ApiTags('Agenda')
@ApiBearerAuth()
@Controller()
export class AgendaController {
  constructor(private readonly svc: AgendaService) {}

  /** Horários livres no dia para um serviço. */
  @Get('agenda/disponibilidade') @Permissao('agenda:ler')
  disponibilidade(@Usuario() u: UsuarioAutenticado, @Query() q: DisponibilidadeQueryDto) {
    return this.svc.disponibilidade(u.tenantId, q.servicoId, q.data, q.funcionarioId);
  }

  @Get('agendamentos') @Permissao('agenda:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroAgendaDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get('agendamentos/:id') @Permissao('agenda:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  /** Cria o agendamento e programa confirmação e lembretes ao cliente. */
  @Post('agendamentos') @Permissao('agenda:escrever')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarAgendamentoDto) {
    return this.svc.criar(u.tenantId, dto, u.id);
  }

  @Post('agendamentos/:id/confirmar') @HttpCode(200) @Permissao('agenda:escrever')
  confirmar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.confirmar(u.tenantId, id);
  }

  @Post('agendamentos/:id/remarcar') @HttpCode(200) @Permissao('agenda:escrever')
  remarcar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RemarcarDto) {
    return this.svc.remarcar(u.tenantId, id, dto, u.id);
  }

  @Post('agendamentos/:id/cancelar') @HttpCode(200) @Permissao('agenda:escrever')
  cancelar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelarAgendamentoDto) {
    return this.svc.cancelar(u.tenantId, id, dto, u.id);
  }

  /** Conclui o atendimento (dispara o pedido de feedback). */
  @Post('agendamentos/:id/concluir') @HttpCode(200) @Permissao('agenda:escrever')
  concluir(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConcluirAgendamentoDto) {
    return this.svc.concluir(u.tenantId, id, dto.gerarVenda ?? false, u.id);
  }

  @Post('agendamentos/:id/falta') @HttpCode(200) @Permissao('agenda:escrever')
  falta(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.falta(u.tenantId, id, u.id);
  }
}

/** Link de autoagendamento da empresa (ex.: divulgado no Instagram e no WhatsApp). */
@ApiTags('Público')
@Publico()
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@Controller('public/agenda/:slug')
export class AgendaPublicaController {
  constructor(private readonly svc: AgendaService, private readonly prisma: PrismaService) {}

  private async tenant(slug: string) {
    const t = await this.prisma.tenant.findUnique({ where: { slug }, select: { id: true, nome: true, nomeFantasia: true, telefone: true } });
    if (!t) throw new NotFoundException('Empresa não encontrada');
    return t;
  }

  @Get()
  async servicos(@Param('slug') slug: string) {
    const t = await this.tenant(slug);
    const servicos = await this.prisma.servico.findMany({
      where: { tenantId: t.id, ativo: true, deletedAt: null },
      select: { id: true, nome: true, descricao: true, preco: true, duracaoMinutos: true },
      orderBy: { nome: 'asc' },
    });
    return { empresa: { nome: t.nomeFantasia || t.nome, telefone: t.telefone }, servicos };
  }

  @Get('disponibilidade')
  async disponibilidade(@Param('slug') slug: string, @Query() q: DisponibilidadeQueryDto) {
    const t = await this.tenant(slug);
    return this.svc.disponibilidade(t.id, q.servicoId, q.data, q.funcionarioId);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('agendamentos')
  async agendar(@Param('slug') slug: string, @Body() dto: AutoAgendamentoDto) {
    const t = await this.tenant(slug);
    let cliente = await this.prisma.cliente.findFirst({ where: { tenantId: t.id, telefone: dto.telefone, deletedAt: null } });
    const consentimento = dto.aceitaWhatsapp !== undefined ? { whatsapp: { aceito: dto.aceitaWhatsapp, em: new Date().toISOString(), origem: 'link' } } : {};
    if (!cliente) {
      cliente = await this.prisma.cliente.create({ data: { tenantId: t.id, nome: dto.nome, telefone: dto.telefone, consentimentos: consentimento } });
    } else if (dto.aceitaWhatsapp !== undefined) {
      await this.prisma.cliente.update({ where: { id: cliente.id }, data: { consentimentos: { ...(cliente.consentimentos as object), ...consentimento } as Prisma.InputJsonValue } });
    }
    if (new Date(dto.inicio) <= new Date()) throw new BadRequestException('Horário no passado');
    const a = await this.svc.criar(t.id, { clienteId: cliente.id, servicoId: dto.servicoId, funcionarioId: dto.funcionarioId, inicio: dto.inicio, observacoes: dto.observacoes, origem: 'LINK' });
    return { id: a.id, inicio: a.inicio, fim: a.fim, status: a.status };
  }
}

@Module({
  imports: [VendasModule],
  controllers: [AgendaController, AgendaPublicaController],
  providers: [AgendaService],
  exports: [AgendaService],
})
export class AgendaModule {}
