# ADR 0003: Gestão (P2): financeiro, relatórios, licença e instalador

**Status:** aceito

## Onde está cada coisa

- Regras puras e testadas em `src/features/financeiro` (contas, recorrência, OFX, cartão, DRE) e `src/features/relatorios` (agregações, curva ABC, tabelas de exportação). Rodam no servidor e na tela; não acessam banco nem rede.
- Servidor: `server/migrations/0200_financeiro.ts`, comandos `finance.*` em `server/commands/financeiro.ts`, leituras em `server/routes/financeiro.ts`, ponte domínio↔SQLite em `server/modules/financeiro/repo.ts`, exportação PDF (pdfkit) e XLSX (exceljs) em `server/modules/relatorios/exportar.ts`, vendas do P0 → formato de relatório em `server/modules/relatorios/vendas.ts`.
- Tela: `src/features/gestao` (abre em `#/gestao/<aba>`, carregada sob demanda). Logado no servidor, usa comandos e rotas; sem servidor (demonstração), aplica as mesmas regras no navegador com `localStorage`.

## Decisões

- **Comando = regra do domínio numa cópia + gravação da diferença.** `applyFinance` carrega o estado financeiro, aplica a regra e grava só o que mudou, dentro da transação do executor. Baixas e linhas de extrato só são inseridas (gatilho impede UPDATE/DELETE nas baixas). Estado inteiro é carregado por comando: suficiente para o volume de um mercado; trocar por consultas pontuais se passar de dezenas de milhares de contas.
- **Datas civis** (vencimento, competência, data do extrato) ficam em TEXT `AAAA-MM-DD`; instantes em ms epoch, como no resto do banco.
- **DRE por competência.** Receita e CMV pela data da venda (dia em America/Sao_Paulo); despesas pela competência da conta; compra de mercadoria não é despesa (vira CMV na venda); investimento fica fora.
- **Troco sai do dinheiro** nos relatórios por forma de pagamento.
- **Exportação no servidor** (`GET /api/relatorios/exportar?formato=pdf|xlsx&de&ate&secoes`). Células de texto que começam com `= + - @` recebem apóstrofo (injeção de fórmula).
- **Licença** (`/api/licenca`, `/api/licenca/ativar`, públicas como no POSPDV): exigida só quando `MARKETPDV_LICENSE=required` e `MARKETPDV_LICENSE_KEY` (JWK) estão no ambiente, o que o Electron faz no app instalado. Avaliação local de 15 dias; relógio voltando mais de um dia encerra a avaliação.
- **App instalado:** o Electron sobe `server/main.ts` com o `node.exe` empacotado, dados em `%APPDATA%/MarketPDV/dados`, e a janela abre `http://127.0.0.1:4317` (o servidor serve `dist/` quando `MARKETPDV_STATIC` está definido). Atualização só com clique do usuário, só release estável do repositório oficial, checksum SHA-256 conferido.
