import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { CriptoService } from './cripto.service';
import { EventosService } from './eventos.service';
import { ItensService } from './itens';
import { SequenciaService } from './sequencia.service';
import { StorageService } from './storage.service';

@Global()
@Module({
  providers: [AuditService, SequenciaService, CriptoService, StorageService, EventosService, ItensService],
  exports: [AuditService, SequenciaService, CriptoService, StorageService, EventosService, ItensService],
})
export class CommonModule {}
