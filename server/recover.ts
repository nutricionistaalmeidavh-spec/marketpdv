import {salvageDatabase} from './salvage.ts';
import {readFileSync} from 'node:fs';
import {readVaultKey} from './vault.ts';
import {recoverToNewDatabase,listBackups} from './backup.ts';
const [dir,name,destination,keyFile]=process.argv.slice(2);
if(dir==='--salvage'&&name&&destination){try{console.log(JSON.stringify(salvageDatabase({source:name,destination,sqlite:keyFile}),null,2));}catch(e){console.error(e instanceof Error?e.message:'Recuperação falhou');process.exitCode=1;}}
else if(!dir||!name||!destination){console.error('Uso: node server/recover.ts <pasta-backups> <nome> <novo-arquivo.db> [arquivo-chave]');process.exitCode=1;}
else try{
 const manifest=listBackups(dir).find(x=>x.name===name);
 const password=manifest?.encrypted&&manifest.protection!=='local'?readFileSync(0,'utf8').replace(/\r?\n$/,''):undefined;
 const preview=recoverToNewDatabase({dir,name,destination,password,vaultKey:keyFile?readVaultKey(keyFile):undefined});
 console.log(JSON.stringify({sales:preview.sales,lastSaleNumber:preview.lastSaleNumber,users:preview.users,schemaVersion:preview.schemaVersion},null,2));
}catch(e){console.error(e instanceof Error?e.message:'Recuperação falhou');process.exitCode=1;}
