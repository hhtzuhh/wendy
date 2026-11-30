import assert from 'node:assert/strict';
import test from 'node:test';
import {PhoneReceptionist, ReceptionistInput} from '../client/phone-receptionist.mjs';

test('accept with AI sends only AI speech to the phone and listens only to the remote stream', async t => {
  let speaker, capture;
  const remote = {}, microphone = {clone:()=>({employee:true})};
  const uplink = {stream:{}};
  class Context {
    sampleRate = 48000;
    destination = {};
    audioWorklet = {addModule:async()=>{}};
    resume() {}
    close() {}
    createMediaStreamDestination() {return uplink;}
    createMediaStreamSource(input) {
      assert.equal(input,remote);
      return {connect(){},disconnect(){}};
    }
    createBuffer(_,size,rate) {
      assert.equal(rate,8000);
      return {getChannelData:()=>new Float32Array(size)};
    }
    createBufferSource() {
      speaker = {connect:node=>assert.equal(node,uplink),disconnect(){},start(){}};
      return speaker;
    }
  }
  let retrySpeech, answers = 0, renderedAnswers = 0, spokenAnswers = 0;
  const runTurn = async data => {
    if(data.op==='voice') {
      if (data.text === 'Thank you.') {
        assert.equal(renderedAnswers,1);
        if (++spokenAnswers === 1) throw Error('Speech unavailable');
      }
      return {audio:'////'};
    }
    if(data.op==='answer') {
      answers++;
      assert.equal(data.target,'finish');
      assert.deepEqual(data.known,{});
      assert.equal(data.audio.type,'audio/wav');
      return {heard:'November 1st',changes:{finish:'November 1st'},next:null,reply:'Thank you.',deferred:[],attempts:{finish:1}};
    }
    return {next:'finish',reply:'When do you hope to finish?',deferred:[],attempts:{}};
  };
  globalThis.LanguageModel={availability:async ()=>'available'};
  t.after(()=>{delete globalThis.LanguageModel;});
  globalThis.AudioContext=Context;
  globalThis.AudioWorkletNode=class {
    port={close(){}};
    constructor(){ capture=this; }
    connect(){} disconnect(){}
  };
  t.after(()=>{delete globalThis.AudioContext; delete globalThis.AudioWorkletNode;});
  const processor=new ReceptionistInput();
  assert.deepEqual(await processor.createProcessedStream(microphone),{employee:true});
  let ended=false;
  const session=new PhoneReceptionist({runTurn,report(){},
    render(packet) { if (packet.heard) renderedAnswers++; },
    synthesize:async () => {throw Error('Speech unavailable');},
    complete(){ended=true;},
    failed(message,retry) {assert.equal(message,'Speech unavailable'); retrySpeech = retry;}
  });
  processor.session=session;
  assert.equal(await processor.createProcessedStream(microphone),uplink.stream);
  await session.prepare();
  session.attach(remote);
  await new Promise(resolve=>setImmediate(resolve));
  speaker.onended();
  capture.port.onmessage({data:{pcm:new Float32Array(4800).fill(0.1)}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(session.facts.finish,'November 1st');
  await retrySpeech();
  assert.equal(answers,1);
  assert.equal(renderedAnswers,1);
  assert.equal(session.transcript.filter(line => line.startsWith('Customer:')).length,1);
  speaker.onended();
  assert.equal(ended,true);
  session.close();
});

test('a slow answer plays one hold prompt and finishes it before speaking the reply', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  globalThis.AudioContext = class { createMediaStreamDestination() {return {};} };
  t.after(() => {delete globalThis.AudioContext;});
  const answer = Promise.withResolvers();
  const spoken = [];
  const packet = {heard:"I'm Mary.",changes:{name:'Mary'},reply:'How can I help?',deferred:[]};
  const session = new PhoneReceptionist({
    report(){},render(){},complete(){},failed:assert.fail,
    runTurn:async input => input.op === 'answer' ? answer.promise : {audio:'reply'},
    synthesize:async text => ({audio:text}),
  });
  const prompt = new EventTarget();
  session.playAudio = (audio, target, ended) => {
    spoken.push(audio);
    const speaker = audio === 'reply' ? new EventTarget() : prompt;
    speaker.addEventListener('ended', ended, {once:true});
    return speaker;
  };
  const slow = session.process({op:'answer'});
  t.mock.timers.tick(3499);
  assert.deepEqual(spoken,[]);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(4000);
  answer.resolve(packet);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(spoken,['One moment, please.']);
  assert.equal(session.facts.name,'Mary');
  prompt.dispatchEvent(new Event('ended'));
  await slow;
  await session.process({op:'answer'});
  t.mock.timers.tick(4000);
  assert.deepEqual(spoken,['One moment, please.','reply','reply']);
});
