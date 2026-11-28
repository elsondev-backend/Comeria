import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { Response } from 'express';
import { StorageService } from '../../common/storage.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Permissao, Publico, Usuario, UsuarioAutenticado } from '../../common/auth';
import {
  AtualizarProdutoDto, AtualizarServicoDto, CriarCategoriaDto, CriarProdutoDto, CriarServicoDto, FiltroCatalogoDto, ImportarProdutosDto,
} from './catalogo.dto';
import { CatalogoService } from './catalogo.service';

@ApiTags('Catálogo')
@ApiBearerAuth()
@Controller()
export class CatalogoController {
  constructor(private readonly svc: CatalogoService) {}

  @Get('categorias') @Permissao('catalogo:ler')
  categorias(@Usuario() u: UsuarioAutenticado) {
    return this.svc.listarCategorias(u.tenantId);
  }

  @Post('categorias') @Permissao('catalogo:escrever')
  criarCategoria(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarCategoriaDto) {
    return this.svc.criarCategoria(u.tenantId, dto);
  }

  @Delete('categorias/:id') @HttpCode(204) @Permissao('catalogo:escrever')
  removerCategoria(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removerCategoria(u.tenantId, id);
  }

  @Get('produtos') @Permissao('catalogo:ler')
  produtos(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroCatalogoDto) {
    return this.svc.listarProdutos(u.tenantId, q);
  }

  @Post('produtos/importar') @Permissao('catalogo:escrever')
  importar(@Usuario() u: UsuarioAutenticado, @Body() dto: ImportarProdutosDto) {
    return this.svc.importarProdutos(u.tenantId, dto.csv);
  }

  @Get('produtos/:id') @Permissao('catalogo:ler')
  produto(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obterProduto(u.tenantId, id);
  }

  @Post('produtos') @Permissao('catalogo:escrever')
  criarProduto(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarProdutoDto) {
    return this.svc.criarProduto(u.tenantId, dto);
  }

  @Patch('produtos/:id') @Permissao('catalogo:escrever')
  atualizarProduto(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarProdutoDto) {
    return this.svc.atualizarProduto(u.tenantId, id, dto);
  }

  @Delete('produtos/:id') @HttpCode(204) @Permissao('catalogo:escrever')
  removerProduto(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removerProduto(u.tenantId, id);
  }

  @Post('produtos/:id/imagens') @Permissao('catalogo:escrever')
  @UseInterceptors(FileInterceptor('arquivo', { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { arquivo: { type: 'string', format: 'binary' } } } })
  imagem(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() arquivo: Express.Multer.File) {
    return this.svc.adicionarImagem(u.tenantId, id, arquivo);
  }

  @Get('servicos') @Permissao('catalogo:ler')
  servicos(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroCatalogoDto) {
    return this.svc.listarServicos(u.tenantId, q);
  }

  @Get('servicos/:id') @Permissao('catalogo:ler')
  servico(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obterServico(u.tenantId, id);
  }

  @Post('servicos') @Permissao('catalogo:escrever')
  criarServico(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarServicoDto) {
    return this.svc.criarServico(u.tenantId, dto);
  }

  @Patch('servicos/:id') @Permissao('catalogo:escrever')
  atualizarServico(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarServicoDto) {
    return this.svc.atualizarServico(u.tenantId, id, dto);
  }

  @Delete('servicos/:id') @HttpCode(204) @Permissao('catalogo:escrever')
  removerServico(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removerServico(u.tenantId, id);
  }
}

/** Imagens de produtos (usadas no catálogo público e nas redes sociais). */
@ApiTags('Público')
@Publico()
@Controller('public/arquivos')
export class ArquivosPublicosController {
  constructor(private readonly storage: StorageService) {}

  @Get(':tenantId/produtos/:produtoId/:arquivo')
  async imagem(@Param('tenantId', ParseUUIDPipe) t: string, @Param('produtoId', ParseUUIDPipe) p: string, @Param('arquivo') arquivo: string, @Res() res: Response) {
    if (!/^[\w-]+\.(png|jpg|webp)$/.test(arquivo)) throw new NotFoundException();
    const tipo = arquivo.endsWith('.png') ? 'image/png' : arquivo.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    res.set({ 'Content-Type': tipo, 'Cache-Control': 'public, max-age=86400' }).send(await this.storage.ler(`${t}/produtos/${p}/${arquivo}`));
  }
}
