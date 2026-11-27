import assert from 'node:assert/strict';
import test from 'node:test';
import {nextField, relevantFields, verifiedChanges} from '../receptionist.mjs';
import {recordCall} from '../case-records.mjs';
import {randomUUID} from 'node:crypto';

test('first contact asks only for the issue, identity, location and a preferred follow-up', () => {
  const id = '+12125550142';
  const facts = {name:'Ben',area:'Manhattan',scope:'Electrical panel issue'};
  assert.deepEqual(relevantFields(facts,id),['scope','name','area','followupPreference']);
  assert.equal(nextField(facts,[],id),'followupPreference');
  assert.equal(nextField(facts,['followupPreference'],id),null);
  assert.equal(nextField(facts,[],null),'callbackNumber');
  assert.equal(nextField({name:'Ben',address:'123 Example Street'},['scope'],id),'followupPreference');
});
test('misclassified model excerpts cannot overwrite location or deadline with bathroom fixtures', () => {
  const heard = 'We are renovating the bathroom and replacing the shower.';
  assert.deepEqual(verifiedChanges(heard,'scope',[
    {field:'area',value:'bathroom'}, {field:'finish',value:'shower'},
  ]), {scope:heard});
  assert.deepEqual(verifiedChanges('We have not agreed on a visit yet.', 'visit',
    [{field:'visit',value:'agreed on a visit'}]), {});
  assert.deepEqual(verifiedChanges("I don't know the budget yet.", 'budget',
    [{field:'budget',value:'budget'}]), {});
});
test('an uncertain caller can request a site visit without confirming a booking', () => {
  const heard = "I'm not sure. Could someone come look on Friday?";
  assert.deepEqual(verifiedChanges(heard, 'scope', [{field:'visit',value:'Friday'}]),
    {followupPreference:'Could someone come look on Friday?'});
});
test('unanswered fields persist with the filed call across a retry', () => {
  const workspace = {};
  const call = {source:'simulation',id:'sim-'+randomUUID(),at:new Date().toISOString(),phone:null};
  const op = {type:'file-call',call,facts:{name:'Ben'},followUp:['budget','name','invalid','budget']};
  recordCall(workspace,op);
  recordCall(workspace,op);
  assert.equal(workspace.cases[0].calls.length,1);
  assert.deepEqual(workspace.cases[0].calls[0].followUp,['budget']);
  assert.equal(workspace.cases[0].facts.budget,undefined);
});

test('a bare answer belongs to the current question even when the model misses or mislabels it', () => {
  assert.deepEqual(verifiedChanges('November 1st', 'finish', [{field:'start',value:'November 1st'}]), {finish:'November 1st'});
  assert.deepEqual(verifiedChanges('October 10.', 'start', []), {start:'October 10'});
  assert.deepEqual(verifiedChanges('Bathroom and kitchen.', 'scope', []), {scope:'Bathroom and kitchen'});
  assert.deepEqual(verifiedChanges('Me.', 'coordinator', []), {coordinator:'Me'});
  assert.deepEqual(verifiedChanges('Not sure about November 1st.', 'finish', []), {});
  assert.deepEqual(verifiedChanges('432 Example Street.', 'finish', []), {});
});

test('retry resends the interrupted answer and keeps the form and the original question', async () => {
  const {requestTurn} = await import('../assistant/receptionist-request.mjs');
  const payload = {op:'answer', target:'coordinator', audio:'sample', known:{finish:'November 1st'}, deferred:['visit']};
  const requests = [], errors = [];
  const send = async (_, {body}) => {
    requests.push(JSON.parse(body));
    return requests.length === 1
      ? Response.json({error:'Speech recognition is unavailable.'}, {status:503})
      : Response.json({next:'budget'});
  };
  const packet = await requestTurn(payload,new AbortController().signal,async message=>errors.push(message),send);
  assert.equal(packet.next,'budget');
  assert.deepEqual(requests,[payload,payload]);
  assert.deepEqual(errors,['Speech recognition is unavailable.']);
});

test('the phone desk greets the caller, clarifies noise once and leaves an unintelligible time open', async t => {
  const {receptionistTurn} = await import('../receptionist.mjs');
  let transcript = '[buzzer]';
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.pathname === '/listen') return Response.json({heard:transcript});
    assert.equal(url.pathname,'/speak');
    assert.ok(JSON.parse(opts.body).text);
    return Response.json({audio:'////'});
  });
  const start = await receptionistTurn({op:'start', callerId:'+12125550142'});
  assert.match(start.reply,/calling.*AI receptionist.*help/i);
  const payload = {op:'answer', audio:'////', callerId:'+12125550142', target:'scope'};
  const retry = await receptionistTurn(payload);
  assert.equal(retry.next,'scope');
  assert.match(retry.reply,/didn't catch/i);
  assert.deepEqual(retry.changes,{});
  transcript = Array(14).fill('Today').join(' ');
  const last = await receptionistTurn({...payload, known:{name:'Jerry', area:'Chelsea', scope:'Flickering lights'},
    target:'followupPreference', attempts:{followupPreference:1}});
  assert.equal(last.next,null);
  assert.deepEqual(last.changes,{});
  assert.deepEqual(last.deferred,['followupPreference']);
});

test('a casual introduction can fill three fields in one turn', () => {
  const speech = "I'm Jerry in Chelsea. My kitchen lights keep flickering.";
  assert.deepEqual(verifiedChanges(speech,'scope',[]),
    {name:'Jerry',area:'Chelsea',scope:'My kitchen lights keep flickering.'});
  assert.deepEqual(verifiedChanges('at 5 12','area',[{field:'area',value:'5 12'}]),{});
  assert.deepEqual(verifiedChanges('Today','followupPreference',[]),{followupPreference:'Today'});
});
