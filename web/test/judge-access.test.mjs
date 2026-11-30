import assert from 'node:assert/strict';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import test from 'node:test';
import {judgeAccess} from '../judge-access.mjs';

test('hosted pages, workspace data, and App Check issuance require a valid judging session', async t => {
  const password = randomBytes(20).toString('hex');
  const server = http.createServer(judgeAccess((req,res) => res.end('workspace'),password,
    async () => ({token:'test-only',expireTimeMillis:Date.now()+1000})));
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const host = '127.0.0.1:'+server.address().port;
  const root = 'http://'+host;
  const page = await fetch(root+'/');
  assert.match(await page.text(), /Judging password/);
  assert.equal((await fetch(root+'/workspace/app.js')).status,401);
  assert.equal((await fetch(root+'/api/workspace/config')).status,401);
  assert.equal((await fetch(root+'/api/judge/app-check',{method:'POST'})).status,401);
  const login = value => fetch(root+'/',{method:'POST',redirect:'manual',
    headers:{Origin:'https://'+host},body:new URLSearchParams({password:value})});
  assert.equal((await login('wrong')).status,401);
  const success = await login(password);
  assert.equal(success.status,303);
  const cookie = success.headers.get('set-cookie').split(';')[0];
  const unlocked = await fetch(root+'/workspace/',{headers:{Cookie:cookie}});
  assert.equal(await unlocked.text(),'workspace');
  const mint = origin => fetch(root+'/api/judge/app-check',{method:'POST',headers:{Cookie:cookie,Origin:origin}});
  assert.equal((await mint('https://other.invalid')).status,403);
  assert.equal((await (await mint('https://'+host)).json()).token,'test-only');
});
