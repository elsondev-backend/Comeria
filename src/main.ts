import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configurarApp, configurarSwagger } from './setup';

async function bootstrap() {
  // rawBody: necessário para validar a assinatura dos webhooks
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  app.set('trust proxy', 1);
  configurarApp(app);
  configurarSwagger(app);
  const porta = Number(process.env.PORT ?? 3000);
  await app.listen(porta);
  Logger.log(`Comeria API em http://localhost:${porta}/api/v1 (documentação em /docs)`, 'Bootstrap');
}

bootstrap();
