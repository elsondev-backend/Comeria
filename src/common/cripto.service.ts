import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/** AES-256-GCM para segredos dos tenants (certificado A1, tokens de provedores). */
@Injectable()
export class CriptoService {
  constructor(private readonly config: ConfigService) {}

  private chave(): Buffer {
    const b64 = this.config.get<string>('ENCRYPTION_KEY');
    if (b64) {
      const k = Buffer.from(b64, 'base64');
      if (k.length === 32) return k;
      throw new InternalServerErrorException('ENCRYPTION_KEY deve ter 32 bytes em base64');
    }
    if (this.config.get('NODE_ENV') === 'production') {
      throw new InternalServerErrorException('ENCRYPTION_KEY não configurada');
    }
    // Desenvolvimento: deriva do JWT_SECRET para não travar o uso local.
    return createHash('sha256').update(this.config.get<string>('JWT_SECRET') ?? 'dev').digest();
  }

  cifrar(texto: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.chave(), iv);
    const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
    return [iv, c.getAuthTag(), dados].map((b) => b.toString('base64')).join('.');
  }

  decifrar(cifrado: string): string {
    const [iv, tag, dados] = cifrado.split('.').map((s) => Buffer.from(s, 'base64'));
    const d = createDecipheriv('aes-256-gcm', this.chave(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(dados), d.final()]).toString('utf8');
  }

  static hash(valor: string): string {
    return createHash('sha256').update(valor).digest('hex');
  }

  static token(bytes = 24): string {
    return randomBytes(bytes).toString('base64url');
  }
}
