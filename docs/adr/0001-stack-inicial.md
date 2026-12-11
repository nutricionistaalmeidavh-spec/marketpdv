# ADR 0001: Stack inicial

**Status:** aceito

O repositório começou vazio. Adotamos o padrão desktop local-first: React + TypeScript + Vite no renderer e Electron como casca. Nesta etapa a tela roda também no navegador (`npm run dev`), o que facilita testes e capturas com Playwright.

- Dinheiro sempre em centavos inteiros (`src/domain/money.ts`).
- Regras de venda são funções puras, testadas com `node:test` (Node 22 executa TypeScript direto). Vitest foi descartado por enquanto porque a instalação falhava com o npm 10 no ambiente de build.
- Ícones: `lucide-react` (ISC). Sem fotos de marcas reais; cada produto usa ilustração neutra por categoria.
- Persistência provisória em `localStorage`. A próxima etapa troca por SQLite (`node:sqlite`) no processo principal, com venda gravada como transação imutável.
