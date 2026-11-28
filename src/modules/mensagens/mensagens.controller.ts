import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UnprocessableEntityException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Canal, Prisma } from '@prisma/client';
import { IsBoolean, IsEnum, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID } from 'class-validator';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { PaginacaoDto, paginar } from '../../common/paginacao';
import { PrismaService } from '../../prisma/prisma.service';
import { MensageiroService } from './mensageiro.service';
import { MODELOS_PADRAO } from './modelos-padrao';
import { NotificacoesService } from './notificacoes.service';

class EnviarMensagemDto {
  @IsEnum(Canal) canal: Canal;
  /** Cliente (usa telefone/email do cadastro) ou destino direto */
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @IsString() destino?: string;
  /** Texto livre ou um modelo */
  @IsOptional() @IsString() texto?: string;
  @IsOptional() @IsString() chaveModelo?: string;
  @IsOptional() @IsObject() variaveis?: Record<string, unknown>;
}

class ResponderDto {
  @IsString() @IsNotEmpty() texto: string;
}

class AtribuirDto {
  @IsOptional() @IsUUID() usuarioId?: string;
}

class ModeloDto {
  @IsOptional() @IsString() assunto?: string;
  @IsString() @IsNotEmpty() corpo: string;
  /** Nome do modelo aprovado na Meta (WhatsApp fora da janela de 24h) */
  @IsOptional() @IsString() modeloExterno?: string;
  @IsOptional() @IsString() idioma?: string;
  @IsOptional() @IsBoolean() ativo?: boolean;
}

class FiltroConversaDto extends PaginacaoDto {
  @IsOptional() @IsEnum(Canal) canal?: Canal;
  @IsOptional() @IsString() naoLidas?: 'true';
  @IsOptional() @IsUUID() atribuidaA?: string;
}

@ApiTags('Mensagens')
@ApiBearerAuth()
@Controller()
export class MensagensController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mensageiro: MensageiroService,
    private readonly notificacoes: NotificacoesService,
  ) {}

  /** Envia uma mensagem avulsa por WhatsApp ou email. */
  @Post('mensagens/enviar') @Permissao('mensagens:escrever')
  async enviar(@Usuario() u: UsuarioAutenticado, @Body() dto: EnviarMensagemDto) {
    if (!dto.texto && !dto.chaveModelo) throw new BadRequestException('Informe texto ou chaveModelo');
    let destino = dto.destino;
    if (dto.clienteId) {
      const c = await this.prisma.cliente.findFirst({ where: { id: dto.clienteId, tenantId: u.tenantId } });
      if (!c) throw new NotFoundException('Cliente não encontrado');
      destino = dto.canal === 'EMAIL' ? (c.email ?? undefined) : (c.telefone ?? undefined);
    }
    if (!destino) throw new BadRequestException('Destino não informado ou cliente sem contato para este canal');
    return this.mensageiro.enviar({ tenantId: u.tenantId, canal: dto.canal, destino, texto: dto.texto, chaveModelo: dto.chaveModelo, variaveis: dto.variaveis, clienteId: dto.clienteId, usuarioId: u.id });
  }

  @Get('notificacoes') @Permissao('mensagens:ler')
  listarNotificacoes(@Usuario() u: UsuarioAutenticado, @Query('status') status?: string, @Query('referencia') referencia?: string, @Query('clienteId') clienteId?: string) {
    return this.notificacoes.listar(u.tenantId, { status, referencia, clienteId });
  }

  @Get('conversas') @Permissao('mensagens:ler')
  conversas(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroConversaDto) {
    const where: Prisma.ConversaWhereInput = { tenantId: u.tenantId };
    if (q.canal) where.canal = q.canal;
    if (q.naoLidas) where.naoLidas = { gt: 0 };
    if (q.atribuidaA) where.atribuidaA = q.atribuidaA;
    if (q.busca) where.contato = { contains: q.busca };
    return paginar(q, (p) => this.prisma.conversa.findMany({ where, orderBy: { ultimaMensagemEm: 'desc' }, ...p }), () => this.prisma.conversa.count({ where }));
  }

  @Get('conversas/:id/mensagens') @Permissao('mensagens:ler')
  async mensagens(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Query() q: PaginacaoDto) {
    await this.prisma.conversa.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    const where = { conversaId: id };
    return paginar(q, (p) => this.prisma.mensagem.findMany({ where, orderBy: { createdAt: 'desc' }, ...p }), () => this.prisma.mensagem.count({ where }));
  }

  /** Resposta de um atendente. No WhatsApp, só dentro da janela de 24h após a última mensagem do cliente. */
  @Post('conversas/:id/responder') @Permissao('mensagens:escrever')
  async responder(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResponderDto) {
    const c = await this.prisma.conversa.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    if (c.canal === 'WHATSAPP' && (!c.ultimaEntradaEm || Date.now() - c.ultimaEntradaEm.getTime() > 24 * 3600_000)) {
      throw new UnprocessableEntityException('Fora da janela de 24h do WhatsApp: envie um modelo aprovado (POST /mensagens/enviar com chaveModelo)');
    }
    const r = await this.mensageiro.enviar({ tenantId: u.tenantId, canal: c.canal, destino: c.contato, texto: dto.texto, clienteId: c.clienteId, usuarioId: u.id, contexto: {} });
    await this.prisma.conversa.update({ where: { id }, data: { naoLidas: 0 } });
    return r;
  }

  @Post('conversas/:id/atribuir') @HttpCode(200) @Permissao('mensagens:escrever')
  async atribuir(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtribuirDto) {
    await this.prisma.conversa.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    return this.prisma.conversa.update({ where: { id }, data: { atribuidaA: dto.usuarioId ?? u.id } });
  }

  @Post('conversas/:id/lida') @HttpCode(200) @Permissao('mensagens:escrever')
  async lida(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.conversa.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    return this.prisma.conversa.update({ where: { id }, data: { naoLidas: 0 } });
  }

  /** Modelos padrão e personalizações da empresa. */
  @Get('modelos-mensagem') @Permissao('mensagens:ler')
  async modelos(@Usuario() u: UsuarioAutenticado) {
    const personalizados = await this.prisma.modeloMensagem.findMany({ where: { tenantId: u.tenantId } });
    return Object.entries(MODELOS_PADRAO).map(([chave, padrao]) => ({
      chave,
      padrao,
      personalizados: personalizados.filter((p) => p.chave === chave),
    }));
  }

  @Put('modelos-mensagem/:chave/:canal') @Permissao('mensagens:escrever')
  salvarModelo(@Usuario() u: UsuarioAutenticado, @Param('chave') chave: string, @Param('canal') canal: Canal, @Body() dto: ModeloDto) {
    if (!MODELOS_PADRAO[chave]) throw new BadRequestException('Chave de modelo desconhecida');
    if (!Object.values(Canal).includes(canal)) throw new BadRequestException('Canal inválido');
    return this.prisma.modeloMensagem.upsert({
      where: { tenantId_chave_canal: { tenantId: u.tenantId, chave, canal } },
      create: { tenantId: u.tenantId, chave, canal, ...dto },
      update: dto,
    });
  }

  @Delete('modelos-mensagem/:chave/:canal') @HttpCode(204) @Permissao('mensagens:escrever')
  async removerModelo(@Usuario() u: UsuarioAutenticado, @Param('chave') chave: string, @Param('canal') canal: Canal) {
    await this.prisma.modeloMensagem.deleteMany({ where: { tenantId: u.tenantId, chave, canal } });
  }
}
