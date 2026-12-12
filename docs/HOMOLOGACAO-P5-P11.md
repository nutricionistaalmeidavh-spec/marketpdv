# Homologação P5–P11

## Núcleo local
Node 22, SQLite, Electron e navegador Chromium. Sem conta externa, assinatura, API paga, download de componente no uso comercial ou IA obrigatória. A demonstração precisa de `?demo=1`; operação real exige o servidor local.

## Validação de equipamentos (requer bancada)
- Instalar em Windows e verificar preservação do banco em atualização e restauração.
- Impressora térmica 58/80 mm: testar fila RAW Windows/USB e TCP local, corte, papel ausente, desligamento durante envio, conferência e reenvio. Gaveta: testar somente após venda em dinheiro; reenvio nunca abre a gaveta.
- Balança serial: configurar protocolo, velocidade, divisor, modo ENQ quando aplicável; selecionar porta explicitamente, conferir dois quadros estáveis, tara no equipamento, peso com sinal negativo/sobrecarga; conferir peso manual e etiqueta EAN da balança. Web Serial exige Chromium/Electron compatível. Não há certificação metrológica.
- Etiqueta de prateleira: imprimir via diálogo do sistema em papel adequado, conferir escala, leitura EAN-8/13 ou UPC-A e preço/unidade. GTIN-14 aparece como texto se não existir código compatível.
- Dois caixas e celular: ativar LAN com certificado, reiniciar servidor, parear com QR/PIN, instalar/confiar no certificado na rede privada, conferir turnos independentes, vendas concorrentes, revogação, inventário e retomada de contagens.
- O cupom é não fiscal; NF-e/NFC-e/SAT não fazem parte do escopo.

## Pagamentos externos — opcionais
- Pix estático: chave própria, conferência manual no banco. Não exige PSP integrado.
- Pix dinâmico: configurar endpoint HTTPS, OAuth, certificado mTLS e chave privada fornecidos pelo PSP. O checkout persiste a cobrança e vincula somente valor confirmado pelo PSP. Testar em ambiente de homologação antes de uso real. Não trocar credenciais com cobranças em andamento. Em resposta incerta, consultar/repetir a mesma chave, jamais gerar outra sem conciliar.
- Mercado Pago Point: configuração desativada por padrão. Requer terminal em modo PDV e Access Token da própria loja. Orders API: https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/overview . Testar aprovação, rejeição, cancelamento, expiração, resposta perdida, valor divergente e parcelamento. Status action_required exige conferência manual no terminal/extrato, sem liberar automaticamente venda. Não coletamos dados sensíveis do cartão; credenciais ficam no banco local, que deve ser protegido junto dos backups. Taxas da adquirente e equipamento são responsabilidade da loja.
- Sem Point, use maquininha independente e confirme o pagamento. Simulador existente não é integrado como aprovação real.
- Estorno externo de Pix/cartão é realizado no banco ou adquirente, e conferido explicitamente antes de registrar devolução/cancelamento. Troca atômica com crédito direto é suportada em dinheiro; outras formas seguem devolução e nova venda separadas. Fiado em aberto pode ser reduzido; fiado já recebido acima do saldo exige regularização financeira. Relatórios gerenciais alocam as devoluções na venda de origem.
- Nenhum pagamento real ou dispositivo físico foi usado na validação automatizada.

## QA
`npm run typecheck`, `npm test`, `npm run build`; CI instala Chromium/Playwright exclusivamente para teste e executa `node e2e/operacao-final.mjs`. A suíte usa banco temporário, sem credenciais reais.
