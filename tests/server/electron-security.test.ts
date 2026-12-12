import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {trustedUrl,externalUrl,trustedIpc}=createRequire(import.meta.url)('../../electron/security.cjs');
test('IPC e navegação rejeitam iframes e origens externas',()=>{
 const origin='http://127.0.0.1:4317',file='/dist/index.html';
 assert.equal(trustedUrl(origin+'/#/gestao',origin,file),true);
 for(const url of ['http://127.0.0.1:4317.evil.test','https://127.0.0.1:4317','http://127.0.0.1:4318','file:///tmp/index.html','javascript:alert(1)'])assert.equal(trustedUrl(url,origin,file),false);
 assert.equal(trustedUrl('file:///dist/index.html',null,file),true);
 assert.equal(trustedUrl('file://evil.test/dist/index.html',null,file),false);
 assert.equal(externalUrl('https://wa.me/123'),'https://wa.me/123');
 assert.equal(externalUrl('https://user:password@example.com'),null);
 assert.equal(externalUrl('file:///tmp/x'),null);
 const frame={url:origin+'/'},sender={mainFrame:frame};
 assert.equal(trustedIpc({sender,senderFrame:frame},origin,file),true);
 assert.equal(trustedIpc({sender,senderFrame:{url:origin+'/'}},origin,file),false);
});
