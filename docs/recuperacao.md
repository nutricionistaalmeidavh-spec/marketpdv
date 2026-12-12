# Recuperação offline e backups protegidos (P17/P18)

No MarketPDV, Gestão > Backup e restauração permite criar backup manual opcionalmente protegido por senha (AES-256-GCM, derivação scrypt, sem serviço externo). Guarde o .sqlite.enc e o manifesto .json juntos. A senha não é armazenada; não existe recuperação da senha. Backups automáticos, pré-atualização e pré-restauração continuam em formato SQLite convencional, portanto devem ficar em disco protegido.

Se o banco principal estiver danificado, encerre todos os caixas e o servidor e preserve o arquivo original e os arquivos -wal e -shm. Em ambiente de manutenção com Node compatível, execute o módulo abaixo para recuperar um **novo arquivo** de um backup validado, sem sobrescrever o original:

    node server/recover.ts <pasta-backups> <nome-no-manifesto> <novo-arquivo.db>

Para backup protegido, forneça a senha pela entrada padrão (não pela linha de comando). Confira a data do backup e reconcilie as vendas posteriores antes de substituir a base. Esta ferramenta não recupera registros que não constem do backup e não faz salvamento de páginas corrompidas. Se não houver backup válido, preserve o original para recuperação especializada.

O processo usa arquivos temporários privados durante criptografia/verificação. Interrupção abrupta pode deixar temporários em disco; mantenha a pasta protegida.
