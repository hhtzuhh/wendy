import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import twilio from 'twilio';
import { desk, incomingPath, settings, webhook } from '../server.mjs';

const cfg = settings({
  TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32), TWILIO_AUTH_TOKEN: 'fixture-auth',
  TWILIO_API_KEY_SID: 'SK' + '0'.repeat(32), TWILIO_API_KEY_SECRET: 'fixture-key',
  TWILIO_TWIML_APP_SID: 'AP' + '0'.repeat(32), TWILIO_PHONE_NUMBER: '+12025550100',
  PUBLIC_WEBHOOK_ORIGIN: 'https://voice.example', VOICE_EMPLOYEES_JSON: JSON.stringify({
    desk: 'fixture-desk-access-code-001', office: 'fixture-office-access-code-002'
  })
});
const form = { AccountSid: cfg.account, To: cfg.number, From: '+12025550101', Direction: 'inbound' };

async function listen(t, handler) {
  const server = http.createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

async function post(base, path, fields, signedFields = fields) {
  const signature = twilio.getExpectedTwilioSignature(cfg.auth, cfg.origin + path, signedFields);
  return fetch(base + path, { method: 'POST', body: new URLSearchParams(fields),
    headers: { 'X-Twilio-Signature': signature, 'X-Forwarded-Host': 'ignored.example' } });
}

test('the signed number webhook rings only configured employees and rejects outbound calls', async t => {
  const base = await listen(t, webhook(cfg));
  const incoming = await post(base, incomingPath, form);
  assert.equal(incoming.status, 200);
  const xml = await incoming.text();
  assert.match(xml, /<Client>desk<\/Client>/);
  assert.match(xml, /<Client>office<\/Client>/);
  const outbound = await post(base, '/twilio/voice/outgoing', { AccountSid: cfg.account });
  assert.match(await outbound.text(), /<Reject/);
  assert.equal((await post(base, incomingPath, {...form, From: '+12025550102'}, form)).status, 403);
  assert.equal((await post(base, incomingPath, {...form, To: '+12025550103'})).status, 403);
  assert.equal((await post(base, incomingPath, {...form, AccountSid: 'other'})).status, 403);
  assert.equal((await fetch(base + '/api/voice/token', {method:'POST'})).status, 404);
  assert.equal((await fetch(base + '/')).status, 404);
});

test('only an employee code can obtain a scoped, expiring Voice JWT', async t => {
  const base = await listen(t, desk(cfg));
  const endpoint = base + '/api/voice/token';
  assert.equal((await fetch(endpoint, {method:'POST'})).status, 401);
  assert.equal((await fetch(endpoint, {method:'POST',headers:{Authorization:'Bearer invalid'}})).status, 401);
  const response = await fetch(endpoint, {method:'POST',headers:{Authorization:'Bearer fixture-desk-access-code-001'}});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const {token, identity} = await response.json();
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  assert.equal(identity, 'desk');
  assert.equal(payload.grants.identity, identity);
  assert.equal(payload.grants.voice.incoming.allow, true);
  assert.equal(payload.grants.voice.outgoing.application_sid, cfg.app);
  assert.equal(payload.exp - payload.iat, 3600);
  assert.equal((await fetch(base + '/.env')).status, 404);
});

test('the local desk registers its designated identity from a same-origin browser', async t => {
  const base = await listen(t, desk({...cfg, localDeskIdentity:'office'}));
  const page = await fetch(base + '/desk/');
  assert.doesNotMatch(await page.text(), /Employee access code/);
  const headers = {Origin:base, 'Sec-Fetch-Site':'same-origin', 'X-Wendy-Desk':'local'};
  const token = overrides => fetch(base + '/api/voice/token', {method:'POST', headers:{...headers, ...overrides}});
  assert.equal((await (await token({})).json()).identity, 'office');
  assert.equal((await token({Origin:'https://different.example'})).status, 401);
  assert.equal((await token({'X-Forwarded-For':'127.0.0.1'})).status, 401);
  assert.equal((await token({'X-Wendy-Desk':''})).status, 401);
});

test('an authorized return call resolves only the original inbound customer through Twilio', async t => {
  const sid = 'CA'+'a'.repeat(32), parent = 'CA'+'b'.repeat(32);
  const legs = {[sid]:{parentCallSid:parent,to:'client:desk'},[parent]:{direction:'inbound',to:cfg.number,from:form.From}};
  const base = await listen(t,webhook(cfg,async id=>legs[id]));
  const params = {AccountSid:cfg.account,From:'client:desk',ReturnCall:sid,To:'+12025550199'};
  const path = '/twilio/voice/outgoing';
  const xml = await (await post(base,path,params)).text();
  assert.ok(xml.includes('<Number>'+form.From+'</Number>'));
  assert.ok(xml.includes('callerId="'+cfg.number+'"'));
  assert.ok(!xml.includes(params.To));
  assert.match(await (await post(base,path,{...params,From:'client:office'})).text(),/<Reject/);
  assert.match(await (await post(base,path,{...params,From:form.From})).text(),/<Reject/);
});
