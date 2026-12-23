# MarketPDV: roadmap

PDV local-first para mercado e conveniência. Base de comparação: POSPDV (mesma stack: Node 22, `node:sqlite`, Electron). Onde a coluna "Origem" cita um módulo do POSPDV, a regra é portar a lógica e os testes, adaptando ao front-end React deste repo, e não reescrever do zero.

Convenções:
- `[x]` só com código e teste no CI. Homologação em máquina e periférico reais é item separado (`[H]`).
- Dinheiro em centavos; quantidade em milésimos (kg, L, un); movimentos imutáveis; um ledger por saldo (estoque, caixa).
- Cada etapa fecha com testes antes de começar a próxima.

**Fiscal:** entrou depois, com o ACBr compilado das fontes abertas (seção Nota fiscal, no fim). SAT ficou de fora.

**Não entra (é de restaurante):** mesas, comandas, cozinha (KDS), app do garçom, delivery, fichas técnicas e cardápio por QR.

---

## P0: Fundação

| | Item | Origem no POSPDV |
|---|---|---|
| [x] | Tela de caixa: categorias, EAN, busca, carrinho, desconto, pagamento com troco, suspender, cancelar, último cupom, atalhos F1–F11 | (novo) |
| [x] | Regras de venda em centavos com testes; fluxo Playwright com capturas | (novo) |
| [x] | Casca Electron endurecida (contextIsolation, sandbox, preload com allowlist) | `desktop/main.cjs` |
| [x] | Servidor local (`node:http`) em 127.0.0.1 com API de comandos idempotentes (`commandId`) | `server/index.js`, `server/service.js` |
| [x] | SQLite com migrations aditivas, índices e checagem de integridade; venda gravada como transação imutável; numeração persistida | `server/store.js`, `server/sqlite-integrity.js` |
| [x] | Primeiro acesso seguro (sem senha padrão, só localhost, senha 12+), login individual, sessão com expiração | `server/auth.js` |
| [x] | Perfis e permissões por ação validadas no servidor (administrador, gerente, caixa) | `src/permissions.js` |
| [x] | Auditoria de comandos por usuário, com busca e paginação | `server/auth.js`, `server/index.js` |
| [x] | Chave de recuperação local de uso único | `server/auth.js`, `server/commercial.js` |
| [x] | Backup manual e automático com checksum, antes de cada atualização; restauração com prévia e cópia da base anterior | `server/backup.js`, `server/auto-backup.js` |
| [ ] | CI: typecheck, testes e build já rodam; falta rodar `npm run screenshot` e `npm run e2e:auth` (Playwright) no CI | `.github/workflows` |

## P1: Operação do mercado

**Caixa e turno**
| | Item | Origem |
|---|---|---|
| [x] | Abertura e fechamento de turno por operador; suprimento, sangria, contagem por cédula, fechamento cego com diferença | `server/finance.js`, `server/cash-context.js` |
| [x] | Pagamento misto (dinheiro + cartão + Pix na mesma venda) | `src/checkout-model.js` |
| [x] | Pix estático com QR Code e copia e cola, confirmação manual | `src/pix.js`, `src/pix-dialog.js` |
| [x] | Cartão crédito/débito, parcelado 2–12x, taxa fixa ou percentual | `server/card-forecast.js` |
| [x] | Fiado para cliente cadastrado, com vencimento e conta a receber | `src/checkout-model.js` |
| [ ] | Cancelamento com motivo; devolução e troca de venda concluída _(parcial: regras e estorno no turno prontos; tela de devolução pendente)_ | `server/sales-returns.js`, `src/returns-model.js` |
| [ ] | Caixa rápido: favoritos por operador, desfazer último item, cadastro rápido autorizado _(parcial: regras prontas; tela pendente)_ | `src/cashier-quick.js` |
| [x] | Vários caixas na mesma loja (terminais na LAN com conta própria) | `test/multi-cash*.test.js` |

