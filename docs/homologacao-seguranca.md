# Revisão de segurança e homologação

## Fronteiras verificadas
- Electron: renderer isolado e sandbox, IPC restrito ao frame principal e origem local, navegação/redirect restritos, webviews bloqueadas, links HTTPS externos no navegador, permissão serial limitada à janela e origem da aplicação.
- HTTP local: loopback/Host, Origin e JSON em mutações, autenticação, autorização no backend; LAN com token, usuário, TLS e lista de rotas/ações explícita.
- Atualização: release estável, hosts oficiais, tamanho e checksum SHA-256, confirmação antes de instalar. Não há assinatura Authenticode obrigatória; checksum não protege contra comprometimento do repositório oficial.
- SQLite: FULL/WAL, transação atômica, chaves de idempotência, backup e credenciais protegidas; recuperação sem sobrescrever original.
- Auditoria npm: CI exporta relatórios de produção e desenvolvimento; analise vulnerabilidades e indisponibilidade do registry, sem atualização forçada ou silenciosa.

## Homologação física obrigatória antes de implantar
| Cenário | Critério de aprovação |
|---|---|
| Balança serial real | Porta selecionada explicitamente, peso estável, tara/zero/erro, desconexão e reconexão, produto correto. |
| Impressora USB/Windows/TCP 58/80 mm | Cupom legível, acentos tratados, corte/gaveta; sem duplicar após falha de papel, reinício ou perda de rede. |
| Leitor USB | EAN válido e inválido, etiqueta de balança e leitura repetida, foco do campo. |
| Point/Pix reais | Pagamento aprovado/negado, resposta perdida, timeout, cancelamento/estorno, extrato OFX e repasse real. |
| Queda de energia | Confirmar transação antes/depois da falha, comparar venda/caixa/estoque, revisar impressão incerta e pagamentos pendentes. |
| Backup | Cópia externa e chave separada; restauração em ambiente isolado e conferência de venda/caixa/estoque. |

Os testes automatizados não substituem equipamentos, conta PSP, terminal bancário ou interrupção física de energia. Registre modelo, versão, evidência e resultado para cada cenário. Nenhum serviço pago novo é obrigatório.
