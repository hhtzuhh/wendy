import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { getVoiceStreams } from '../client/streams.mjs';

test('ring, accept, acquire two streams, hang up, reject and handle caller cancellation', async t => {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: '', querySelector: () => element(id + '-button') });
    return elements.get(id);
  };
  let device;
  class Device extends EventEmitter {
    constructor() { super(); device = this; }
    async register() { this.emit('registered'); }
    destroy() { this.emit('unregistered'); }
    updateToken(token) { this.updated = token; }
  }
  class Call extends EventEmitter {
    parameters = {From:'+12025550101',CallSid:'CA'+'a'.repeat(32)};
    accept() { this.emit('accept'); }
    reject() { this.emit('reject'); }
    disconnect() { this.emit('disconnect'); }
    getLocalStream() { return this.local; }
    getRemoteStream() { return this.remote; }
  }
  globalThis.Twilio = { Device };
  globalThis.document = {getElementById:element, body:{classList:{add(){}}}, querySelector:()=>({})};
  globalThis.ResizeObserver = class {observe(){}};
  t.after(()=>{ delete globalThis.ResizeObserver; });
  globalThis.window = new EventTarget();
  window.parent = {postMessage(){}};
  window.frameElement = new EventTarget();
  let observation;
  window.frameElement.addEventListener('folio-human-call',event=>{observation=event.detail;});
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{hash:'#embedded=1&w='+'f'.repeat(32)}});
  t.after(()=>{if(previousLocation) Object.defineProperty(globalThis,'location',previousLocation); else delete globalThis.location;});
  const received=[];
  t.mock.method(globalThis, 'fetch', async (url,options) => {
    if(url === '/api/workspace') { received.push(JSON.parse(options.body));return Response.json({}); }
    return Response.json({identity:'desk',token:'fixture-token'});
  });
  await import('../client/desk.mjs');
  element('code').value = 'employee';
  await element('login').onsubmit({preventDefault(){}});
  assert.match(element('registration').textContent, /Available as desk/);
  const call = new Call();
  device.emit('incoming', call);
  assert.equal(element('call-status').textContent,'Incoming call from 202•••••••');
  assert.equal(element('accept').disabled, false);
  element('accept').onclick();
  assert.equal(element('end').disabled, false);
  assert.equal(observation.metadata.id,call.parameters.CallSid);
  assert.equal(observation.metadata.phone,'202•••••••');
  assert.equal(element('call-status').textContent,'Connected to 202•••••••');
  let pair;
  const detach = observation.subscribe(streams=>{pair=streams;});
  call.local = {getAudioTracks:()=>[{readyState:'live'}]};
  call.remote = {getAudioTracks:()=>[{readyState:'live'}]};
  call.emit('audio');
  assert.deepEqual(getVoiceStreams(), {local:call.local,remote:call.remote});
  assert.deepEqual(pair,{local:call.local,remote:call.remote});
  element('end').onclick();
  assert.equal(observation.ended.aborted,true);
  detach();
  assert.deepEqual(getVoiceStreams(), {local:null,remote:null});
  device.emit('incoming',new Call());
  element('reject').onclick();
  assert.match(element('call-status').textContent, /declined/);
  const pending = new Call();
  device.emit('incoming',pending);
  pending.emit('cancel');
  assert.equal(element('accept').disabled, true);
  device.emit('tokenWillExpire');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(device.updated,'fixture-token');
  element('offline').onclick();
  assert.equal(element('registration').textContent,'Offline');
  assert.equal(received.length,1);
  assert.equal(received[0].type,'incoming-call');
  assert.equal(received[0].call.id,call.parameters.CallSid);
  assert.equal(received[0].call.phone,call.parameters.From);
});
