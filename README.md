# Comeria API

API para empresas que vendem produtos e serviços: cadastros, estoque, orçamentos, ordens de serviço, vendas, agenda com lembretes, financeiro, Pix, cartão, nota fiscal, compras com cotação, WhatsApp e e-mail, feedback, fidelidade e divulgação em redes sociais.

Multiempresa desde o início: cada empresa (tenant) só enxerga os próprios dados.

## Como rodar

Requisitos: Node 22 e PostgreSQL 16 (ou Docker).

```bash
cp .env.example .env
docker compose up -d db          # PostgreSQL local
npm install
npx prisma migrate deploy        # cria as tabelas
npm run db:seed                  # opcional: barbearia de demonstração
npm run start:dev
```

- Documentação interativa (Swagger): http://localhost:3000/docs
- Prefixo das rotas: `/api/v1`
- Login da demonstração: `demo@comeria.dev` / `demo12345`

Para subir tudo em Docker: `docker compose --profile api up --build`.

### Primeiros passos pela API

1. `POST /api/v1/auth/registrar` cria a empresa e o usuário dono (já vem com depósito "Principal", conta "Caixa" e categorias financeiras).
2. Use o `accessToken` no cabeçalho `Authorization: Bearer ...`. Renove com `POST /auth/refresh`.
3. Complete os dados em `PATCH /empresa` (chave Pix, endereço com código IBGE, IE/IM) e ajuste `PATCH /empresa/config`.

## Testes

```bash
npm run test:unit                # regras puras (CPF/CNPJ, BR Code Pix, chave de NF-e, OFX, XML)
npm run test:e2e                 # fluxos completos contra um banco de teste
npm run lint                     # checagem de tipos
```

Os testes e2e usam o banco `comeria_test` (ou `TEST_DATABASE_URL`) e apagam os dados dele a cada execução. Para criar:

```bash
docker compose exec db createdb -U comeria comeria_test
DATABASE_URL=postgresql://comeria:comeria@localhost:5432/comeria_test npx prisma migrate deploy
```

Cobrem: cadastro e login com rotação de refresh token, entrada de estoque, orçamento enviado e aprovado pelo link público, conversão em venda, baixa de estoque, conta a receber, Pix com idempotência e confirmação, pontos de fidelidade e resgate, nota fiscal (pendências e emissão), agenda com conflito de horário, confirmação e feedback respondidos pelo WhatsApp, opt-out "SAIR", importação de XML de compra, relatórios e comissões, ordem de serviço com faturamento, cartão aprovado e recusado, jobs de estoque mínimo e retorno, permissões por papel, isolamento entre empresas e LGPD.

## Módulos

| Módulo | O que faz | Rotas principais |
|---|---|---|
| auth, usuarios | Registro da empresa, login, refresh, papéis (DONO, GERENTE, ATENDENTE, TECNICO, FINANCEIRO) | `/auth/*`, `/usuarios` |
| empresa | Dados, configurações e segredos criptografados (certificado, tokens) | `/empresa`, `/empresa/config`, `/empresa/segredos` |
| clientes | Cadastro, histórico, consentimentos, exportação e anonimização (LGPD) | `/clientes`, `/clientes/:id/dados` |
| fornecedores, funcionarios | Cadastros, grade de horários, bloqueios, comissão | `/fornecedores`, `/funcionarios` |
| catalogo | Produtos (NCM/CFOP, imagens, importação CSV) e serviços (duração, ISS, ciclo de retorno) | `/produtos`, `/servicos`, `/categorias` |
| estoque | Saldos por depósito, entradas com custo médio, ajustes, transferências, inventário, alertas | `/estoque/*`, `/depositos` |
| orcamentos | Orçamento com PDF, envio por WhatsApp/e-mail, aprovação pelo cliente, follow-up, conversão | `/orcamentos`, `/public/orcamentos/:token` |
| ordens-servico | OS com checklist, fotos, assinatura, status e faturamento | `/ordens-servico` |
| vendas | Venda com várias formas de pagamento, parcelas, cancelamento e devolução | `/vendas` |
| agenda | Horários livres, agendamento com bloqueio de conflito, confirmação, lembretes, agenda pública | `/agenda/disponibilidade`, `/agendamentos`, `/public/agenda/:slug` |
| financeiro | Contas a pagar e receber, baixa, fluxo de caixa, DRE, conciliação OFX | `/contas-receber`, `/contas-pagar`, `/financeiro/*` |
| pagamentos | Pix (BR Code), cartão, link de pagamento, webhooks, estorno, régua de cobrança | `/pagamentos/*`, `/webhooks/pagamentos/:provedor` |
| fiscal | NF-e, NFC-e e NFS-e a partir da venda, validação de pendências, cancelamento, carta de correção | `/notas-fiscais` |
| compras | Cotação com fornecedores por link, comparativo, pedido, recebimento, importação de XML | `/cotacoes-compra`, `/pedidos-compra`, `/public/cotacoes/:token` |
| mensagens | WhatsApp e e-mail, modelos, fila de envio, caixa de conversas, webhook do WhatsApp | `/mensagens/*`, `/conversas`, `/webhooks/whatsapp` |
| feedback | Pesquisa de satisfação por WhatsApp após OS ou atendimento, alerta de nota baixa | `/feedbacks` |
| fidelidade | Pontos por real pago, validade, recompensas e resgate com código | `/fidelidade/*`, `/clientes/:id/pontos` |
| marketing | Publicações agendadas no Instagram/Facebook, sugestão de texto, feed do catálogo para a Meta | `/publicacoes`, `/public/catalogo/:slug/feed.xml` |
| relatorios | Painel, vendas por período, mais vendidos, valor do estoque, comissões, clientes inativos | `/relatorios/*` |
| jobs | Tarefas periódicas e execução manual | `POST /admin/jobs/:nome` |

