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
Passo a passo por pessoa, aprovação pelo celular, lucro e comissão: [Loja e Serviços](MANUAL-LOJA-E-SERVICOS.md).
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

- **Técnico no celular:** com o app do dono ligado, a OS autorizada chega ao técnico em até 1 minuto, sem custo nem valor das peças. Use em Técnico o mesmo nome do acesso dele no app. O que ele faz (chegada, fotos, assinatura, peças usadas) volta sozinho, mesmo que ele tenha trabalhado sem internet.
- **Conferir atendimento:** quando o técnico conclui, a OS pede conferência. Conte as peças que voltaram, diga o que é cada peça usada além da OS e só então conclua. É aqui que estoque e valor mudam.
- **Pagamento na rua:** ligue em Configurações > Autorização de serviços. O valor aparece na OS e só entra no seu caixa quando você toca em **Recebi o valor**.
- **Agenda:** semana por técnico, com aviso de horários que se chocam.
- **Garantia:** informe os dias no cadastro do produto ou serviço. O prazo conta da conclusão. Em **Garantias**, busque pelo cliente ou número de série e abra um atendimento sem cobrança.
- **Contratos** (Gestão): cobrança mensal em Contas a receber, 30 dias antes, e visita na agenda, 14 dias antes.
- As fotos das OS ficam na pasta `fotos-os`, ao lado do banco. O backup do sistema não leva essa pasta: copie junto.

## Nota fiscal
Funciona com NFC-e e NF-e (produto) e NFS-e pelo padrão nacional (serviço). Tudo começa em **modo de teste**, sem valor fiscal.
1. **Gestão > Notas fiscais > Configuração:** envie o certificado A1, preencha os dados da empresa e escolha os tipos de nota. Se a loja já emitia em outro sistema, informe o próximo número ou use outra série.
2. **Impostos dos produtos:** crie os perfis com os códigos passados pela contabilidade e aplique aos produtos, com o NCM. Sem isso a nota não sai.
3. **Emitir:** ao finalizar a venda, o caixa oferece a nota. Produto e serviço na mesma venda viram duas notas. Para uma venda antiga, use Vendas / estorno.
4. **Conferir com a contabilidade** pelo menos uma nota de teste de cada tipo e só então **Ligar emissão real**.
- **Aguardando resposta:** o governo não respondeu. O sistema pergunta sozinho e nunca emite de novo por conta própria.
- **Recusada:** abra a nota, veja o motivo, ajuste o cadastro e toque em **Corrigir e enviar**. O número é o mesmo. Se desistir da nota, use **Desistir deste número**.
- **Emitida sem internet** (NFC-e, se ligada): entregue ao cliente normalmente. O envio acontece quando a internet voltar; não desligue o PC por dias.
- **Cancelar:** dentro do prazo do governo. Venda com nota só pode ser cancelada depois da nota.
- **Todo mês:** Baixar XML do mês e mandar à contabilidade. Os XML entram no backup; o certificado não.
- **Ainda não faz:** nota de devolução, venda para outro estado, ICMS-ST a recolher, carta de correção e os campos próprios do Simples na reforma tributária (previstos para 2027).

## Gestão
- Produtos: CSV, EAN, categorias, variantes como produtos filhos, preço e custo; impressão de etiquetas.
- Estoque: entrada, ajuste, perda, lotes e validade. Compras: fornecedores, pedido e recebimento. Financeiro: contas, recorrências, conciliação OFX e DRE gerencial.
- Rede: ative somente em rede privada, reinicie e pareie cada terminal com QR/PIN. Use contas distintas. Revogue aparelho perdido. Certificado local precisa ser confiável no aparelho.
- Integrações opcionais: PSP Pix, Mercado Pago Point e IA. Podem exigir credenciais/taxas externas; nenhuma é necessária para o núcleo. Valide com a adquirente e equipamento antes de usar.

## Demonstração e licença
- **MarketPDV Demonstração**, no Menu Iniciar, abre uma loja fictícia em banco separado. Os dados voltam ao começo a cada abertura.
- Avaliação de 15 dias. Licença vencida bloqueia vender e receber, antes de cobrar o cliente. O resto continua: consultas, fechamento, devolução e backup.

## Backup e atualização
- Gestão > Backup e restauração cria/verifica backups. Copie .sqlite e .json juntos para outra mídia protegida; contém dados pessoais e credenciais.
- Feche todos os turnos, resolva cobranças/impressões e desative LAN (reinicie) antes de restaurar. Confira prévia e digite RESTAURAR. O sistema preserva a base anterior e encerra sessões. Não restaure backup antigo sem reconciliar pagamentos externos posteriores.
- Ao abrir, o sistema verifica nova release estável e pede autorização antes de baixar. Se houver operações pendentes, adia. Instale por cima sem excluir a pasta de dados. Atualizações de schema geram backup prévio.
- Dados: %APPDATA%/MarketPDV/dados. Nunca apague a pasta para reinstalar. Faça backup externo antes de manutenção.

## Suporte e limites
Veja [homologação](HOMOLOGACAO-P5-P11.md). A nota fiscal só vale depois de testada com o certificado da empresa e conferida pela contabilidade. Não há certificação metrológica ou homologação universal de TEF. Equipamentos e provedores precisam de ensaio real. Nunca envie senhas, tokens ou chave privada por mensagens de suporte.
