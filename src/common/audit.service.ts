import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService, Tx } from '../prisma/prisma.service';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async registrar(
    p: {
      tenantId: string;
      usuarioId?: string | null;
      acao: string;
      entidade: string;
      entidadeId?: string | null;
      dados?: unknown;
    },
    tx?: Tx,
  ) {
    await (tx ?? this.prisma).auditLog.create({
      data: {
        tenantId: p.tenantId,
        usuarioId: p.usuarioId ?? null,
        acao: p.acao,
        entidade: p.entidade,
        entidadeId: p.entidadeId ?? null,
        dados: (p.dados as Prisma.InputJsonValue) ?? undefined,
      },
    });
  }
}
