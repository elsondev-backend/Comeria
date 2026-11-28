import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Injectable, Logger, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags, PartialType } from '@nestjs/swagger';
import { Prisma, StatusPublicacao } from '@prisma/client';
import { ArrayNotEmpty, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { randomUUID } from 'crypto';
import { Response } from 'express';
import { Permissao, Publico, Usuario, UsuarioAutenticado } from '../../common/auth';
import { formatarMoeda } from '../../common/datas';
import { PaginacaoDto, paginar } from '../../common/paginacao';
import { PrismaService } from '../../prisma/prisma.service';

export const REDES = ['INSTAGRAM', 'FACEBOOK'] as const;

export interface SocialPublisher {
  readonly nome: string;
  publicar(p: { rede: string; contaExternoId?: string | null; texto: string; midias: string[] }): Promise<{ id: string; url?: string }>;
  metricas(rede: string, id: string): Promise<Record<string, number>>;
}

export const SOCIAL_PUBLISHER = Symbol('SOCIAL_PUBLISHER');

/** Publicação simulada. Para produção, implemente com a Graph API da Meta (exige app revisado). */
export class SocialMockPublisher implements SocialPublisher {
  readonly nome = 'mock';
  private readonly log = new Logger('Social');

  async publicar(p: { rede: string; texto: string; midias: string[] }) {
    if (p.rede === 'INSTAGRAM' && !p.midias.length) throw new Error('Instagram exige ao menos uma imagem');
    const id = `mock_${randomUUID()}`;
    this.log.log(`[simulado] ${p.rede}: ${p.texto.slice(0, 60)}...`);
    return { id, url: `https://example.com/${p.rede.toLowerCase()}/${id}` };
  }

  async metricas() {
    return { alcance: 0, curtidas: 0, comentarios: 0, compartilhamentos: 0 };
  }
}

class PublicacaoDto {
  @IsString() @IsNotEmpty() @MaxLength(2200) texto: string;
  /** URLs públicas das imagens/vídeos */
  @IsOptional() @IsArray() @IsString({ each: true }) midias?: string[];
  @IsArray() @ArrayNotEmpty() @IsIn(REDES, { each: true }) redes: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) produtoIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) servicoIds?: string[];
  /** Agenda a publicação (ISO 8601); sem data fica como rascunho */
  @IsOptional() @IsDateString() agendarPara?: string;
}

class AtualizarPublicacaoDto extends PartialType(PublicacaoDto) {}

class SugerirTextoDto {
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) produtoIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) servicoIds?: string[];
  /** Ex.: "promoção de dia das mães" */
  @IsOptional() @IsString() tema?: string;
}

class ContaRedeDto {
  @IsIn(REDES) rede: string;
  @IsString() @IsNotEmpty() nome: string;
  /** ID da conta na rede (Instagram Business ID ou Page ID) */
  @IsOptional() @IsString() externoId?: string;
  @IsOptional() @IsBoolean() ativo?: boolean;
}

class FiltroPublicacaoDto extends PaginacaoDto {
  @IsOptional() @IsEnum(StatusPublicacao) status?: StatusPublicacao;
}

