/**
 * Dados de demonstração: uma barbearia com produtos, serviços, equipe, clientes,
 * agenda da semana, um orçamento e uma venda paga.
 *
 *   npm run db:seed
 *
 * Usa a própria API (em processo), então passa pelas mesmas regras e validações.
 * Login criado: demo@comeria.dev / demo12345
 */
process.env.JOBS_ENABLED = 'false';
process.env.WHATSAPP_PROVIDER = process.env.WHATSAPP_PROVIDER === 'cloud' ? 'log' : (process.env.WHATSAPP_PROVIDER ?? 'log');
process.env.EMAIL_PROVIDER = process.env.EMAIL_PROVIDER === 'smtp' ? 'log' : (process.env.EMAIL_PROVIDER ?? 'log');

import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configurarApp } from '../src/setup';

async function main() {
  const app = configurarApp(await NestFactory.create(AppModule, { logger: ['error'] }));
  await app.init();
  const http = request(app.getHttpServer());
  let token = '';
  const chamar = async (metodo: 'get' | 'post' | 'put' | 'patch', url: string, body?: object) => {
    const r = await http[metodo](`/api/v1${url}`).set('Authorization', `Bearer ${token}`).send(body ?? {});
    if (r.status >= 400) throw new Error(`${metodo.toUpperCase()} ${url}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };

  const existe = await http.post('/api/v1/auth/login').send({ email: 'demo@comeria.dev', senha: 'demo12345' });
  if (existe.status === 200) {
    console.log('Empresa demo já existe. Login: demo@comeria.dev / demo12345');
    await app.close();
    return;
  }

  const reg = await chamar('post', '/auth/registrar', { empresa: 'Barbearia Demo', cpfCnpj: '11222333000181', nome: 'Dono Demo', email: 'demo@comeria.dev', senha: 'demo12345', telefone: '11999990000' });
  token = reg.accessToken;

  await chamar('patch', '/empresa', {
    nomeFantasia: 'Barbearia Demo', email: 'demo@comeria.dev', chavePix: '11222333000181', cidadePix: 'SAO PAULO',
    inscricaoMunicipal: '1234567', inscricaoEstadual: '123456789',
    endereco: { cep: '01001000', logradouro: 'Praça da Sé', numero: '100', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP', codigoMunicipio: '3550308' },
  });
  await chamar('patch', '/empresa/config', { config: { fidelidade: { ativo: true, pontosPorReal: 1 }, aniversario: { ativo: true } } });

  const servicos = [];
  for (const s of [
    { nome: 'Corte masculino', preco: 5000, duracaoMinutos: 30, cicloRetornoDias: 30, codigoServico: '06.01', aliquotaIss: 5, publicarCatalogo: true },
    { nome: 'Barba', preco: 3500, duracaoMinutos: 30, cicloRetornoDias: 15, codigoServico: '06.01', aliquotaIss: 5, publicarCatalogo: true },
    { nome: 'Corte + barba', preco: 7500, duracaoMinutos: 60, cicloRetornoDias: 30, codigoServico: '06.01', aliquotaIss: 5, publicarCatalogo: true },
  ]) servicos.push(await chamar('post', '/servicos', s));

  const produtos = [];
  for (const p of [
    { nome: 'Pomada modeladora', sku: 'POM-01', precoVenda: 4500, custo: 1800, estoqueMinimo: 5, ncm: '33059000', cfop: '5102', publicarCatalogo: true },
    { nome: 'Óleo para barba', sku: 'OLE-01', precoVenda: 3900, custo: 1500, estoqueMinimo: 5, ncm: '33079000', cfop: '5102', publicarCatalogo: true },
    { nome: 'Shampoo 300ml', sku: 'SHA-01', precoVenda: 2990, custo: 1100, estoqueMinimo: 10, ncm: '33051000', cfop: '5102' },
  ]) produtos.push(await chamar('post', '/produtos', p));
  for (const [i, p] of produtos.entries()) await chamar('post', '/estoque/entradas', { produtoId: p.id, quantidade: [20, 12, 4][i], custoUnitario: p.custoMedio || undefined });

  const grade = [1, 2, 3, 4, 5].map((d) => ({ diaSemana: d, inicio: '09:00', fim: '19:00' })).concat([{ diaSemana: 6, inicio: '09:00', fim: '14:00' }]);
  const equipe = [];
  for (const f of [{ nome: 'Rafael Tesoura', comissaoPercent: 40 }, { nome: 'Bruno Navalha', comissaoPercent: 40 }]) {
    const func = await chamar('post', '/funcionarios', { ...f, cargo: 'Barbeiro', servicoIds: servicos.map((s) => s.id) });
    await chamar('put', `/funcionarios/${func.id}/disponibilidade`, { janelas: grade });
    equipe.push(func);
  }

  await chamar('post', '/fornecedores', { nome: 'Distribuidora Beleza LTDA', cpfCnpj: '11444777000161', email: 'vendas@distribuidora.dev', contato: 'Paula' });

  const clientes = [];
  for (const c of [
    { nome: 'Lucas Andrade', telefone: '11981110001', email: 'lucas@exemplo.dev', dataNascimento: '1990-03-15' },
    { nome: 'Pedro Martins', telefone: '11981110002', dataNascimento: '1985-07-22' },
    { nome: 'Gabriel Rocha', telefone: '11981110003', email: 'gabriel@exemplo.dev' },
    { nome: 'Thiago Alves', telefone: '11981110004' },
  ]) {
    const cli = await chamar('post', '/clientes', c);
    await chamar('put', `/clientes/${cli.id}/consentimentos`, { whatsapp: true, marketing: true, fidelidade: true, origem: 'seed' });
    clientes.push(cli);
  }

  await chamar('post', '/fidelidade/recompensas', { nome: 'R$ 10 de desconto', pontos: 100, valorDesconto: 1000 });
  await chamar('post', '/fidelidade/recompensas', { nome: 'Barba grátis', pontos: 300, servicoId: servicos[1].id });

  // Agenda: próximos dias úteis às 10h e 15h
  let criados = 0;
  for (let d = 1; criados < 6 && d < 14; d++) {
    const dia = new Date(Date.now() + d * 86_400_000);
    if (dia.getUTCDay() === 0) continue;
    const data = dia.toISOString().slice(0, 10);
    for (const hora of ['10:00', '15:00']) {
      if (criados >= 6 || (dia.getUTCDay() === 6 && hora === '15:00')) continue;
      await chamar('post', '/agendamentos', {
        clienteId: clientes[criados % clientes.length].id, servicoId: servicos[criados % servicos.length].id,
        funcionarioId: equipe[criados % 2].id, inicio: `${data}T${hora}:00-03:00`, origem: 'BALCAO',
      });
      criados++;
    }
  }

  // Orçamento enviado e venda paga no dinheiro
  const orc = await chamar('post', '/orcamentos', { clienteId: clientes[2].id, itens: [{ servicoId: servicos[2].id, quantidade: 1 }, { produtoId: produtos[0].id, quantidade: 1 }] });
  await chamar('post', `/orcamentos/${orc.id}/enviar`);
  const venda = await chamar('post', '/vendas', { clienteId: clientes[0].id, funcionarioId: equipe[0].id, itens: [{ servicoId: servicos[0].id, quantidade: 1, funcionarioId: equipe[0].id }, { produtoId: produtos[1].id, quantidade: 1 }] });
  await chamar('post', `/vendas/${venda.id}/finalizar`, { pagamentos: [{ forma: 'DINHEIRO', pago: true }] });

  console.log('Dados de demonstração criados.');
  console.log('Login: demo@comeria.dev / demo12345');
  console.log(`Agenda pública: /api/v1/public/agenda/${(await chamar('get', '/empresa')).slug}`);
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
