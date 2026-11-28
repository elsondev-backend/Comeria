import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import { dirname, join, normalize } from 'path';

/**
 * Armazenamento de arquivos (XML, PDF, imagens). Implementação local em disco;
 * para produção, trocar por S3/R2 mantendo a mesma interface.
 */
@Injectable()
export class StorageService {
  constructor(private readonly config: ConfigService) {}

  private raiz() {
    return this.config.get<string>('STORAGE_DIR') ?? './storage';
  }

  private caminho(chave: string) {
    const limpo = normalize(chave).replace(/^(\.\.(\/|\\|$))+/, '');
    return join(this.raiz(), limpo);
  }

  async salvar(chave: string, conteudo: Buffer | string): Promise<string> {
    const destino = this.caminho(chave);
    await fs.mkdir(dirname(destino), { recursive: true });
    await fs.writeFile(destino, conteudo);
    return chave;
  }

  async ler(chave: string): Promise<Buffer> {
    try {
      return await fs.readFile(this.caminho(chave));
    } catch {
      throw new NotFoundException('Arquivo não encontrado');
    }
  }
}
