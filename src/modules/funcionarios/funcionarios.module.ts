import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, PartialType } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsBoolean, IsDateString, IsEmail, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, Min, ValidateNested } from 'class-validator';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { Aparar, HORA_REGEX, SoDigitos } from '../../common/dto';
import { IsCpfCnpj } from '../../common/documentos';
import { minutosDe } from '../../common/datas';
import { PaginacaoDto, paginar } from '../../common/paginacao';
import { PrismaService } from '../../prisma/prisma.service';
import { Telefone } from '../clientes/clientes.dto';

export class CriarFuncionarioDto {
  @IsString() @IsNotEmpty() @Aparar() nome: string;
  @IsOptional() @SoDigitos() @IsCpfCnpj() cpf?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @Telefone() @IsString() telefone?: string;
  @IsOptional() @IsString() cargo?: string;
  /** Comissão sobre os itens executados/vendidos, em % */
  @IsOptional() @IsNumber() @Min(0) @Max(100) comissaoPercent?: number;
  @IsOptional() @IsBoolean() ativo?: boolean;
  /** Usuário de acesso vinculado (opcional) */
  @IsOptional() @IsUUID() usuarioId?: string;
  /** Serviços que o funcionário executa */
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) servicoIds?: string[];
}

export class AtualizarFuncionarioDto extends PartialType(CriarFuncionarioDto) {}

export class JanelaDto {
  /** 0 = domingo ... 6 = sábado */
  @IsInt() @Min(0) @Max(6) diaSemana: number;
  @Matches(HORA_REGEX) inicio: string;
  @Matches(HORA_REGEX) fim: string;
}

export class DisponibilidadeDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => JanelaDto) janelas: JanelaDto[];
}

export class BloqueioDto {
  @IsDateString() inicio: string;
  @IsDateString() fim: string;
  @IsOptional() @IsString() motivo?: string;
}

@Injectable()
export class FuncionariosService {
  constructor(private readonly prisma: PrismaService) {}

  listar(tenantId: string, q: PaginacaoDto & { servicoId?: string }) {
    const where: Prisma.FuncionarioWhereInput = { tenantId, deletedAt: null };
    if (q.busca) where.nome = { contains: q.busca, mode: 'insensitive' };
    return paginar(
      q,
      (p) => this.prisma.funcionario.findMany({ where, orderBy: { nome: 'asc' }, include: { servicos: { select: { servicoId: true } } }, ...p }),
      () => this.prisma.funcionario.count({ where }),
    );
  }

