import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Papel } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { IsBoolean, IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';
import { AuditService } from '../../common/audit.service';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { PaginacaoDto, paginar } from '../../common/paginacao';
import { PrismaService } from '../../prisma/prisma.service';

export class CriarUsuarioDto {
  @IsString() @IsNotEmpty() nome: string;
  @IsEmail() email: string;
  @IsString() @MinLength(8) senha: string;
  @IsEnum(Papel) papel: Papel;
}

export class AtualizarUsuarioDto {
  @IsOptional() @IsString() nome?: string;
  @IsOptional() @IsEnum(Papel) papel?: Papel;
  @IsOptional() @IsBoolean() ativo?: boolean;
  @IsOptional() @IsString() @MinLength(8) senha?: string;
}

const SELECAO = { id: true, nome: true, email: true, papel: true, ativo: true, ultimoLogin: true, createdAt: true };

@Injectable()
export class UsuariosService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  listar(tenantId: string, q: PaginacaoDto) {
    const where = { tenantId, ...(q.busca ? { nome: { contains: q.busca, mode: 'insensitive' as const } } : {}) };
    return paginar(q, (p) => this.prisma.usuario.findMany({ where, select: SELECAO, orderBy: { nome: 'asc' }, ...p }), () => this.prisma.usuario.count({ where }));
  }

  async obter(tenantId: string, id: string) {
    const u = await this.prisma.usuario.findFirst({ where: { id, tenantId }, select: SELECAO });
    if (!u) throw new NotFoundException('Usuário não encontrado');
    return u;
  }

  async criar(autor: UsuarioAutenticado, dto: CriarUsuarioDto) {
    if (dto.papel === 'DONO' && autor.papel !== 'DONO') throw new ForbiddenException('Só o dono cria outro dono');
    const u = await this.prisma.usuario.create({
      data: { tenantId: autor.tenantId, nome: dto.nome, email: dto.email.toLowerCase(), papel: dto.papel, senhaHash: await bcrypt.hash(dto.senha, 12) },
      select: SELECAO,
    });
    await this.audit.registrar({ tenantId: autor.tenantId, usuarioId: autor.id, acao: 'CRIAR', entidade: 'Usuario', entidadeId: u.id, dados: { papel: dto.papel } });
    return u;
  }

  async atualizar(autor: UsuarioAutenticado, id: string, dto: AtualizarUsuarioDto) {
    const alvo = await this.obter(autor.tenantId, id);
    if ((dto.papel === 'DONO' || alvo.papel === 'DONO') && autor.papel !== 'DONO') throw new ForbiddenException('Só o dono altera um dono');
    const { senha, ...resto } = dto;
    const u = await this.prisma.usuario.update({
      where: { id },
      data: { ...resto, ...(senha ? { senhaHash: await bcrypt.hash(senha, 12) } : {}) },
      select: SELECAO,
    });
    if (dto.ativo === false || senha) {
      await this.prisma.refreshToken.updateMany({ where: { usuarioId: id, revogadoEm: null }, data: { revogadoEm: new Date() } });
    }
    await this.audit.registrar({ tenantId: autor.tenantId, usuarioId: autor.id, acao: 'ATUALIZAR', entidade: 'Usuario', entidadeId: id, dados: { ...resto, senhaAlterada: !!senha } });
    return u;
  }
}

@ApiTags('Usuários')
@ApiBearerAuth()
@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly svc: UsuariosService) {}

  @Get() @Permissao('usuarios:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: PaginacaoDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get(':id') @Permissao('usuarios:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id') id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  @Post() @Permissao('usuarios:escrever')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarUsuarioDto) {
    return this.svc.criar(u, dto);
  }

  @Patch(':id') @Permissao('usuarios:escrever')
  atualizar(@Usuario() u: UsuarioAutenticado, @Param('id') id: string, @Body() dto: AtualizarUsuarioDto) {
    return this.svc.atualizar(u, id, dto);
  }

  /** Desativa o usuário (não exclui, para manter o histórico). */
  @Delete(':id') @HttpCode(204) @Permissao('usuarios:escrever')
  async desativar(@Usuario() u: UsuarioAutenticado, @Param('id') id: string) {
    await this.svc.atualizar(u, id, { ativo: false });
  }
}

@Module({ controllers: [UsuariosController], providers: [UsuariosService] })
export class UsuariosModule {}
