import { Injectable } from '@nestjs/common';
import { Tx } from '../prisma/prisma.service';

/** Numeração sequencial por tenant, segura para concorrência (upsert com incremento atômico). */
@Injectable()
export class SequenciaService {
  async proximo(tx: Tx, tenantId: string, nome: string): Promise<number> {
    const seq = await tx.sequencia.upsert({
      where: { tenantId_nome: { tenantId, nome } },
      create: { tenantId, nome, valor: 1 },
      update: { valor: { increment: 1 } },
    });
    return seq.valor;
  }
}