  async obter(tenantId: string, id: string) {
    const f = await this.prisma.funcionario.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: { servicos: { include: { servico: { select: { id: true, nome: true } } } }, disponibilidades: true },
    });
    if (!f) throw new NotFoundException('Funcionário não encontrado');
    return f;
  }

  async criar(tenantId: string, dto: CriarFuncionarioDto) {
    const { servicoIds, ...dados } = dto;
    await this.validarVinculos(tenantId, dto);
    const f = await this.prisma.funcionario.create({
      data: { ...dados, tenantId, servicos: servicoIds ? { create: servicoIds.map((servicoId) => ({ servicoId })) } : undefined },
    });
    return this.obter(tenantId, f.id);
  }

  async atualizar(tenantId: string, id: string, dto: AtualizarFuncionarioDto) {
    await this.obter(tenantId, id);
    await this.validarVinculos(tenantId, dto);
    const { servicoIds, ...dados } = dto;
    await this.prisma.$transaction(async (tx) => {
      await tx.funcionario.update({ where: { id }, data: dados });
      if (servicoIds) {
        await tx.funcionarioServico.deleteMany({ where: { funcionarioId: id } });
        await tx.funcionarioServico.createMany({ data: servicoIds.map((servicoId) => ({ funcionarioId: id, servicoId })) });
      }
    });
    return this.obter(tenantId, id);
  }

  async remover(tenantId: string, id: string) {
    await this.obter(tenantId, id);
    await this.prisma.funcionario.update({ where: { id }, data: { deletedAt: new Date(), ativo: false } });
  }

  /** Substitui a grade semanal de horários do funcionário. */
  async definirDisponibilidade(tenantId: string, id: string, dto: DisponibilidadeDto) {
    await this.obter(tenantId, id);
    for (const j of dto.janelas) {
      if (minutosDe(j.fim) <= minutosDe(j.inicio)) throw new BadRequestException(`Janela inválida: ${j.inicio}-${j.fim}`);
    }
    await this.prisma.$transaction([
      this.prisma.disponibilidade.deleteMany({ where: { funcionarioId: id } }),
      this.prisma.disponibilidade.createMany({ data: dto.janelas.map((j) => ({ ...j, funcionarioId: id })) }),
    ]);
    return this.prisma.disponibilidade.findMany({ where: { funcionarioId: id }, orderBy: [{ diaSemana: 'asc' }, { inicio: 'asc' }] });
  }

  async criarBloqueio(tenantId: string, id: string, dto: BloqueioDto) {
    await this.obter(tenantId, id);
    if (new Date(dto.fim) <= new Date(dto.inicio)) throw new BadRequestException('Fim deve ser depois do início');
    return this.prisma.bloqueio.create({ data: { funcionarioId: id, inicio: new Date(dto.inicio), fim: new Date(dto.fim), motivo: dto.motivo } });
  }

  async removerBloqueio(tenantId: string, id: string, bloqueioId: string) {
    await this.obter(tenantId, id);
    await this.prisma.bloqueio.deleteMany({ where: { id: bloqueioId, funcionarioId: id } });
  }

  async agenda(tenantId: string, id: string, de?: string, ate?: string) {
    await this.obter(tenantId, id);
    const inicio = de ? new Date(de) : new Date();
    const fim = ate ? new Date(ate) : new Date(inicio.getTime() + 7 * 86_400_000);
    const [agendamentos, bloqueios] = await Promise.all([
      this.prisma.agendamento.findMany({ where: { tenantId, funcionarioId: id, inicio: { gte: inicio, lt: fim }, status: { not: 'CANCELADO' } }, orderBy: { inicio: 'asc' } }),
      this.prisma.bloqueio.findMany({ where: { funcionarioId: id, fim: { gt: inicio }, inicio: { lt: fim } } }),
    ]);
    return { agendamentos, bloqueios };
  }

  private async validarVinculos(tenantId: string, dto: AtualizarFuncionarioDto) {
    if (dto.servicoIds?.length) {
      const n = await this.prisma.servico.count({ where: { tenantId, id: { in: dto.servicoIds } } });
      if (n !== dto.servicoIds.length) throw new BadRequestException('Serviço inexistente na lista');
    }
    if (dto.usuarioId) {
      const u = await this.prisma.usuario.count({ where: { tenantId, id: dto.usuarioId } });
      if (!u) throw new BadRequestException('Usuário inexistente');
    }
  }
}

@ApiTags('Funcionários')
@ApiBearerAuth()
@Controller('funcionarios')
export class FuncionariosController {
  constructor(private readonly svc: FuncionariosService) {}

  @Get() @Permissao('cadastros:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: PaginacaoDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get(':id') @Permissao('cadastros:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  @Post() @Permissao('cadastros:escrever')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarFuncionarioDto) {
    return this.svc.criar(u.tenantId, dto);
  }

  @Patch(':id') @Permissao('cadastros:escrever')
  atualizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarFuncionarioDto) {
    return this.svc.atualizar(u.tenantId, id, dto);
  }

  @Delete(':id') @HttpCode(204) @Permissao('cadastros:escrever')
  remover(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remover(u.tenantId, id);
  }

  /** Agenda do funcionário (padrão: próximos 7 dias). */
  @Get(':id/agenda') @Permissao('agenda:ler')
  agenda(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Query('de') de?: string, @Query('ate') ate?: string) {
    return this.svc.agenda(u.tenantId, id, de, ate);
  }

  /** Grade semanal de horários (horário local da empresa). */
  @Put(':id/disponibilidade') @Permissao('agenda:escrever')
  disponibilidade(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DisponibilidadeDto) {
    return this.svc.definirDisponibilidade(u.tenantId, id, dto);
  }

  /** Folga, férias ou compromisso que bloqueia a agenda. */
  @Post(':id/bloqueios') @Permissao('agenda:escrever')
  bloqueio(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BloqueioDto) {
    return this.svc.criarBloqueio(u.tenantId, id, dto);
  }

  @Delete(':id/bloqueios/:bloqueioId') @HttpCode(204) @Permissao('agenda:escrever')
  removerBloqueio(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Param('bloqueioId', ParseUUIDPipe) b: string) {
    return this.svc.removerBloqueio(u.tenantId, id, b);
  }
}

@Module({ controllers: [FuncionariosController], providers: [FuncionariosService], exports: [FuncionariosService] })
export class FuncionariosModule {}
