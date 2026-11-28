import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { CriptoService } from '../../common/cripto.service';
import { PrismaService } from '../../prisma/prisma.service';
import { configDe, ConfigEmpresa, mesclar } from './config';
import { AtualizarEmpresaDto, SegredosDto } from './empresa.dto';

@Injectable()
export class EmpresaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cripto: CriptoService,
    private readonly audit: AuditService,
  ) {}

  async obter(tenantId: string) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const { segredos, ...resto } = t;
    return { ...resto, config: configDe(t), segredosConfigurados: this.chavesSegredos(segredos) };
  }

  async atualizar(tenantId: string, usuarioId: string, dto: AtualizarEmpresaDto) {
    if (dto.fusoHorario) {
      try {
        new Intl.DateTimeFormat('pt-BR', { timeZone: dto.fusoHorario });
      } catch {
        throw new BadRequestException('Fuso horário inválido');
      }
    }
    await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { ...dto, endereco: dto.endereco as Prisma.InputJsonValue | undefined },
    });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'ATUALIZAR', entidade: 'Tenant', entidadeId: tenantId, dados: dto });
    return this.obter(tenantId);
  }

  async atualizarConfig(tenantId: string, usuarioId: string, parcial: Record<string, unknown>) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const novo = mesclar(t.config as Record<string, unknown>, parcial);
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { config: novo as Prisma.InputJsonValue } });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'ATUALIZAR_CONFIG', entidade: 'Tenant', entidadeId: tenantId, dados: parcial });
    return configDe({ config: novo });
  }

  async config(tenantId: string): Promise<ConfigEmpresa> {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { config: true } });
    return configDe(t);
  }

  async salvarSegredos(tenantId: string, usuarioId: string, dto: SegredosDto) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const atuais = t.segredos ? JSON.parse(this.cripto.decifrar(t.segredos)) : {};
    const novos = { ...atuais, ...dto, tokens: { ...(atuais.tokens ?? {}), ...(dto.tokens ?? {}) } };
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { segredos: this.cripto.cifrar(JSON.stringify(novos)) } });
    await this.audit.registrar({ tenantId, usuarioId, acao: 'ATUALIZAR_SEGREDOS', entidade: 'Tenant', entidadeId: tenantId, dados: { campos: Object.keys(dto) } });
    return { segredosConfigurados: Object.keys(novos) };
  }

  async segredos(tenantId: string): Promise<SegredosDto> {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { segredos: true } });
    return t.segredos ? JSON.parse(this.cripto.decifrar(t.segredos)) : {};
  }

  private chavesSegredos(segredos: string | null): string[] {
    if (!segredos) return [];
    try {
      return Object.keys(JSON.parse(this.cripto.decifrar(segredos)));
    } catch {
      return [];
    }
  }
}
