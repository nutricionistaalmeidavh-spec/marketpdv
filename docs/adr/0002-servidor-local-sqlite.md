# ADR 0002: Servidor local, SQLite e comandos idempotentes

**Status:** aceito

A tela continua em React; regras que gravam dados passam a viver num servidor local (`server/`, `node:http` em `127.0.0.1:4317`) com banco `node:sqlite`. Portado do POSPDV, mas com tabelas relacionais em vez de documentos JSON.

## Como rodar

- `npm run server` sobe a API (dados em `./data`, ou em `MARKETPDV_DATA`). `npm run dev` faz proxy de `/api` para ela.
- `npm test` roda os testes do servidor junto com os da tela. `npm run typecheck` confere `src/` e `server/`.
- Servidor em TypeScript executado direto pelo Node 22 (remoção de tipos). Só sintaxe apagável (`erasableSyntaxOnly`): nada de `enum`, `namespace` ou parâmetros de construtor com modificador.

## Convenções para P1–P4

**Migrations** (`server/migrations/`)
- Arquivo `NNNN_nome.ts` exportando `{ version, name, sql }`, registrado em `server/migrations/index.ts`.
- Faixas por etapa para não colidir em paralelo: P0 `0001–0099`, P1 `0100–0199`, P2 `0200–0299`, P3/P4 `0300–0399`. A aplicação é por número e lacunas são preenchidas depois.
- Só aditivas: `DROP`, `RENAME`, `DELETE FROM` e `UPDATE ... SET` são recusados pelo executor. Migration publicada nunca é editada (o checksum acusa).
- Tabelas `STRICT`. Dinheiro em centavos, quantidade em milésimos, datas em ms epoch, ids `TEXT` (UUID).

**Comandos** (`server/commands/`)
- Toda escrita de negócio é um comando: `POST /api/command { commandId, action, data }`.
- `registerCommand({ action, permission, parse, run, approval?, entity?, auditDetail? })` num módulo importado por `server/commands/index.ts`.
- O executor confere a permissão, pede aprovação quando `approval` devolve uma regra, roda `run` e grava auditoria e idempotência na mesma transação. Reenvio com o mesmo `commandId` devolve o resultado guardado.
- Erros de regra: `check(cond, 'mensagem em pt-BR')` ou `ruleError(...)`.

**Leituras** (`registerRoute` em `server/routes.ts`, num módulo importado por `server/routes/index.ts`): rotas `GET` com `permission`; o `ctx.db` da rota é o banco atual. Não usar rota para escrever.

**Permissões** (`server/permissions.ts`): `admin`, `manager`, `cashier` com padrão por perfil e lista personalizada por usuário. `users`, `settings` e `backup` são exclusivos do administrador. Nova permissão = nova chave em `PERMISSIONS` e no padrão dos perfis.

**Utilitários do banco** (`server/db.ts`): `transaction` (aninha com savepoint), `nextNumber(db, chave)` para numeração persistida, `getSetting`/`setSetting`.

## Segurança

- Só aceita conexões de loopback e `Host` de loopback (contra DNS rebinding). `POST` exige JSON e `Origin` do próprio servidor (ou do Vite em dev).
- Primeiro acesso sem senha padrão: cria o administrador uma única vez; senha de 12 a 128 caracteres, `scrypt`.
- Sessão por cookie `HttpOnly; SameSite=Strict`, 12 h, só o hash do token no banco; troca de senha, perfil ou desativação derruba as sessões.
- Login e aprovação limitados a 10 tentativas por minuto.
- Auditoria imutável por gatilho; campos com senha, token ou código são omitidos.

## Venda, backup e login (P0, parte 2)

- Migration `0002_vendas`: `sales`, `sale_items`, `sale_payments` e `sale_cancellations`, imutáveis por gatilho. Cancelar é inserir em `sale_cancellations`. Número da venda vem de `nextNumber(db, 'sale')` dentro da transação: falha não consome número.
- Comandos `sale.finalize` (desconto sem permissão `discount` pede aprovação) e `sale.cancel` (permissão `cancel`, motivo obrigatório). Formas aceitas em `PAYMENT_METHODS` (`server/commands/sales.ts`); a coluna não tem CHECK, então P1 acrescenta formas sem migration.
- Backup (`server/backup.ts`): cópia `VACUUM INTO` conferida com `quick_check`, manifesto `.json` com SHA-256. Tipos: `manual`, `auto` (um por dia, retenção `backup.retention`, 7–90, padrão 14), `pre-update` (antes de aplicar migrations num banco existente) e `pre-restore`. Restaurar confere checksum e integridade, mostra a prévia, guarda a base atual e derruba as sessões. Rotas `/api/backups*`, só administrador.
- Tela: `src/auth/AuthGate.tsx` (primeiro acesso, login, recuperação, diálogo de aprovação; `useSession()`), `src/api/client.ts` (`command()` com `commandId`). Sem servidor local a tela de caixa abre em modo local, como antes. `npm run e2e:auth` testa o fluxo com o servidor.
- Pendente: importar um backup de pendrive (o Electron vai copiar o arquivo para a pasta `backups/`), tela de administração de usuários e backups, e Playwright no CI.
