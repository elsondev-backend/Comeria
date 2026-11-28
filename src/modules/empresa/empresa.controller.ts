import { Body, Controller, Get, Patch, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Permissao, Usuario, UsuarioAutenticado } from '../../common/auth';
import { AtualizarConfigDto, AtualizarEmpresaDto, SegredosDto } from './empresa.dto';
import { EmpresaService } from './empresa.service';

@ApiTags('Empresa')
@ApiBearerAuth()
@Controller('empresa')
export class EmpresaController {
  constructor(private readonly empresa: EmpresaService) {}

  @Get()
  @Permissao('empresa:ler')
  obter(@Usuario() u: UsuarioAutenticado) {
    return this.empresa.obter(u.tenantId);
  }

  @Patch()
  @Permissao('empresa:escrever')
  atualizar(@Usuario() u: UsuarioAutenticado, @Body() dto: AtualizarEmpresaDto) {
    return this.empresa.atualizar(u.tenantId, u.id, dto);
  }

  /** Atualiza parte da configuração (lembretes, fidelidade, fiscal, etc.). */
  @Patch('config')
  @Permissao('empresa:escrever')
  atualizarConfig(@Usuario() u: UsuarioAutenticado, @Body() dto: AtualizarConfigDto) {
    return this.empresa.atualizarConfig(u.tenantId, u.id, dto.config);
  }

  /** Certificado A1 e tokens de provedores (guardados criptografados). */
  @Put('segredos')
  @Permissao('empresa:escrever')
  segredos(@Usuario() u: UsuarioAutenticado, @Body() dto: SegredosDto) {
    return this.empresa.salvarSegredos(u.tenantId, u.id, dto);
  }
}
