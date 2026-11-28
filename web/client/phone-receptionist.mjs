// Twilio owns its microphone and remote tracks. Only synthesized speech feeds the AI uplink.
export class ReceptionistInput {
  session = null;
  microphoneMuted = false;
  solo = false;
  microphone = null;
  processed = null;
  async createProcessedStream(microphone) {
    if (this.session) return this.session.uplink.stream;
    this.microphone = microphone;
    const stream = this.processed = microphone.clone();
    if (this.microphoneMuted || this.solo) {
      for (const track of stream.getAudioTracks()) track.enabled = false;
    }
    return stream;
  }
  async destroyProcessedStream(stream) {
    if (this.processed === stream) this.processed = this.microphone = null;
    for (const track of stream.getTracks()) track.stop();
  }
}

// Twilio plays these clones. The original remote stream stays available to transcription.
export class CallPlayback {
  outputs = new Set();
  muted = false;
  setMuted(muted) {
    this.muted = muted;
    for (const stream of this.outputs) {
      for (const track of stream.getAudioTracks()) track.enabled = !muted;
    }
  }
  async createProcessedStream(remote) {
    const output = remote.clone();
    this.outputs.add(output);
    for (const track of output.getAudioTracks()) track.enabled = !this.muted;
    return output;
  }
  async destroyProcessedStream(output) {
    this.outputs.delete(output);
    for (const track of output.getTracks()) track.stop();
  }
}

export function encodePhone(pcm, rate) {
  const bytes = [];
  for (let i = 0; i < pcm.length; i += rate / 8000) {
    const end = Math.min(pcm.length, Math.floor(i + rate / 8000));
    let sum = 0;
    for (let j = Math.floor(i); j < end; j++) sum += pcm[j];
    let sample = Math.round(32767 * sum / Math.max(1, end - Math.floor(i)));
    const sign = sample < 0 ? 128 : 0;
    sample = Math.min(32635, Math.abs(sample)) + 132;
    const exp = Math.max(0, Math.floor(Math.log2(sample)) - 7);
    bytes.push(255 ^ (sign | (exp << 4) | ((sample >> (exp + 3)) & 15)));
  }
  let data = '';
  for (const byte of bytes) data += String.fromCharCode(byte);
  return btoa(data);
}
async function api(data, signal) {
  const res = await fetch('/api/receptionist', {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal});
  const packet = await res.json();
  if (!res.ok) throw Error(packet.error || 'The receptionist is unavailable.');
  return packet;
}

export class PhoneReceptionist {
  constructor({report, render, complete, failed, callerId}) {
    this.callerId = callerId;
    this.report = report;
    this.render = render;
    this.complete = complete;
    this.failed = failed;
    this.context = new AudioContext();
    this.uplink = this.context.createMediaStreamDestination();
    this.abort = new AbortController();
    this.facts = {};
    this.transcript = [];
    this.deferred = [];
  }
  async prepare() {
    await this.context.resume();
    await this.context.audioWorklet.addModule('/phone-capture.js');
  }
  attach(stream) {
    if (this.remote === stream || this.abort.signal.aborted) return;
    this.remote = stream;
    if (!this.started) {
      this.started = true;
      void this.process({op:'start'});
    } else if (this.capture) this.listen();
  }
  stopListening() {
    this.source?.disconnect();
    this.capture?.disconnect();
    this.capture?.port.close();
    this.capture = null;
  }
  listen() {
    this.stopListening();
    this.source = this.context.createMediaStreamSource(this.remote);
    const capture = new AudioWorkletNode(this.context,'folio-speech',{channelCount:1,channelCountMode:'explicit',processorOptions:{turnTaking:true}});
    this.capture = capture;
    this.source.connect(capture);
    capture.connect(this.context.destination); // This worklet outputs silence.
    this.report('Listening to the caller…');
    capture.port.onmessage = ({data}) => {
      if (capture !== this.capture || !data.pcm || this.abort.signal.aborted) return;
      this.stopListening();
      void this.process({op:'answer', target:this.packet.next, question:this.packet.reply,
        known:this.facts, attempts:this.packet.attempts, deferred:this.deferred,
        audio:encodePhone(data.pcm,this.context.sampleRate)});
    };
  }
  async process(input) {
    const signal = this.abort.signal;
    try {
      this.report(input.op === 'start' ? 'AI is answering…' : 'Checking the intake form…');
      const packet = await api({...input,callerId:this.callerId},signal);
      if (signal.aborted) return;
      this.packet = packet;
      Object.assign(this.facts,packet.changes);
      this.deferred = packet.deferred;
      if (packet.heard) this.transcript.push('Customer: '+packet.heard);
      this.transcript.push('AI receptionist: '+packet.reply);
      this.render(packet,this.facts);
      const raw = atob(packet.audio);
      const buffer = this.context.createBuffer(1,raw.length,8000);
      const pcm = buffer.getChannelData(0);
      for (let i=0;i<raw.length;i++) {
        const value = 255 ^ raw.charCodeAt(i);
        const mag = (((value & 15)*8+132) << ((value>>4)&7))-132;
        pcm[i] = (value & 128 ? -mag : mag)/32768;
      }
      const speaker = this.context.createBufferSource();
      speaker.buffer = buffer;
      speaker.connect(this.uplink);
      speaker.onended = () => {
        speaker.disconnect();
        if (signal.aborted) return;
        if (packet.next) this.listen();
        else this.complete();
      };
      this.report('AI speaking to the caller…');
      speaker.start();
    } catch (error) {
      if (!signal.aborted) this.failed(error.message, () => this.process(input));
    }
  }
  close() {
    this.abort.abort();
    this.stopListening();
    void this.context.close();
  }
}
