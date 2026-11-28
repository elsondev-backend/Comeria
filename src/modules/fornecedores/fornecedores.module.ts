import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, PartialType } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { Aparar, EnderecoDto, SoDigitos } from '../../common/dto';
import { IsCpfCnpj } from '../../common/documentos';
import { PaginacaoDto, paginar } from '../../common/paginacao';
import { PrismaService } from '../../prisma/prisma.service';
import { Telefone } from '../clientes/clientes.dto';

export class CriarFornecedorDto {
  @IsString() @IsNotEmpty() @Aparar() nome: string;
  @IsOptional() @SoDigitos() @IsCpfCnpj() cpfCnpj?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @Telefone() @IsString() telefone?: string;
  /** Nome da pessoa de contato */
  @IsOptional() @IsString() contato?: string;
  @IsOptional() @ValidateNested() @Type(() => EnderecoDto) endereco?: EnderecoDto;
  @IsOptional() @IsString() observacoes?: string;
}

export class AtualizarFornecedorDto extends PartialType(CriarFornecedorDto) {}

@Injectable()
export class FornecedoresService {
  constructor(private readonly prisma: PrismaService) {}

  listar(tenantId: string, q: PaginacaoDto) {
    const where: Prisma.FornecedorWhereInput = { tenantId, deletedAt: null };
    if (q.busca) where.OR = [{ nome: { contains: q.busca, mode: 'insensitive' } }, { cpfCnpj: { contains: q.busca.replace(/\D/g, '') || q.busca } }];
    return paginar(q, (p) => this.prisma.fornecedor.findMany({ where, orderBy: { nome: 'asc' }, ...p }), () => this.prisma.fornecedor.count({ where }));
  }

  async obter(tenantId: string, id: string) {
    const f = await this.prisma.fornecedor.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!f) throw new NotFoundException('Fornecedor não encontrado');
    return f;
  }

  criar(tenantId: string, dto: CriarFornecedorDto) {
    return this.prisma.fornecedor.create({ data: { ...dto, tenantId, endereco: dto.endereco as Prisma.InputJsonValue } });
  }

  async atualizar(tenantId: string, id: string, dto: AtualizarFornecedorDto) {
    await this.obter(tenantId, id);
    return this.prisma.fornecedor.update({ where: { id }, data: { ...dto, endereco: dto.endereco as Prisma.InputJsonValue | undefined } });
  }

  async remover(tenantId: string, id: string) {
    await this.obter(tenantId, id);
    await this.prisma.fornecedor.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  async compras(tenantId: string, id: string) {
    await this.obter(tenantId, id);
    return this.prisma.pedidoCompra.findMany({ where: { tenantId, fornecedorId: id }, orderBy: { createdAt: 'desc' } });
  }
}

@ApiTags('Fornecedores')
@ApiBearerAuth()
@Controller('fornecedores')
export class FornecedoresController {
  constructor(private readonly svc: FornecedoresService) {}

  @Get() @Permissao('cadastros:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: PaginacaoDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get(':id') @Permissao('cadastros:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  @Get(':id/compras') @Permissao('compras:ler')
  compras(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.compras(u.tenantId, id);
  }

  @Post() @Permissao('cadastros:escrever')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarFornecedorDto) {
    return this.svc.criar(u.tenantId, dto);
  }

  @Patch(':id') @Permissao('cadastros:escrever')
  atualizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarFornecedorDto) {
    return this.svc.atualizar(u.tenantId, id, dto);
  }

  @Delete(':id') @HttpCode(204) @Permissao('cadastros:escrever')
  remover(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remover(u.tenantId, id);
  }
}

@Module({ controllers: [FornecedoresController], providers: [FornecedoresService], exports: [FornecedoresService] })
export class FornecedoresModule {}
