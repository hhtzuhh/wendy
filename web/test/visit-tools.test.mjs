import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveVisitStart} from '../followup-date.mjs';
import {workOrderCalendar, calendarEmbedUrl, latestFiledVisitCall, mapLocation, localStart, readVisit, saveVisit, visitReference} from '../assistant/visit-tools.mjs';

test('a reopened case offers its most recent confirmed visit for Calendar recovery', () => {
  const complete = {id:'first',at:'2026-11-30T08:00Z',facts:{visit:'Wednesday at 10 AM'}};
  const latest = {...complete,id:'latest',at:'2026-11-30T09:00Z'};
  const folder = {facts:complete.facts,calls:[latest,complete]};
  assert.equal(latestFiledVisitCall(folder)?.id,'latest');
  latest.followUp = ['visit'];
  assert.equal(latestFiledVisitCall(folder),null);
  delete latest.followUp;
  latest.incomplete = true;
  assert.equal(latestFiledVisitCall(folder),null);
});

test('a filed visit uses its originating call and only a street address produces a map', () => {
  const folder = {facts:{visit:'tomorrow at two'},calls:[
    {at:'2027-03-02T12:00:00Z',facts:{visit:'tomorrow at two'}},
    {at:'2027-03-05T09:00:00Z',facts:{scope:'Repair'}}]};
  assert.equal(visitReference(folder), folder.calls[0].at);
  assert.equal(mapLocation({area:'Chelsea'}), '');
  assert.equal(mapLocation({address:'100 W 23rd St',area:'Manhattan'}), '100 W 23rd St, Manhattan');
  assert.equal(localStart('2027-02-30T13:00'), null);
});

test('relative visits are calculated from the call timestamp, including when the call is reopened', () => {
  const ref = '2026-11-30T04:11:00';
  for (const quote of ["Yes, let's book next Wednesday at 10 a.m. I'll meet you downstairs.",
    'next Wednesday at 10 a.m', 'next Wednesday at ten AM']) {
    assert.equal(resolveVisitStart(quote,ref),'2026-12-02T10:00');
  }
  assert.equal(resolveVisitStart('next Wednesday at 10 AM','2026-12-02T08:15:00'),'2026-12-09T10:00');
  assert.equal(resolveVisitStart('tomorrow at two in the afternoon','2026-12-31T23:55:00'),'2027-01-01T14:00');
  for (const quote of ['November 29, 2023 at 10 AM','today at 3 AM','Wednesday','Wednesday at two',
    'Maybe Wednesday at ten AM','Tuesday or Wednesday at 10 AM','next week at 10 AM']) {
    assert.equal(resolveVisitStart(quote,ref),'',quote);
  }
});

test('a corrected appointment updates the original Calendar event with minimal visit data', async () => {
  const input = {id:'d55eecdb-1986-4f54-8104-c6c8e081ed76',start:'2027-03-03T10:00',address:'100 W 23rd St, Manhattan',customer:'Taylor',calendarId:'work@example.com',token:'test'};
  const requests = [];
  let persisted;
  const send = async (url,options) => {
    if (options.method === 'GET') {
      assert.equal(options.cache,'no-store');
      assert.ok(url.endsWith('/'+persisted.id));
      return Response.json(persisted);
    }
    const body = JSON.parse(options.body);
    requests.push({url,method:options.method,body});
    if (options.method === 'POST' && persisted) return new Response(null,{status:409});
    persisted = {...persisted,...body,status:'confirmed',htmlLink:'https://calendar.google.com/calendar/event?eid=test'};
    return Response.json(persisted);
  };
  await saveVisit({...input,note:'Ring <side> bell & wait.'},send);
  assert.equal(await saveVisit({...input,start:'2027-03-03T11:00'},send),'https://calendar.google.com/calendar/event?eid=test');
  const [first,retry,edit] = requests;
  assert.match(first.body.description,/Ring &lt;side&gt; bell &amp; wait\.<br>/);
  assert.equal(first.body.id, 'f01d55eecdb19864f548104c6c8e081ed76');
  assert.equal(retry.body.id,first.body.id);
  assert.equal(edit.method,'PATCH');
  assert.equal(edit.body.summary,'Site visit · Taylor');
  assert.match(edit.body.description,/Open in Google Maps/);
  assert.match(edit.body.description,/query=100\+W\+23rd\+St/);
  assert.ok(edit.url.endsWith('/'+first.body.id));
  assert.deepEqual(Object.keys(edit.body).sort(), ['description','end','location','start','status','summary']);
  assert.equal(new Date(edit.body.start.dateTime).getHours(),11);
  assert.equal(Date.parse(edit.body.end.dateTime)-Date.parse(edit.body.start.dateTime),3600000);
  await assert.rejects(saveVisit(input,async()=>new Response(null,{status:403})), /403/);
});

