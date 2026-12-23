# Manual do MarketPDV

## Instalação e primeiro acesso
1. Use o instalador oficial Windows x64 e confira SHA256SUMS.txt. O instalador inclui o runtime; não precisa instalar Node nem contratar serviço externo.
2. Crie o administrador no primeiro acesso (senha de pelo menos 12 caracteres). Não compartilhe a conta administrativa com caixas.
3. Cadastre produtos e respectivos preços, EANs, custos e unidades em Gestão > Produtos. Produtos por kg podem ser pesados manualmente ou por balança serial compatível.
4. Cadastre clientes, configure a chave Pix estática se usar QR e configure impressora em Gestão > Configurações. Sem Pix dinâmico e Point, o recebimento continua manualmente na maquininha/banco.
5. Abra o turno, informe o fundo de troco e use o caixa. Cupom não fiscal.

## Operação
- F2 busca; F3 leitor; F5 dinheiro; F6 cartão; F7 Pix; F8 suspender; F9 cancelar; F10 pagamento; F11 último cupom; F12 turno.
- Favoritos: estrela no produto, até 12 por operador. Desfazer última adição no carrinho. Produto por kg exige pesagem; etiqueta com peso segue automaticamente.
- Confira o total e o recebimento antes de finalizar. Se a resposta sumir, reabra e confira venda pendente. Não cobre novamente nem descarte tentativa paga.
- Em Gestão > Vendas / estorno consulte pelo número. Devolva quantidade/mercadoria íntegra; confirme o estorno externo. Troca com crédito direto em dinheiro grava a devolução e nova venda juntas. Fiado em aberto reduz saldo; dívida já recebida requer conciliação.
- Sangria/suprimento e fechamento: use o menu de caixa e conte o dinheiro físico.

## Edição Loja e Serviços
- Em Gestão > Configurações > Loja, escolha a edição **Loja e Serviços** e informe o nome que sai no cupom. Dá para voltar para Mercado quando quiser: os dados não mudam.
- Mão de obra: cadastre como produto e marque **É serviço (sem estoque)**.
- **Pessoas:** em Gestão > Pessoas, crie o acesso de cada um como Caixa, Estoquista, Gerente ou Administrador. O Estoquista só vê a separação de peças, sem preços.
- **Regra de pagamento:** em Gestão > Configurações > Autorização de serviços, escolha se a OS pode ser autorizada sem pagamento, com entrada ou só com tudo pago. O gerente libera exceções, que ficam na auditoria.
- **Caminho da OS**, em **Ordens de serviço** no topo do caixa:
  1. **Orçamento:** cliente, serviço, peças, técnico e data. Para conserto na loja, escolha **Na bancada**. Dá para enviar por WhatsApp e receber sinal.
  2. **Autorizar:** registra quem autorizou. As peças ficam reservadas e o preço combinado não muda mais.
  3. **Separação de peças** (Gestão): o estoquista bipa os itens e entrega ao técnico. É na entrega que a peça sai do estoque, mesmo sem pagamento. Loja sem estoquista usa **Entregar peças** na própria OS.
  4. **Concluir** e **Cobrar no caixa:** o sinal é descontado. A cobrança não baixa o estoque de novo.
- Sobrou peça: em **Com o técnico**, toque em **Receber de volta**. Ela sai da OS e do valor.
- Aumentou o valor: o sistema pede nova autorização. OS cancelada com peça na rua aparece em **Devoluções**.
- O balcão só vende peça reservada com liberação de quem cuida do estoque.
- Cancelar a venda de uma OS reabre a cobrança. As peças continuam com o cliente até você receber de volta.
- **Celular do dono:** em Gestão > Configurações > App do dono, informe o endereço e o código gerados no app. A venda aparece no celular em até 1 minuto. Sem internet, a loja continua e o envio segue depois. O dono também pode agendar uma OS pelo celular: a mudança entra em até 1 minuto e fica na auditoria como **App do dono**. Se a loja já tiver mudado a mesma OS, vale o que está na loja e o dono é avisado.

## Gestão
- Produtos: CSV, EAN, categorias, variantes como produtos filhos, preço e custo; impressão de etiquetas.
- Estoque: entrada, ajuste, perda, lotes e validade. Compras: fornecedores, pedido e recebimento. Financeiro: contas, recorrências, conciliação OFX e DRE gerencial.
- Rede: ative somente em rede privada, reinicie e pareie cada terminal com QR/PIN. Use contas distintas. Revogue aparelho perdido. Certificado local precisa ser confiável no aparelho.
- Integrações opcionais: PSP Pix, Mercado Pago Point e IA. Podem exigir credenciais/taxas externas; nenhuma é necessária para o núcleo. Valide com a adquirente e equipamento antes de usar.

## Backup e atualização
- Gestão > Backup e restauração cria/verifica backups. Copie .sqlite e .json juntos para outra mídia protegida; contém dados pessoais e credenciais.
- Feche todos os turnos, resolva cobranças/impressões e desative LAN (reinicie) antes de restaurar. Confira prévia e digite RESTAURAR. O sistema preserva a base anterior e encerra sessões. Não restaure backup antigo sem reconciliar pagamentos externos posteriores.
- Ao abrir, o sistema verifica nova release estável e pede autorização antes de baixar. Se houver operações pendentes, adia. Instale por cima sem excluir a pasta de dados. Atualizações de schema geram backup prévio.
- Dados: %APPDATA%/MarketPDV/dados. Nunca apague a pasta para reinstalar. Faça backup externo antes de manutenção.

## Suporte e limites
Veja [homologação](HOMOLOGACAO-P5-P11.md). Não emite NF-e/NFC-e/SAT. Não há certificação metrológica ou homologação universal de TEF. Equipamentos e provedores precisam de ensaio real. Nunca envie senhas, tokens ou chave privada por mensagens de suporte.
