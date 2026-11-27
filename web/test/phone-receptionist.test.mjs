import assert from 'node:assert/strict';
import test from 'node:test';
import {encodePhone, PhoneReceptionist, ReceptionistInput} from '../client/phone-receptionist.mjs';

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
  t.mock.method(globalThis,'fetch',async (_url,opts)=>{
    const data = JSON.parse(opts.body);
    if(data.op==='answer') {
      assert.equal(data.target,'finish');
      assert.deepEqual(data.known,{});
      assert.ok(data.audio.length);
      return Response.json({heard:'November 1st',changes:{finish:'November 1st'},next:null,reply:'Thank you.',audio:'////',deferred:[],attempts:{finish:1}});
    }
    return Response.json({next:'finish',reply:'When do you hope to finish?',audio:'////',deferred:[],attempts:{}});
  });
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
  const session=new PhoneReceptionist({report(){},render(){},complete(){ended=true;},failed:assert.fail});
  processor.session=session;
  assert.equal(await processor.createProcessedStream(microphone),uplink.stream);
  await session.prepare();
  session.attach(remote);
  await new Promise(resolve=>setImmediate(resolve));
  speaker.onended();
  capture.port.onmessage({data:{pcm:new Float32Array(4800).fill(0.1)}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(session.facts.finish,'November 1st');
  speaker.onended();
  assert.equal(ended,true);
  session.close();
  assert.deepEqual([...Buffer.from(encodePhone(new Float32Array(480),48000),'base64')],Array(80).fill(255));
});
