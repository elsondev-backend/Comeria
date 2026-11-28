import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Usuario } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { AuditService } from '../../common/audit.service';
import { CriptoService } from '../../common/cripto.service';
import { PERMISSOES_POR_PAPEL } from '../../common/permissoes';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto, RegistrarDto } from './auth.dto';

export function gerarSlug(nome: string): string {
  return (
    nome
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'empresa'
  );
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  /** Cria a empresa (tenant), o usuário dono e os registros padrão. */
  async registrar(dto: RegistrarDto) {
    const senhaHash = await bcrypt.hash(dto.senha, 12);
    const slugBase = gerarSlug(dto.empresa);
    const usados = await this.prisma.tenant.count({ where: { slug: { startsWith: slugBase } } });
    const slug = usados ? `${slugBase}-${usados + 1}` : slugBase;

    const usuario = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: { nome: dto.empresa, cpfCnpj: dto.cpfCnpj, email: dto.email, telefone: dto.telefone, slug },
      });
      await tx.deposito.create({ data: { tenantId: tenant.id, nome: 'Principal', padrao: true } });
      await tx.contaFinanceira.create({ data: { tenantId: tenant.id, nome: 'Caixa', tipo: 'CAIXA', padrao: true } });
      await tx.categoriaFinanceira.createMany({
        data: [
          { tenantId: tenant.id, nome: 'Vendas', tipo: 'RECEBER' },
          { tenantId: tenant.id, nome: 'Serviços', tipo: 'RECEBER' },
          { tenantId: tenant.id, nome: 'Compras', tipo: 'PAGAR' },
          { tenantId: tenant.id, nome: 'Comissões', tipo: 'PAGAR' },
          { tenantId: tenant.id, nome: 'Despesas gerais', tipo: 'PAGAR' },
        ],
      });
      return tx.usuario.create({
        data: { tenantId: tenant.id, nome: dto.nome, email: dto.email.toLowerCase(), senhaHash, papel: 'DONO' },
      });
    });
    await this.audit.registrar({ tenantId: usuario.tenantId, usuarioId: usuario.id, acao: 'REGISTRAR', entidade: 'Tenant', entidadeId: usuario.tenantId });
    return this.emitirTokens(usuario);
  }

  async login(dto: LoginDto) {
    const usuario = await this.prisma.usuario.findUnique({ where: { email: dto.email.toLowerCase() } });
    const ok = usuario && usuario.ativo && (await bcrypt.compare(dto.senha, usuario.senhaHash));
    if (!ok) throw new UnauthorizedException('Email ou senha inválidos');
    await this.prisma.usuario.update({ where: { id: usuario.id }, data: { ultimoLogin: new Date() } });
    return this.emitirTokens(usuario);
  }

  /** Troca o refresh token por um novo par (rotação: o anterior é revogado). */
  async refresh(refreshToken: string) {
    const registro = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: CriptoService.hash(refreshToken) },
      include: { usuario: true },
    });
    if (!registro || registro.revogadoEm || registro.expiraEm < new Date() || !registro.usuario.ativo) {
      if (registro && registro.revogadoEm) {
        // Reuso de token revogado: revoga todos os tokens do usuário por segurança.
        await this.prisma.refreshToken.updateMany({
          where: { usuarioId: registro.usuarioId, revogadoEm: null },
          data: { revogadoEm: new Date() },
        });
      }
      throw new UnauthorizedException('Refresh token inválido');
    }
    await this.prisma.refreshToken.update({ where: { id: registro.id }, data: { revogadoEm: new Date() } });
    return this.emitirTokens(registro.usuario);
  }

  async logout(refreshToken: string) {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: CriptoService.hash(refreshToken), revogadoEm: null },
      data: { revogadoEm: new Date() },
    });
  }

  async me(usuarioId: string) {
    const u = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      include: { tenant: { select: { id: true, nome: true, nomeFantasia: true, slug: true } } },
    });
    return {
      id: u.id,
      nome: u.nome,
      email: u.email,
      papel: u.papel,
      permissoes: PERMISSOES_POR_PAPEL[u.papel],
      empresa: u.tenant,
    };
  }

  private async emitirTokens(usuario: Usuario) {
    const accessToken = await this.jwt.signAsync({
      sub: usuario.id,
      tid: usuario.tenantId,
      papel: usuario.papel,
      nome: usuario.nome,
    });
    const refreshToken = CriptoService.token(32);
    const dias = Number(this.config.get('REFRESH_TOKEN_DAYS') ?? 30);
    await this.prisma.refreshToken.create({
      data: {
        usuarioId: usuario.id,
        tokenHash: CriptoService.hash(refreshToken),
        expiraEm: new Date(Date.now() + dias * 86_400_000),
      },
    });
    return {
      accessToken,
      refreshToken,
      usuario: { id: usuario.id, nome: usuario.nome, email: usuario.email, papel: usuario.papel, tenantId: usuario.tenantId },
    };
  }
}
