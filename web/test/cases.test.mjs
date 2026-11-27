import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { recordCall, confirmCaseItem } from '../case-records.mjs';
import { supportedFacts } from '../assistant/case-fields.mjs';
import { caption, paths } from '../assistant/call-samples.mjs';

const sample = () => ({
  source: 'simulation',
  id: 'sim-' + randomUUID(),
  at: '2026-11-27T19:00:00Z',
  phone: '+12125550142',
});
const identity = { name: 'Ben Chen', area: 'Upper West Side, Manhattan' };
test('both scripts retain missing information and require grounded fields', () => {
  const busy = caption(paths.busy);
  const claims = [
    { field: 'name', value: 'Ben Chen' },
    { field: 'leak', value: 'no bathroom leak' },
    { field: 'address', value: 'I will send the full street address later.' },
    { field: 'move', value: 'about two meters to the window wall' },
    { field: 'amps', value: 'I do not know its amperage' },
    { field: 'area', value: 'Queens' },
  ];
  assert.deepEqual(supportedFacts(busy, claims), {
    name: 'Ben Chen',
    leak: 'There is no bathroom leak.',
  });
  assert.equal(
    supportedFacts(caption(paths.detailed), claims).move,
    'The sink will move about two meters to the window wall.',
  );
});
test('name and location select a stable case; caller number never selects a case', () => {
  const w = {};
  const file = (call, facts, destination) =>
    recordCall(w, { type: 'file-call', call, facts, destination });
  const first = sample();
  file(first, { ...identity, scope: 'Bathroom and kitchen' });
  file(first, identity);
  file(sample(), { ...identity, move: 'Two meters' });
  file(sample(), { ...identity, area: 'Chelsea, Manhattan' });
  file(sample(), { ...identity, name: 'Alex Chen' });
  assert.equal(w.cases.length, 3);
  assert.equal(w.cases[0].calls.length, 2);
  assert.equal(w.cases[0].facts.scope, 'Bathroom and kitchen');
  assert.equal(new Set(w.cases.map((f) => f.id)).size, 3);
  file(sample(), identity, 'new');
  assert.throws(() => file(sample(), identity), /More than one/);
  file(sample(), identity, w.cases[0].id);
  assert.equal(w.cases[0].calls.length, 3);
});
test('accepted Twilio calls survive retry and preserve original caller metadata', () => {
  const w = {},
    call = {
      source: 'twilio',
      id: 'CA' + 'b'.repeat(32),
      at: '2026-11-27T19:04:00Z',
      phone: '+12125550142',
    };
  const receive = () => recordCall(w, { type: 'incoming-call', call });
  receive();
  receive();
  assert.equal(w.inbox.length, 1);
  recordCall(w, {
    type: 'file-call',
    call: { ...call, phone: '+12125550100' },
    facts: identity,
  });
  receive();
  assert.equal(w.inbox.length, 0);
  assert.equal(w.cases[0].calls[0].phone, call.phone);
  recordCall(w, {
    type: 'incoming-call',
    call: { ...call, id: 'CA' + 'c'.repeat(32), phone: 'anonymous' },
  });
  assert.equal(w.inbox[0].phone, null);
});

test('an incomplete intake keeps its ID as the technician confirms details by stage', () => {
  const w = {};
  recordCall(w, {
    type: 'file-call',
    call: sample(),
    facts: { scope: 'Bathroom work' },
  });
  const folder = w.cases[0];
  assert.equal(folder.stage, 'Intake');
  for (const [field, value] of Object.entries({
    ...identity,
    stage: 'Site inspection',
    amps: '100 amps',
  }))
    confirmCaseItem(w, { id: folder.id, field, value });
  recordCall(w, {
    type: 'file-call',
    call: sample(),
    facts: { ...identity, name: 'Ben Shen' },
    destination: folder.id,
  });
  assert.equal(w.cases.length, 1);
  assert.equal(folder.calls.length, 2);
  assert.equal(folder.name, 'Ben Chen');
  assert.equal(folder.facts.amps, '100 amps');
  assert.equal(folder.stage, 'Site inspection');
});

test('the Manhattan callback supplies the full address that first-call intake leaves open',()=>{
  const address='128 West 86th Street, apartment 4B';
  const claims=[{field:'address',value:address}];
  assert.equal(supportedFacts(caption(paths.busy),claims).address,undefined);
  const detail=supportedFacts(caption(paths.callback),claims);
  assert.equal(detail.address,address);
  const workspace={};
  for(const fields of [identity,{...identity,...detail}])
    recordCall(workspace,{type:'file-call',call:sample(),facts:fields});
  assert.equal(workspace.cases.length,1);
  assert.equal(workspace.cases[0].calls.length,2);
  assert.equal(workspace.cases[0].facts.address,address);
});
