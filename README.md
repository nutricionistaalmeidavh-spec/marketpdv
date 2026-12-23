# MarketPDV

Frente de caixa (PDV) para mercado e conveniência. PDV local com catálogo real, estoque, vendas, financeiro, clientes, compras, promoções, inventário móvel e cupom não fiscal. Integrações externas de pagamento e IA são opcionais.

![Tela do caixa](docs/screenshots/caixa.png)

## Como rodar

Requer Node 22 (`.nvmrc`).

```bash
npm install
npm run server       # terminal 1: servidor e SQLite local
npm run dev          # terminal 2: http://127.0.0.1:5173
npm run desktop:server # build + janela Electron com servidor local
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

- **Operação real:** banco SQLite, login, permissões, catálogo, estoque, compras, financeiro, vendas e devoluções. Modo de demonstração isolado.
- **Limites:** a nota fiscal (NFC-e, NF-e, NFS-e) depende do módulo `fiscal/`, de certificado A1 e da conferência da contabilidade; não há SAT. Periféricos e provedores externos requerem homologação física/credenciais. Consulte [homologação P5–P11](docs/HOMOLOGACAO-P5-P11.md) e [roadmap](docs/ROADMAP.md).

## Estrutura

```
src/domain/      regras puras: carrinho, totais, desconto, troco, busca
src/data/        catálogo de demonstração
src/components/  ilustração de produto, diálogo acessível
src/App.tsx      tela do caixa
fiscal/          módulo de nota fiscal: fontes do ACBr, ponte e prova
electron/        casca desktop (contextIsolation + sandbox + preload com allowlist)
tests/           testes de domínio
e2e/             fluxo Playwright e capturas
```

## Manual e instalador

- [Manual do cliente](docs/MANUAL.md)
- [Loja e Serviços, passo a passo](docs/MANUAL-LOJA-E-SERVICOS.md)
- Demonstração: `npm run build && npm run demo` abre uma loja fictícia em http://127.0.0.1:4319
- [P12–P15: alterações e validação](docs/P12-P15.md)
- `npm run dist:win` no Windows/Node 22 x64: gera NSIS em release/. Chave pública comercial é opcional; não há dependência paga no núcleo.
- CI Windows gera instalador e checksum. Não publicar release sem validar a versão e decidir o canal de distribuição.