test('a sample case can be scheduled before the address is known and updated when confirmed', async () => {
  const input = {id:'sample-case-8', workspaceKey:'workspace-a', calendarId:'work@example.com', start:'2026-11-28T14:32', token:'test'};
  const events = new Map();
  const send = async (url, options) => {
    if (options.method === 'GET') return Response.json({...events.get(url.split('/').pop()),status:'confirmed',htmlLink:'https://calendar.google.com/calendar/event?eid=sample'});
    const body = JSON.parse(options.body);
    const id = body.id || url.split('/').pop();
    if (options.method === 'POST' && events.has(id)) return new Response(null, {status:409});
    events.set(id, {...events.get(id), ...body});
    return Response.json({htmlLink:'https://calendar.google.com/'});
  };
  await saveVisit(input, send);
  const [event] = events.values();
  assert.match(event.id, /^[0-9a-v]+$/);
  assert.equal(event.location, '');
  assert.equal(event.description,'');
  await saveVisit({...input, address:'100 W 23rd St'}, send);
  assert.equal(events.size, 1);
  assert.equal(events.get(event.id).location, '100 W 23rd St');
  await saveVisit({...input, workspaceKey:'workspace-b'}, send);
  assert.equal(events.size, 2);
});

test('the official month view and visit writes target the same calendar', async () => {
  const calendarId = 'demo+calendar@example.com';
  const embed = new URL(calendarEmbedUrl(calendarId, '2028-02-29','owner@example.com'));
  assert.equal(embed.origin + embed.pathname, 'https://calendar.google.com/calendar/embed');
  assert.equal(embed.searchParams.get('src'), calendarId);
  assert.equal(embed.searchParams.get('authuser'), 'owner@example.com');
  assert.equal(embed.searchParams.get('dates'), '20280201/20280229');
  assert.equal(embed.searchParams.get('mode'), 'MONTH');
  let written;
  await saveVisit({calendarId, token:'test', workspaceKey:'sample', id:'sample-case-1', start:'2028-02-29T09:00'},
    async (url,options) => {
      const eventsUrl = '/'+encodeURIComponent(calendarId)+'/events';
      if (options.method === 'POST') {
        assert.ok(url.endsWith(eventsUrl));
        written = JSON.parse(options.body);
        return Response.json(written);
      }
      assert.ok(url.endsWith(eventsUrl+'/'+written.id));
      return Response.json({...written,status:'confirmed',htmlLink:'https://calendar.google.com/calendar/event?eid=sample'});
    });
});

test('only a completed call that supplied the current agreed visit triggers scheduling', async () => {
  const {filedVisit} = await import('../assistant/visit-tools.mjs');
  const last = {id:'later', at:'2028-02-26T12:00Z', facts:{visit:'Tomorrow at three'}};
  const folder = {facts:last.facts,calls:[
    {...last,id:'earlier',at:'2028-02-25T12:00Z'},last,{id:'other',facts:{address:'Broadway'}}
  ]};
  assert.deepEqual(filedVisit(folder,'later'),{quote:last.facts.visit,reference:last.at});
  for (const id of ['earlier','other','missing']) assert.equal(filedVisit(folder,id),null);
  last.incomplete = true;
  assert.equal(filedVisit(folder,'later'),null);
});

