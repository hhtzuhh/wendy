export function wav(pcm, rate) {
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

export function decodePhone(encoded) {
  const bytes = atob(encoded);
  const samples = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const value = 255 ^ bytes.charCodeAt(i);
    const magnitude = (((value & 15) * 8 + 132) << ((value >> 4) & 7)) - 132;
    samples[i] = (value & 128 ? -magnitude : magnitude) / 32768;
  }
  return samples;
}