@Injectable()
export class MarketingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(SOCIAL_PUBLISHER) private readonly publisher: SocialPublisher,
  ) {}

  listar(tenantId: string, q: FiltroPublicacaoDto) {
    const where: Prisma.PublicacaoWhereInput = { tenantId, ...(q.status ? { status: q.status } : {}) };
    return paginar(q, (p) => this.prisma.publicacao.findMany({ where, orderBy: { createdAt: 'desc' }, ...p }), () => this.prisma.publicacao.count({ where }));
  }

  async obter(tenantId: string, id: string) {
    const p = await this.prisma.publicacao.findFirst({ where: { id, tenantId } });
    if (!p) throw new NotFoundException('Publicação não encontrada');
    return p;
  }

  async criar(tenantId: string, dto: PublicacaoDto) {
    const midias = dto.midias?.length ? dto.midias : await this.midiasDosItens(tenantId, dto.produtoIds);
    return this.prisma.publicacao.create({
      data: { tenantId, texto: dto.texto, midias, redes: dto.redes, produtoIds: dto.produtoIds ?? [], servicoIds: dto.servicoIds ?? [], agendarPara: dto.agendarPara ? new Date(dto.agendarPara) : null, status: dto.agendarPara ? 'AGENDADA' : 'RASCUNHO' },
    });
  }

  async atualizar(tenantId: string, id: string, dto: AtualizarPublicacaoDto) {
    const p = await this.obter(tenantId, id);
    if (p.status === 'PUBLICADA') throw new UnprocessableEntityException('Publicação já publicada');
    return this.prisma.publicacao.update({
      where: { id },
      data: { ...dto, agendarPara: dto.agendarPara ? new Date(dto.agendarPara) : undefined, status: dto.agendarPara ? 'AGENDADA' : undefined },
    });
  }

  async remover(tenantId: string, id: string) {
    const p = await this.obter(tenantId, id);
    if (p.status === 'PUBLICADA') throw new UnprocessableEntityException('Publicação já publicada');
    await this.prisma.publicacao.delete({ where: { id } });
  }

  /** Publica agora em todas as redes escolhidas. */
  async publicar(tenantId: string, id: string) {
    const p = await this.obter(tenantId, id);
    if (p.status === 'PUBLICADA') return p;
    const contas = await this.prisma.contaRedeSocial.findMany({ where: { tenantId, ativo: true } });
    const resultado: Record<string, unknown> = {};
    let falhou = false;
    for (const rede of p.redes) {
      try {
        const midias = p.midias.map((m) => (m.startsWith('http') ? m : `${this.config.get('PUBLIC_URL') ?? ''}/api/v1/public/arquivos/${m}`));
        resultado[rede] = await this.publisher.publicar({ rede, contaExternoId: contas.find((c) => c.rede === rede)?.externoId, texto: p.texto, midias });
      } catch (e) {
        falhou = true;
        resultado[rede] = { erro: (e as Error).message };
      }
    }
    return this.prisma.publicacao.update({
      where: { id },
      data: { status: falhou && Object.values(resultado).every((r) => (r as { erro?: string }).erro) ? 'FALHOU' : 'PUBLICADA', publicadaEm: new Date(), resultado: resultado as Prisma.InputJsonValue },
    });
  }

  async atualizarMetricas(tenantId: string, id: string) {
    const p = await this.obter(tenantId, id);
    if (p.status !== 'PUBLICADA') throw new UnprocessableEntityException('Publicação ainda não publicada');
    const metricas: Record<string, unknown> = {};
    for (const [rede, r] of Object.entries((p.resultado ?? {}) as Record<string, { id?: string }>)) {
      if (r.id) metricas[rede] = await this.publisher.metricas(rede, r.id);
    }
    return this.prisma.publicacao.update({ where: { id }, data: { metricas: metricas as Prisma.InputJsonValue } });
  }

  /** Publica as agendadas que venceram. Job a cada minuto. */
  async publicarAgendadas() {
    const pendentes = await this.prisma.publicacao.findMany({ where: { status: 'AGENDADA', agendarPara: { lte: new Date() } }, take: 20 });
    for (const p of pendentes) await this.publicar(p.tenantId, p.id);
    return { publicadas: pendentes.length };
  }

  /** Texto-base para divulgação a partir de produtos/serviços (sem IA; a IA entra depois). */
  async sugerirTexto(tenantId: string, dto: SugerirTextoDto) {
    const [tenant, produtos, servicos] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      this.prisma.produto.findMany({ where: { tenantId, id: { in: dto.produtoIds ?? [] } } }),
      this.prisma.servico.findMany({ where: { tenantId, id: { in: dto.servicoIds ?? [] } } }),
    ]);
    if (!produtos.length && !servicos.length) throw new BadRequestException('Informe produtos ou serviços');
    const linhas = [
      ...produtos.map((p) => `• ${p.nome}: ${formatarMoeda(p.precoVenda)}`),
      ...servicos.map((s) => `• ${s.nome}: ${formatarMoeda(s.preco)}`),
    ];
    const link = `${this.config.get('PUBLIC_URL') ?? ''}/api/v1/public/agenda/${tenant.slug}`;
    const nome = tenant.nomeFantasia || tenant.nome;
    const texto = [
      dto.tema ? `✨ ${dto.tema[0].toUpperCase()}${dto.tema.slice(1)} na ${nome}! ✨` : `✨ Novidades na ${nome}! ✨`,
      '',
      ...linhas,
      '',
      servicos.length ? `📅 Agende pelo link: ${link}` : '📲 Peça pelo WhatsApp!',
      tenant.telefone ? `📞 ${tenant.telefone}` : '',
      '',
      `#${nome.replace(/\W+/g, '')} ${servicos.length ? '#agendeja' : '#promocao'}`,
    ].filter((l, i, a) => l || a[i - 1]);
    return { texto: texto.join('\n').trim(), midias: await this.midiasDosItens(tenantId, dto.produtoIds) };
  }

  private async midiasDosItens(tenantId: string, produtoIds?: string[]) {
    if (!produtoIds?.length) return [];
    const ps = await this.prisma.produto.findMany({ where: { tenantId, id: { in: produtoIds } }, select: { imagens: true } });
    return ps.flatMap((p) => p.imagens.slice(0, 1));
  }

  contas(tenantId: string) {
    return this.prisma.contaRedeSocial.findMany({ where: { tenantId } });
  }

  criarConta(tenantId: string, dto: ContaRedeDto) {
    return this.prisma.contaRedeSocial.create({ data: { ...dto, tenantId } });
  }

  /** Feed RSS no formato do catálogo da Meta (Instagram/Facebook Shopping). */
  async feedCatalogo(slug: string) {
    const t = await this.prisma.tenant.findUnique({ where: { slug } });
    if (!t) throw new NotFoundException();
    const base = this.config.get('PUBLIC_URL') ?? '';
    const produtos = await this.prisma.produto.findMany({ where: { tenantId: t.id, ativo: true, publicarCatalogo: true, deletedAt: null }, include: { saldos: true } });
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const itens = produtos.map((p) => {
      const saldo = p.saldos.reduce((s, x) => s + Number(x.quantidade), 0);
      return `<item><g:id>${p.id}</g:id><g:title>${esc(p.nome)}</g:title><g:description>${esc(p.descricao ?? p.nome)}</g:description><g:availability>${!p.controlaEstoque || saldo > 0 ? 'in stock' : 'out of stock'}</g:availability><g:condition>new</g:condition><g:price>${(p.precoVenda / 100).toFixed(2)} BRL</g:price><g:link>${base}/api/v1/public/agenda/${t.slug}</g:link>${p.imagens[0] ? `<g:image_link>${base}/api/v1/public/arquivos/${p.imagens[0]}</g:image_link>` : ''}<g:brand>${esc(t.nomeFantasia || t.nome)}</g:brand>${p.ean ? `<g:gtin>${p.ean}</g:gtin>` : ''}</item>`;
    });
    return `<?xml version="1.0"?>\n<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0"><channel><title>${esc(t.nomeFantasia || t.nome)}</title><link>${base}</link><description>Catálogo</description>${itens.join('')}</channel></rss>`;
  }
}

