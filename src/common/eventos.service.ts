import { Injectable, Logger } from '@nestjs/common';

export interface MapaEventos {
  'venda.finalizada': { tenantId: string; vendaId: string };
  'venda.cancelada': { tenantId: string; vendaId: string };
  'lancamento.pago': { tenantId: string; lancamentoId: string };
  'os.concluida': { tenantId: string; ordemServicoId: string };
  'agendamento.criado': { tenantId: string; agendamentoId: string };
  'agendamento.alterado': { tenantId: string; agendamentoId: string };
  'agendamento.cancelado': { tenantId: string; agendamentoId: string };
  'agendamento.concluido': { tenantId: string; agendamentoId: string };
  'orcamento.enviado': { tenantId: string; orcamentoId: string };
}

type Handler<K extends keyof MapaEventos> = (p: MapaEventos[K]) => Promise<unknown> | unknown;

/**
 * Barramento de eventos de domínio em processo. Os módulos publicam fatos
 * (venda finalizada, pagamento confirmado) e outros reagem sem dependência direta.
 * Handlers rodam depois do commit; uma falha é registrada e não desfaz a operação de origem.
 */
@Injectable()
export class EventosService {
  private readonly log = new Logger('Eventos');
  private readonly handlers = new Map<string, { nome: string; fn: Handler<never> }[]>();

  on<K extends keyof MapaEventos>(evento: K, nome: string, fn: Handler<K>) {
    const lista = this.handlers.get(evento) ?? [];
    lista.push({ nome, fn: fn as Handler<never> });
    this.handlers.set(evento, lista);
  }

  async emitir<K extends keyof MapaEventos>(evento: K, payload: MapaEventos[K]) {
    for (const h of this.handlers.get(evento) ?? []) {
      try {
        await (h.fn as Handler<K>)(payload);
      } catch (e) {
        this.log.error(`Falha em ${h.nome} ao tratar ${evento}: ${(e as Error).message}`, (e as Error).stack);
      }
    }
  }
}
