import assert from 'node:assert/strict';
import test from 'node:test';
import {createReceptionistTurn, nextField, relevantFields, verifiedChanges} from '../receptionist.mjs';
import {recordCall} from '../case-records.mjs';
import {randomUUID} from 'node:crypto';

test('one audio prompt supplies the transcript and grounded work-order updates before speech synthesis', async t => {
  const audio = new Blob(['fixture'], {type:'audio/wav'});
  const transcript = "Hi, this is Eric. I need new kitchen lights.";
  let prompts = 0, destroyed = 0;
  t.mock.method(globalThis, 'fetch', () => {throw Error('Unexpected network request');});
  globalThis.LanguageModel = {availability:async () => 'available', create:async () => ({
    async prompt(messages, options) {
      prompts++;
      assert.equal(messages[0].content[1].value, audio);
      assert.ok(options.responseConstraint.properties.updateWorkOrder);
      return JSON.stringify({transcript, updateWorkOrder:[
        {field:'name',value:'Eric'}, {field:'scope',value:'new kitchen lights'},
        {field:'area',value:'Chelsea'}, {field:'unknown',value:'Eric'}
      ]});
    },
    destroy() {destroyed++;}
  })};
  t.after(() => {delete globalThis.LanguageModel;});
  const run = createReceptionistTurn();
  t.after(run.close);
  const packet = await run({op:'answer',target:'scope',audio,callerId:true},new AbortController().signal);
  assert.equal(prompts,1);
  assert.equal(destroyed,1);
  assert.equal(packet.heard,transcript);
  assert.deepEqual(packet.changes,{name:'Eric',scope:'new kitchen lights'});
  assert.equal(packet.next,'area');
});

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
  const send = async input => {
    requests.push(input);
    if (requests.length === 1) throw Error('Speech recognition is unavailable.');
    return {next:'budget'};
  };
  const packet = await requestTurn(payload,new AbortController().signal,async message=>errors.push(message),send);
  assert.equal(packet.next,'budget');
  assert.deepEqual(requests,[payload,payload]);
  assert.deepEqual(errors,['Speech recognition is unavailable.']);
});