**Produtos e estoque**
| | Item | Origem |
|---|---|---|
| [x] | Cadastro de produtos: código interno e EAN (vários por produto), categoria, preço, custo, unidade (un/kg), ativo | `src/catalogo.js` |
| [ ] | Variantes (tamanho, sabor) com SKU e estoque próprios _(parcial: variante como produto filho com SKU/estoque próprio; tela pendente)_ | `server/domain.js` |
| [ ] | Importação em massa CSV/XLSX com prévia e erro por linha; exportação _(parcial: CSV pronto; XLSX: salvar como CSV)_ | `server/spreadsheets.js` |
| [x] | Estoque por movimentos: entrada com custo médio, saída, ajuste, perda; baixa fora da transação da venda | `server/stock-logistics.js` |
| [x] | Lotes com validade e venda por FEFO; alerta de vencimento e estoque mínimo | `src/lotes.js` |
| [x] | Compras e fornecedores: pedido, recebimento parcial, devolução, conta a pagar | `server/purchases.js` |
| [x] | Promoções: preço por quantidade, kits, dias e horários | `src/promotions.js` |

**Periféricos**
| | Item | Origem |
|---|---|---|
| [ ] | Leitor de código de barras (HID) e câmera _(parcial: HID já funciona; câmera pendente (P3))_ | `src/barcode.js` |
| [ ] | Impressão do cupom não fiscal: ESC/POS por TCP, USB (spooler RAW) e serial, 58/80 mm; fila com reenvio conferido _(parcial: layout 58/80 mm, transportes e fila testados; ligar à venda e tela de impressoras pendente)_ | `server/peripherals`, `server/hardware.js` |
| [ ] | Gaveta de dinheiro (pulso ESC/POS) _(parcial: pulso ESC/POS pronto; botão e disparo na venda em dinheiro pendentes)_ | `server/peripherals` |
| [ ] | Balança (Toledo, Filizola, genérica) com duas leituras estáveis _(parcial: leitura dos quadros e duas leituras estáveis prontas; captura pela porta serial pendente)_ | `server/peripherals` |
| [ ] | Etiqueta de balança EAN-13 com peso ou preço embutido; etiquetas de gôndola _(parcial: etiqueta de balança pronta; gôndola pendente)_ | `src/labels.js` |
| [H] | Homologar cada impressora, gaveta, balança e leitor em equipamento real | |

**Clientes**
| | Item | Origem |
|---|---|---|
| [ ] | Cadastro de clientes com CPF opcional, telefone e endereços; histórico de compras _(parcial: cadastro, limite de fiado e saldo; histórico/tela pendentes)_ | `server/customers.js` |
| [ ] | Cupom por texto ou WhatsApp (envio manual, sem API) _(parcial: link WhatsApp pronto; botão no cupom pendente)_ | `src/comandas.js` |

## P2: Gestão e comercial

| | Item | Origem |
|---|---|---|
| [x] | Contas a pagar e receber, parcelas, recorrências, liquidação parcial, juros/multa | `server/finance-advanced.js`, `server/recurrence.js` |
| [x] | Kanban financeiro, previsão de recebimentos de cartão | `src/finance-board.js`, `server/card-forecast.js` |
| [x] | Importação de extrato OFX (1.x e 2.x, idempotente por FITID) e conciliação com as contas | `src/ofx.js` |
| [x] | DRE gerencial com CMV (competência; compras de mercadoria e investimentos fora da despesa) | `server/reports.js` |
| [x] | Dashboard e relatórios em PDF e XLSX: vendas por período, produto, categoria, operador, forma de pagamento, curva ABC, margem | `server/reports.js`, `src/analytics-model.js` |
| [x] | Licenciamento pela Central ArtiSys (e-mail + código, avaliação de 15 dias, validação offline P-256, falha de rede não bloqueia) | `server/commercial.js` |
| [x] | Bloquear venda quando a licença estiver expirada ou revogada, antes de cobrar no Pix ou na maquininha; pagamento já aprovado ainda vira venda | `server/modules/pagamentos/liberado.ts` |
| [x] | Instalador Windows NSIS (config), dados em `%APPDATA%/MarketPDV/dados`, servidor local embutido, aviso de atualização com autorização e checksum | `electron-builder.yml`, `desktop/update.cjs` |
| [H] | Gerar o instalador com `build-runtime/node.exe` e a chave da Central; instalar, atualizar por cima e reinstalar preservando dados | |
| [x] | Onboarding de primeiro acesso, dispensável e calculado pelo estado real; estados vazios que orientam | `src/onboarding.js` |
| [ ] | Telemetria opt-in: filtro de campos pronto (`server/modules/telemetria`); falta a opção nas configurações e o envio | |
| [ ] | Custo e categoria por produto vêm do cadastro do P1 (`products.cost`, `products.category`); até lá a margem mostra "sem custo" | |

