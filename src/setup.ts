import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

/** Configuração compartilhada entre main.ts e os testes e2e. */
export function configurarApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  const origens = (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  app.enableCors({ origin: origens.length ? origens : true });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(new PrismaExceptionFilter());
  return app;
}

export function configurarSwagger(app: INestApplication) {
  const doc = new DocumentBuilder()
    .setTitle('Comeria API')
    .setDescription('API de vendas de produtos e serviços: cadastros, estoque, orçamentos, OS, vendas, agenda, financeiro, pagamentos, nota fiscal, WhatsApp, fidelidade e marketing.')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, doc));
}
