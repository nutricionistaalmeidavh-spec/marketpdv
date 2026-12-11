# ADR 0003: Rede local (P3) e diferenciais (P4)

**Status:** aceito

## Rede local

- Listener **separado** (`server/lan.ts`), HTTPS/WSS com certificado gerado na loja (CA local de 825 dias; a chave da CA é descartada). O servidor local continua só em 127.0.0.1.
- Só aceita IP de rede privada. Toda chamada exige o token do aparelho (`x-device-token`); escrever exige também login de usuário (mesmas sessões e mesmo executor de comandos). Nada exclusivo do administrador passa pela rede.
- Pareamento: QR com código de uso único no fragmento da URL + PIN de 6 dígitos mostrado só no caixa. Expira em 5 min, morre após 5 PINs errados, pareamento limitado a 10 tentativas/min por IP. O banco guarda só o SHA-256 do token. Revogar derruba consulta e WebSocket na hora.
- Tempo real: o servidor só avisa "mudou `estoque` na revisão N"; o cliente busca o dado com a própria credencial. Cliente com backoff exponencial e jitter; revisão pulada ou reconexão = recarga completa.
- App do celular: `movel.html` (PWA), câmera por `BarcodeDetector` com campo de texto como alternativa, fila local de contagens reenviada com o mesmo `commandId`.

## Encaixes com P1/P2

P3/P4 foram feitos em paralelo e não leem tabelas de outras etapas. `server/modules/ports.ts` define o que falta (`products`, `stock`, `applyAdjustments`, `purchaseOrder`, `purchaseInputs`, `storeSummary`); quem integra registra com `registerPorts`. Sem registro a rota responde 503 com o nome do encaixe. Comissão: o comando de venda chama `lancarComissaoVenda` e o de devolução `estornarComissao`, dentro da mesma transação.

## Pagamentos integrados

Pix dinâmico e TEF falam com sistemas externos de forma assíncrona, então são rotas (`/api/pix/cobranca`, `/api/tef/*`) e não comandos; não gravam venda. O pagamento confirmado entra na venda pelo comando de finalizar. Sem PSP, ou com o PSP fora do ar, a cobrança vira Pix estático com confirmação manual. O estado das cobranças fica em memória por enquanto (perde-se ao reiniciar no meio da venda); persistir junto com a venda do P1.

## Assistente IA

Desligado por padrão, chave da loja guardada no servidor local, provedor atrás da interface `AiProvider` (adaptador Claude incluído). Só vai um resumo agregado; CPF, telefone, e-mail e cartão são removidos da pergunta. O assistente não executa nada.
