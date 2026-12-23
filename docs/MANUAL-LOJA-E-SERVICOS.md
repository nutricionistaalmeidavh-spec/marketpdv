# Loja e Serviços: do primeiro dia ao dia a dia

Para lojas com equipe técnica. O sistema tem três partes: o **PDV** no PC da loja, que guarda tudo; o **app do dono**; e o **app do técnico**. Os dois apps são o mesmo endereço no celular, com acessos diferentes. A loja também funciona só com o PDV.

## Ver antes de usar
No Menu Iniciar, abra **MarketPDV Demonstração**. É uma loja fictícia de câmeras com 45 dias de movimento. Entre como dona, caixa ou estoquista. Ela usa um banco separado do sistema real, e tudo volta ao começo quando você fecha e abre de novo.

Roteiro de 10 minutos:
1. **Dona:** abra Ordens de serviço. Uma OS pede **Conferir atendimento**: o técnico usou 3 câmeras das 4 que levou, instalou uma fonte a mais e recebeu R$ 500,00.
2. Toque em **Recebi o valor** e em **Conferir atendimento**. A câmera volta ao estoque e a fonte entra na conta.
3. **Cobrar no caixa**. O que já foi pago é descontado.
4. Em Gestão, abra **Lucro das OS** e **Comissões**.
5. Saia e entre como **Estoquista**: ele só vê peças, sem preços.
6. Entre como **Caixa** e tente dar desconto em uma OS: o sistema pede aprovação.

## Primeiro dia
1. **Instalar** e criar o administrador. Guarde a senha: não existe senha padrão.
2. **Gestão > Configurações > Loja:** escolha a edição **Loja e Serviços** e o **ramo**. O sistema sugere os serviços do ramo; preencha só o preço do que você faz.
3. **Peças:** cadastre em Produtos ou importe uma planilha CSV. Preencha o **custo**: sem ele, o lucro aparece maior do que é. As colunas `servico` (sim ou não) e `garantia_dias` são opcionais.
4. **Estoque:** dê entrada no que está na prateleira.
5. **Pessoas:** um acesso para cada um (Caixa, Estoquista, Gerente ou Administrador).
6. **Autorização de serviços:** decida se precisa de entrada para autorizar e se o técnico pode receber no cliente.
7. **Comissões:** informe o percentual de cada técnico sobre serviços e sobre peças. O nome precisa ser igual ao que você escreve na OS.
8. **App do dono:** gere o código no app, em Dados e suporte, e informe em Configurações. No app, crie o acesso de cada técnico com o mesmo nome usado no PDV.
9. **Backup:** faça o primeiro e copie para fora do PC. Leve junto a pasta `fotos-os`.
10. **Nota fiscal**, se for usar: veja o [manual](MANUAL.md#nota-fiscal). Só vale depois do teste com o seu certificado e da conferência da contabilidade.

## Quem faz o quê
| Pessoa | No dia a dia |
|---|---|
| **Caixa** | Vende, abre OS e orçamento, recebe sinal, cobra |
| **Estoquista** | Separa, entrega ao técnico, recebe de volta |
| **Técnico** | Vê a agenda, faz check-in, fotos, checklist e assinatura, diz o que usou |
| **Dono** | Acompanha vendas, contas, estoque e lucro; aprova descontos; autoriza orçamentos |

## Desconto e aprovação
- Na OS, toque em **Dar desconto** e use reais (50,00) ou porcentagem (10%). Depois de autorizada, o desconto só pode aumentar.
- Quem não tem permissão de desconto vê **Aprovação necessária**. O gerente digita a senha ali mesmo, ou a pessoa toca em **Pedir pelo celular do dono**.
- O dono recebe o aviso, vê o valor e responde. A resposta chega ao caixa em segundos. O pedido vale 30 minutos, uma vez só, e só para aquele valor: se algo mudar, é preciso pedir de novo.
- Isso também vale para desconto na venda de balcão e para autorizar uma OS sem o pagamento exigido.
- Sem internet, a senha do gerente continua funcionando.

## Orçamento pelo celular do dono
Em **Loja**, toque em um orçamento: aparecem os itens, o total e o **lucro estimado**. Dá para agendar, dar desconto e autorizar, registrando quem do cliente autorizou. Se a loja mudar o orçamento nesse meio tempo, o pedido é recusado e o dono vê o valor novo antes de decidir.

## Lucro e comissão
- **Lucro das OS** (Gestão > Análise): valor cobrado, menos o custo real das peças que saíram, o custo dos serviços e as comissões. Entra na data da cobrança.
- OS em garantia aparece com o custo das peças. Esse custo também tem linha própria na DRE.
- Taxa de cartão, impostos e despesas fixas não entram no lucro da OS. Eles ficam na DRE.
- **Comissão do técnico:** lançada quando a OS é cobrada, sobre o valor já com desconto. Devolução e cancelamento estornam. Mudar o percentual não muda o que já foi lançado.
- Ao pagar a comissão, lance em **Contas**. Ela não entra na DRE sozinha.

## Licença
- São 15 dias de avaliação. Nos últimos 5, o caixa avisa.
- Vencida, a **venda e o recebimento de sinal** ficam bloqueados. Consultar, fechar o caixa, devolver, cancelar e fazer backup continuam. Pagamento eletrônico já aprovado vira venda normalmente.
- Para ativar: **Gestão > Licença**, com o e-mail da compra e o código de 6 dígitos. Depois disso funciona sem internet.
