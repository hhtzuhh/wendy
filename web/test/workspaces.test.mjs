import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { workspaceRequest } from '../workspaces.mjs';

test('two clients see the same published tool and selection, with independent workspaces and concurrent notes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'folio-test-'));
  const prior = process.env.WORKSPACE_DATA_DIR;
  process.env.WORKSPACE_DATA_DIR = dir;
  t.after(async () => {
    if (prior === undefined) delete process.env.WORKSPACE_DATA_DIR;
    else process.env.WORKSPACE_DATA_DIR = prior;
    await rm(dir, { recursive: true, force: true });
  });
  const server = http.createServer(workspaceRequest).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const href = 'http://127.0.0.1:' + server.address().port;
  const key = randomUUID().replaceAll('-', ''),
    other = randomUUID().replaceAll('-', '');
  const call = (token, op) =>
    fetch(href, {
      method: op ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token },
      body: op && JSON.stringify(op),
    });
  assert.equal((await call('', undefined)).status, 401);
  assert.equal((await call(key, { type: 'create', sample: true })).status, 200);
  await Promise.all(
    ['Customer', 'Supplier'].map((title) =>
      call(key, { type: 'note', title, text: 'Follow up tomorrow.' }),
    ),
  );
  await call(key, {
    type: 'publish',
    tool: {
      title: 'Quote totals',
      code: 'function render(){return {html:"<p>Quotes</p>",state:{}};}',
    },
  });
  await call(key, { type: 'select', id: 'express' });
  const state = await (await call(key)).json();
  assert.equal(state.notes.length, 4);
  assert.equal(state.tools[0].title, 'Quote totals');
  assert.equal(state.selection, 'express');
  assert.equal((await call(key, { type: 'select', id: 'bogus' })).status, 400);
  assert.equal((await call(other)).status, 404);
  const blank = await (
    await call(other, { type: 'create', title: 'Event team' })
  ).json();
  assert.deepEqual(blank.notes, []);
  assert.equal(blank.job, null);
});

test('caller identity survives filing and legacy reads without exposing the original number', async t => {
  const {readFile,writeFile} = await import('node:fs/promises');
  const {createHash} = await import('node:crypto');
  const dir = await mkdtemp(join(tmpdir(),'folio-private-'));
  const prior = process.env.WORKSPACE_DATA_DIR;
  process.env.WORKSPACE_DATA_DIR = dir;
  t.after(async () => {
    if (prior === undefined) delete process.env.WORKSPACE_DATA_DIR;
    else process.env.WORKSPACE_DATA_DIR = prior;
    await rm(dir,{recursive:true,force:true});
  });
  const server = http.createServer(workspaceRequest).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const key = randomUUID().replaceAll('-','');
  const file = join(dir,createHash('sha256').update(key).digest('hex')+'.json');
  const raw = '+12125550142';
  const call = {source:'twilio',id:'CA'+'a'.repeat(32),at:new Date().toISOString(),phone:raw};
  await writeFile(file,JSON.stringify({cases:[],inbox:[call]}));
  async function request(op) {
    const response = await fetch('http://127.0.0.1:'+server.address().port,{
      method:op ? 'POST' : 'GET',headers:{Authorization:'Bearer '+key},body:op && JSON.stringify(op)});
    assert.equal(response.status,200);
    const body = await response.text();
    assert.ok(!body.includes(raw));
    assert.ok(!(await readFile(file,'utf8')).includes(raw));
    return JSON.parse(body);
  }
  const entry = (await request()).inbox[0];
  assert.equal(entry.phone,'212•••••••');
  assert.match(entry.callerId,/^[a-f0-9]{64}$/);
  const state = await request({type:'file-call',call:entry,facts:{callbackNumber:raw}});
  assert.equal(state.cases[0].calls[0].callerId,entry.callerId);
  assert.equal(state.cases[0].facts.callbackNumber,entry.phone);
  const again = await request({type:'incoming-call',call:{...call,id:'CA'+'b'.repeat(32)}});
  assert.equal(again.inbox[0].callerId,entry.callerId);
  const other = await request({type:'incoming-call',call:{...call,id:'CA'+'c'.repeat(32),phone:'+12125550143'}});
  assert.notEqual(other.inbox.at(-1).callerId,entry.callerId);
});
