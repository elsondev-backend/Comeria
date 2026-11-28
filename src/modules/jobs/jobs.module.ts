import { Controller, ForbiddenException, Injectable, Logger, Module, NotFoundException, Param, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Permissao } from '../../common/auth';
import { diaLocal } from '../../common/datas';
import { PrismaService } from '../../prisma/prisma.service';
import { podeContatar } from '../clientes/consentimento';
import { configDe } from '../empresa/config';
import { EstoqueModule } from '../estoque/estoque.module';
import { EstoqueService } from '../estoque/estoque.service';
import { FidelidadeModule, FidelidadeService } from '../fidelidade/fidelidade.module';
import { MarketingModule, MarketingService } from '../marketing/marketing.module';
import { MensageiroService } from '../mensagens/mensageiro.service';
import { NotificacoesService } from '../mensagens/notificacoes.service';
import { WebhookWhatsAppController } from '../mensagens/webhook-whatsapp.controller';
import { OrcamentosModule } from '../orcamentos/orcamentos.module';
import { OrcamentosService } from '../orcamentos/orcamentos.service';
import { PagamentosModule } from '../pagamentos/pagamentos.module';
import { PagamentosService } from '../pagamentos/pagamentos.service';

/**
 * Tarefas periódicas. Rodam em processo com @nestjs/schedule; desligue com JOBS_ENABLED=false
 * (testes, ou réplicas extras quando houver mais de uma instância da API).
 */
