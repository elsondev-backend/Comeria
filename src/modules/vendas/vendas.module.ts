import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { EstoqueModule } from '../estoque/estoque.module';
import { FinanceiroModule } from '../financeiro/financeiro.module';
import { AtualizarVendaDto, CriarVendaDto, DevolucaoDto, FiltroVendaDto, FinalizarVendaDto } from './vendas.dto';
import { VendasService } from './vendas.service';

class CancelarDto {
  @IsOptional() @IsString() motivo?: string;
}

@ApiTags('Vendas')
@ApiBearerAuth()
@Controller('vendas')
export class VendasController {
  constructor(private readonly svc: VendasService) {}

  @Get() @Permissao('vendas:ler')
  listar(@Usuario() u: UsuarioAutenticado, @Query() q: FiltroVendaDto) {
    return this.svc.listar(u.tenantId, q);
  }

  @Get(':id') @Permissao('vendas:ler')
  obter(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.obter(u.tenantId, id);
  }

  @Post() @Permissao('vendas:escrever')
  criar(@Usuario() u: UsuarioAutenticado, @Body() dto: CriarVendaDto) {
    return this.svc.criar(u.tenantId, dto);
  }

  @Patch(':id') @Permissao('vendas:escrever')
  atualizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtualizarVendaDto) {
    return this.svc.atualizar(u.tenantId, id, dto);
  }

  /** Baixa o estoque e gera as contas a receber. */
  @Post(':id/finalizar') @HttpCode(200) @Permissao('vendas:escrever')
  finalizar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FinalizarVendaDto) {
    return this.svc.finalizar(u.tenantId, id, dto, u.id);
  }

  @Post(':id/cancelar') @HttpCode(200) @Permissao('vendas:cancelar')
  cancelar(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelarDto) {
    return this.svc.cancelar(u.tenantId, id, dto.motivo, u.id);
  }

  @Post(':id/devolucao') @HttpCode(200) @Permissao('vendas:escrever')
  devolucao(@Usuario() u: UsuarioAutenticado, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DevolucaoDto) {
    return this.svc.devolver(u.tenantId, id, dto, u.id);
  }
}

@Module({
  imports: [EstoqueModule, FinanceiroModule],
  controllers: [VendasController],
  providers: [VendasService],
  exports: [VendasService],
})
export class VendasModule {}
