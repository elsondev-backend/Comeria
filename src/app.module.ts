import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthGuard } from './common/auth';
import { CommonModule } from './common/common.module';
import { AuthModule } from './modules/auth/auth.module';
import { CatalogoModule } from './modules/catalogo/catalogo.module';
import { ClientesModule } from './modules/clientes/clientes.module';
import { EmpresaModule } from './modules/empresa/empresa.module';
import { EstoqueModule } from './modules/estoque/estoque.module';
import { FornecedoresModule } from './modules/fornecedores/fornecedores.module';
import { FuncionariosModule } from './modules/funcionarios/funcionarios.module';
import { UsuariosModule } from './modules/usuarios/usuarios.module';
import { AgendaModule } from './modules/agenda/agenda.module';
import { FeedbackModule } from './modules/feedback/feedback.module';
import { FinanceiroModule } from './modules/financeiro/financeiro.module';
import { MensagensModule } from './modules/mensagens/mensagens.module';
import { OrcamentosModule } from './modules/orcamentos/orcamentos.module';
import { OrdensServicoModule } from './modules/ordens-servico/ordens-servico.module';
import { VendasModule } from './modules/vendas/vendas.module';
import { ComprasModule } from './modules/compras/compras.module';
import { FidelidadeModule } from './modules/fidelidade/fidelidade.module';
import { FiscalModule } from './modules/fiscal/fiscal.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { MarketingModule } from './modules/marketing/marketing.module';
import { PagamentosModule } from './modules/pagamentos/pagamentos.module';
import { RelatoriosModule } from './modules/relatorios/relatorios.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({
        secret: process.env.JWT_SECRET ?? 'dev-secret',
        signOptions: { expiresIn: (process.env.JWT_EXPIRES_IN ?? '15m') as never },
      }),
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: Number(process.env.RATE_LIMIT ?? 300) }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    CommonModule,
    EmpresaModule,
    AuthModule,
    UsuariosModule,
    ClientesModule,
    FornecedoresModule,
    FuncionariosModule,
    CatalogoModule,
    EstoqueModule,
    MensagensModule,
    FinanceiroModule,
    VendasModule,
    OrdensServicoModule,
    OrcamentosModule,
    AgendaModule,
    FeedbackModule,
    PagamentosModule,
    FiscalModule,
    ComprasModule,
    FidelidadeModule,
    MarketingModule,
    RelatoriosModule,
    JobsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
