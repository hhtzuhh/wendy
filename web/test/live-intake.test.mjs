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
  feed(12500, 0.1);
  assert.equal(events.length, 2);
  detector.port.onmessage();
  assert.ok(events[2].pcm.length > 0);
  assert.equal(events[3].end, true);
});
