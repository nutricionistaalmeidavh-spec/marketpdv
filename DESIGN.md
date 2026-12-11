# Design

Tokens canônicos em `src/styles.css` (`:root`).

- Fundo claro (`--bg #f3f5f8`), superfícies brancas, borda `--line #e4e8ee`, raio 10px.
- Acento do produto: verde (`--green-600 #1a9145`), usado em ação principal, preço e total. Vermelho só para remover/cancelar.
- Tipografia: Inter/system, sem CDN.
- Tela de caixa densa e limpa: três colunas (categorias, produtos, venda), cada uma rola por dentro; abaixo de 1180px as categorias viram faixa horizontal; abaixo de 860px as colunas empilham.
- Foco sempre volta ao campo de código de barras depois de cada ação. Diálogos com foco preso e Esc.
