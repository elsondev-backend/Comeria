import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import type { PrismaService as Prisma } from '../src/prisma/prisma.service';

// Ambiente isolado: banco de teste, provedores simulados e jobs desligados.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://comeria:comeria@localhost:5432/comeria_test?schema=public';
process.env.NODE_ENV = 'test';
process.env.JOBS_ENABLED = 'false';
process.env.RATE_LIMIT = '100000';
process.env.EMAIL_PROVIDER = 'log';
process.env.WHATSAPP_PROVIDER = 'log';
process.env.PIX_PROVIDER = 'mock';
process.env.CARD_PROVIDER = 'mock';
process.env.FISCAL_PROVIDER = 'mock';
process.env.SOCIAL_PROVIDER = 'mock';
process.env.JWT_SECRET = 'teste';
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'comeria-'));
delete process.env.WHATSAPP_APP_SECRET;

/* eslint-disable @typescript-eslint/no-require-imports */
const { AppModule } = require('../src/app.module');
const { configurarApp } = require('../src/setup');
const { PrismaService } = require('../src/prisma/prisma.service');

export async function criarApp() {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app: INestApplication = mod.createNestApplication({ rawBody: true, logger: ['error'] });
  configurarApp(app);
  await app.init();
  return app;
}

export async function limparBanco(app: INestApplication) {
  const prisma = prismaDe(app);
  const tabelas = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tabelas.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
}

export function prismaDe(app: INestApplication): Prisma {
  return app.get(PrismaService);
}

/** Cliente HTTP autenticado. */
export function api(app: INestApplication, token?: string) {
  const http = request(app.getHttpServer());
  const com = (r: request.Test) => (token ? r.set('Authorization', `Bearer ${token}`) : r);
  return {
    get: (url: string) => com(http.get(`/api/v1${url}`)),
    post: (url: string, body?: object) => com(http.post(`/api/v1${url}`)).send(body ?? {}),
    patch: (url: string, body?: object) => com(http.patch(`/api/v1${url}`)).send(body ?? {}),
    put: (url: string, body?: object) => com(http.put(`/api/v1${url}`)).send(body ?? {}),
    delete: (url: string) => com(http.delete(`/api/v1${url}`)),
  };
}

/** Espera uma condição assíncrona (eventos de domínio rodam fora da requisição). */
export async function aguardar<T>(fn: () => Promise<T>, ok: (v: T) => boolean = Boolean, ms = 3000): Promise<T> {
  const fim = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < fim) {
    await new Promise((r) => setTimeout(r, 50));
    v = await fn();
  }
  return v;
}

export async function registrar(app: INestApplication, cnpj = '11222333000181') {
  const r = await api(app).post('/auth/registrar', { empresa: 'Studio Teste', cpfCnpj: cnpj, nome: 'Dona Teste', email: `dono${cnpj}@teste.com`, senha: 'senha-forte-123' });
  if (r.status !== 201) throw new Error(`registro falhou: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { accessToken: string; refreshToken: string; usuario: { tenantId: string } };
}
