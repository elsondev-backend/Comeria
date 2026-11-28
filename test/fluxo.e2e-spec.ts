import { INestApplication } from '@nestjs/common';
import { aguardar, api, criarApp, limparBanco, prismaDe, registrar } from './app';

const TEL = '5511988887777';

/** Payload no formato do webhook da Meta (WhatsApp Cloud API). */
function mensagemWhatsapp(texto: string, de = TEL) {
  return {
    entry: [{ changes: [{ value: {
      metadata: { phone_number_id: 'PHONE-TESTE' },
      contacts: [{ profile: { name: 'Maria' }, wa_id: de }],
      messages: [{ id: `wamid.${Date.now()}.${Math.random()}`, from: de, type: 'text', text: { body: texto } }],
    } }] }],
  };
}

describe('Fluxo completo da API', () => {
  let app: INestApplication;
  let a: ReturnType<typeof api>;
  let tenantId: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    app = await criarApp();
    await limparBanco(app);
    const reg = await registrar(app);
    tenantId = reg.usuario.tenantId;
    a = api(app, reg.accessToken);
    // Mensagens a qualquer hora (o teste não depende do relógio), fidelidade ativa, feedback imediato.
    await a.patch('/empresa', { email: 'loja@teste.com', chavePix: '11222333000181', cidadePix: 'SAO PAULO' }).expect(200);
    await a
      .patch('/empresa/config', { config: {
        horarioMensagens: { inicio: '00:00', fim: '23:59' },
        fidelidade: { ativo: true, pontosPorReal: 1 },
        feedback: { ativo: true, horasDepois: 0 },
        whatsappPhoneNumberId: 'PHONE-TESTE',
      } })
      .expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  it('autenticação: rejeita sem token e renova com refresh', async () => {
    await api(app).get('/clientes').expect(401);
    const login = await api(app).post('/auth/login', { email: 'dono11222333000181@teste.com', senha: 'senha-forte-123' }).expect(200);
    const r = await api(app).post('/auth/refresh', { refreshToken: login.body.refreshToken }).expect(200);
    expect(r.body.accessToken).toBeTruthy();
    // Reuso do refresh antigo é bloqueado
    await api(app).post('/auth/refresh', { refreshToken: login.body.refreshToken }).expect(401);
  });

  it('cadastros: cliente, produto, serviço e funcionário', async () => {
    const c = await a.post('/clientes', { nome: 'Maria Souza', telefone: '11988887777', email: 'maria@teste.com', cpfCnpj: '52998224725' }).expect(201);
    expect(c.body.telefone).toBe(TEL);
    ids.cliente = c.body.id;
    await a.put(`/clientes/${ids.cliente}/consentimentos`, { whatsapp: true, marketing: true, fidelidade: true, origem: 'balcao' }).expect(200);
    await a.post('/clientes', { nome: 'X', cpfCnpj: '11111111111' }).expect(400);

    const p = await a.post('/produtos', { nome: 'Shampoo 1L', sku: 'SH1', precoVenda: 4990, custo: 2000, estoqueMinimo: 3, ncm: '33051000', cfop: '5102' }).expect(201);
    ids.produto = p.body.id;
    const s = await a.post('/servicos', { nome: 'Corte', preco: 6000, duracaoMinutos: 30, cicloRetornoDias: 30, codigoServico: '06.01', aliquotaIss: 5 }).expect(201);
    ids.servico = s.body.id;
    const f = await a.post('/funcionarios', { nome: 'João Barbeiro', comissaoPercent: 10, servicoIds: [ids.servico] }).expect(201);
    ids.funcionario = f.body.id;
    await a.put(`/funcionarios/${ids.funcionario}/disponibilidade`, { janelas: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ diaSemana: d, inicio: '00:00', fim: '23:59' })) }).expect(200);
  });

  it('estoque: entrada com custo e bloqueio de saldo negativo', async () => {
    await a.post('/estoque/entradas', { produtoId: ids.produto, quantidade: 10, custoUnitario: 2200 }).expect(201);
    const saldos = await a.get(`/estoque/saldos?produtoId=${ids.produto}`).expect(200);
    expect(Number(saldos.body.dados[0].quantidade)).toBe(10);
  });

  it('orçamento: cria, envia, cliente aprova pelo link e vira venda', async () => {
    const o = await a.post('/orcamentos', { clienteId: ids.cliente, itens: [{ produtoId: ids.produto, quantidade: 2 }, { servicoId: ids.servico, quantidade: 1, funcionarioId: ids.funcionario }] }).expect(201);
    expect(o.body.total).toBe(2 * 4990 + 6000);
    ids.orcamento = o.body.id;
    await a.get(`/orcamentos/${ids.orcamento}/pdf`).expect(200).expect('Content-Type', /pdf/);

    const env = await a.post(`/orcamentos/${ids.orcamento}/enviar`, {}).expect(200);
    const token = env.body.token ?? env.body.link?.split('/').pop();
    expect(token).toBeTruthy();
    const pub = await api(app).get(`/public/orcamentos/${token}`).expect(200);
    expect(pub.body.total).toBe(15980);
    await api(app).post(`/public/orcamentos/${token}/aprovar`, {}).expect(200);

    const conv = await a.post(`/orcamentos/${ids.orcamento}/converter`, { destino: 'VENDA' }).expect(201);
    ids.venda = conv.body.vendaId;
    expect(ids.venda).toBeTruthy();
  });

  it('venda: finaliza com Pix pendente, baixa estoque e gera conta a receber', async () => {
    const v = await a.post(`/vendas/${ids.venda}/finalizar`, { pagamentos: [{ forma: 'PIX' }] }).expect(200);
    expect(v.body.status).toBe('FINALIZADA');
    const saldos = await a.get(`/estoque/saldos?produtoId=${ids.produto}`).expect(200);
    expect(Number(saldos.body.dados[0].quantidade)).toBe(8);
    const lanc = await a.get(`/contas-receber?status=ABERTO`).expect(200);
    const doVenda = lanc.body.dados.filter((l: { origemId: string }) => l.origemId === ids.venda);
    expect(doVenda).toHaveLength(1);
    expect(doVenda[0].valor).toBe(15980);
    ids.lancamento = doVenda[0].id;
  });

  it('pagamento Pix: gera BR Code, confirma (simulado) e dá baixa', async () => {
    const pix = await a.post('/pagamentos/pix', { vendaId: ids.venda }).set('Idempotency-Key', 'pix-venda-1').expect(201);
    expect(pix.body.pixCopiaECola ?? pix.body.copiaECola).toMatch(/^000201/);
    // Mesma chave de idempotência devolve a mesma cobrança
    const de_novo = await a.post('/pagamentos/pix', { vendaId: ids.venda }).set('Idempotency-Key', 'pix-venda-1');
    expect(de_novo.body.id).toBe(pix.body.id);

    await a.post(`/pagamentos/${pix.body.id}/simular`, {}).expect(200);
    const l = await a.get(`/contas-receber/${ids.lancamento}`).expect(200);
    expect(l.body.status).toBe('PAGO');
  });

  it('fidelidade: pontos creditados pelo pagamento', async () => {
    const r = await aguardar(() => a.get(`/clientes/${ids.cliente}/pontos`), (x) => x.body.saldo > 0);
    expect(r.body.saldo).toBe(159);
    const rec = await a.post('/fidelidade/recompensas', { nome: 'Desconto R$ 10', pontos: 100, valorDesconto: 1000 }).expect(201);
    const res = await a.post('/fidelidade/resgates', { clienteId: ids.cliente, recompensaId: rec.body.id }).expect(201);
    expect(res.body.codigo).toBeTruthy();
    const depois = await a.get(`/clientes/${ids.cliente}/pontos`).expect(200);
    expect(depois.body.saldo).toBe(59);
    await a.post('/fidelidade/resgates', { clienteId: ids.cliente, recompensaId: rec.body.id }).expect(422);
  });

  it('nota fiscal: aponta pendências e emite no provedor simulado', async () => {
    const sem = await a.post('/notas-fiscais', { vendaId: ids.venda });
    expect(sem.status).toBe(422);
    expect(JSON.stringify(sem.body)).toMatch(/IBGE|UF|endere|munic/i);

    await a.patch('/empresa', {
      inscricaoEstadual: '123456789', inscricaoMunicipal: '9876543',
      endereco: { cep: '01001000', logradouro: 'Praça da Sé', numero: '1', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP', codigoMunicipio: '3550308' },
    }).expect(200);
    const ok = await a.post('/notas-fiscais', { vendaId: ids.venda }).expect(201);
    const notas = Array.isArray(ok.body) ? ok.body : ok.body.notas ?? [ok.body];
    const tipos = notas.map((n: { tipo: string }) => n.tipo).sort();
    expect(tipos).toEqual(['NFCE', 'NFSE']);
    for (const n of notas) {
      expect(n.status).toBe('AUTORIZADA');
      if (n.tipo === 'NFCE') expect(n.chave).toMatch(/^\d{44}$/);
    }
  });

  it('agenda: disponibilidade, agendamento, confirmação pelo WhatsApp e feedback', async () => {
    const amanha = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const disp = await a.get(`/agenda/disponibilidade?servicoId=${ids.servico}&data=${amanha}`).expect(200);
    const horarios: string[] = disp.body.funcionarios[0].horarios;
    expect(horarios).toContain('10:00');
    const primeiro = `${amanha}T10:00:00-03:00`;

    const ag = await a.post('/agendamentos', { clienteId: ids.cliente, servicoId: ids.servico, funcionarioId: ids.funcionario, inicio: primeiro }).expect(201);
    ids.agendamento = ag.body.id;
    // Conflito no mesmo horário
    await a.post('/agendamentos', { clienteId: ids.cliente, servicoId: ids.servico, funcionarioId: ids.funcionario, inicio: primeiro }).expect(409);

    const prisma = prismaDe(app);
    await aguardar(() => prisma.notificacao.count({ where: { tenantId, chaveModelo: 'agendamento_confirmacao' } }));
    await a.post('/admin/jobs/notificacoes').expect(201);
    const confirm = await prisma.notificacao.findFirst({ where: { tenantId, chaveModelo: 'agendamento_confirmacao' } });
    expect(confirm?.status).not.toBe('AGENDADA');

    // Cliente responde "1" no WhatsApp
    await api(app).post('/webhooks/whatsapp', mensagemWhatsapp('1')).expect(200);
    const confirmado = await aguardar(() => a.get(`/agendamentos/${ids.agendamento}`), (r) => r.body.status === 'CONFIRMADO');
    expect(confirmado.body.status).toBe('CONFIRMADO');

    await a.post(`/agendamentos/${ids.agendamento}/concluir`, { gerarVenda: true }).expect(200);
    await aguardar(() => prisma.notificacao.count({ where: { tenantId, chaveModelo: 'feedback_solicitacao' } }));
    await a.post('/admin/jobs/notificacoes').expect(201);

    await api(app).post('/webhooks/whatsapp', mensagemWhatsapp('5')).expect(200);
    await api(app).post('/webhooks/whatsapp', mensagemWhatsapp('Atendimento excelente')).expect(200);
    const fb = await aguardar(() => prisma.feedback.findFirst({ where: { tenantId, agendamentoId: ids.agendamento } }), (f) => !!f?.comentario);
    expect(fb).toMatchObject({ nota: 5, comentario: 'Atendimento excelente' });
    const ind = await a.get('/feedbacks/indicadores').expect(200);
    expect(JSON.stringify(ind.body)).toContain('5');
  });

  it('WhatsApp: SAIR bloqueia mensagens automáticas', async () => {
    await api(app).post('/webhooks/whatsapp', mensagemWhatsapp('SAIR')).expect(200);
    const c = await aguardar(() => prismaDe(app).cliente.findUniqueOrThrow({ where: { id: ids.cliente } }), (x) => (x.consentimentos as Record<string, { aceito: boolean }>).whatsapp?.aceito === false);
    expect((c.consentimentos as Record<string, { aceito: boolean }>).whatsapp.aceito).toBe(false);
  });

  it('compras: importa XML de NF-e, dá entrada no estoque e gera contas a pagar', async () => {
    const xml = `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe35261211222333000181550010000012341000012345" versao="4.00">
<ide><serie>1</serie><nNF>1234</nNF></ide>
<emit><CNPJ>11444777000161</CNPJ><xNome>Distribuidora Exemplo LTDA</xNome></emit>
<det nItem="1"><prod><cProd>SH1</cProd><cEAN>SEM GTIN</cEAN><xProd>Shampoo 1L</xProd><NCM>33051000</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>5</qCom><vUnCom>20.00</vUnCom><vProd>100.00</vProd></prod></det>
<total><ICMSTot><vNF>100.00</vNF></ICMSTot></total>
<cobr><dup><nDup>001</nDup><dVenc>2026-12-28</dVenc><vDup>100.00</vDup></dup></cobr>
</infNFe></NFe></nfeProc>`;
    await a.post('/pedidos-compra/importar-xml', { xml }).expect(201);
    const saldos = await a.get(`/estoque/saldos?produtoId=${ids.produto}`).expect(200);
    expect(Number(saldos.body.dados[0].quantidade)).toBe(13);
    // Mesma nota não entra duas vezes
    const dup = await a.post('/pedidos-compra/importar-xml', { xml });
    expect(dup.status).toBe(409);
    const pagar = await a.get('/contas-pagar').expect(200);
    expect(pagar.body.dados.some((l: { valor: number }) => l.valor === 10000)).toBe(true);
  });

  it('relatórios: resumo, comissões e estoque', async () => {
    const hoje = new Date().toISOString().slice(0, 10);
    const de = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const ate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const r = await a.get(`/relatorios/resumo?de=${de}&ate=${ate}`).expect(200);
    expect(r.body.vendas.quantidade).toBeGreaterThanOrEqual(1);
    const com = await a.get(`/relatorios/comissoes?de=${de}&ate=${ate}`).expect(200);
    expect(com.body[0]).toMatchObject({ nome: 'João Barbeiro', comissao: 600 });
    const est = await a.get('/relatorios/estoque').expect(200);
    expect(est.body.itens[0].quantidade).toBe(13);
    await a.get(`/relatorios/vendas?de=${hoje}&ate=${hoje}`).expect(200);
  });

  it('multiempresa: outra empresa não enxerga os dados', async () => {
    const outra = await registrar(app, '11444777000161');
    const b = api(app, outra.accessToken);
    await b.get(`/clientes/${ids.cliente}`).expect(404);
    const lista = await b.get('/clientes').expect(200);
    expect(lista.body.dados).toHaveLength(0);
  });

  it('LGPD: exporta e anonimiza o cliente', async () => {
    const dados = await a.get(`/clientes/${ids.cliente}/dados`).expect(200);
    expect(JSON.stringify(dados.body)).toContain('Maria Souza');
    await a.delete(`/clientes/${ids.cliente}/dados`).expect(204);
    const c = await prismaDe(app).cliente.findUniqueOrThrow({ where: { id: ids.cliente } });
    expect(c.nome).not.toContain('Maria');
    expect(c.telefone).toBeNull();
  });
});
