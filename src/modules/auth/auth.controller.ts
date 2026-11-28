import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Publico, Usuario, UsuarioAutenticado } from '../../common/auth';
import { LoginDto, RefreshDto, RegistrarDto } from './auth.dto';
import { AuthService } from './auth.service';

@ApiTags('Autenticação')
@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Cria uma nova empresa com o usuário dono. */
  @Publico()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('auth/registrar')
  registrar(@Body() dto: RegistrarDto) {
    return this.auth.registrar(dto);
  }

  @Publico()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('auth/login')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Publico()
  @HttpCode(200)
  @Post('auth/refresh')
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @Publico()
  @HttpCode(204)
  @Post('auth/logout')
  async logout(@Body() dto: RefreshDto) {
    await this.auth.logout(dto.refreshToken);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@Usuario() u: UsuarioAutenticado) {
    return this.auth.me(u.id);
  }
}
