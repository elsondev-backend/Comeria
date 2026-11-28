import { INestApplication } from '@nestjs/common';
import { aguardar, api, criarApp, limparBanco, prismaDe, registrar } from './app';

describe('OS, cartão e tarefas agendadas', () => {
  let app: INestApplication;
  let a: ReturnType<typeof api>;
  let tenantId: string;
  let clienteId: string;
  let produtoId: string;
  let servicoId: string;

  beforeAll(async () => {
    app = await criarApp();
    await limparBanco(app);
    const reg = await registrar(app);
    tenantId = reg.usuario.tenantId;
    a = api(app, reg.accessToken);
    await a.patch('/empresa', { email: 'loja@teste.com' }).expect(200);
    await a.patch('/empresa/config', { config: { horarioMensagens: { inicio: '00:00', fim: '23:59' } } }).expect(200);
    clienteId = (await a.post('/clientes', { nome: 'Carlos Lima', telefone: '11977776666' }).expect(201)).body.id;
    produtoId = (await a.post('/produtos', { nome: 'Peça X', precoVenda: 3000, estoqueMinimo: 5 }).expect(201)).body.id;
    servicoId = (await a.post('/servicos', { nome: 'Manutenção', preco: 10000, cicloRetornoDias: 30 }).expect(201)).body.id;
    await a.post('/estoque/entradas', { produtoId, quantidade: 6 }).expect(201);
  });

  afterAll(() => app.close());

  it('ordem de serviço: transições válidas, aviso ao cliente e faturamento', async () => {
    const os = await a.post('/ordens-servico', { clienteId, equipamento: 'Notebook', itens: [{ servicoId, quantidade: 1 }, { produtoId, quantidade: 2 }] }).expect(201);
    await a.post(`/ordens-servico/${os.body.id}/status`, { status: 'ENTREGUE' }).expect(422);
    await a.post(`/ordens-servico/${os.body.id}/status`, { status: 'EM_EXECUCAO' }).expect(200);
    await a.post(`/ordens-servico/${os.body.id}/status`, { status: 'CONCLUIDA' }).expect(200);
    await aguardar(() => prismaDe(app).notificacao.count({ where: { tenantId, chaveModelo: 'os_concluida' } }));
    expect(await prismaDe(app).notificacao.count({ where: { tenantId, chaveModelo: 'os_concluida' } })).toBe(1);

    const venda = await a.post(`/ordens-servico/${os.body.id}/faturar`).expect(201);
    expect(venda.body.total).toBe(16000);
    await a.post(`/ordens-servico/${os.body.id}/faturar`).expect(422);

    // Cartão: token recusado falha, aprovado dá baixa
    await a.post(`/vendas/${venda.body.id}/finalizar`, { pagamentos: [{ forma: 'CARTAO_CREDITO' }] }).expect(200);
    const recusado = await a.post('/pagamentos/cartao', { vendaId: venda.body.id, token: 'tok_recusado_1' }).expect(422);
    expect(recusado.body.pagamentoId).toBeTruthy();
    const ok = await a.post('/pagamentos/cartao', { vendaId: venda.body.id, token: 'tok_visa', parcelas: 2 }).expect(201);
    expect(ok.body.status).toBe('CONFIRMADO');
    const conta = await prismaDe(app).lancamento.findFirstOrThrow({ where: { tenantId, origemId: venda.body.id } });
    expect(conta.status).toBe('PAGO');
  });

  it('jobs: alerta de estoque mínimo e convite de retorno', async () => {
    // Saldo 6 - 2 = 4 < mínimo 5
    const r = await a.post('/admin/jobs/estoque').expect(201);
    expect(r.body.resultado.empresas).toBe(1);
    const alerta = await prismaDe(app).notificacao.findFirst({ where: { tenantId, chaveModelo: 'estoque_minimo' } });
    expect(JSON.stringify(alerta?.variaveis)).toContain('Peça X');

    // Atendimento de 31 dias atrás + consentimento de marketing = convite de retorno (uma vez só)
    await a.put(`/clientes/${clienteId}/consentimentos`, { marketing: true }).expect(200);
    await prismaDe(app).venda.updateMany({ where: { tenantId }, data: { finalizadaEm: new Date(Date.now() - 31 * 86_400_000) } });
    const r1 = await a.post('/admin/jobs/retornos').expect(201);
    expect(r1.body.resultado.agendadas).toBe(1);
    const r2 = await a.post('/admin/jobs/retornos').expect(201);
    expect(r2.body.resultado.agendadas).toBe(0);

    await a.post('/admin/jobs/inexistente').expect(404);
  });

  it('permissões: atendente não acessa financeiro', async () => {
    const u = await a.post('/usuarios', { nome: 'Ana', email: 'ana@teste.com', senha: 'senha-forte-123', papel: 'ATENDENTE' });
    expect([200, 201]).toContain(u.status);
    const login = await api(app).post('/auth/login', { email: 'ana@teste.com', senha: 'senha-forte-123' }).expect(200);
    const b = api(app, login.body.accessToken);
    await b.get('/clientes').expect(200);
    await b.get('/contas-receber').expect(403);
    await b.post('/admin/jobs/estoque').expect(403);
  });
});
