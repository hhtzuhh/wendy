import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { recordCall, confirmCaseItem } from '../case-records.mjs';
import { defaultTemplate, supportedFacts, templateRows } from '../assistant/case-fields.mjs';
import { caption, paths } from '../assistant/call-samples.mjs';

const sample = () => ({
  source: 'simulation',
  id: 'sim-' + randomUUID(),
  at: '2026-11-27T19:00:00Z',
  phone: '+12125550142',
});
const identity = { name: 'Ben Chen', area: 'Upper West Side, Manhattan' };
test('a callback files the complete access instruction and excludes unrelated work from the visit note', () => {
  const transcript = 'Customer: Add lights under the cabinets.\nCustomer: Please use the side entrance and ring the bell.';
  const note = value => supportedFacts(transcript,[{field:'visitNote',value}]);
  assert.deepEqual(note('lights under the cabinets'),{});
  const workspace = {cases:[],inbox:[]};
  recordCall(workspace,{type:'file-call',call:sample(),facts:note('side entrance'),transcript});
  assert.equal(workspace.cases[0].facts.visitNote,'Please use the side entrance and ring the bell.');
});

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

test('a callback after a refresh preserves masked identity and files into the original job',()=>{
  const original={source:'twilio',id:'CA'+'a'.repeat(32),phone:'212•••••••',callerId:'f'.repeat(64),at:new Date().toISOString()};
  const w={cases:[{id:'job',name:'Ben',area:'Chelsea',facts:{name:'Ben',area:'Chelsea'},calls:[original]}],inbox:[]};
  const call={...original,id:'CA'+'b'.repeat(32),returnOf:original.id};
  recordCall(w,{type:'incoming-call',call});
  recordCall(w,{type:'file-call',call,facts:{visit:'Thursday at four'}});
  assert.equal(w.cases.length,1);
  assert.equal(w.cases[0].calls[1].callerId,original.callerId);
  assert.equal(w.cases[0].calls[1].returnOf,original.id);
  assert.equal(w.cases[0].facts.visit,'Thursday at four');
});

test('callbacks keep separate transcripts even if the original intake finishes filing last',()=>{
  const w={};
  const received={...sample(),source:'twilio',id:'CA'+'1'.repeat(32)};
  const returned={...received,id:'CA'+'2'.repeat(32),returnOf:received.id,at:'2026-11-27T19:15:00Z'};
  for (const call of [received,returned]) recordCall(w,{type:'incoming-call',call});
  const callbackOp={type:'file-call',call:returned,facts:{visit:'Thursday at four'},
    transcript:'Technician: Does four work?\nCustomer: Yes, four works.'};
  recordCall(w,callbackOp);
  const folder=w.cases[0];
  const firstOp={type:'file-call',call:received,facts:{name:'Jamie',visit:'Thursday at three'},
    transcript:'Customer: Please call +12125550142.'};
  recordCall(w,firstOp);
  recordCall(w,callbackOp);
  assert.equal(w.cases.length,1);
  assert.equal(folder.facts.name,'Jamie');
  assert.equal(folder.facts.visit,'Thursday at four');
  assert.equal(folder.calls.length,2);
  assert.equal(folder.calls.find(c=>c.id===received.id).transcript,'Customer: Please call 212•••••••.');
  assert.equal(folder.calls.find(c=>c.id===returned.id).transcript,callbackOp.transcript);
  const noFields={...returned,id:'CA'+'3'.repeat(32)};
  recordCall(w,{type:'incoming-call',call:noFields});
  recordCall(w,{type:'file-call',call:noFields,facts:{},transcript:'Customer: Thank you for calling.'});
  assert.equal(folder.calls.length,3);
  assert.equal(folder.calls.at(-1).transcript,'Customer: Thank you for calling.');
});

test('late transcript autosaves preserve newer drafts and cannot replace filed history',()=>{
  const w={};
  const call={...sample(),source:'twilio',id:'CA'+'e'.repeat(32)};
  const progress = transcript=>recordCall(w,{type:'call-progress',call,transcript});
  progress('Customer: Hello. My number is +12125550142.');
  progress('Customer: Hello.');
  assert.match(w.inbox[0].transcript,/212•••••••/);
  recordCall(w,{type:'file-call',call,facts:{},incomplete:true});
  progress('Unexpected late draft.');
  assert.equal(w.inbox.length,0);
  assert.equal(w.cases[0].calls[0].incomplete,true);
  assert.match(w.cases[0].calls[0].transcript,/Hello/);
});


test('human intake extracts only supported evidence for the active work order', async () => {
  const {extractCase} = await import('../assistant/call-inference.mjs');
  const transcript = 'The owner supplies the faucet. There is no bathroom leak.';
  const claims = [
    {field:'materialSource',value:'The owner'},
    {field:'leak',value:'There is no bathroom leak.'},
    {field:'address',value:'999 Invented Street'},
  ];
  const model = {generateContent:async () => ({
    response:{inferenceSource:'on_device',text:() => JSON.stringify({facts:claims})},
  })};
  const custom = {id:'materialSource',label:'Material source',question:'Who supplies the materials?'};
  const fields = templateRows({fields:[...defaultTemplate.fields,custom]});
  assert.deepEqual(await extractCase(transcript,model), {});
  assert.deepEqual(await extractCase(transcript,model,fields), {materialSource:'The owner'});
});