test('the phone desk greets the caller, clarifies noise once and leaves an unintelligible time open', async t => {
  const {receptionistTurn:runTurn} = await import('../receptionist.mjs');
  let transcript = '[buzzer]';
  const receptionistTurn = input => runTurn(input,new AbortController().signal,{
    listen:async () => ({transcript,updateWorkOrder:[]}), speak:async () => ({audio:'////'}),
  });
  const start = await receptionistTurn({op:'start', callerId:'+12125550142'});
  assert.match(start.reply,/Wendy Plumbing and Electrical.*What's your name, and how can I help you today\?/);
  const payload = {op:'answer', audio:new Blob(['fixture']), callerId:'+12125550142', target:'scope'};
  transcript = "Hi, I'm Eric.";
  const partial = await receptionistTurn(payload);
  assert.deepEqual(partial.changes,{name:'Eric'});
  assert.equal(partial.next,'scope');
  assert.equal(partial.reply,'Thanks, Eric. How can I help you today?');
  transcript = '[buzzer]';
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
  assert.match(last.reply,/callback time is still open/);
});

test('a casual introduction can fill three fields in one turn', () => {
  const opening = "Hi, this is Eric, and I'm looking to install kitchen lights.";
  assert.deepEqual(verifiedChanges(opening,'scope',[{field:'name',value:'Eric'},{field:'scope',value:'kitchen lights'}]),
    {name:'Eric',scope:"I'm looking to install kitchen lights."});
  assert.deepEqual(verifiedChanges('Uh, Chelsea, New York.','area',[{field:'area',value:'New York'}]),
    {area:'Chelsea, New York'});
  const speech = "I'm Jerry in Chelsea. My kitchen lights keep flickering.";
  assert.deepEqual(verifiedChanges(speech,'scope',[]),
    {name:'Jerry',area:'Chelsea',scope:'My kitchen lights keep flickering.'});
  assert.deepEqual(verifiedChanges('at 5 12','area',[{field:'area',value:'5 12'}]),{});
  assert.deepEqual(verifiedChanges('Today','followupPreference',[]),{followupPreference:'Today'});
});

test('a follow-up date is read back, corrected, and filed only after a yes', async t => {
  const {receptionistTurn:runTurn} = await import('../receptionist.mjs');
  let transcript = 'Well, I think this afternoon today.';
  const receptionistTurn = input => runTurn(input,new AbortController().signal,{
    listen:async () => ({transcript,updateWorkOrder:[]}), speak:async () => ({audio:'////'}),
  });
  const input = {op:'answer', target:'followupPreference', audio:new Blob(['fixture']), callerId:true,
    startedAt:'2026-12-01T02:30:00Z', known:{name:'Eric',area:'Chelsea',scope:'Kitchen lighting'}};
  const first = await receptionistTurn(input);
  assert.match(first.reply,/Monday, November 30, 2026 in the afternoon.*right\?/);
  assert.deepEqual(first.changes,{});
  transcript = 'No, tomorrow morning instead.';
  const second = await receptionistTurn({...input,pendingFollowup:first.pendingFollowup});
  assert.match(second.reply,/Tuesday, December 1, 2026 in the morning.*right\?/);
  assert.deepEqual(second.changes,{});
  transcript = 'No.';
  const rejected = await receptionistTurn({...input,pendingFollowup:second.pendingFollowup});
  assert.equal(rejected.next,'followupPreference');
  assert.equal(rejected.pendingFollowup,'');
  assert.deepEqual(rejected.changes,{});
  transcript = "Yes, that's right.";
  const final = await receptionistTurn({...input,pendingFollowup:second.pendingFollowup});
  assert.equal(final.next,null);
  assert.deepEqual(final.changes,{followupPreference:second.pendingFollowup});
});

test('a spoken hesitation and a repeated tomorrow confirm the original three o’clock callback', async () => {
  const {receptionistTurn} = await import('../receptionist.mjs');
  const input = {op:'answer', target:'followupPreference', audio:new Blob(['fixture']), callerId:true,
    startedAt:'2026-11-30T15:00:00Z', known:{name:'Eric',area:'Chelsea',scope:'Kitchen lighting'}};
  function answer(words, previous = {}) {
    return receptionistTurn({...input, attempts:previous.attempts, pendingFollowup:previous.pendingFollowup},
      new AbortController().signal, {listen:async () => ({transcript:words,updateWorkOrder:[]}), speak:async () => ({audio:'////'})});
  }
  const expected = 'Tuesday, December 1, 2026 at 3:00 PM';
  const first = await answer('Uh, I think tomorrow, 3:00 p.m.');
  assert.equal(first.reply, 'For the follow-up, I have ' + expected + '. Is that right?');
  assert.deepEqual(first.changes, {});
  const confirmed = await answer('Yeah, tomorrow.', first);
  assert.equal(confirmed.next, null);
  assert.deepEqual(confirmed.changes, {followupPreference:expected});
  const corrected = await answer('Yeah, tomorrow at 4 PM.', first);
  assert.match(corrected.reply,/at 4 PM\. Is that right\?/);
  assert.deepEqual(corrected.changes, {});
  const dayOnly = await answer('Yeah, tomorrow.');
  assert.equal(dayOnly.pendingFollowup, 'Tuesday, December 1, 2026');
  assert.deepEqual(dayOnly.changes, {});
});

test('ambiguous dates need clarification and daylight saving changes preserve the local day', async () => {
  const {followupDate} = await import('../followup-date.mjs');
  const start = '2026-03-08T04:55:00Z';
  for (const words of ['next week','Tuesday or Wednesday','at 3 pm','December'])
    assert.equal(followupDate(words,start),null);
  assert.equal(followupDate('Tomorrow morning',start),'Sunday, March 8, 2026 in the morning');
  assert.match(followupDate('Friday after 3 pm',start),/Friday, March 13, 2026 after 3 PM/);
});

test('follow-up readback speaks the resolved date and time without echoing the caller', async () => {
  const {followupDate} = await import('../followup-date.mjs');
  const start = '2026-11-30T15:00:00Z';
  for (const [input, clock] of [
    ['I think tomorrow 3pm.', 'at 3 PM'],
    ['Well, tomorrow around 3:30 p.m.', 'around 3:30 PM'],
    ["Uh I'm tomorrow, 3:00 p.m.", 'at 3:00 PM'],
    ['Tomorrow after three pm', 'after 3 PM'],
    ['Tomorrow at three', 'at 3'],
    ['Tomorrow at noon', 'at noon'],
  ]) assert.equal(followupDate(input,start), 'Tuesday, December 1, 2026 ' + clock);
});

test('a misheard NYC neighborhood stays unfiled until the caller spells and confirms it', async () => {
  const {receptionistTurn} = await import('../receptionist.mjs');
  const known = {name:'Eric',scope:'Kitchen ceiling lights'};
  function answer(transcript, value, previous = {}) {
    const updates = value ? [{field:'area',value}] : [];
    return receptionistTurn({op:'answer',target:'area',known,callerId:true,audio:new Blob(['fixture']),
      pendingArea:previous.pendingArea, attempts:previous.attempts},new AbortController().signal,
      {listen:async () => ({transcript,updateWorkOrder:updates})});
  }
  for (const value of ['Chaos in New York','New York',null]) {
    const unclear = await answer('Chaos in New York.',value);
    assert.equal(unclear.heard,'Chaos in New York.');
    assert.equal(unclear.next,'area');
    assert.match(unclear.reply,/repeat or spell/);
    assert.equal(unclear.changes.area,undefined);
    const spelled = await answer('C-H-E-L-S-E-A, New York.', 'New York', unclear);
    assert.equal(spelled.pendingArea,'Chelsea, New York');
    assert.equal(spelled.changes.area,undefined);
    assert.match(spelled.reply,/I heard Chelsea, New York/);
    const accepted = await answer('Yes.',null,spelled);
    assert.equal(accepted.changes.area,'Chelsea, New York');
    assert.equal(accepted.next,'followupPreference');
  }
  const broad = await answer('New York.', 'New York');
  assert.equal(broad.pendingArea,'');
  const proposed = await answer('Chelsea, New York.', 'New York');
  assert.equal((await answer('Yeah, Chelsea.',null,proposed)).changes.area,'Chelsea, New York');
  const rejected = await answer('No.',null,proposed);
  assert.equal(rejected.changes.area,undefined);
  assert.equal(rejected.next,'area');
  const corrected = await answer('Sunnyside, New York.', 'Sunnyside', rejected);
  assert.equal(corrected.pendingArea,'Sunnyside, New York');
  assert.equal((await answer("That's right.",null,corrected)).changes.area,'Sunnyside, New York');
});
