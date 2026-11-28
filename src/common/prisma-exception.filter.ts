import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

/** Converte erros conhecidos do Prisma em respostas HTTP legíveis. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(e: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const mapa: Record<string, [number, string]> = {
      P2002: [HttpStatus.CONFLICT, 'Registro duplicado'],
      P2025: [HttpStatus.NOT_FOUND, 'Registro não encontrado'],
      P2003: [HttpStatus.CONFLICT, 'Registro relacionado não existe ou está em uso'],
    };
    const [status, mensagem] = mapa[e.code] ?? [HttpStatus.INTERNAL_SERVER_ERROR, 'Erro de banco de dados'];
    res.status(status).json({
      statusCode: status,
      message: mensagem,
      campos: (e.meta?.target as string[] | undefined) ?? undefined,
    });
  }
}
