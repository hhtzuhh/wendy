import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

test('continuous audio splits on pauses, bounds uninterrupted speech, and flushes a final phrase', async () => {
  const events = [];
  let Processor;
  const source = await readFile(new URL('../assistant/speech-worklet.txt', import.meta.url), 'utf8');
  vm.runInNewContext(source, {
    sampleRate: 16000,
    AudioWorkletProcessor: class {
      port = { postMessage: event => events.push(event) };
    },
    registerProcessor: (_, implementation) => { Processor = implementation; },
  });
  const detector = new Processor();
  function feed(ms, level) {
    const frame = new Float32Array(128).fill(level);
    for (let time = 0; time < ms; time += 8) detector.process([[frame]]);
  }
  feed(1500, 0);
  feed(240, 0.1);
  feed(120, 0);
  feed(200, 0.1);
  assert.equal(events.length, 0);
  feed(400, 0);
  assert.equal(events.length, 1);
  assert.ok(events[0].pcm.length < 16000 * 1.2);
  feed(240,0.1);
  detector.port.onmessage({data:'flush'});
  assert.ok(events.pop().pcm.length);
  assert.equal(detector.done,false);
  feed(12500, 0.1);
  assert.equal(events.length, 2);
  detector.port.onmessage();
  assert.ok(events[2].pcm.length > 0);
  assert.equal(events[3].end, true);
});

test('phone intake detects quiet callers and completes their reply when input frames stop', async () => {
  let Processor;
  const messages = [];
  const source = await readFile(new URL('../assistant/speech-worklet.txt', import.meta.url), 'utf8');
  vm.runInNewContext(source, {
    sampleRate:16000,
    AudioWorkletProcessor:class { port = {postMessage:message => messages.push(message)}; },
    registerProcessor:(_, implementation) => { Processor = implementation; },
  });
  const detector = new Processor({processorOptions:{turnTaking:true}});
  const frame = new Float32Array(128);
  for (let i = 0; i < 100; i++) detector.process([[frame.fill(0.0003)]]);
  assert.equal(messages.length, 0);
  for (let i = 0; i < 60; i++) detector.process([[frame.fill(0.005)]]);
  assert.deepEqual(messages.map(message => message.speaking), [true]);
  for (let i = 0; i < 100; i++) detector.process([[]], [[frame]]);
  assert.equal(messages.length, 2);
  assert.ok(messages[1].pcm.length >= 60 * 128);
});

test('a local schedule conflict updates when the two speakers settle on a different time',async () => {
  const {visitCheck} = await import('../assistant/visit-check.mjs');
  const turns = [{speaker:'Customer',text:'Could you come Thursday at three?'}];
  assert.match(visitCheck(turns),/overlaps.*4:00 PM/);
  turns.push({speaker:'Technician',text:'How about four?'});
  assert.match(visitCheck(turns),/4:00 PM.*Available/);
  turns.push({speaker:'Customer',text:'Four works for me.'});
  assert.match(visitCheck(turns),/4:00 PM.*Customer agreed/);
});

test('phone capture isolates speaker audio and drains both final phrases in speaking order',async t=>{
  const {build} = await import('esbuild');
  const result = await build({entryPoints:[new URL('../assistant/live-intake.mjs',import.meta.url).pathname],
    bundle:true,format:'esm',write:false});
  const {liveIntake} = await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
  const connections = new Map();
  globalThis.AudioContext = class {
    sampleRate=16000; destination={}; audioWorklet={addModule:async()=>{}};
    async resume(){} async close(){}
    createMediaStreamSource(stream) {return {connect:node=>connections.set(stream,node),disconnect(){}};}
  };
  globalThis.AudioWorkletNode = class {
    connect(){}
    port={postMessage:()=>queueMicrotask(()=>this.port.onmessage({data:{end:true}})),close(){}};
  };
  t.after(()=>{delete globalThis.AudioContext;delete globalThis.AudioWorkletNode;});
  const local={getAudioTracks:()=>[{}]},remote={getAudioTracks:()=>[{}]},end=new AbortController();
  let history;
  const progress = [], extracted = [];
  await liveIntake([],new AbortController().signal,{
    phone:{ended:end.signal,subscribe(fn){fn({local,remote});return ()=>{};}},
    ready(){
      assert.notEqual(connections.get(local),connections.get(remote));
      connections.get(local).port.onmessage({data:{pcm:new Float32Array([0.5]),startFrame:200}});
      connections.get(remote).port.onmessage({data:{pcm:new Float32Array([-0.5]),startFrame:100}});
      end.abort();
    },
    async transcribe(wav){return new DataView(await wav.arrayBuffer()).getInt16(44,true)>0?'Four?':'Thursday at three.';},
    heard(text){history=text;},extract:async text=>{extracted.push(text);return {};},draft(){},progress:state=>progress.push(state),
  });
  assert.equal(history,'Customer: Thursday at three.\nTechnician: Four?');
  assert.deepEqual(extracted,[history]);
  assert.ok(progress.some(p=>p.ended && p.recognized===1 && p.processed===0));
  assert.deepEqual(progress.at(-1),{received:2,recognized:2,processed:2,ended:true});
});
