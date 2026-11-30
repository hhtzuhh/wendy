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
  let device, outbound, input, output;
  globalThis.Option = class { constructor(text,value) { this.text=text; this.value=value; } };
  t.after(()=>{delete globalThis.Option;});
  element('return-list').replaceChildren = function(...options) { this.options=options; this.value=options[0]?.value || ''; };
  class Device extends EventEmitter {
    audio = {addProcessor:async (processor,remote) => {
      if (remote) output = processor; else input = processor;
    }};
    constructor() { super(); device = this; }
    async connect({params}) {
      assert.deepEqual(params,{ReturnCall:'CA'+'a'.repeat(32)});
      outbound = new Call();
      outbound.parameters = {CallSid:'CA'+'b'.repeat(32)};
      return outbound;
    }
    async register() { this.emit('registered'); }
    destroy() { this.emit('unregistered'); }
    updateToken(token) { this.updated = token; }
  }
  class Call extends EventEmitter {
    parameters = {From:'+12025550101',CallSid:'CA'+'a'.repeat(32)};
    mute(value) { this.muted = value; }
    status() { return 'connecting'; }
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
    if(url === '/api/workspace') {
      if (options.body) { received.push(JSON.parse(options.body)); return Response.json({}); }
      const call = {source:'twilio',phone:'+12025550101',at:'2026-11-30T08:22:24Z'};
      return Response.json({cases:[
        {name:'Eric',area:'Chelsea',calls:[{...call,id:'CA'+'a'.repeat(32)}]},
        {name:'Mary',area:'SoHo',calls:[{...call,id:'CA'+'c'.repeat(32)}]},
        {name:'Hidden',hiddenFromCaseList:true,calls:[{...call,id:'CA'+'d'.repeat(32)}]},
      ]});
    }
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
  element('microphone').onclick();
  assert.equal(call.muted,true);
  assert.equal(element('local').textContent,'Muted');
  assert.deepEqual(pair,{local:null,remote:call.remote});
  element('microphone').onclick();
  assert.equal(call.muted,false);
  assert.deepEqual(pair,{local:call.local,remote:call.remote});
  const track = {enabled:true};
  const speakerTrack = {enabled:true,stop(){}};
  const originalMic = {getAudioTracks:()=>[track],clone:()=>call.local};
  await input.createProcessedStream(originalMic);
  const playback = await output.createProcessedStream({clone:()=>({getAudioTracks:()=>[speakerTrack],getTracks:()=>[speakerTrack]})});
  element('customer').onclick();
  assert.equal(speakerTrack.enabled,false);
  assert.equal(call.muted,true);
  assert.deepEqual(pair,{local:null,remote:call.remote});
  element('business').onclick();
  assert.equal(call.muted,true);
  assert.equal(speakerTrack.enabled,false);
  assert.deepEqual(pair,{local:originalMic,remote:null});
  assert.equal(track.enabled,true);
  element('two-way').onclick();
  assert.equal(call.muted,false);
  assert.equal(speakerTrack.enabled,true);
  assert.deepEqual(pair,{local:call.local,remote:call.remote});
  await output.destroyProcessedStream(playback);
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
  element('microphone').onclick();
  const choices = element('return-list').options;
  assert.equal(choices.length,2);
  assert.ok(choices.some(option => option.text.startsWith('Mary · SoHo')));
  element('return-list').value = choices.find(option => option.text.startsWith('Eric · Chelsea')).value;
  await element('return-call').onclick();
  assert.equal(outbound.muted,true);
  outbound.emit('accept');
  assert.equal(element('call-status').textContent,'Connected to 202•••••••');
  assert.equal(observation.metadata.returnOf,call.parameters.CallSid);
  element('end').onclick();
  device.emit('tokenWillExpire');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(device.updated,'fixture-token');
  element('offline').onclick();
  assert.equal(element('registration').textContent,'Offline');
  assert.equal(received.length,2);
  assert.equal(received[0].type,'incoming-call');
  assert.equal(received[0].call.id,call.parameters.CallSid);
  assert.equal(received[0].call.phone,call.parameters.From);
});
