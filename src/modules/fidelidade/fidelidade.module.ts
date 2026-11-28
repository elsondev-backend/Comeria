import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, OnModuleInit, Param, ParseUUIDPipe, Patch, Post, UnprocessableEntityException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { AuditService } from '../../common/audit.service';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { CriptoService } from '../../common/cripto.service';
import { formatarData, somarDias } from '../../common/datas';
import { EventosService } from '../../common/eventos.service';
import { PrismaService } from '../../prisma/prisma.service';
import { podeContatar } from '../clientes/consentimento';
import { configDe } from '../empresa/config';
import { MensageiroService } from '../mensagens/mensageiro.service';
import { NotificacoesService } from '../mensagens/notificacoes.service';

class RecompensaDto {
  @IsString() @IsNotEmpty() nome: string;
  @IsOptional() @IsString() descricao?: string;
  @IsInt() @Min(1) pontos: number;
  /** Desconto em centavos concedido no resgate */
  @IsOptional() @IsInt() @Min(1) valorDesconto?: number;
  @IsOptional() @IsUUID() produtoId?: string;
  @IsOptional() @IsUUID() servicoId?: string;
  @IsOptional() @IsBoolean() ativo?: boolean;
}

class AtualizarRecompensaDto extends PartialType(RecompensaDto) {}

class ResgateDto {
  @IsUUID() clienteId: string;
  @IsUUID() recompensaId: string;
}

class AjusteDto {
  @IsUUID() clienteId: string;
  /** Positivo credita, negativo debita */
  @IsInt() pontos: number;
  @IsString() @IsNotEmpty() motivo: string;
}

/**
 * Programa de pontos: cada R$ 1 pago vira N pontos (config.fidelidade.pontosPorReal),
 * com validade. Resgates consomem os créditos mais antigos primeiro.
 */