test('work orders use an app-created secondary calendar and reuse it on reconnect', async () => {
  const owner = 'tech@example.com';
  const items = [{id:owner,primary:true}, {id:'unrelated',description:'Personal'}];
  let created = 0;
  const send = async (url,options) => {
    if (options.method !== 'POST') return Response.json({items});
    assert.ok(url.endsWith('/calendars'));
    const calendar = JSON.parse(options.body);
    assert.equal(calendar.summary,'Wendy Work Orders');
    items.push({...calendar,id:'work-calendar',selected:true});
    created++;
    return Response.json({id:'work-calendar'});
  };
  await assert.rejects(workOrderCalendar('test','someone@example.com','client',send),/account shown/);
  assert.equal(created,0);
  await assert.rejects(workOrderCalendar('test',owner,'client',send,{createIfMissing:false}),/No Wendy/);
  assert.equal(created,0);
  const result = await workOrderCalendar('test',owner,'client',send);
  assert.deepEqual(result,{id:'work-calendar',owner,name:'Wendy Work Orders'});
  assert.deepEqual(await workOrderCalendar('test',owner,'client',send),{...result,visible:true});
  assert.equal(created,1);
  items.at(-1).description = 'Folio work orders (client).';
  assert.deepEqual(await workOrderCalendar('test',owner,'client',send),{...result,visible:true});
  assert.equal(created,1);
});

test('a callback files an accepted time and omits unanswered proposals and cancellations', async () => {
  const {acceptedCallbackVisit} = await import('../assistant/visit-tools.mjs');
  const yes = "Customer: Yes, let’s book next Wednesday at 10 AM.";
  assert.equal(acceptedCallbackVisit('Customer: Could we do Wednesday at 10 AM?', 'Wednesday at 10 AM'),'');
  assert.equal(acceptedCallbackVisit(yes,'10 AM'),"Yes, let's book next Wednesday at 10 AM.");
  assert.equal(acceptedCallbackVisit(yes,'next Wednesday at 10 AM'),'next Wednesday at 10 AM');
  assert.equal(acceptedCallbackVisit(yes,'Wednesday at 10 AM'),"Yes, let's book next Wednesday at 10 AM.");
  assert.equal(acceptedCallbackVisit(yes+"\nCustomer: Sorry, that doesn't work.",'next Wednesday at 10 AM'),'');
});

test('a successful write cannot report a missing, cancelled or wrong-time event as saved', async () => {
  const input = {id:'qa',workspaceKey:'x',calendarId:'qa@example.com',owner:'tester@example.com',token:'test',start:'2027-03-03T10:00'};
  for (const failure of ['missing','cancelled','wrong time']) {
    let event;
    const send = async (url,options) => {
      if (options.method === 'POST') {
        event = JSON.parse(options.body);
        return Response.json({...event,htmlLink:'https://calendar.google.com/calendar/event?eid=test'});
      }
      assert.equal(options.method,'GET');
      if (failure === 'missing') return new Response(null,{status:404});
      return Response.json({...event,htmlLink:'https://calendar.google.com/calendar/event?eid=test',
        status:failure === 'cancelled' ? 'cancelled' : 'confirmed',start:{dateTime:'2023-11-29T10:00:00Z'}});
    };
    await assert.rejects(saveVisit(input,send),/did not confirm/);
  }
  const existing = await readVisit(input,async (url,{method}) => {
    assert.equal(method,'GET');
    return Response.json({id:url.split('/').pop(),status:'confirmed',start:{dateTime:'2026-12-02T15:00:00Z'},
      htmlLink:'https://www.google.com/calendar/event?eid=abc'});
  });
  assert.equal(new URL(existing.htmlLink).searchParams.get('authuser'),input.owner);
});
