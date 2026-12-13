const fs=require('node:fs');const path=require('node:path');
if(process.platform!=='win32'||process.arch!=='x64'||!process.versions.node.startsWith('22.'))throw Error('Use Node 22 x64 no Windows para empacotar o runtime');
const out=path.join(__dirname,'..','build-runtime');fs.mkdirSync(out,{recursive:true});fs.copyFileSync(process.execPath,path.join(out,'node.exe'));
const {execFileSync}=require('node:child_process');const v=execFileSync(path.join(out,'node.exe'),['--version'],{encoding:'utf8'}).trim();if(!v.startsWith('v22.'))throw Error('Runtime inválido');
const key=require('../electron/licenca.jwk.json');
if(key.d || key.crv!=='P-256'||require('node:crypto').createPublicKey({key,format:'jwk'}).asymmetricKeyType!=='ec')throw Error('Chave pública inválida');
console.log('Runtime empacotado: '+v+'; licença obrigatória');
