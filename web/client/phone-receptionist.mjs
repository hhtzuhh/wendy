import {createReceptionistTurn, synthesizeSpeech} from '../receptionist.mjs';
import {prepareAudioModel} from '../assistant/call-inference.mjs';
export {prepareAudioModel, audioModelStatus} from '../assistant/call-inference.mjs';
import {decodePhone, wav} from '../assistant/call-audio.mjs';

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

export class PhoneReceptionist {
  constructor({report, render, complete, failed, callerId, runTurn = createReceptionistTurn(report), synthesize = synthesizeSpeech}) {
    this.runTurn = runTurn;
    this.synthesize = synthesize;
    this.prompts = new Map();
    this.callerId = callerId;
    this.startedAt = new Date().toISOString();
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
    await prepareAudioModel(this.abort.signal, percent => this.report('Downloading Gemini Nano · ' + percent + '%'));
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
    clearTimeout(this.listenTimer);
  }
  playAudio(audio, target, ended) {
    const pcm = decodePhone(audio);
    const buffer = this.context.createBuffer(1, pcm.length, 8000);
    buffer.getChannelData(0).set(pcm);
    const speaker = this.context.createBufferSource();
    speaker.buffer = buffer;
    speaker.connect(target);
    speaker.onended = () => {
      speaker.disconnect();
      if (!this.abort.signal.aborted) ended?.();
    };
    speaker.start();
    return speaker;
  }
  async sayPrompt(text, stillNeeded) {
    try {
      let audio = this.prompts.get(text);
      if (!audio) {
        audio = this.synthesize(text, false, this.abort.signal);
        this.prompts.set(text, audio);
        audio.catch(() => this.prompts.delete(text));
      }
      const packet = await audio;
      if (stillNeeded() && !this.abort.signal.aborted)
        this.promptSpeaker = this.playAudio(packet.audio, this.uplink, () => { this.promptSpeaker = null; });
    } catch {
      // A courtesy prompt must never interrupt the caller’s turn.
    }
  }
  stopPrompt() {
    if (!this.promptSpeaker) return;
    this.promptSpeaker.onended = null;
    this.promptSpeaker.stop();
    this.promptSpeaker.disconnect();
    this.promptSpeaker = null;
  }
  listen() {
    this.stopListening();
    this.source = this.context.createMediaStreamSource(this.remote);
    const capture = new AudioWorkletNode(this.context,'folio-speech',{channelCount:1,channelCountMode:'explicit',processorOptions:{turnTaking:true}});
    this.capture = capture;
    this.source.connect(capture);
    capture.connect(this.context.destination); // This worklet outputs silence.
    this.report('Listening to the caller…');
    let detected = false;
    const listening = () => capture === this.capture && !this.abort.signal.aborted;
    this.listenTimer = setTimeout(() => {
      if (!listening() || detected) return;
      this.report('Waiting for speech from the caller’s phone…');
      void this.sayPrompt("I didn't hear you. Could you say that again?", () => listening() && !detected);
    }, 8000);
    capture.port.onmessage = ({data}) => {
      if (!listening()) return;
      if (data.speaking || data.pcm) {
        detected = true;
        clearTimeout(this.listenTimer);
        this.stopPrompt();
      }
      if (data.speaking) this.report('Hearing the caller…');
      if (!data.pcm) return;
      this.stopListening();
      void this.process({op:'answer', target:this.packet.next, question:this.packet.reply,
        pendingArea:this.packet.pendingArea, pendingFollowup:this.packet.pendingFollowup, known:this.facts, attempts:this.packet.attempts, deferred:this.deferred,
        audio:wav(data.pcm,this.context.sampleRate)});
    };
  }
  async process(input, resolved, allowHold = true) {
    const attempt = this.activeAttempt = {};
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, this.abort.signal]);
    const answering = input.op === 'answer';
    let waiting = true;
    const hold = answering && allowHold && setTimeout(() => {
      void this.sayPrompt('One moment, please.', () => waiting && !signal.aborted);
    }, 3500);
    const deadline = setTimeout(() => controller.abort(new Error('The receptionist timed out. Retry this step.')), 45000);
    let onAbort;
    try {
      if (!answering) this.report('AI is answering…');
      const interrupted = new Promise((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, {once:true});
      });
      if (!resolved) {
        resolved = await Promise.race([interrupted,
          this.runTurn({...input,startedAt:this.startedAt,callerId:this.callerId},signal)]);
        signal.throwIfAborted();
        this.packet = resolved;
        Object.assign(this.facts,resolved.changes);
        this.deferred = resolved.deferred;
        if (resolved.heard) this.transcript.push('Customer: '+resolved.heard);
        this.render(resolved,this.facts);
      }
      const packet = resolved;
      const {audio} = await Promise.race([interrupted,
        this.runTurn({op:'voice',text:packet.reply,next:packet.next},signal)]);
      waiting = false;
      if (this.promptSpeaker) {
        await Promise.race([interrupted, new Promise(resolve =>
          this.promptSpeaker.addEventListener('ended', resolve, {once:true}))]);
      }
      signal.throwIfAborted();
      this.transcript.push('AI receptionist: '+packet.reply);
      this.report('AI speaking to the caller…');
      this.playAudio(audio, this.uplink, () => {
        if (packet.next) this.listen();
        else this.complete();
      });
    } catch (error) {
      if (this.abort.signal.aborted) return;
      this.stopPrompt();
      const retry = () => {
        this.stopListening();
        this.stopPrompt();
        return this.process(input, resolved, false);
      };
      this.failed(error.message, retry);
      if (answering) {
        void this.sayPrompt("I'm having trouble processing that reply.",
          () => this.activeAttempt === attempt);
      }
    } finally {
      waiting = false;
      clearTimeout(hold);
      clearTimeout(deadline);
      signal.removeEventListener('abort', onAbort);
    }
  }
  close() {
    this.abort.abort();
    this.runTurn.close?.();
    this.stopPrompt();
    this.stopListening();
    void this.context.close();
  }
}
