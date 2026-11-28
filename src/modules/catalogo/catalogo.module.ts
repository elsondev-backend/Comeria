import { Module } from '@nestjs/common';
import { ArquivosPublicosController, CatalogoController } from './catalogo.controller';
import { CatalogoService } from './catalogo.service';

@Module({ controllers: [CatalogoController, ArquivosPublicosController], providers: [CatalogoService], exports: [CatalogoService] })
export class CatalogoModule {}
