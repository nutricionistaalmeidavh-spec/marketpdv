// Política de navegação/IPC isolada para testes; não carrega Electron.
function trustedUrl(url,origin,localFile){
 try{const u=new URL(url);return origin?u.origin===origin&&u.protocol==='http:'&&!u.username&&!u.password:u.protocol==='file:'&&u.pathname===localFile&&u.hostname==='';}catch{return false;}
}
function externalUrl(url){try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')?u.href:null;}catch{return null;}}
function trustedIpc(event,origin,localFile){return !!event.senderFrame&&event.senderFrame===event.sender.mainFrame&&trustedUrl(event.senderFrame.url,origin,localFile);}
module.exports={trustedUrl,externalUrl,trustedIpc};
