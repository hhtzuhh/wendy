import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {issueDeviceLink, revokeDeviceLink} from '../device-link.mjs';
import {workspaceRequest} from '../workspaces.mjs';

test('a locally issued device link shares one workspace until revoked', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wendy-device-link-'));
  const previous = process.env.WORKSPACE_DATA_DIR;
  process.env.WORKSPACE_DATA_DIR = dir;
  const server = http.createServer(workspaceRequest).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.WORKSPACE_DATA_DIR;
    else process.env.WORKSPACE_DATA_DIR = previous;
    await rm(dir, {recursive:true, force:true});
  });
  const digest = value => createHash('sha256').update(value).digest('hex');
  const owner = randomBytes(16).toString('hex');
  const canonicalId = digest(owner);
  const request = (token, op) => fetch('http://127.0.0.1:' + server.address().port, {
    method:op ? 'POST' : 'GET', headers:{Authorization:'Bearer ' + token}, body:op && JSON.stringify(op)
  });

  await assert.rejects(issueDeviceLink(dir, '../outside'), /existing workspace/);
  await assert.rejects(issueDeviceLink(dir, canonicalId), /existing workspace/);
  assert.equal((await request(owner, {type:'create', title:'Field team'})).status, 200);
  const phone = await issueDeviceLink(dir, canonicalId);
  const other = await issueDeviceLink(dir, canonicalId);
  assert.ok(/^[a-f0-9]{32}$/.test(phone.token));
  assert.ok(phone.linkId === digest(phone.token) && phone.linkId !== other.linkId);
  const mappings = join(dir, 'device-links');
  const file = join(mappings, phone.linkId);
  assert.equal((await stat(mappings)).mode & 0o777, 0o700);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(await readFile(file, 'utf8'), canonicalId);
  assert.equal((await (await request(phone.token)).json()).title, 'Field team');

  const results = await Promise.all([[owner, 'Desktop'], [phone.token, 'Phone']].map(([token, title]) =>
    request(token, {type:'note', title, text:'A shared note.'})
  ));
  assert.deepEqual(results.map(r => r.status), [200, 200]);
  const state = await (await request(owner)).json();
  assert.deepEqual(state.notes.map(note => note.title).sort(), ['Desktop', 'Phone']);
  await assert.rejects(stat(join(dir, phone.linkId + '.json')), {code:'ENOENT'});

  const call = {source:'twilio', id:'CA' + '1'.repeat(32), at:new Date().toISOString(), phone:'+12125550111'};
  const fromPhone = await (await request(phone.token, {type:'incoming-call', call})).json();
  const fromOwner = await (await request(owner, {type:'incoming-call', call:{...call, id:'CA' + '2'.repeat(32)}})).json();
  assert.match(fromPhone.inbox[0].callerId, /^[a-f0-9]{64}$/);
  assert.equal(fromOwner.inbox.at(-1).callerId, fromPhone.inbox[0].callerId);

  const unmapped = randomBytes(16).toString('hex');
  assert.equal((await request(unmapped)).status, 404);
  assert.equal((await request('invalid')).status, 401);
  await writeFile(join(mappings, digest(unmapped)), '../outside', {mode:0o600});
  assert.equal((await request(unmapped)).status, 500);
  await assert.rejects(revokeDeviceLink(dir, '../outside'), /Invalid device link/);
  await revokeDeviceLink(dir, phone.linkId);
  await revokeDeviceLink(dir, phone.linkId);
  assert.equal((await request(phone.token)).status, 404);
  assert.equal((await request(other.token)).status, 200);
  assert.equal((await request(owner)).status, 200);
});
