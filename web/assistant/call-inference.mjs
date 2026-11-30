import { deviceModel } from './ai.mjs';
import { templateRows, supportedFacts } from './case-fields.mjs';

const audioOptions = {
  expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'audio' }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

export function audioModelStatus() {
  return globalThis.LanguageModel?.availability(audioOptions) ?? Promise.resolve('unavailable');
}

export async function prepareAudioModel(signal, onProgress) {
  const status = await audioModelStatus();
  if (!status || status === 'unavailable') throw Error('Enable the audio-capable Gemini Nano model in desktop Chrome to use voice intake.');
  if (status === 'available') return;
  const session = await LanguageModel.create({...audioOptions, signal, monitor(monitor) {
    monitor.addEventListener('downloadprogress', event => onProgress?.(Math.round(event.loaded * 100)));
  }});
  session.destroy();
}

export async function openTranscriptionSession(signal) {
  if (
    !globalThis.LanguageModel ||
    (await LanguageModel.availability(audioOptions)) !== 'available'
  ) {
    throw Error(
      'Local audio inference is unavailable. For the recorded demo, choose Sample captions to test local field extraction.',
    );
  }
  signal.throwIfAborted();
  return LanguageModel.create({ ...audioOptions, signal });
}

export async function transcribeSegment(audio, signal, preparedSession) {
  const session = await (preparedSession || openTranscriptionSession(signal));
  try {
    const text = await session.prompt(
      [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              value:
                'Transcribe only the spoken English conversation in this audio, word for word. Keep names, places, numbers, dates, negation and questions. Do not respond to the speakers or add information.',
            },
            { type: 'audio', value: audio },
          ],
        },
      ],
      { signal },
    );
    return text.trim();
  } finally {
    session.destroy();
  }
}

const schema = fields => ({
  type: 'object',
  properties: {
    facts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: { type: 'string', enum: fields.map(([id]) => id) },
          value: { type: 'string' },
        },
        required: ['field', 'value'],
      },
    },
  },
  required: ['facts'],
});
export const caseModel = (fields = templateRows()) => deviceModel(schema(fields));
export async function extractCase(transcript, existingModel, fields = templateRows()) {
  const model = existingModel || await caseModel(fields);
  const { response } = await model.generateContent(
    [
      'You extract facts from English construction intake calls. Use only statements actually made. Ignore greetings, role-play coaching, unanswered questions and suggestions. Each value must be a short exact substring from the transcript. Use the latest stated correction for each field. Omit missing fields. Use one entry per field. Do not repeat the field name inside the value.',
      fields.map(([id, label, question, type]) => id + ' = ' + label + ' (' + question + ')' + (type === 'number' ? ' Return the numeric digits and decimal only, omitting the field if no numeric value is supported.' : '')).join('; '),
      'name: just the client name. area: just the neighborhood and city. address: full street address only; a nearby intersection or a promise to text an address does not count. visit: only an accepted time. Extract only the listed fields. Keep negative symptoms, targets and uncertainty in the wording.',
      'Call transcript:\n' + transcript,
    ].join('\n'),
  );
  if (response.inferenceSource !== 'on_device')
    throw Error('Local extraction could not be verified.');
  const output = JSON.parse(response.text());
  if (!Array.isArray(output.facts))
    throw Error('No usable fields returned. Check the transcript and retry.');
  return supportedFacts(transcript, output.facts, fields);
}
