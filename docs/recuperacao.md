# Recuperação offline e backups protegidos (P17/P18)

No MarketPDV, Gestão > Backup e restauração permite criar backup manual opcionalmente protegido por senha (AES-256-GCM, derivação scrypt, sem serviço externo). Guarde o .sqlite.enc e o manifesto .json juntos. A senha não é armazenada; não existe recuperação da senha. Backups automáticos, pré-atualização e pré-restauração são criptografados pela chave local no servidor padrão; veja protecao-local.md.

Se o banco principal estiver danificado, encerre todos os caixas e o servidor e preserve o arquivo original e os arquivos -wal e -shm. Em ambiente de manutenção com Node compatível, execute o módulo abaixo para recuperar um **novo arquivo** de um backup validado, sem sobrescrever o original:

    node server/recover.ts <pasta-backups> <nome-no-manifesto> <novo-arquivo.db> [arquivo-chave]

Para backup protegido, forneça a senha pela entrada padrão (não pela linha de comando). Confira a data do backup e reconcilie as vendas posteriores antes de substituir a base. Esta ferramenta não recupera registros que não constem do backup e não faz salvamento de páginas corrompidas. Se não houver backup válido, use o procedimento de salvamento abaixo.

O processo usa arquivos temporários privados durante criptografia/verificação. Interrupção abrupta pode deixar temporários em disco; mantenha a pasta protegida.

## Salvamento sem backup válido

Com todos os caixas e o servidor encerrados, preserve o banco e seu WAL. Instale o SQLite CLI gratuito/open source com suporte a `.recover` e `-safe` (não há serviço externo) e execute:

    node server/recover.ts --salvage <banco-danificado.db> <candidato-novo.db> [caminho-sqlite3]

O utilitário roda a recuperação de páginas sobre cópia isolada, importa SQL em processo separado e modo seguro, verifica integridade estrutural, chaves estrangeiras e checksums conhecidos de migrations. O resultado nunca substitui o banco original e exige revisão humana. Registros órfãos, ausentes, duplicados ou incorretos podem subsistir mesmo quando integrity_check retorna OK. Não use diretamente em produção; compare vendas, pagamentos, estoque, auditoria e credenciais com outras evidências. Não há garantia de recuperação de páginas destruídas; ferramentas físicas de recuperação permanecem externas.
