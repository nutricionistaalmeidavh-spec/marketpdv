# MarketPDV

Frente de caixa (PDV) para mercado e conveniência. Esta primeira entrega é a **tela de caixa**: catálogo por categoria, leitura de código de barras (EAN), busca, carrinho, desconto, pagamento (dinheiro com troco, cartão e Pix com confirmação manual), suspender/retomar, cancelar e reimpressão do último cupom não fiscal.

![Tela do caixa](docs/screenshots/caixa.png)

## Como rodar

Requer Node 22 (`.nvmrc`).

```bash
npm install
npm run dev          # abre em http://127.0.0.1:5173
npm run desktop      # build + janela Electron
```

Adicione `?demo=1` na URL para abrir com a venda de exemplo da imagem de referência.

| Comando | O que faz |
|---|---|
| `npm test` | testes da lógica de venda (`node:test`) |
| `npm run typecheck` | checagem de tipos |
| `npm run build` | build de produção em `dist/` |
| `npm run screenshot` | após o build, roda um fluxo de venda no Chromium (Playwright) e gera as capturas em `docs/screenshots/` |

## Atalhos do caixa

F1 atalhos · F2 buscar · F3 código de barras · F5 dinheiro · F6 cartão · F7 Pix · F8 suspender · F9 cancelar · F10 finalizar · F11 último cupom · Esc fecha janelas.

## O que é e o que ainda não é

- **Implementado:** tela de caixa completa no front-end, com regras de venda em `src/domain` (valores em centavos) e testes; estado salvo no navegador (`localStorage`).
- **Não é ainda:** sem banco de dados, login, estoque, cadastro de produtos ou emissão fiscal. O catálogo é de demonstração, com nomes e códigos fictícios. O roadmap final, comparado ao POSPDV, está em [docs/ROADMAP.md](docs/ROADMAP.md).

## Estrutura

```
src/domain/      regras puras: carrinho, totais, desconto, troco, busca
src/data/        catálogo de demonstração
src/components/  ilustração de produto, diálogo acessível
src/App.tsx      tela do caixa
electron/        casca desktop (contextIsolation + sandbox + preload com allowlist)
tests/           testes de domínio
e2e/             fluxo Playwright e capturas
```
