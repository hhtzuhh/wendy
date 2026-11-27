// Same-origin consumers can subscribe to changes or read the current pair immediately.
// Twilio owns the tracks; consumers should detach their processing nodes on change.
export const voiceAudio = new EventTarget();
let streams = Object.freeze({ local: null, remote: null });
export const getVoiceStreams = () => streams;

export function publishStreams(local = null, remote = null) {
  if (local === streams.local && remote === streams.remote) return;
  streams = Object.freeze({ local, remote });
  voiceAudio.dispatchEvent(new CustomEvent('change', { detail: streams }));
}
