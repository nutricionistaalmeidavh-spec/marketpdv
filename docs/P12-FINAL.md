# P12 complementar

- P12.1: cache local limitado (15 s, 32 entradas, catálogo e regras de promoção apenas); requisições concorrentes compartilhadas; invalidação por tópico e sessão; fallback 30 s se WS indisponível e conferência integral a cada 120 s em conexão saudável. Pagamentos, saldo de caixa, autenticação e comandos nunca usam cache.
- P12.2: PR #10, catálogo, leitor, relógio, sessão e linhas do carrinho isolados.
- P12.3: UPSERT sem escrita se valores iguais, gravação de EAN apenas para novos códigos, referências estáveis em operações sem alteração, compartilhamento estrutural por SKU no catálogo, persistência do carrinho/favoritos somente quando conteúdo muda. Auditoria e idempotência continuam obrigatórias.
- P12.4: venda busca somente seus SKUs e turno aberto; resumo de caixa agregado via SQL, estoque em mapas lineares, consultas de relatórios agrupadas e DRE sem materializar extratos/regras bancárias, lotes de até 500 parâmetros.
- P12.5: dependências e cancelamento lógico de efeitos; respostas antigas de telas administrativas não sobrescrevem dados atuais.
- P12.6: teste Chromium usa hook DevTools React para contar commits do caixa (não instrumenta produção); baseline PR #10: 4 renders de digitação, meta 0; relógio meta 0. Valida também alteração isolada de uma linha sem render de outra nem do catálogo.
- P12.7: teste usa 10.000 produtos e 100.000 vendas históricas sintéticas completas com itens/pagamentos/caixa/estoque em SQLite em memória; executa 100 novas vendas pelos comandos reais com reenvio idempotente e confere relatório, saldo e integridade. Não é benchmark de disco, produção, hardware ou simultaneidade real.

Sem serviço obrigatório pago. Os tempos são coletados no log do CI, não SLA.
