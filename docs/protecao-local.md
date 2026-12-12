# Proteção local (P18)

O servidor padrão cria uma chave aleatória de 32 bytes no arquivo `vault.key`, fora dos arquivos SQLite e da pasta backups. Configure `MARKETPDV_VAULT_KEY_FILE` para armazená-la em outro caminho protegido. Não a envie com os backups. Restrinja o acesso ao usuário que executa o servidor (ACL no Windows); copie a chave para mídia segura separada. A chave não é transmitida por API.

Configurações de pagamentos/Point/IA/rede são criptografadas com AES-256-GCM, autenticadas pelo nome da configuração. O servidor converte valores legados ao abrir, sem alterar os valores lógicos. Não cria outra chave se o banco já protegido perder a original. Backups automáticos e anteriores a atualização/restauração usam uma chave derivada da chave local; backups manuais podem usar senha própria. Ao restaurar em outro computador, preserve também a chave local original para abrir as credenciais internas. Não há recuperação de chave perdida.

A proteção não é criptografia integral do banco ativo nem proteção contra um processo com acesso à chave. Cópias antigas e vestígios em disco anteriores à migração não são eliminados automaticamente. Use criptografia de disco/ACL para proteção adicional. Não há dependência paga.