@Injectable()
export class JobsService {
  private readonly log = new Logger('Jobs');
  private readonly ativo: boolean;
  private readonly rodando = new Set<string>();

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly notificacoes: NotificacoesService,
    private readonly mensageiro: MensageiroService,
    private readonly webhookWhatsapp: WebhookWhatsAppController,
    private readonly marketing: MarketingService,
    private readonly pagamentos: PagamentosService,
    private readonly orcamentos: OrcamentosService,
    private readonly fidelidade: FidelidadeService,
    private readonly estoque: EstoqueService,
  ) {
    this.ativo = config.get('JOBS_ENABLED', 'true') !== 'false';
  }

  readonly tarefas: Record<string, () => Promise<unknown>> = {
    notificacoes: () => this.notificacoes.processarPendentes(),
    publicacoes: () => this.marketing.publicarAgendadas(),
    pagamentos: () => this.pagamentos.expirarPendentes(),
    webhooks: () => this.reprocessarWebhooks(),
    orcamentos: () => this.orcamentos.expirarVencidos(),
    cobrancas: () => this.pagamentos.enviarCobrancas(),
    pontos: () => this.fidelidade.processarExpiracoes(),
    estoque: () => this.alertarEstoque(),
    aniversarios: () => this.aniversarios(),
    retornos: () => this.retornos(),
  };

  /** Executa uma tarefa evitando sobreposição da mesma tarefa. */
  async executar(nome: string) {
    const tarefa = this.tarefas[nome];
    if (!tarefa) throw new NotFoundException(`Tarefa desconhecida: ${nome}`);
    if (this.rodando.has(nome)) return { nome, ignorada: 'já em execução' };
    this.rodando.add(nome);
    const inicio = Date.now();
    try {
      const resultado = await tarefa();
      return { nome, ms: Date.now() - inicio, resultado };
    } finally {
      this.rodando.delete(nome);
    }
  }

  private async agendado(...nomes: string[]) {
    if (!this.ativo) return;
    for (const nome of nomes) {
      try {
        await this.executar(nome);
      } catch (e) {
        this.log.error(`Tarefa ${nome} falhou: ${(e as Error).message}`);
      }
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  aCadaMinuto() {
    return this.agendado('notificacoes', 'publicacoes');
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  aCada5Minutos() {
    return this.agendado('pagamentos', 'webhooks');
  }

  /** 11:00 UTC = 08:00 em Brasília. Mensagens a clientes ainda respeitam o horário configurado. */
  @Cron('0 11 * * *')
  diario() {
    return this.agendado('orcamentos', 'cobrancas', 'pontos', 'estoque', 'aniversarios', 'retornos');
  }

  async reprocessarWebhooks() {
    const pendentes = await this.prisma.webhookRecebido.findMany({
      where: { provedor: 'whatsapp', processado: false, tentativas: { lt: 5 }, createdAt: { lt: new Date(Date.now() - 60_000) } },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    let ok = 0;
    for (const w of pendentes) {
      try {
        await this.webhookWhatsapp.processar(w.payload as Parameters<WebhookWhatsAppController['processar']>[0]);
        await this.prisma.webhookRecebido.update({ where: { id: w.id }, data: { processado: true, processadoEm: new Date(), tentativas: { increment: 1 }, erro: null } });
        ok++;
      } catch (e) {
        await this.prisma.webhookRecebido.update({ where: { id: w.id }, data: { tentativas: { increment: 1 }, erro: (e as Error).message } });
      }
    }
    return { pendentes: pendentes.length, processados: ok };
  }

  /** E-mail diário para a empresa com os produtos abaixo do mínimo. */
  async alertarEstoque() {
    const tenants = await this.prisma.tenant.findMany({ where: { email: { not: null } }, select: { id: true, email: true } });
    let enviados = 0;
    for (const t of tenants) {
      const alertas = await this.estoque.alertas(t.id);
      if (!alertas.length) continue;
      const hoje = new Date().toISOString().slice(0, 10);
      await this.notificacoes.agendar({
        tenantId: t.id,
        canal: 'EMAIL',
        destino: t.email!,
        chaveModelo: 'estoque_minimo',
        referencia: `estoque:${hoje}`,
        variaveis: { itens: alertas.map((a) => `- ${a.nome}: saldo ${a.saldo} (mínimo ${a.estoqueMinimo}, sugestão de compra ${a.sugestaoCompra})`).join('\n') },
      });
      enviados++;
    }
    return { empresas: enviados };
  }

  /** Agenda só se ainda não existe notificação com a mesma referência (agendar() reativaria uma já enviada). */
  private async agendarUmaVez(n: Parameters<NotificacoesService['agendar']>[0]) {
    const existe = await this.prisma.notificacao.count({ where: { tenantId: n.tenantId, referencia: n.referencia, chaveModelo: n.chaveModelo } });
    if (existe) return false;
    await this.notificacoes.agendar(n);
    return true;
  }

  async aniversarios() {
    let total = 0;
    for (const t of await this.prisma.tenant.findMany()) {
      if (!configDe(t).aniversario.ativo) continue;
      const hoje = diaLocal(new Date(), t.fusoHorario);
      const [ano, mes, dia] = hoje.split('-').map(Number);
      const clientes = await this.prisma.$queryRaw<{ id: string; nome: string; consentimentos: unknown }[]>`
        SELECT id, nome, consentimentos FROM "Cliente"
        WHERE "tenantId" = ${t.id} AND "deletedAt" IS NULL AND "anonimizadoEm" IS NULL
          AND EXTRACT(MONTH FROM "dataNascimento") = ${mes} AND EXTRACT(DAY FROM "dataNascimento") = ${dia}`;
      for (const c of clientes) {
        if (!podeContatar(c.consentimentos, 'marketing')) continue;
        const canal = await this.mensageiro.canalDoCliente(c.id);
        if (!canal) continue;
        const criada = await this.agendarUmaVez({
          tenantId: t.id, ...canal, clienteId: c.id, chaveModelo: 'aniversario', referencia: `aniversario:${c.id}:${ano}`,
          variaveis: { cliente: c.nome.split(' ')[0], empresa: t.nomeFantasia ?? t.nome },
        });
        if (criada) total++;
      }
    }
    return { agendadas: total };
  }

  /**
   * Lembrete de retorno: último atendimento do serviço há cicloRetornoDias (com até 7 dias de folga,
   * para não disparar para histórico antigo) e sem agendamento futuro do mesmo serviço.
   */
  async retornos() {
    let total = 0;
    for (const t of await this.prisma.tenant.findMany()) {
      if (!configDe(t).retorno.ativo) continue;
      const agora = new Date();
      const linhas = await this.prisma.$queryRaw<{ clienteId: string; nome: string; consentimentos: unknown; servicoId: string; servico: string; ciclo: number; ultima: Date }[]>`
        WITH atendimentos AS (
          SELECT a."clienteId", a."servicoId", a.inicio AS data FROM "Agendamento" a
          WHERE a."tenantId" = ${t.id} AND a.status = 'CONCLUIDO'
          UNION ALL
          SELECT v."clienteId", i."servicoId", v."finalizadaEm" FROM "Venda" v JOIN "ItemDocumento" i ON i."vendaId" = v.id
          WHERE v."tenantId" = ${t.id} AND v.status = 'FINALIZADA' AND v."clienteId" IS NOT NULL AND i."servicoId" IS NOT NULL
        )
        SELECT c.id AS "clienteId", c.nome, c.consentimentos, s.id AS "servicoId", s.nome AS servico, s."cicloRetornoDias" AS ciclo, MAX(at.data) AS ultima
        FROM atendimentos at
        JOIN "Servico" s ON s.id = at."servicoId" AND s."cicloRetornoDias" IS NOT NULL
        JOIN "Cliente" c ON c.id = at."clienteId" AND c."deletedAt" IS NULL AND c."anonimizadoEm" IS NULL
        GROUP BY c.id, s.id
        HAVING MAX(at.data) <= ${agora}::timestamp - make_interval(days => s."cicloRetornoDias")
           AND MAX(at.data) > ${agora}::timestamp - make_interval(days => s."cicloRetornoDias" + 7)
           AND NOT EXISTS (
             SELECT 1 FROM "Agendamento" f WHERE f."clienteId" = c.id AND f."servicoId" = s.id
               AND f.inicio > ${agora} AND f.status IN ('PENDENTE', 'CONFIRMADO')
           )`;
      for (const l of linhas) {
        if (!podeContatar(l.consentimentos, 'marketing')) continue;
        const canal = await this.mensageiro.canalDoCliente(l.clienteId);
        if (!canal) continue;
        const dias = Math.floor((agora.getTime() - new Date(l.ultima).getTime()) / 86_400_000);
        const criada = await this.agendarUmaVez({
          tenantId: t.id, ...canal, clienteId: l.clienteId, chaveModelo: 'retorno_servico',
          referencia: `retorno:${l.clienteId}:${l.servicoId}:${diaLocal(new Date(l.ultima), t.fusoHorario)}`,
          variaveis: { cliente: l.nome.split(' ')[0], dias, servico: l.servico },
        });
        if (criada) total++;
      }
    }
    return { agendadas: total };
  }
}

@ApiTags('Administração')
@ApiBearerAuth()
@Controller('admin/jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  /** Executa uma tarefa agora (útil em testes ou quando os jobs estão desligados nesta instância). */
  @Post(':nome')
  @Permissao('admin:executar')
  executar(@Param('nome') nome: string) {
    if (!/^[a-z]+$/.test(nome)) throw new ForbiddenException();
    return this.jobs.executar(nome);
  }
}

@Module({
  imports: [EstoqueModule, FidelidadeModule, MarketingModule, OrcamentosModule, PagamentosModule],
  controllers: [JobsController],
  providers: [JobsService],
  exports: [JobsService],
})
export class JobsModule {}