## P3: Celular, tablet e rede

| | Item | Origem |
|---|---|---|
| [x] | PWA na LAN com HTTPS/WSS e certificado local; administração só em 127.0.0.1 | `server/lan.js` |
| [x] | Pareamento de dispositivo por QR + PIN, credencial individual revogável | `server/pairing.js`, `server/devices.js` |
| [x] | Consulta de preço e estoque pelo celular; inventário e conferência de recebimento com a câmera (dados de produto/estoque entram pelos encaixes de `server/modules/ports.ts` quando o P1 chegar) | (novo) |
| [x] | Atualização em tempo real entre caixas (WebSocket com reconexão) | `server/realtime.js` |
| [H] | Testar pareamento, câmera e reconexão em celulares Android e iPhone reais na rede da loja | |

## P4: Diferenciais

| | Item | Origem |
|---|---|---|
| [x] | Sugestão de compra pelo giro e estoque mínimo | (novo) |
| [x] | Comissão por vendedor (lançamento na venda e estorno na devolução a ligar no P1) | `server/commissions.js` |
| [x] | Integrações opcionais: Pix com QR dinâmico (API Pix do BC, com volta ao estático), TEF por adaptador + simulador | (novo) |
| [H] | Homologar Pix dinâmico com um PSP real e um adaptador TEF real (SiTef, PayGo ou Stone) | |
| [x] | Assistente IA opcional, em nuvem e substituível (só resumo agregado, sem dados de cliente) | (novo) |

---

## Integração pendente entre as frentes

As quatro frentes (P0, P1, P2, P3+P4) foram feitas em paralelo e mescladas na main em 11/12/2026, com todos os testes passando. Os módulos existem e funcionam isolados; estes pontos ainda não estão ligados entre si:

- [ ] **Encaixes do P3/P4 no P1** (`server/modules/ports.ts`): chamar `registerPorts({ products, stock, applyAdjustments, purchaseOrder, purchaseInputs, storeSummary })` uma vez no carregamento dos comandos (ex.: novo `server/modules/integracao.ts` importado em `server/commands/index.ts`). Fontes: `products` e `stock` em `server/modules/p1/repo.ts` (`loadCatalog`, `loadStock` + `balance` de `src/features/stock/ledger.ts`); `applyAdjustments` com `adjustTo`/`saveStock`; `purchaseOrder` de `loadPurchases` (linhas `qty - received`); `purchaseInputs` a partir de `sale_items` agrupado por dia; `storeSummary` a partir de `loadSales` de `server/modules/relatorios/vendas.ts`. Sem isso, consulta pelo celular, inventário, sugestão de compra e assistente IA respondem 503.
- [ ] **Comissão na venda**: `sale.finalize` (`server/commands/sales.ts`) não recebe vendedor. Aceitar `sellerId` opcional e chamar `lancarComissaoVenda` (`server/commands/diferenciais.ts`) na mesma transação; na devolução, chamar `estornarComissao`.
- [ ] **Fiado e contas a receber duplicados**: o P1 grava fiado em `receivables` e o P2 tem `fin_accounts` (categoria `fiado`). Escolher uma fonte: recomendado o fiado do P1 criar a conta no P2 (`requestId` = `fiado:<saleId>`) e o `receivable.settle` lançar a baixa no P2 (`settlementId` = id do comando). Cuidado para o DRE não contar a venda e a baixa como receita duas vezes.
- [ ] **Contas a pagar duplicadas**: compras do P1 geram `payables`; o P2 tem `fin_accounts` (categoria `mercadoria`). Mesma solução: recebimento de compra cria a conta no P2 e o pagamento acontece só no Financeiro.
- [ ] **Painéis não montados na tela**: `src/features/rede/index.ts` (pareamento, inventário, consulta) e `src/features/diferenciais/index.ts` (comissões, sugestão de compra, Pix dinâmico/TEF, IA) existem mas não aparecem no menu de `src/App.tsx` / `#/gestao`.
- [ ] **Telas do P1 pendentes**: devolução, caixa rápido, variantes, clientes (histórico), impressoras e balança (as regras estão prontas; ver itens marcados "parcial" acima).
- [ ] **Cupom impresso na venda**: ligar a fila de impressão (`server/modules/peripherals`) ao `sale.finalize` e a gaveta ao pagamento em dinheiro.

