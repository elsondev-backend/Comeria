import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Papel } from '@prisma/client';
import { temPermissao } from './permissoes';

export interface UsuarioAutenticado {
  id: string;
  tenantId: string;
  papel: Papel;
  nome: string;
}

const PUBLICO = 'rota_publica';
const PERMISSAO = 'permissao';

/** Rota sem autenticação (login, links públicos, webhooks). */
export const Publico = () => SetMetadata(PUBLICO, true);

/** Exige a permissão "recurso:acao" (ver permissoes.ts). */
export const Permissao = (permissao: string) => SetMetadata(PERMISSAO, permissao);

export const Usuario = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): UsuarioAutenticado => ctx.switchToHttp().getRequest().usuario,
);

/** Atalho para o tenant do usuário logado. */
export const TenantId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): string => ctx.switchToHttp().getRequest().usuario.tenantId,
);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const alvo = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLICO, alvo)) return true;

    const req = ctx.switchToHttp().getRequest();
    const [tipo, token] = (req.headers.authorization ?? '').split(' ');
    if (tipo !== 'Bearer' || !token) throw new UnauthorizedException('Token ausente');

    try {
      const payload = await this.jwt.verifyAsync(token);
      req.usuario = {
        id: payload.sub,
        tenantId: payload.tid,
        papel: payload.papel,
        nome: payload.nome,
      } satisfies UsuarioAutenticado;
    } catch {
      throw new UnauthorizedException('Token inválido ou expirado');
    }

    const permissao = this.reflector.getAllAndOverride<string>(PERMISSAO, alvo);
    if (permissao && !temPermissao(req.usuario.papel, permissao)) {
      throw new ForbiddenException(`Sem permissão: ${permissao}`);
    }
    return true;
  }
}