@ApiTags('Marketing')
@ApiBearerAuth()
@Controller()
export class MarketingController {
  constructor(private readonly svc: MarketingService) {}

  @Get('publicacoes') @Permissao('marketing:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroPublicacaoDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get('publicacoes/:id') @Permissao('marketing:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  @Post('publicacoes') @Permissao('marketing:escrever')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: PublicacaoDto) {
    return this.svc.criar(u.tenantId, dto);
  }

  /** Gera um texto-base de divulgação com preços e link de agendamento. */
  @Post('publicacoes/sugerir-texto') @HttpCode(200) @Permissao('marketing:escrever')
  sugerir(@Usuario() u: UsuarioAutenticado, @Body() dto: SugerirTextoDto) {
    return this.svc.sugerirTexto(u.tenantId, dto);
  }

  @Patch('publicacoes/:id') @Permissao('marketing:escrever')
  atualizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarPublicacaoDto) {
    return this.svc.atualizar(u.tenantId, id, dto);
  }

  @Delete('publicacoes/:id') @HttpCode(204) @Permissao('marketing:escrever')
  remover(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remover(u.tenantId, id);
  }

  @Post('publicacoes/:id/publicar') @HttpCode(200) @Permissao('marketing:escrever')
  publicar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.publicar(u.tenantId, id);
  }

  @Post('publicacoes/:id/metricas') @HttpCode(200) @Permissao('marketing:ler')
  metricas(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.atualizarMetricas(u.tenantId, id);
  }

  @Get('redes-sociais/contas') @Permissao('marketing:ler')
  contas(@Usuario() u: UsuarioAutenticado) {
    return this.svc.contas(u.tenantId);
  }

  @Post('redes-sociais/contas') @Permissao('marketing:escrever')
  criarConta(@Usuario() u: UsuarioAutenticado, @Body() dto: ContaRedeDto) {
    return this.svc.criarConta(u.tenantId, dto);
  }
}

@ApiTags('Público')
@Publico()
@Controller('public/catalogo')
export class CatalogoPublicoController {
  constructor(private readonly svc: MarketingService) {}

  /** Feed para cadastrar no Gerenciador de Catálogo da Meta (produtos com publicarCatalogo=true). */
  @Get(':slug/feed.xml')
  async feed(@Param('slug') slug: string, @Res() res: Response) {
    res.set('Content-Type', 'application/rss+xml; charset=utf-8').send(await this.svc.feedCatalogo(slug));
  }
}

@Module({
  controllers: [MarketingController, CatalogoPublicoController],
  providers: [MarketingService, { provide: SOCIAL_PUBLISHER, useFactory: () => new SocialMockPublisher() }],
  exports: [MarketingService],
})
export class MarketingModule {}
