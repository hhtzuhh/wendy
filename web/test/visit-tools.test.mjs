import test from 'node:test';
import assert from 'node:assert/strict';
import {mapLocation, localStart, proposeVisit, saveVisit, visitReference} from '../assistant/visit-tools.mjs';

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
  const input = {id:'d55eecdb-1986-4f54-8104-c6c8e081ed76',start:'2027-03-03T10:00',address:'100 W 23rd St, Manhattan',token:'test'};
  const requests = [];
  const send = async (url,options) => {
    requests.push({url,method:options.method,body:JSON.parse(options.body)});
    return requests.length === 2 ? new Response(null,{status:409})
      : Response.json({htmlLink:'https://calendar.google.com/'});
  };
  await saveVisit(input,send);
  assert.equal(await saveVisit({...input,start:'2027-03-03T11:00'},send),'https://calendar.google.com/');
  const [first,retry,edit] = requests;
  assert.equal(retry.body.id,first.body.id);
  assert.equal(edit.method,'PATCH');
  assert.ok(edit.url.endsWith('/'+first.body.id));
  assert.deepEqual(Object.keys(edit.body).sort(), ['end','location','start','summary']);
  assert.equal(new Date(edit.body.start.dateTime).getHours(),11);
  assert.equal(Date.parse(edit.body.end.dateTime)-Date.parse(edit.body.start.dateTime),3600000);
  await assert.rejects(saveVisit(input,async()=>new Response(null,{status:403})), /403/);
});