### Tarefas periódicas

Rodam dentro da API (`@nestjs/schedule`). Com mais de uma instância, deixe `JOBS_ENABLED=true` em só uma.

| Quando | Tarefa (`/admin/jobs/:nome`) |
|---|---|
| A cada minuto | `notificacoes` (envia lembretes e mensagens vencidas), `publicacoes` |
| A cada 5 minutos | `pagamentos` (expira Pix), `webhooks` (reprocessa WhatsApp que falhou) |
| Diário, 8h de Brasília | `orcamentos` (expira), `cobrancas`, `pontos` (expiração), `estoque` (alerta por e-mail), `aniversarios`, `retornos` |

Mensagens de marketing (aniversário, retorno) só saem para clientes com consentimento de marketing e respeitam o horário configurado em `config.horarioMensagens`.

## Integrações e como trocar o provedor

Cada integração externa fica atrás de uma interface. Hoje há implementações simuladas, que permitem usar e testar tudo sem contratos. A troca é por variável de ambiente.

| Integração | Variável | Disponível agora | Para produção |
|---|---|---|---|
| Pix | `PIX_PROVIDER` | `estatico`: gera o BR Code real com a chave Pix da empresa (o dinheiro cai na conta, mas a baixa é manual). `mock`: simulado, com confirmação por `/pagamentos/:id/simular` | Implementar `PixProvider` para o PSP escolhido (Efí, Mercado Pago, Asaas, banco) com Pix dinâmico e webhook |
| Cartão | `CARD_PROVIDER` | `mock` (token começando com `tok_recusado` é recusado) | Implementar `CartaoGateway` (Pagar.me, Mercado Pago, Stripe...) |
| Nota fiscal | `FISCAL_PROVIDER` | `mock` (autoriza na hora, com chave de 44 dígitos válida) | Implementar `FiscalProvider` para o emissor escolhido (Focus NFe, PlugNotas, eNotas, NFE.io) |
| WhatsApp | `WHATSAPP_PROVIDER` | `log` e `cloud` (WhatsApp Cloud API oficial, já implementado) | Preencher `WHATSAPP_*` e aprovar os modelos de mensagem na Meta |
| E-mail | `EMAIL_PROVIDER` | `log` e `smtp` (já implementado) | Preencher `SMTP_*` |
| Redes sociais | `SOCIAL_PROVIDER` | `mock` | Implementar `SocialPublisher` com a Graph API da Meta |

Os pontos de troca ficam em `src/modules/pagamentos/provedores/provedores.ts`, `src/modules/fiscal/provedor.ts`, `src/modules/mensagens/canais/` e `src/modules/marketing/marketing.module.ts`.

## Convenções

- Valores em centavos (inteiro). Quantidades com 3 casas decimais.
- Datas em UTC no banco; a agenda e as mensagens usam o fuso da empresa (`fusoHorario`).
- Toda tabela de negócio tem `tenantId`, e toda consulta filtra por ele.
- Operações que cobram ou mudam status aceitam o cabeçalho `Idempotency-Key`.
- Eventos de domínio (`venda.finalizada`, `lancamento.pago`, `os.concluida`, `agendamento.*`) ligam os módulos sem dependência direta: fidelidade, nota fiscal automática e feedback reagem a eles.

## Diferenças em relação ao plano

- Fila: em vez de Redis/BullMQ, a tabela `Notificacao` funciona como fila persistente, processada por jobs internos. Menos infraestrutura para começar; dá para migrar quando o volume pedir.
- Senhas com bcrypt (em vez de Argon2), sem dependência nativa.
- Paginação por página e limite (em vez de cursor).
- Arquivos em disco local (`STORAGE_DIR`) em vez de S3. A troca fica concentrada em `src/common/storage.service.ts`.
- Sugestão de texto para redes sociais usa modelos prontos; a geração com IA depende da escolha do provedor.