@Injectable()
export class FidelidadeService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventos: EventosService,
    private readonly mensageiro: MensageiroService,
    private readonly notificacoes: NotificacoesService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.eventos.on('lancamento.pago', 'fidelidade.creditar', async ({ tenantId, lancamentoId }) => {
      const l = await this.prisma.lancamento.findUniqueOrThrow({ where: { id: lancamentoId } });
      if (l.tipo !== 'RECEBER' || !l.clienteId || l.origem !== 'VENDA') return;
      await this.creditarCompra(tenantId, l.clienteId, l.valorPago, l.id);
    });
  }

  async saldo(tenantId: string, clienteId: string) {
    const agg = await this.prisma.movimentoPontos.aggregate({ where: { tenantId, clienteId }, _sum: { pontos: true } });
    return agg._sum.pontos ?? 0;
  }

  async extrato(tenantId: string, clienteId: string) {
    const cliente = await this.prisma.cliente.findFirst({ where: { id: clienteId, tenantId } });
    if (!cliente) throw new NotFoundException('Cliente não encontrado');
    const [saldo, movimentos, aExpirar] = await Promise.all([
      this.saldo(tenantId, clienteId),
      this.prisma.movimentoPontos.findMany({ where: { tenantId, clienteId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.movimentoPontos.findFirst({ where: { tenantId, clienteId, saldoRestante: { gt: 0 }, expiraEm: { gt: new Date() } }, orderBy: { expiraEm: 'asc' } }),
    ]);
    return { clienteId, saldo, proximaExpiracao: aExpirar ? { pontos: aExpirar.saldoRestante, em: aExpirar.expiraEm } : null, movimentos };
  }

  async creditarCompra(tenantId: string, clienteId: string, valorCentavos: number, origemId: string) {
    const [tenant, cliente] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      this.prisma.cliente.findUniqueOrThrow({ where: { id: clienteId } }),
    ]);
    const cfg = configDe(tenant).fidelidade;
    if (!cfg.ativo || !podeContatar(cliente.consentimentos, 'fidelidade')) return null;
    const pontos = Math.floor((valorCentavos / 100) * cfg.pontosPorReal);
    if (pontos <= 0) return null;
    const jaCreditado = await this.prisma.movimentoPontos.count({ where: { tenantId, origemId, motivo: 'COMPRA' } });
    if (jaCreditado) return null;
    const mov = await this.prisma.movimentoPontos.create({
      data: { tenantId, clienteId, pontos, saldoRestante: pontos, motivo: 'COMPRA', origemId, expiraEm: somarDias(new Date(), cfg.validadeDias) },
    });
    const destino = await this.mensageiro.canalDoCliente(clienteId);
    if (destino) {
      await this.notificacoes.agendar({ tenantId, ...destino, chaveModelo: 'pontos_creditados', variaveis: { pontos, saldo: await this.saldo(tenantId, clienteId) }, clienteId, referencia: `pontos:${mov.id}` });
    }
    return mov;
  }

  /** Debita pontos consumindo os créditos mais antigos (FIFO). */
  private async debitar(tenantId: string, clienteId: string, pontos: number, motivo: string, origemId?: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${clienteId}))`;
      const saldo = (await tx.movimentoPontos.aggregate({ where: { tenantId, clienteId }, _sum: { pontos: true } }))._sum.pontos ?? 0;
      if (saldo < pontos) throw new UnprocessableEntityException(`Saldo insuficiente: ${saldo} pontos`);
      let falta = pontos;
      const creditos = await tx.movimentoPontos.findMany({ where: { tenantId, clienteId, saldoRestante: { gt: 0 } }, orderBy: [{ expiraEm: 'asc' }, { createdAt: 'asc' }] });
      for (const c of creditos) {
        if (!falta) break;
        const usar = Math.min(c.saldoRestante, falta);
        await tx.movimentoPontos.update({ where: { id: c.id }, data: { saldoRestante: { decrement: usar } } });
        falta -= usar;
      }
      return tx.movimentoPontos.create({ data: { tenantId, clienteId, pontos: -pontos, motivo, origemId } });
    });
  }

  async resgatar(tenantId: string, dto: ResgateDto, usuarioId: string) {
    const r = await this.prisma.recompensa.findFirst({ where: { id: dto.recompensaId, tenantId, ativo: true } });
    if (!r) throw new NotFoundException('Recompensa não encontrada');
    const cliente = await this.prisma.cliente.findFirst({ where: { id: dto.clienteId, tenantId, deletedAt: null } });
    if (!cliente) throw new NotFoundException('Cliente não encontrado');
    const codigo = CriptoService.token(6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
    const resgate = await this.prisma.resgate.create({ data: { tenantId, clienteId: dto.clienteId, recompensaId: r.id, pontos: r.pontos, codigo } });
    try {
      await this.debitar(tenantId, dto.clienteId, r.pontos, 'RESGATE', resgate.id);
    } catch (e) {
      await this.prisma.resgate.delete({ where: { id: resgate.id } });
      throw e;
    }
    await this.audit.registrar({ tenantId, usuarioId, acao: 'RESGATE', entidade: 'Cliente', entidadeId: dto.clienteId, dados: { recompensa: r.nome, pontos: r.pontos } });
    return { ...resgate, recompensa: r, saldo: await this.saldo(tenantId, dto.clienteId) };
  }

  async usarResgate(tenantId: string, codigo: string) {
    const r = await this.prisma.resgate.findFirst({ where: { tenantId, codigo } });
    if (!r) throw new NotFoundException('Código de resgate inválido');
    if (r.usadoEm) throw new UnprocessableEntityException('Resgate já utilizado');
    const recompensa = await this.prisma.recompensa.findUniqueOrThrow({ where: { id: r.recompensaId } });
    return { ...(await this.prisma.resgate.update({ where: { id: r.id }, data: { usadoEm: new Date() } })), recompensa };
  }

  async ajustar(tenantId: string, dto: AjusteDto, usuarioId: string) {
    if (!(await this.prisma.cliente.count({ where: { id: dto.clienteId, tenantId } }))) throw new NotFoundException('Cliente não encontrado');
    const mov = dto.pontos < 0
      ? await this.debitar(tenantId, dto.clienteId, -dto.pontos, 'AJUSTE')
      : await this.prisma.movimentoPontos.create({ data: { tenantId, clienteId: dto.clienteId, pontos: dto.pontos, saldoRestante: dto.pontos, motivo: 'AJUSTE', expiraEm: somarDias(new Date(), configDe(await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).fidelidade.validadeDias) } });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'AJUSTE_PONTOS', entidade: 'Cliente', entidadeId: dto.clienteId, dados: dto });
    return mov;
  }

  /** Expira créditos vencidos e avisa quem tem pontos perto de vencer. Job diário. */
  async processarExpiracoes() {
    const agora = new Date();
    const vencidos = await this.prisma.movimentoPontos.findMany({ where: { saldoRestante: { gt: 0 }, expiraEm: { lte: agora } } });
    for (const c of vencidos) {
      await this.prisma.$transaction([
        this.prisma.movimentoPontos.update({ where: { id: c.id }, data: { saldoRestante: 0 } }),
        this.prisma.movimentoPontos.create({ data: { tenantId: c.tenantId, clienteId: c.clienteId, pontos: -c.saldoRestante, motivo: 'EXPIRACAO', origemId: c.id } }),
      ]);
    }
    let avisos = 0;
    for (const t of await this.prisma.tenant.findMany()) {
      const cfg = configDe(t).fidelidade;
      if (!cfg.ativo) continue;
      const limite = somarDias(agora, cfg.avisoDiasAntes);
      const proximos = await this.prisma.movimentoPontos.findMany({ where: { tenantId: t.id, saldoRestante: { gt: 0 }, expiraEm: { gt: somarDias(limite, -1), lte: limite } } });
      for (const c of proximos) {
        const destino = await this.mensageiro.canalDoCliente(c.clienteId);
        const cliente = await this.prisma.cliente.findUnique({ where: { id: c.clienteId } });
        if (!destino || !cliente) continue;
        await this.notificacoes.agendar({ tenantId: t.id, ...destino, chaveModelo: 'pontos_expirando', variaveis: { cliente: cliente.nome.split(' ')[0], pontos: c.saldoRestante, data: formatarData(c.expiraEm!, t.fusoHorario) }, clienteId: c.clienteId, referencia: `pontos-expirando:${c.id}` });
        avisos++;
      }
    }
    return { expirados: vencidos.length, avisos };
  }

  recompensas(tenantId: string) {
    return this.prisma.recompensa.findMany({ where: { tenantId }, orderBy: { pontos: 'asc' } });
  }

  criarRecompensa(tenantId: string, dto: RecompensaDto) {
    return this.prisma.recompensa.create({ data: { ...dto, tenantId } });
  }

  async atualizarRecompensa(tenantId: string, id: string, dto: AtualizarRecompensaDto) {
    await this.prisma.recompensa.findFirstOrThrow({ where: { id, tenantId } });
    return this.prisma.recompensa.update({ where: { id }, data: dto });
  }

  /** Clientes com mais pontos. */
  async ranking(tenantId: string) {
    const g = await this.prisma.movimentoPontos.groupBy({ by: ['clienteId'], where: { tenantId }, _sum: { pontos: true }, orderBy: { _sum: { pontos: 'desc' } }, take: 50 });
    const clientes = await this.prisma.cliente.findMany({ where: { id: { in: g.map((x) => x.clienteId) } }, select: { id: true, nome: true } });
    return g.map((x) => ({ clienteId: x.clienteId, nome: clientes.find((c) => c.id === x.clienteId)?.nome, saldo: x._sum.pontos ?? 0 }));
  }
}

@ApiTags('Fidelidade')
@ApiBearerAuth()
@Controller()
export class FidelidadeController {
  constructor(private readonly svc: FidelidadeService) {}

  @Get('clientes/:id/pontos') @Permissao('fidelidade:ler')
  extrato(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.extrato(u.tenantId, id);
  }

  @Get('fidelidade/ranking') @Permissao('fidelidade:ler')
  ranking(@Usuario() u: UsuarioAutenticado) {
    return this.svc.ranking(u.tenantId);
  }

  @Get('fidelidade/recompensas') @Permissao('fidelidade:ler')
  recompensas(@Usuario() u: UsuarioAutenticado) {
    return this.svc.recompensas(u.tenantId);
  }

  @Post('fidelidade/recompensas') @Permissao('fidelidade:configurar')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: RecompensaDto) {
    return this.svc.criarRecompensa(u.tenantId, dto);
  }

  @Patch('fidelidade/recompensas/:id') @Permissao('fidelidade:configurar')
  atualizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarRecompensaDto) {
    return this.svc.atualizarRecompensa(u.tenantId, id, dto);
  }

  @Delete('fidelidade/recompensas/:id') @HttpCode(204) @Permissao('fidelidade:configurar')
  async desativar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    await this.svc.atualizarRecompensa(u.tenantId, id, { ativo: false });
  }

  /** Troca pontos por uma recompensa; devolve um código para usar no balcão. */
  @Post('fidelidade/resgates') @Permissao('fidelidade:escrever')
  resgatar(@Usuario() u: UsuarioAutenticado, @Body() dto: ResgateDto) {
    return this.svc.resgatar(u.tenantId, dto, u.id);
  }

  @Post('fidelidade/resgates/:codigo/usar') @HttpCode(200) @Permissao('fidelidade:escrever')
  usar(@Usuario() u: UsuarioAutenticado, @Param('codigo') codigo: string) {
    return this.svc.usarResgate(u.tenantId, codigo);
  }

  @Post('fidelidade/ajustes') @Permissao('fidelidade:configurar')
  ajuste(@Usuario() u: UsuarioAutenticado, @Body() dto: AjusteDto) {
    return this.svc.ajustar(u.tenantId, dto, u.id);
  }
}

@Module({ controllers: [FidelidadeController], providers: [FidelidadeService], exports: [FidelidadeService] })
export class FidelidadeModule {}
