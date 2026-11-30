import test from 'node:test';
import assert from 'node:assert/strict';
import {workOrderCalendar, calendarEmbedUrl, mapLocation, localStart, proposeVisit, saveVisit, visitReference} from '../assistant/visit-tools.mjs';

test('a filed visit uses its originating call and only a street address produces a map', () => {
  const folder = {facts:{visit:'tomorrow at two'},calls:[
    {at:'2027-03-02T12:00:00Z',facts:{visit:'tomorrow at two'}},
    {at:'2027-03-05T09:00:00Z',facts:{scope:'Repair'}}]};
  assert.equal(visitReference(folder), folder.calls[0].at);
  assert.equal(mapLocation({area:'Chelsea'}), '');
  assert.equal(mapLocation({address:'100 W 23rd St',area:'Manhattan'}), '100 W 23rd St, Manhattan');
  assert.equal(localStart('2027-02-30T13:00'), null);
});

test('local scheduling rejects invalid model dates and cloud inference', async () => {
  const model = source => ({generateContent:async () => ({response:{
    inferenceSource:source, text:() => '{"start":"2027-02-30T10:00"}'
  }})});
  assert.equal(await proposeVisit('tomorrow at ten','2027-02-28T12:00:00Z',model('on_device')), '');
  await assert.rejects(proposeVisit('tomorrow at ten','2027-02-28T12:00:00Z',model('in_cloud')), /on-device/);
});

test('a corrected appointment updates the original Calendar event with minimal visit data', async () => {
  const input = {id:'d55eecdb-1986-4f54-8104-c6c8e081ed76',start:'2027-03-03T10:00',address:'100 W 23rd St, Manhattan',customer:'Taylor',calendarId:'work@example.com',token:'test'};
  const requests = [];
  const send = async (url,options) => {
    requests.push({url,method:options.method,body:JSON.parse(options.body)});
    return requests.length === 2 ? new Response(null,{status:409})
      : Response.json({htmlLink:'https://calendar.google.com/'});
  };
  await saveVisit(input,send);
  assert.equal(await saveVisit({...input,start:'2027-03-03T11:00'},send),'https://calendar.google.com/');
  const [first,retry,edit] = requests;
  assert.equal(first.body.id, 'f01d55eecdb19864f548104c6c8e081ed76');
  assert.equal(retry.body.id,first.body.id);
  assert.equal(edit.method,'PATCH');
  assert.equal(edit.body.summary,'Site visit · Taylor');
  assert.match(edit.body.description,/Open in Google Maps/);
  assert.match(edit.body.description,/query=100\+W\+23rd\+St/);
  assert.ok(edit.url.endsWith('/'+first.body.id));
  assert.deepEqual(Object.keys(edit.body).sort(), ['description','end','location','start','summary']);
  assert.equal(new Date(edit.body.start.dateTime).getHours(),11);
  assert.equal(Date.parse(edit.body.end.dateTime)-Date.parse(edit.body.start.dateTime),3600000);
  await assert.rejects(saveVisit(input,async()=>new Response(null,{status:403})), /403/);
});

test('a sample case can be scheduled before the address is known and updated when confirmed', async () => {
  const input = {id:'sample-case-8', workspaceKey:'workspace-a', calendarId:'work@example.com', start:'2026-11-28T14:32', token:'test'};
  const events = new Map();
  const send = async (url, options) => {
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
  await saveVisit({calendarId, token:'test', workspaceKey:'sample', id:'sample-case-1', start:'2028-02-29T09:00'},
    async url => {
      assert.ok(url.endsWith('/'+encodeURIComponent(calendarId)+'/events'));
      return Response.json({});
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
    items.push({...calendar,id:'work-calendar'});
    created++;
    return Response.json({id:'work-calendar'});
  };
  await assert.rejects(workOrderCalendar('test','someone@example.com','client',send),/account shown/);
  assert.equal(created,0);
  const result = await workOrderCalendar('test',owner,'client',send);
  assert.deepEqual(result,{id:'work-calendar',owner});
  assert.deepEqual(await workOrderCalendar('test',owner,'client',send),result);
  assert.equal(created,1);
  items.at(-1).description = 'Folio work orders (client).';
  assert.deepEqual(await workOrderCalendar('test',owner,'client',send),result);
  assert.equal(created,1);
});
