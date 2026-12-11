# Roadmap

`[x]` só com código e teste. Homologação em hardware real é item separado.

## P0 – Fundação
- [x] Tela de caixa (layout da imagem de referência), regras de venda em centavos, testes de domínio
- [x] Casca Electron endurecida (contextIsolation, sandbox, preload com allowlist)
- [ ] SQLite (`node:sqlite`) com migrations; venda como transação imutável; numeração de venda persistida
- [ ] Primeiro acesso seguro, login e perfis (RBAC no backend), auditoria
- [ ] Abertura e fechamento de caixa (suprimento, sangria, conferência)
- [ ] Backup e restauração local
- [ ] Instalador (electron-builder NSIS) e atualização automática com autorização

## P1 – Operação
- [ ] Cadastro de produtos e importação CSV/XLSX com prévia
- [ ] Estoque por movimentos (ledger), baixa fora da venda
- [ ] Impressão térmica 58/80 mm do cupom não fiscal; leitor de código e balança
- [ ] Relatórios e dashboard com dados reais
- [ ] PWA na LAN com pareamento QR + PIN

## P2 – Comercial
- [ ] Licenciamento, trial, telemetria opt-in

## P3 – Diferenciais
- [ ] Integrações (Pix com QR dinâmico, TEF), assistente IA opcional
