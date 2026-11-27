import { deviceModel } from './ai.mjs';
import { fields, supportedFacts } from './case-fields.mjs';

export async function transcribeSegment(audio, signal) {
  const options = {
    expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'audio' }],
    expectedOutputs: [{ type: 'text', languages: ['en'] }],
  };
  if (
    !globalThis.LanguageModel ||
    (await LanguageModel.availability(options)) !== 'available'
  ) {
    throw Error(
      'Local audio inference is unavailable. For the recorded demo, choose Sample captions to test local field extraction.',
    );
  }
  signal.throwIfAborted();
  const session = await LanguageModel.create({ ...options, signal });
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

const schema = {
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
};
export const caseModel = () => deviceModel(schema);
export async function extractCase(transcript, existingModel) {
  const model = existingModel || await caseModel();
  const { response } = await model.generateContent(
    [
      'You extract facts from English construction intake calls. Use only statements actually made. Ignore greetings, role-play coaching, unanswered questions and suggestions. Each value must be a short exact substring from the transcript. Use the latest stated correction for each field. Omit missing fields. Use one entry per field. Do not repeat the field name inside the value.',
      fields.map(([id, label]) => id + ' = ' + label).join('; '),
      'name: just the client name. area: just the neighborhood and city. address: full street address only; a nearby intersection or a promise to text an address does not count. move: only if distance is known. amps: only a stated numeric capacity. visit: only an accepted time. Distinguish confirmed appliances from possible items. Do not claim a completed survey or a sent quote based on a future plan. Keep negative symptoms, targets and uncertainty in the wording.',
      'Call transcript:\n' + transcript,
    ].join('\n'),
  );
  if (response.inferenceSource !== 'on_device')
    throw Error('Local extraction could not be verified.');
  const output = JSON.parse(response.text());
  if (!Array.isArray(output.facts))
    throw Error('No usable fields returned. Check the transcript and retry.');
  return supportedFacts(transcript, output.facts);
}
