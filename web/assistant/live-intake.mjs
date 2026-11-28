import processor from './speech-worklet.txt';

function wav(pcm, rate) {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const bytes = new Uint8Array(header);
  function tag(offset, text) {
    bytes.set(new TextEncoder().encode(text), offset);
  }
  tag(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  return new Blob([header, Int16Array.from(pcm, x => Math.max(-1, Math.min(1, x)) * 32767)], {type: 'audio/wav'});
}

// Files play as one continuous input. Only PCM samples reach the speech detector.
export async function liveIntake(files, signal, { ready, transcribe, extract, heard, draft, progress, phone }) {
  const context = new AudioContext({sampleRate: 16000});
  const moduleUrl = URL.createObjectURL(new Blob([processor], {type: 'text/javascript'}));
  let capture, stream, detachPhone;
  let stopped = false;
  let recognition = Promise.resolve();
  let extraction = Promise.resolve();
  let history = '';
  let received = 0;
  let recognized = 0;
  let processed = 0;
  let ended = false;
  const notify = () => progress({received, recognized, processed, ended});
  let resolve, reject;
  const finished = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  finished.catch(() => {}); // A cancellation can occur during setup.
  const abort = () => reject(signal.reason);
  const captures = [];
  const turns = [];
  let finishedTracks = 0;
  const finishInput = () => captures.forEach(node => node.port.postMessage('finish'));
  signal.addEventListener('abort', abort, {once: true});
  try {
    await context.resume();
    await context.audioWorklet.addModule(moduleUrl);
    signal.throwIfAborted();
    function createCapture(speaker) {
      const node = new AudioWorkletNode(context, 'folio-speech', {
        channelCount:1, channelCountMode:'explicit', processorOptions:{turnTaking:!!speaker},
      });
      captures.push(node);
      node.connect(context.destination);
      node.port.onmessage = ({data}) => handleSegment(data,speaker);
      return node;
    }
    function handleSegment(data,speaker) {
      if (stopped || signal.aborted) return;
      if (data.end) {
        if (++finishedTracks < captures.length) return;
        ended = true;
        notify();
        recognition.then(() => extraction).then(resolve, reject);
        return;
      }
      received++;
      notify();
      recognition = recognition.then(async () => {
        if (stopped || signal.aborted) return;
        const text = await transcribe(wav(data.pcm, context.sampleRate));
        if (stopped || signal.aborted) return;
        const revision = ++recognized;
        notify();
        if (text) {
          turns.push({speaker,text,frame:data.startFrame});
          if (speaker) turns.sort((a,b)=>a.frame-b.frame);
          history = turns.map(turn => (turn.speaker ? turn.speaker + ': ' : '') + turn.text).join('\n');
          heard(history, turns.slice());
        }
        const snapshot = history;
        extraction = extraction.then(async () => {
          // When inference falls behind speech, the newest transcript includes the skipped updates.
          if (stopped || signal.aborted || revision < recognized) return;
          // After hangup, give the remaining audio priority and extract the final transcript once.
          if (ended && revision < received) return;
          if (phone && received - revision > 1) return;
          if (snapshot) {
            const facts = await extract(snapshot);
            if (stopped || signal.aborted) return;
            draft(facts);
          }
          processed = revision;
          notify();
        });
        extraction.catch(reject);
      });
      recognition.catch(reject);
    }
    capture = createCapture(phone ? 'Technician' : null);
    if (phone) {
      const channels = {local:capture, remote:createCapture('Customer')};
      const sources = new Map();
      const unsubscribe = phone.subscribe(streams => {
        for (const side of Object.keys(channels)) {
          const stream = streams[side];
          const previous = sources.get(side);
          if (stream === previous?.stream) continue;
          if (previous) {
            previous.node.disconnect();
            channels[side].port.postMessage('flush');
          }
          sources.delete(side);
          if (stream?.getAudioTracks().length) {
            const node = context.createMediaStreamSource(stream);
            node.connect(channels[side]);
            sources.set(side,{stream,node});
          }
        }
      });
      const end = () => {
        for (const {node} of sources.values()) node.disconnect();
        sources.clear();
        unsubscribe();
        finishInput();
      };
      phone.ended.addEventListener('abort', end, {once:true});
      detachPhone = () => {
        phone.ended.removeEventListener('abort',end);
        unsubscribe();
        for (const {node} of sources.values()) node.disconnect();
      };
      if (phone.ended.aborted) end();
    } else if (files.length) {
      const buffers = await Promise.all(files.map(async file => {
        let blob = file;
        if (!(file instanceof Blob)) {
          const res = await fetch(file, {signal});
          if (!res.ok) throw Error('Could not load the sample audio.');
          blob = await res.blob();
        }
        return context.decodeAudioData(await blob.arrayBuffer());
      }));
      signal.throwIfAborted();
      let start = context.currentTime + 0.05;
      for (const [i, buffer] of buffers.entries()) {
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(capture);
        source.connect(context.destination);
        if (i === buffers.length - 1) source.onended = finishInput;
        source.start(start);
        start += buffer.duration;
      }
    } else {
      stream = await navigator.mediaDevices.getUserMedia({audio: true});
      signal.throwIfAborted();
      context.createMediaStreamSource(stream).connect(capture);
      stream.getAudioTracks()[0].onended = finishInput;
    }
    ready(() => {
      stream?.getTracks().forEach(track => track.stop());
      finishInput();
    });
    await finished;
    if (!history) throw Error('No speech was detected. Try again with a clearer recording.');
  } finally {
    stopped = true;
    detachPhone?.();
    signal.removeEventListener('abort', abort);
    stream?.getTracks().forEach(track => track.stop());
    for (const node of captures) node.port.close();
    await context.close();
    URL.revokeObjectURL(moduleUrl);
  }
}