## Antes de vender

- [x] Instalação limpa e por cima de versão anterior, preservando dados (CI: `windows.yml`)
- [H] Repetir em um PC de loja, com antivírus e impressora
- [H] Ativação, recuperação de senha e reinstalação com licença real
- [H] Periféricos físicos homologados (lista de modelos testados no manual)
- [x] Manual do cliente ([Loja e Serviços](MANUAL-LOJA-E-SERVICOS.md)) e demonstração
- [ ] Página do produto

## Edição Loja e Serviços

| | Item |
|---|---|
| [x] | Edição por loja (Mercado ou Loja e Serviços): nome no cupom, cores e módulos, sem alterar instalações existentes |
| [x] | Serviço sem estoque: fora de saldo, compra, inventário e sugestão |
| [x] | OS completa: orçamento, autorização com regra de pagamento, sinal, bancada, conclusão e cobrança única com o preço combinado |
| [x] | Reserva ao autorizar e baixa na retirada; entrega parcial, sobra, devolução e cancelamento |
| [x] | Aba do estoquista sem preços, com leitor de código; cadastro de pessoas com acesso por função |
| [x] | App do dono: ligação por código, fila que segue sem internet, vendas, caixa, contas, resultado e estoque |
| [x] | Pedidos do dono: a loja busca, confere, aplica uma vez e responde. Primeiro uso: agendar OS |
| [H] | Conferir a separação em celular e leitor reais, pela rede da loja |
| [x] | OS autorizada vai para o celular do técnico sem valores; execução, fotos, assinatura e peças voltam, inclusive feitas sem internet |
| [x] | Conferência na loja: sobra, peça extra e dinheiro recebido na rua só valem depois de confirmados |
| [x] | Agenda por técnico, pedido de OS feito pelo técnico |
| [x] | Número de série, garantia por peça e serviço, atendimento em garantia |
| [x] | Contrato mensal: cobrança e visita automáticas |
| [H] | Instalação completa com celular real, em campo |
| [x] | Desconto na OS, com aprovação no local ou pelo celular do dono (operação exata, uma vez, 30 minutos) |
| [x] | Dono vê, desconta e autoriza orçamento pelo celular, com o lucro estimado |
| [x] | Lucro por OS com custo real das peças; garantia e contrato com linha própria na DRE |
| [x] | Comissão por técnico, sobre serviços e peças, com estorno |
| [x] | Modelos por ramo: câmeras, informática, elétrica, ar-condicionado e energia solar |
| [x] | Demonstração com loja fictícia, em banco separado, com atalho próprio |
| [x] | Instalador testado no CI: Windows limpo, por cima da versão publicada e aplicativo aberto |

## Nota fiscal

| | Item |
|---|---|
| [x] | Módulo próprio: ACBrLib NFe e NFSe das fontes abertas (LGPL) e uma ponte sem janela, em processo separado (`fiscal/`) |
| [x] | NFC-e, NF-e e NFS-e nacional; venda mista gera duas notas; perfis de imposto conferidos pela contabilidade |
| [x] | Fila que consulta antes de reenviar, contingência da NFC-e, cancelamento, inutilização, XML no backup, pacote mensal |
| [x] | IBS e CBS do regime regular (CST 000) |
| [x] | Teste por padrão; emissão real exige uma nota autorizada de cada tipo e o nome de quem conferiu |
| [H] | Autorizar no ambiente de teste do governo com certificado real |
| [H] | Conferência da contabilidade e emissão real |
| [ ] | Nota de devolução, venda interestadual, ICMS-ST a recolher, carta de correção |
| [ ] | IBS e CBS do Simples Nacional (gTribSN), antes da obrigação em 2027 |
