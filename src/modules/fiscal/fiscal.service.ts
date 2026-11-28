import { BadRequestException, Inject, Injectable, Logger, NotFoundException, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { Canal, Prisma, TipoNota } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { CriptoService } from '../../common/cripto.service';
import { formatarMoeda } from '../../common/datas';
import { EventosService } from '../../common/eventos.service';
import { PaginacaoDto, paginar } from '../../common/paginacao';
import { gerarPdf } from '../../common/pdf';
import { SequenciaService } from '../../common/sequencia.service';
import { StorageService } from '../../common/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { configDe } from '../empresa/config';
import { MensageiroService } from '../mensagens/mensageiro.service';
import { NotificacoesService } from '../mensagens/notificacoes.service';
import { DadosNota, FISCAL_PROVIDER, FiscalProvider } from './provedor';

@Injectable()
export class FiscalService implements OnModuleInit {
  private readonly log = new Logger('Fiscal');

  constructor(
    private readonly prisma: PrismaService,
    private readonly sequencia: SequenciaService,
    private readonly storage: StorageService,
    private readonly mensageiro: MensageiroService,
    private readonly notificacoes: NotificacoesService,
    private readonly eventos: EventosService,
    private readonly audit: AuditService,
    @Inject(FISCAL_PROVIDER) private readonly provedor: FiscalProvider,
  ) {}

  onModuleInit() {
    // Emissão automática quando a venda fica totalmente paga (se ativada na configuração).
    this.eventos.on('lancamento.pago', 'fiscal.automatico', async ({ tenantId, lancamentoId }) => {
      const l = await this.prisma.lancamento.findUniqueOrThrow({ where: { id: lancamentoId } });
      if (l.origem !== 'VENDA' || !l.origemId) return;
      const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      if (!configDe(tenant).fiscal.emitirAutomatico) return;
      const abertos = await this.prisma.lancamento.count({ where: { tenantId, origem: 'VENDA', origemId: l.origemId, status: 'ABERTO' } });
      if (abertos) return;
      const notas = await this.emitirDaVenda(tenantId, l.origemId);
      for (const n of notas) if (n.status === 'AUTORIZADA') await this.enviar(tenantId, n.id).catch(() => undefined);
    });
  }

  listar(tenantId: string, q: PaginacaoDto & { vendaId?: string; status?: string; tipo?: TipoNota }) {
    const where: Prisma.NotaFiscalWhereInput = { tenantId };
    if (q.vendaId) where.vendaId = q.vendaId;
    if (q.status) where.status = q.status as never;
    if (q.tipo) where.tipo = q.tipo;
    return paginar(q, (p) => this.prisma.notaFiscal.findMany({ where, orderBy: { createdAt: 'desc' }, omit: { payload: true }, ...p }), () => this.prisma.notaFiscal.count({ where }));
  }

  async obter(tenantId: string, id: string) {
    const n = await this.prisma.notaFiscal.findFirst({ where: { id, tenantId } });
    if (!n) throw new NotFoundException('Nota fiscal não encontrada');
    return n;
  }

  /**
   * Emite as notas de uma venda finalizada: produtos em NF-e (cliente com CNPJ) ou NFC-e,
   * e serviços em NFS-e. "tipo" força um só tipo.
   */
  async emitirDaVenda(tenantId: string, vendaId: string, tipo?: TipoNota, usuarioId?: string) {
    const venda = await this.prisma.venda.findFirst({ where: { id: vendaId, tenantId }, include: { itens: { orderBy: { ordem: 'asc' } } } });
    if (!venda) throw new NotFoundException('Venda não encontrada');
    if (venda.status !== 'FINALIZADA') throw new UnprocessableEntityException('Finalize a venda antes de emitir a nota');
    const existentes = await this.prisma.notaFiscal.findMany({ where: { tenantId, vendaId, status: { in: ['AUTORIZADA', 'PROCESSANDO'] } } });

    const [tenant, cliente] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      venda.clienteId ? this.prisma.cliente.findUnique({ where: { id: venda.clienteId } }) : null,
    ]);
    const cfg = configDe(tenant);
    const itensProduto = venda.itens.filter((i) => i.produtoId || (!i.servicoId && !i.produtoId));
    const itensServico = venda.itens.filter((i) => i.servicoId);
    const tipoProduto: TipoNota = cliente?.cpfCnpj?.length === 14 ? 'NFE' : 'NFCE';

    const planos: { tipo: TipoNota; itens: typeof venda.itens }[] = [];
    if (itensProduto.length && (!tipo || tipo === 'NFE' || tipo === 'NFCE')) planos.push({ tipo: tipo === 'NFE' || tipo === 'NFCE' ? tipo : tipoProduto, itens: itensProduto });
    if (itensServico.length && (!tipo || tipo === 'NFSE')) planos.push({ tipo: 'NFSE', itens: itensServico });
    if (!planos.length) throw new BadRequestException('A venda não tem itens para este tipo de nota');

    const resultado = [];
    for (const plano of planos) {
      if (existentes.some((e) => e.tipo === plano.tipo)) {
        resultado.push(existentes.find((e) => e.tipo === plano.tipo)!);
        continue;
      }
      const [produtos, servicos] = await Promise.all([
        this.prisma.produto.findMany({ where: { id: { in: plano.itens.map((i) => i.produtoId).filter(Boolean) as string[] } } }),
        this.prisma.servico.findMany({ where: { id: { in: plano.itens.map((i) => i.servicoId).filter(Boolean) as string[] } } }),
      ]);
      const pendencias = this.validar(plano.tipo, tenant, cliente, plano.itens, produtos, servicos);
      if (pendencias.length) throw new UnprocessableEntityException({ message: 'Dados fiscais incompletos', pendencias });

      const serie = plano.tipo === 'NFE' ? cfg.fiscal.serieNfe : plano.tipo === 'NFCE' ? cfg.fiscal.serieNfce : '1';
      const numero = await this.prisma.$transaction((tx) => this.sequencia.proximo(tx, tenantId, `nota-${plano.tipo}-${serie}`));
      // Desconto geral da venda rateado proporcionalmente entre os itens da nota.
      const fator = venda.subtotal ? venda.total / venda.subtotal : 1;
      const dados: DadosNota = {
        tipo: plano.tipo,
        ambiente: cfg.fiscal.ambiente,
        numero,
        serie,
        emitente: {
          cnpj: tenant.cpfCnpj, nome: tenant.nome, nomeFantasia: tenant.nomeFantasia, inscricaoEstadual: tenant.inscricaoEstadual, inscricaoMunicipal: tenant.inscricaoMunicipal,
          regimeTributario: tenant.regimeTributario, endereco: tenant.endereco as DadosNota['emitente']['endereco'],
        },
        destinatario: cliente ? { cpfCnpj: cliente.cpfCnpj, nome: cliente.nome, email: cliente.email, endereco: cliente.endereco as DadosNota['emitente']['endereco'] } : null,
        produtos: plano.tipo === 'NFSE' ? [] : plano.itens.map((i) => {
          const p = produtos.find((x) => x.id === i.produtoId);
          const total = Math.round(i.total * fator);
          return {
            codigo: p?.sku ?? p?.id.slice(0, 8) ?? 'AVULSO', descricao: i.descricao, ncm: p?.ncm ?? '', cfop: p?.cfop ?? '', cest: p?.cest, unidade: p?.unidade ?? 'UN',
            quantidade: Number(i.quantidade), valorUnitario: i.precoUnitario, desconto: i.precoUnitario * Number(i.quantidade) - total, valorTotal: total, origem: p?.origem ?? 0, ean: p?.ean,
          };
        }),
        servicos: plano.tipo !== 'NFSE' ? [] : plano.itens.map((i) => {
          const s = servicos.find((x) => x.id === i.servicoId)!;
          return { codigoServico: s.codigoServico!, aliquotaIss: Number(s.aliquotaIss), discriminacao: `${i.descricao} (${Number(i.quantidade)}x)`, valor: Math.round(i.total * fator) };
        }),
        valorTotal: 0,
        formaPagamento: (await this.prisma.lancamento.findFirst({ where: { tenantId, origem: 'VENDA', origemId: vendaId } }))?.formaPagamento,
      };
      dados.valorTotal = [...dados.produtos.map((p) => p.valorTotal), ...dados.servicos.map((s) => s.valor)].reduce((a, b) => a + b, 0);

      const referencia = `${tenant.slug}-${plano.tipo.toLowerCase()}-${CriptoService.token(9)}`;
      const nota = await this.prisma.notaFiscal.create({
        data: { tenantId, tipo: plano.tipo, vendaId, clienteId: venda.clienteId, provedor: this.provedor.nome, referencia, serie, numero: String(numero), valorTotal: dados.valorTotal, payload: dados as unknown as Prisma.InputJsonValue },
      });
      try {
        const r = await this.provedor.emitir(referencia, dados);
        resultado.push(await this.aplicarRetorno(nota.id, r));
      } catch (e) {
        resultado.push(await this.prisma.notaFiscal.update({ where: { id: nota.id }, data: { status: 'REJEITADA', mensagem: (e as Error).message } }));
      }
      await this.audit.registrar({ tenantId, usuarioId, acao: 'EMITIR', entidade: 'NotaFiscal', entidadeId: nota.id, dados: { tipo: plano.tipo, vendaId } });
    }
    return resultado;
  }

  private validar(tipo: TipoNota, tenant: { cpfCnpj: string; inscricaoEstadual: string | null; inscricaoMunicipal: string | null; endereco: unknown }, cliente: { cpfCnpj: string | null; endereco: unknown } | null, itens: { descricao: string; produtoId: string | null; servicoId: string | null }[], produtos: { id: string; ncm: string | null; cfop: string | null }[], servicos: { id: string; codigoServico: string | null }[]) {
    const p: string[] = [];
    const end = (tenant.endereco ?? {}) as Record<string, string>;
    if (tenant.cpfCnpj.length !== 14) p.push('Empresa precisa de CNPJ para emitir nota');
    if (!end.uf || !end.codigoMunicipio) p.push('Endereço da empresa sem UF ou código IBGE do município');
    if (tipo === 'NFE' || tipo === 'NFCE') {
      if (!tenant.inscricaoEstadual) p.push('Empresa sem inscrição estadual');
      for (const i of itens) {
        const prod = produtos.find((x) => x.id === i.produtoId);
        if (!prod) p.push(`Item avulso "${i.descricao}" não pode ir em NF-e/NFC-e: cadastre como produto`);
        else {
          if (!prod.ncm) p.push(`Produto "${i.descricao}" sem NCM`);
          if (!prod.cfop) p.push(`Produto "${i.descricao}" sem CFOP`);
        }
      }
    }
    if (tipo === 'NFE') {
      if (!cliente?.cpfCnpj) p.push('NF-e exige CPF/CNPJ do cliente');
      if (!(cliente?.endereco as Record<string, string> | null)?.uf) p.push('NF-e exige endereço do cliente');
    }
    if (tipo === 'NFSE') {
      if (!tenant.inscricaoMunicipal) p.push('Empresa sem inscrição municipal');
      for (const i of itens) {
        const s = servicos.find((x) => x.id === i.servicoId);
        if (!s?.codigoServico) p.push(`Serviço "${i.descricao}" sem código da LC 116`);
      }
    }
    return p;
  }

  private async aplicarRetorno(id: string, r: Awaited<ReturnType<FiscalProvider['emitir']>>) {
    const nota = await this.prisma.notaFiscal.findUniqueOrThrow({ where: { id } });
    let xmlPath: string | undefined;
    let pdfPath: string | undefined;
    if (r.xml) xmlPath = await this.storage.salvar(`${nota.tenantId}/notas/${nota.referencia}.xml`, r.xml);
    if (r.status === 'AUTORIZADA') pdfPath = await this.storage.salvar(`${nota.tenantId}/notas/${nota.referencia}.pdf`, await this.pdfDe(nota.id, r));
    return this.prisma.notaFiscal.update({
      where: { id },
      data: {
        status: r.status, numero: r.numero ?? nota.numero, serie: r.serie ?? nota.serie, chave: r.chave, protocolo: r.protocolo, mensagem: r.mensagem,
        xmlPath, pdfPath, emitidaEm: r.status === 'AUTORIZADA' ? new Date() : undefined,
      },
    });
  }

  /** DANFE/recibo simplificado. Em produção, o emissor normalmente devolve o PDF oficial. */
  private async pdfDe(id: string, r: { chave?: string; protocolo?: string; numero?: string }) {
    const n = await this.prisma.notaFiscal.findUniqueOrThrow({ where: { id } });
    const d = n.payload as unknown as DadosNota;
    const simulada = this.provedor.nome === 'mock' || d.ambiente === 'homologacao';
    return gerarPdf({
      titulo: `${n.tipo === 'NFSE' ? 'NFS-e' : n.tipo === 'NFE' ? 'DANFE NF-e' : 'DANFE NFC-e'} nº ${r.numero ?? n.numero} série ${n.serie}`,
      empresa: { nome: d.emitente.nome, cpfCnpj: d.emitente.cnpj },
      cliente: d.destinatario,
      linhas: [...(r.chave ? [['Chave de acesso', r.chave] as [string, string]] : []), ['Protocolo', r.protocolo ?? '-']],
      itens: [
        ...d.produtos.map((p) => ({ descricao: `${p.descricao} (NCM ${p.ncm})`, quantidade: p.quantidade, precoUnitario: p.valorUnitario, desconto: p.desconto, total: p.valorTotal })),
        ...d.servicos.map((s) => ({ descricao: s.discriminacao, quantidade: 1, precoUnitario: s.valor, desconto: 0, total: s.valor })),
      ],
      subtotal: d.valorTotal,
      desconto: 0,
      total: d.valorTotal,
      rodape: simulada ? 'DOCUMENTO EMITIDO EM AMBIENTE DE HOMOLOGAÇÃO/SIMULAÇÃO - SEM VALOR FISCAL' : undefined,
    });
  }

  async consultar(tenantId: string, id: string) {
    const n = await this.obter(tenantId, id);
    if (n.status !== 'PROCESSANDO') return n;
    return this.aplicarRetorno(id, await this.provedor.consultar(n.referencia));
  }

  async cancelar(tenantId: string, id: string, justificativa: string, usuarioId: string) {
    const n = await this.obter(tenantId, id);
    if (n.status !== 'AUTORIZADA') throw new UnprocessableEntityException('Só notas autorizadas podem ser canceladas');
    const r = await this.provedor.cancelar(n.referencia, justificativa);
    if (!r.ok) throw new UnprocessableEntityException(r.mensagem ?? 'Cancelamento rejeitado');
    if (r.xml) await this.storage.salvar(`${tenantId}/notas/${n.referencia}-cancelamento.xml`, r.xml);
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CANCELAR', entidade: 'NotaFiscal', entidadeId: id, dados: { justificativa } });
    return this.prisma.notaFiscal.update({ where: { id }, data: { status: 'CANCELADA', canceladaEm: new Date(), mensagem: r.mensagem } });
  }

  async cartaCorrecao(tenantId: string, id: string, texto: string, usuarioId: string) {
    const n = await this.obter(tenantId, id);
    if (n.tipo !== 'NFE' || n.status !== 'AUTORIZADA') throw new UnprocessableEntityException('Carta de correção só vale para NF-e autorizada');
    const r = await this.provedor.cartaCorrecao(n.referencia, texto);
    if (!r.ok) throw new UnprocessableEntityException(r.mensagem ?? 'Carta de correção rejeitada');
    await this.audit.registrar({ tenantId, usuarioId, acao: 'CARTA_CORRECAO', entidade: 'NotaFiscal', entidadeId: id, dados: { texto } });
    return { ok: true, mensagem: r.mensagem };
  }

  async arquivo(tenantId: string, id: string, tipo: 'xml' | 'pdf') {
    const n = await this.obter(tenantId, id);
    const chave = tipo === 'xml' ? n.xmlPath : n.pdfPath;
    if (!chave) throw new NotFoundException(`Nota sem ${tipo.toUpperCase()}`);
    return { nome: `${n.tipo.toLowerCase()}-${n.numero}.${tipo}`, conteudo: await this.storage.ler(chave) };
  }

  /** Envia XML e PDF por email; no WhatsApp, envia número, valor e chave. */
  async enviar(tenantId: string, id: string, canal?: Canal) {
    const n = await this.obter(tenantId, id);
    if (n.status !== 'AUTORIZADA') throw new UnprocessableEntityException('Nota não autorizada');
    if (!n.clienteId) throw new UnprocessableEntityException('Nota sem cliente');
    const destino = await this.mensageiro.canalDoCliente(n.clienteId, canal ?? 'EMAIL');
    if (!destino) throw new UnprocessableEntityException('Cliente sem email ou telefone');
    const cliente = await this.prisma.cliente.findUniqueOrThrow({ where: { id: n.clienteId } });
    const anexos = destino.canal === 'EMAIL'
      ? [n.pdfPath && { nome: `nota-${n.numero}.pdf`, chave: n.pdfPath, tipo: 'application/pdf' }, n.xmlPath && { nome: `nota-${n.numero}.xml`, chave: n.xmlPath, tipo: 'application/xml' }].filter(Boolean) as { nome: string; chave: string; tipo: string }[]
      : undefined;
    return this.notificacoes.enviarAgora({
      tenantId, ...destino, chaveModelo: 'nota_fiscal', anexos, clienteId: n.clienteId, referencia: `nota:${n.id}`,
      variaveis: { cliente: cliente.nome.split(' ')[0], numero: n.numero, valor: formatarMoeda(n.valorTotal), chave: n.chave ?? n.protocolo ?? '-' },
    });
  }
}
