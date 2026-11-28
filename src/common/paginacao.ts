import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class PaginacaoDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  pagina?: number = 1;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limite?: number = 20;

  /** Busca textual (nome, documento, etc.) */
  @IsOptional() @IsString()
  busca?: string;
}

export interface Pagina<T> {
  dados: T[];
  total: number;
  pagina: number;
  limite: number;
}

export async function paginar<T>(
  q: PaginacaoDto,
  buscar: (args: { skip: number; take: number }) => Promise<T[]>,
  contar: () => Promise<number>,
): Promise<Pagina<T>> {
  const pagina = q.pagina ?? 1;
  const limite = q.limite ?? 20;
  const [dados, total] = await Promise.all([
    buscar({ skip: (pagina - 1) * limite, take: limite }),
    contar(),
  ]);
  return { dados, total, pagina, limite };
}
