import {numericValue} from './case-fields.mjs';
export const example = {
  title: 'Kitchen faucet replacement',
  notes: [
    {
      id: 'owner',
      title: 'Homeowner call',
      text: 'Go ahead if parts and labor together are $250 or less. The faucet must be installed by Thursday, December 3, before the tenant moves in.',
    },
    {
      id: 'supplier',
      title: 'Supply house call',
      text: 'The standard faucet is $165 and can be installed Saturday, December 5. The express option is $195 and can be installed Thursday, December 3. Labor is $80 either way.',
    },
  ],
  job: {
    budget: 250,
    labor: 80,
    deadline: '2026-12-03',
    quotes: [
      {
        id: 'standard',
        name: 'Standard faucet',
        parts: 165,
        installDate: '2026-12-05',
      },
      {
        id: 'express',
        name: 'Express faucet',
        parts: 195,
        installDate: '2026-12-03',
      },
    ],
  },
  selection: null,
  tools: [],
};
export function contextOf({ title, notes, job, selection, cases = [], workOrderTemplate }) {
  const numericFields = (workOrderTemplate?.fields || []).filter(field => field.type === 'number');
  return {
    title,
    notes,
    job,
    selection,
    cases: cases.map(({ id, name, area, stage, facts, calls }) => ({
      id,
      name,
      area,
      stage,
      facts,
      filedOn: calls.map(c => c.at).filter(Boolean).sort()[0]?.slice(0,10) || null,
      numbers: Object.fromEntries(numericFields.map(({id}) => [id,numericValue(facts[id])])
        .filter(([,value]) => value !== null)),
      callerIds: [...new Set(calls.map((c) => c.callerId).filter(Boolean))],
      callerNumbers: [...new Set(calls.map((c) => c.phone).filter(Boolean))],
    })),
  };
}
