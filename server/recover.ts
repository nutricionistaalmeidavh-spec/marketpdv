import {readFileSync} from 'node:fs';
import {recoverToNewDatabase,listBackups} from './backup.ts';
const [dir,name,destination]=process.argv.slice(2);
if(!dir||!name||!destination){console.error('Uso: node server/recover.ts <pasta-backups> <nome> <novo-arquivo.db>');process.exitCode=1;}
else try{
 const manifest=listBackups(dir).find(x=>x.name===name);
 const password=manifest?.encrypted?readFileSync(0,'utf8').replace(/\r?\n$/,''):undefined;
 const preview=recoverToNewDatabase({dir,name,destination,password});
 console.log(JSON.stringify({sales:preview.sales,lastSaleNumber:preview.lastSaleNumber,users:preview.users,schemaVersion:preview.schemaVersion},null,2));
}catch(e){console.error(e instanceof Error?e.message:'Recuperação falhou');process.exitCode=1;}
