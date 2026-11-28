-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "RegimeTributario" AS ENUM ('MEI', 'SIMPLES_NACIONAL', 'LUCRO_PRESUMIDO', 'LUCRO_REAL');

-- CreateEnum
CREATE TYPE "Papel" AS ENUM ('DONO', 'GERENTE', 'ATENDENTE', 'TECNICO', 'FINANCEIRO');

-- CreateEnum
CREATE TYPE "TipoCategoria" AS ENUM ('PRODUTO', 'SERVICO');

-- CreateEnum
CREATE TYPE "TipoMovimento" AS ENUM ('ENTRADA', 'SAIDA', 'AJUSTE', 'TRANSFERENCIA_SAIDA', 'TRANSFERENCIA_ENTRADA');

-- CreateEnum
CREATE TYPE "StatusCotacao" AS ENUM ('RASCUNHO', 'ENVIADA', 'FINALIZADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "StatusPedidoCompra" AS ENUM ('ABERTO', 'RECEBIDO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "StatusOrcamento" AS ENUM ('RASCUNHO', 'ENVIADO', 'APROVADO', 'RECUSADO', 'EXPIRADO', 'CONVERTIDO');

-- CreateEnum
CREATE TYPE "StatusOS" AS ENUM ('ABERTA', 'EM_EXECUCAO', 'AGUARDANDO_PECA', 'CONCLUIDA', 'ENTREGUE', 'CANCELADA');

-- CreateEnum
CREATE TYPE "StatusVenda" AS ENUM ('ABERTA', 'FINALIZADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "StatusAgendamento" AS ENUM ('PENDENTE', 'CONFIRMADO', 'CONCLUIDO', 'FALTOU', 'CANCELADO');

-- CreateEnum
CREATE TYPE "TipoLancamento" AS ENUM ('RECEBER', 'PAGAR');

-- CreateEnum
CREATE TYPE "StatusLancamento" AS ENUM ('ABERTO', 'PAGO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "MeioPagamento" AS ENUM ('PIX', 'CARTAO_CREDITO', 'LINK');

-- CreateEnum
CREATE TYPE "StatusPagamento" AS ENUM ('PENDENTE', 'CONFIRMADO', 'FALHOU', 'EXPIRADO', 'ESTORNADO');

-- CreateEnum
CREATE TYPE "TipoNota" AS ENUM ('NFE', 'NFCE', 'NFSE');

-- CreateEnum
CREATE TYPE "StatusNota" AS ENUM ('PROCESSANDO', 'AUTORIZADA', 'REJEITADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "Canal" AS ENUM ('WHATSAPP', 'EMAIL');

-- CreateEnum
CREATE TYPE "DirecaoMensagem" AS ENUM ('ENTRADA', 'SAIDA');

-- CreateEnum
CREATE TYPE "StatusMensagem" AS ENUM ('PENDENTE', 'ENVIADA', 'ENTREGUE', 'LIDA', 'FALHOU', 'RECEBIDA');

-- CreateEnum
CREATE TYPE "StatusNotificacao" AS ENUM ('AGENDADA', 'ENVIADA', 'FALHOU', 'CANCELADA');

-- CreateEnum
CREATE TYPE "StatusPublicacao" AS ENUM ('RASCUNHO', 'AGENDADA', 'PUBLICADA', 'FALHOU');

-- CreateTable
CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "nomeFantasia" TEXT,
    "cpfCnpj" TEXT NOT NULL,
    "inscricaoEstadual" TEXT,
    "inscricaoMunicipal" TEXT,
    "regimeTributario" "RegimeTributario" NOT NULL DEFAULT 'SIMPLES_NACIONAL',
    "email" TEXT,
    "telefone" TEXT,
    "fusoHorario" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "endereco" JSONB,
    "chavePix" TEXT,
    "cidadePix" TEXT,
    "config" JSONB NOT NULL DEFAULT '{}',
    "segredos" TEXT,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Usuario" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "senhaHash" TEXT NOT NULL,
    "papel" "Papel" NOT NULL DEFAULT 'ATENDENTE',
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "ultimoLogin" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Usuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "revogadoEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "usuarioId" TEXT,
    "acao" TEXT NOT NULL,
    "entidade" TEXT NOT NULL,
    "entidadeId" TEXT,
    "dados" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cliente" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "cpfCnpj" TEXT,
    "email" TEXT,
    "telefone" TEXT,
    "dataNascimento" DATE,
    "endereco" JSONB,
    "observacoes" TEXT,
    "consentimentos" JSONB NOT NULL DEFAULT '{}',
    "anonimizadoEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Cliente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Fornecedor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "cpfCnpj" TEXT,
    "email" TEXT,
    "telefone" TEXT,
    "contato" TEXT,
    "endereco" JSONB,
    "observacoes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Fornecedor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Funcionario" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "cpf" TEXT,
    "email" TEXT,
    "telefone" TEXT,
    "cargo" TEXT,
    "comissaoPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "usuarioId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Funcionario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Categoria" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "tipo" "TipoCategoria" NOT NULL DEFAULT 'PRODUTO',

    CONSTRAINT "Categoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Produto" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "sku" TEXT,
    "ean" TEXT,
    "unidade" TEXT NOT NULL DEFAULT 'UN',
    "categoriaId" TEXT,
    "precoVenda" INTEGER NOT NULL,
    "custo" INTEGER NOT NULL DEFAULT 0,
    "custoMedio" INTEGER NOT NULL DEFAULT 0,
    "estoqueMinimo" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "controlaEstoque" BOOLEAN NOT NULL DEFAULT true,
    "ncm" TEXT,
    "cfop" TEXT,
    "cest" TEXT,
    "origem" INTEGER NOT NULL DEFAULT 0,
    "imagens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "publicarCatalogo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Produto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Servico" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "categoriaId" TEXT,
    "preco" INTEGER NOT NULL,
    "duracaoMinutos" INTEGER NOT NULL DEFAULT 60,
    "cicloRetornoDias" INTEGER,
    "codigoServico" TEXT,
    "aliquotaIss" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "publicarCatalogo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Servico_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuncionarioServico" (
    "funcionarioId" TEXT NOT NULL,
    "servicoId" TEXT NOT NULL,

    CONSTRAINT "FuncionarioServico_pkey" PRIMARY KEY ("funcionarioId","servicoId")
);

-- CreateTable
CREATE TABLE "Deposito" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "padrao" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Deposito_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaldoEstoque" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "depositoId" TEXT NOT NULL,
    "quantidade" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaldoEstoque_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovimentoEstoque" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "depositoId" TEXT NOT NULL,
    "tipo" "TipoMovimento" NOT NULL,
    "quantidade" DECIMAL(14,3) NOT NULL,
    "saldoApos" DECIMAL(14,3) NOT NULL,
    "custoUnitario" INTEGER,
    "origem" TEXT NOT NULL,
    "origemId" TEXT,
    "observacao" TEXT,
    "usuarioId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MovimentoEstoque_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotacaoCompra" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "status" "StatusCotacao" NOT NULL DEFAULT 'RASCUNHO',
    "observacoes" TEXT,
    "prazoResposta" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CotacaoCompra_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItemCotacao" (
    "id" TEXT NOT NULL,
    "cotacaoId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "quantidade" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "ItemCotacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotacaoFornecedor" (
    "id" TEXT NOT NULL,
    "cotacaoId" TEXT NOT NULL,
    "fornecedorId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "enviadaEm" TIMESTAMP(3),
    "respondidaEm" TIMESTAMP(3),
    "resposta" JSONB,
    "valorTotal" INTEGER,
    "prazoEntregaDias" INTEGER,
    "vencedora" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "CotacaoFornecedor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PedidoCompra" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "fornecedorId" TEXT NOT NULL,
    "cotacaoId" TEXT,
    "status" "StatusPedidoCompra" NOT NULL DEFAULT 'ABERTO',
    "valorTotal" INTEGER NOT NULL DEFAULT 0,
    "itens" JSONB NOT NULL,
    "recebidoEm" TIMESTAMP(3),
    "chaveNfe" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PedidoCompra_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Orcamento" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "clienteId" TEXT NOT NULL,
    "funcionarioId" TEXT,
    "status" "StatusOrcamento" NOT NULL DEFAULT 'RASCUNHO',
    "validoAte" DATE NOT NULL,
    "observacoes" TEXT,
    "subtotal" INTEGER NOT NULL DEFAULT 0,
    "desconto" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "tokenPublico" TEXT NOT NULL,
    "enviadoEm" TIMESTAMP(3),
    "respondidoEm" TIMESTAMP(3),
    "followupEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Orcamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrdemServico" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "clienteId" TEXT NOT NULL,
    "funcionarioId" TEXT,
    "orcamentoId" TEXT,
    "agendamentoId" TEXT,
    "status" "StatusOS" NOT NULL DEFAULT 'ABERTA',
    "descricao" TEXT,
    "equipamento" TEXT,
    "checklist" JSONB NOT NULL DEFAULT '[]',
    "fotos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "assinatura" TEXT,
    "previsaoEntrega" TIMESTAMP(3),
    "concluidaEm" TIMESTAMP(3),
    "subtotal" INTEGER NOT NULL DEFAULT 0,
    "desconto" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "vendaId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrdemServico_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Venda" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "clienteId" TEXT,
    "funcionarioId" TEXT,
    "orcamentoId" TEXT,
    "depositoId" TEXT,
    "status" "StatusVenda" NOT NULL DEFAULT 'ABERTA',
    "subtotal" INTEGER NOT NULL DEFAULT 0,
    "desconto" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "observacoes" TEXT,
    "finalizadaEm" TIMESTAMP(3),
    "canceladaEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Venda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItemDocumento" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orcamentoId" TEXT,
    "ordemServicoId" TEXT,
    "vendaId" TEXT,
    "produtoId" TEXT,
    "servicoId" TEXT,
    "descricao" TEXT NOT NULL,
    "quantidade" DECIMAL(14,3) NOT NULL,
    "precoUnitario" INTEGER NOT NULL,
    "desconto" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL,
    "funcionarioId" TEXT,
    "ordem" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ItemDocumento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Sequencia" (
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "valor" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Sequencia_pkey" PRIMARY KEY ("tenantId","nome")
);

-- CreateTable
CREATE TABLE "Agendamento" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "servicoId" TEXT NOT NULL,
    "funcionarioId" TEXT NOT NULL,
    "inicio" TIMESTAMP(3) NOT NULL,
    "fim" TIMESTAMP(3) NOT NULL,
    "status" "StatusAgendamento" NOT NULL DEFAULT 'PENDENTE',
    "origem" TEXT NOT NULL DEFAULT 'BALCAO',
    "observacoes" TEXT,
    "confirmadoEm" TIMESTAMP(3),
    "canceladoEm" TIMESTAMP(3),
    "concluidoEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Agendamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Disponibilidade" (
    "id" TEXT NOT NULL,
    "funcionarioId" TEXT NOT NULL,
    "diaSemana" INTEGER NOT NULL,
    "inicio" TEXT NOT NULL,
    "fim" TEXT NOT NULL,

    CONSTRAINT "Disponibilidade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bloqueio" (
    "id" TEXT NOT NULL,
    "funcionarioId" TEXT NOT NULL,
    "inicio" TIMESTAMP(3) NOT NULL,
    "fim" TIMESTAMP(3) NOT NULL,
    "motivo" TEXT,

    CONSTRAINT "Bloqueio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContaFinanceira" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "tipo" TEXT NOT NULL DEFAULT 'CAIXA',
    "saldoInicial" INTEGER NOT NULL DEFAULT 0,
    "padrao" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ContaFinanceira_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CategoriaFinanceira" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "tipo" "TipoLancamento" NOT NULL,

    CONSTRAINT "CategoriaFinanceira_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lancamento" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tipo" "TipoLancamento" NOT NULL,
    "descricao" TEXT NOT NULL,
    "clienteId" TEXT,
    "fornecedorId" TEXT,
    "categoriaFinanceiraId" TEXT,
    "contaFinanceiraId" TEXT,
    "origem" TEXT,
    "origemId" TEXT,
    "parcela" INTEGER NOT NULL DEFAULT 1,
    "totalParcelas" INTEGER NOT NULL DEFAULT 1,
    "valor" INTEGER NOT NULL,
    "valorPago" INTEGER NOT NULL DEFAULT 0,
    "vencimento" DATE NOT NULL,
    "pagoEm" TIMESTAMP(3),
    "formaPagamento" TEXT,
    "status" "StatusLancamento" NOT NULL DEFAULT 'ABERTO',
    "ultimaCobrancaEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lancamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pagamento" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "lancamentoId" TEXT NOT NULL,
    "meio" "MeioPagamento" NOT NULL,
    "provedor" TEXT NOT NULL,
    "provedorId" TEXT,
    "valor" INTEGER NOT NULL,
    "parcelas" INTEGER NOT NULL DEFAULT 1,
    "taxa" INTEGER NOT NULL DEFAULT 0,
    "status" "StatusPagamento" NOT NULL DEFAULT 'PENDENTE',
    "pixCopiaECola" TEXT,
    "qrCodeBase64" TEXT,
    "linkPagamento" TEXT,
    "expiraEm" TIMESTAMP(3),
    "confirmadoEm" TIMESTAMP(3),
    "idempotencyKey" TEXT,
    "dados" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pagamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookRecebido" (
    "id" TEXT NOT NULL,
    "provedor" TEXT NOT NULL,
    "evento" TEXT,
    "payload" JSONB NOT NULL,
    "processado" BOOLEAN NOT NULL DEFAULT false,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "erro" TEXT,
    "processadoEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookRecebido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotaFiscal" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tipo" "TipoNota" NOT NULL,
    "vendaId" TEXT,
    "clienteId" TEXT,
    "status" "StatusNota" NOT NULL DEFAULT 'PROCESSANDO',
    "provedor" TEXT NOT NULL,
    "referencia" TEXT NOT NULL,
    "numero" TEXT,
    "serie" TEXT,
    "chave" TEXT,
    "protocolo" TEXT,
    "valorTotal" INTEGER NOT NULL,
    "mensagem" TEXT,
    "xmlPath" TEXT,
    "pdfPath" TEXT,
    "emitidaEm" TIMESTAMP(3),
    "canceladaEm" TIMESTAMP(3),
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotaFiscal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModeloMensagem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "canal" "Canal" NOT NULL,
    "assunto" TEXT,
    "corpo" TEXT NOT NULL,
    "modeloExterno" TEXT,
    "idioma" TEXT NOT NULL DEFAULT 'pt_BR',
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModeloMensagem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversa" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clienteId" TEXT,
    "canal" "Canal" NOT NULL DEFAULT 'WHATSAPP',
    "contato" TEXT NOT NULL,
    "atribuidaA" TEXT,
    "ultimaMensagemEm" TIMESTAMP(3),
    "ultimaEntradaEm" TIMESTAMP(3),
    "contexto" JSONB NOT NULL DEFAULT '{}',
    "naoLidas" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Mensagem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "conversaId" TEXT NOT NULL,
    "direcao" "DirecaoMensagem" NOT NULL,
    "texto" TEXT,
    "anexo" JSONB,
    "status" "StatusMensagem" NOT NULL DEFAULT 'PENDENTE',
    "externoId" TEXT,
    "erro" TEXT,
    "usuarioId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Mensagem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notificacao" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "canal" "Canal" NOT NULL,
    "destino" TEXT NOT NULL,
    "chaveModelo" TEXT NOT NULL,
    "variaveis" JSONB NOT NULL DEFAULT '{}',
    "anexos" JSONB,
    "clienteId" TEXT,
    "referencia" TEXT,
    "agendadaPara" TIMESTAMP(3) NOT NULL,
    "status" "StatusNotificacao" NOT NULL DEFAULT 'AGENDADA',
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "erro" TEXT,
    "enviadaEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notificacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Feedback" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "ordemServicoId" TEXT,
    "agendamentoId" TEXT,
    "funcionarioId" TEXT,
    "servicoId" TEXT,
    "nota" INTEGER,
    "comentario" TEXT,
    "canal" "Canal" NOT NULL DEFAULT 'WHATSAPP',
    "solicitadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondidoEm" TIMESTAMP(3),

    CONSTRAINT "Feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovimentoPontos" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "pontos" INTEGER NOT NULL,
    "saldoRestante" INTEGER NOT NULL DEFAULT 0,
    "motivo" TEXT NOT NULL,
    "origemId" TEXT,
    "expiraEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MovimentoPontos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recompensa" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "pontos" INTEGER NOT NULL,
    "valorDesconto" INTEGER,
    "produtoId" TEXT,
    "servicoId" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Recompensa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Resgate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "recompensaId" TEXT NOT NULL,
    "pontos" INTEGER NOT NULL,
    "codigo" TEXT NOT NULL,
    "usadoEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Resgate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContaRedeSocial" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rede" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "externoId" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ContaRedeSocial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Publicacao" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "midias" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "redes" TEXT[],
    "produtoIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "servicoIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "StatusPublicacao" NOT NULL DEFAULT 'RASCUNHO',
    "agendarPara" TIMESTAMP(3),
    "publicadaEm" TIMESTAMP(3),
    "resultado" JSONB,
    "metricas" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Publicacao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_cpfCnpj_key" ON "Tenant"("cpfCnpj");

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_slug_key" ON "Tenant"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Usuario_email_key" ON "Usuario"("email");

-- CreateIndex
CREATE INDEX "Usuario_tenantId_idx" ON "Usuario"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX "AuditLog_tenantId_entidade_entidadeId_idx" ON "AuditLog"("tenantId", "entidade", "entidadeId");

-- CreateIndex
CREATE INDEX "AuditLog_tenantId_createdAt_idx" ON "AuditLog"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "Cliente_tenantId_nome_idx" ON "Cliente"("tenantId", "nome");

-- CreateIndex
CREATE INDEX "Cliente_tenantId_telefone_idx" ON "Cliente"("tenantId", "telefone");

-- CreateIndex
CREATE UNIQUE INDEX "Cliente_tenantId_cpfCnpj_key" ON "Cliente"("tenantId", "cpfCnpj");

-- CreateIndex
CREATE INDEX "Fornecedor_tenantId_nome_idx" ON "Fornecedor"("tenantId", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "Fornecedor_tenantId_cpfCnpj_key" ON "Fornecedor"("tenantId", "cpfCnpj");

-- CreateIndex
CREATE UNIQUE INDEX "Funcionario_usuarioId_key" ON "Funcionario"("usuarioId");

-- CreateIndex
CREATE INDEX "Funcionario_tenantId_nome_idx" ON "Funcionario"("tenantId", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "Funcionario_tenantId_cpf_key" ON "Funcionario"("tenantId", "cpf");

-- CreateIndex
CREATE UNIQUE INDEX "Categoria_tenantId_nome_tipo_key" ON "Categoria"("tenantId", "nome", "tipo");

-- CreateIndex
CREATE INDEX "Produto_tenantId_nome_idx" ON "Produto"("tenantId", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "Produto_tenantId_sku_key" ON "Produto"("tenantId", "sku");

-- CreateIndex
CREATE INDEX "Servico_tenantId_nome_idx" ON "Servico"("tenantId", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "Deposito_tenantId_nome_key" ON "Deposito"("tenantId", "nome");

-- CreateIndex
CREATE INDEX "SaldoEstoque_tenantId_idx" ON "SaldoEstoque"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "SaldoEstoque_produtoId_depositoId_key" ON "SaldoEstoque"("produtoId", "depositoId");

-- CreateIndex
CREATE INDEX "MovimentoEstoque_tenantId_produtoId_createdAt_idx" ON "MovimentoEstoque"("tenantId", "produtoId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CotacaoCompra_tenantId_numero_key" ON "CotacaoCompra"("tenantId", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "CotacaoFornecedor_token_key" ON "CotacaoFornecedor"("token");

-- CreateIndex
CREATE UNIQUE INDEX "CotacaoFornecedor_cotacaoId_fornecedorId_key" ON "CotacaoFornecedor"("cotacaoId", "fornecedorId");

-- CreateIndex
CREATE UNIQUE INDEX "PedidoCompra_tenantId_numero_key" ON "PedidoCompra"("tenantId", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "PedidoCompra_tenantId_chaveNfe_key" ON "PedidoCompra"("tenantId", "chaveNfe");

-- CreateIndex
CREATE UNIQUE INDEX "Orcamento_tokenPublico_key" ON "Orcamento"("tokenPublico");

-- CreateIndex
CREATE INDEX "Orcamento_tenantId_status_idx" ON "Orcamento"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Orcamento_tenantId_numero_key" ON "Orcamento"("tenantId", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "OrdemServico_vendaId_key" ON "OrdemServico"("vendaId");

-- CreateIndex
CREATE INDEX "OrdemServico_tenantId_status_idx" ON "OrdemServico"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "OrdemServico_tenantId_numero_key" ON "OrdemServico"("tenantId", "numero");

-- CreateIndex
CREATE INDEX "Venda_tenantId_status_finalizadaEm_idx" ON "Venda"("tenantId", "status", "finalizadaEm");

-- CreateIndex
CREATE UNIQUE INDEX "Venda_tenantId_numero_key" ON "Venda"("tenantId", "numero");

-- CreateIndex
CREATE INDEX "Agendamento_tenantId_funcionarioId_inicio_idx" ON "Agendamento"("tenantId", "funcionarioId", "inicio");

-- CreateIndex
CREATE INDEX "Agendamento_tenantId_clienteId_idx" ON "Agendamento"("tenantId", "clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "ContaFinanceira_tenantId_nome_key" ON "ContaFinanceira"("tenantId", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "CategoriaFinanceira_tenantId_nome_tipo_key" ON "CategoriaFinanceira"("tenantId", "nome", "tipo");

-- CreateIndex
CREATE INDEX "Lancamento_tenantId_tipo_status_vencimento_idx" ON "Lancamento"("tenantId", "tipo", "status", "vencimento");

-- CreateIndex
CREATE INDEX "Lancamento_tenantId_origem_origemId_idx" ON "Lancamento"("tenantId", "origem", "origemId");

-- CreateIndex
CREATE INDEX "Pagamento_tenantId_status_idx" ON "Pagamento"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Pagamento_tenantId_idempotencyKey_key" ON "Pagamento"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Pagamento_provedor_provedorId_key" ON "Pagamento"("provedor", "provedorId");

-- CreateIndex
CREATE INDEX "WebhookRecebido_processado_createdAt_idx" ON "WebhookRecebido"("processado", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotaFiscal_referencia_key" ON "NotaFiscal"("referencia");

-- CreateIndex
CREATE INDEX "NotaFiscal_tenantId_status_idx" ON "NotaFiscal"("tenantId", "status");

-- CreateIndex
CREATE INDEX "NotaFiscal_tenantId_vendaId_idx" ON "NotaFiscal"("tenantId", "vendaId");

-- CreateIndex
CREATE UNIQUE INDEX "ModeloMensagem_tenantId_chave_canal_key" ON "ModeloMensagem"("tenantId", "chave", "canal");

-- CreateIndex
CREATE UNIQUE INDEX "Conversa_tenantId_canal_contato_key" ON "Conversa"("tenantId", "canal", "contato");

-- CreateIndex
CREATE UNIQUE INDEX "Mensagem_externoId_key" ON "Mensagem"("externoId");

-- CreateIndex
CREATE INDEX "Mensagem_conversaId_createdAt_idx" ON "Mensagem"("conversaId", "createdAt");

-- CreateIndex
CREATE INDEX "Notificacao_status_agendadaPara_idx" ON "Notificacao"("status", "agendadaPara");

-- CreateIndex
CREATE UNIQUE INDEX "Notificacao_tenantId_referencia_chaveModelo_key" ON "Notificacao"("tenantId", "referencia", "chaveModelo");

-- CreateIndex
CREATE INDEX "Feedback_tenantId_respondidoEm_idx" ON "Feedback"("tenantId", "respondidoEm");

-- CreateIndex
CREATE INDEX "MovimentoPontos_tenantId_clienteId_idx" ON "MovimentoPontos"("tenantId", "clienteId");

-- CreateIndex
CREATE INDEX "MovimentoPontos_tenantId_expiraEm_idx" ON "MovimentoPontos"("tenantId", "expiraEm");

-- CreateIndex
CREATE UNIQUE INDEX "Resgate_codigo_key" ON "Resgate"("codigo");

-- CreateIndex
CREATE INDEX "Publicacao_status_agendarPara_idx" ON "Publicacao"("status", "agendarPara");

-- AddForeignKey
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Funcionario" ADD CONSTRAINT "Funcionario_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Produto" ADD CONSTRAINT "Produto_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "Categoria"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Servico" ADD CONSTRAINT "Servico_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "Categoria"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuncionarioServico" ADD CONSTRAINT "FuncionarioServico_funcionarioId_fkey" FOREIGN KEY ("funcionarioId") REFERENCES "Funcionario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuncionarioServico" ADD CONSTRAINT "FuncionarioServico_servicoId_fkey" FOREIGN KEY ("servicoId") REFERENCES "Servico"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaldoEstoque" ADD CONSTRAINT "SaldoEstoque_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "Produto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaldoEstoque" ADD CONSTRAINT "SaldoEstoque_depositoId_fkey" FOREIGN KEY ("depositoId") REFERENCES "Deposito"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemCotacao" ADD CONSTRAINT "ItemCotacao_cotacaoId_fkey" FOREIGN KEY ("cotacaoId") REFERENCES "CotacaoCompra"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotacaoFornecedor" ADD CONSTRAINT "CotacaoFornecedor_cotacaoId_fkey" FOREIGN KEY ("cotacaoId") REFERENCES "CotacaoCompra"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemDocumento" ADD CONSTRAINT "ItemDocumento_orcamentoId_fkey" FOREIGN KEY ("orcamentoId") REFERENCES "Orcamento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemDocumento" ADD CONSTRAINT "ItemDocumento_ordemServicoId_fkey" FOREIGN KEY ("ordemServicoId") REFERENCES "OrdemServico"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemDocumento" ADD CONSTRAINT "ItemDocumento_vendaId_fkey" FOREIGN KEY ("vendaId") REFERENCES "Venda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Disponibilidade" ADD CONSTRAINT "Disponibilidade_funcionarioId_fkey" FOREIGN KEY ("funcionarioId") REFERENCES "Funcionario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bloqueio" ADD CONSTRAINT "Bloqueio_funcionarioId_fkey" FOREIGN KEY ("funcionarioId") REFERENCES "Funcionario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pagamento" ADD CONSTRAINT "Pagamento_lancamentoId_fkey" FOREIGN KEY ("lancamentoId") REFERENCES "Lancamento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mensagem" ADD CONSTRAINT "Mensagem_conversaId_fkey" FOREIGN KEY ("conversaId") REFERENCES "Conversa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

