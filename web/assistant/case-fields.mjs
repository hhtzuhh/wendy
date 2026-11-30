import defaultTemplate from './work-order.json' with {type:'json'};
export {defaultTemplate};

export const stages = [
  [
    'Intake',
    [
      ['name', 'Customer name', 'What name should I put on the job?'],
      ['area', 'Job location', 'Which neighborhood and city is the job in?'],
      ['scope', 'Reason for calling', 'What would you like the technician to look at?'],
    ],
  ],
  [
    'Before the site visit',
    [
      ['callbackNumber', 'Callback number', 'What number should the technician call?'],
      ['followupPreference', 'Follow-up preference', 'When would a callback or a site visit work for you?'],
      ['visit', 'Agreed site visit', 'What visit time works for both of us?'],
      ['visitNote', 'Visit note', 'What specific building access or preparation instructions did the customer give the technician?'],
      [
        'address',
        'Full street address',
        'What is the street address and unit for the visit?',
      ],
      ['start', 'Demolition starts', 'When does demolition start?'],
      ['finish', 'Target completion', 'When do you hope to finish?'],
      [
        'coordinator',
        'Other trades',
        'Who is coordinating demolition and access?',
      ],
    ],
  ],
  [
    'Site inspection',
    [
      ['leak', 'Leak reported', 'Has the customer noticed a leak?'],
      ['pressure', 'Water pressure', 'Where is the water pressure low?'],
      [
        'breaker',
        'Breaker trips',
        'Which appliances were running when the breaker tripped?',
      ],
      [
        'move',
        'Sink move distance',
        'How far and to which wall will the sink move?',
      ],
      [
        'panel',
        'Panel condition',
        'What condition is the electrical panel in?',
      ],
      ['amps', 'Panel amperage', 'What is the existing panel rating?'],
      [
        'appliances',
        'Planned appliances',
        'Which new appliances are definitely planned?',
      ],
      [
        'possible',
        'Possible appliances',
        'Are any additional appliances still being considered?',
      ],
    ],
  ],
  [
    'Before quoting',
    [
      [
        'survey',
        'Inspection completed',
        'Has the on-site inspection been completed?',
      ],
      ['estimate', 'Quote sent', 'Has a quote been issued?'],
      [
        'budget',
        'Customer budget',
        'What budget should the quote work within?',
      ],
    ],
  ],
];
export const fields = stages.flatMap(([, rows]) => rows);
export function templateRows(template = defaultTemplate) {
  return template.fields.map(({id,label,question,type}) => [id,label,question,type]);
}

export function numericValue(value) {
  const raw = String(value ?? '').trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
}

export function recordRows(template) {
  const rows = templateRows(template);
  const ids = new Set(rows.map(([id]) => id));
  return [...rows, ...fields.filter(([id]) => !ids.has(id))];
}

export function supportedFacts(transcript, items, allowed = fields) {
  const normalize = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
  const spoken = normalize(transcript);
  const facts = {};
  for (const item of items || []) {
    const quote = typeof item?.value === 'string' ? item.value.trim() : '';
    if (
      !allowed.some(([id]) => id === item?.field) ||
      !quote ||
      quote.length > 450 ||
      !spoken.includes(normalize(quote))
    )
      continue;
    if (
      [
        'name',
        'area',
        'address',
        'amps',
        'move',
        'visit',
        'survey',
        'estimate',
      ].includes(item.field) &&
      /\?|\b(unknown|not sure|do not know|don't know|later|will send)\b/i.test(
        quote,
      )
    )
      continue;
    if (
      item.field === 'amps' &&
      !/\b(?:\d+|hundred|fifty|sixty|eighty|two hundred)\s*(?:a\b|amps?\b|amperes?\b)/i.test(
        quote,
      )
    )
      continue;
    if (
      item.field === 'address' &&
      (!/\b\d+\s+\w+/.test(quote) ||
        /\b(?:near|corner of|intersection)\b/i.test(quote))
    )
      continue;
    if (item.field === 'visitNote') {
      const instruction = transcript.split(/(?<=[.!?])\s+|\n+/)
        .map(line => line.replace(/^(?:Customer|Caller):\s*/i, '').trim())
        .find(line => normalize(line).includes(normalize(quote)) &&
          /\b(?:entrance|door|bell|buzzer|access|check in|security|front desk|concierge|park(?:ing)?|gate|elevator|stairs|downstairs|upstairs|bring|prepare|clear|pets?)\b/i.test(line) &&
          !/\?|\b(?:maybe|might|not sure)\b/i.test(line) && line.length <= 450);
      if (instruction) facts.visitNote = instruction;
      continue;
    }
    if (
      item.field === 'move' &&
      !/\b(?:met(?:er|re)s?|feet|foot|inches|cm|ft)\b/i.test(quote)
    )
      continue;
    facts[item.field] = quote;
  }
  // Preserve negation and distance units when a shorter model excerpt omits them.
  const statements = transcript
    .split(/(?<=[.!?])\s+|\n+/)
    .map((line) =>
      line.replace(/^(?:Caller|Technician|Speaker \d+):\s*/i, '').trim(),
    )
    .filter((line) => line && line.length <= 450 && !line.endsWith('?'));
  const distances = statements.filter(
    (line) =>
      /\b(?:sink|basin|vanity)\b/i.test(line) &&
      /\b(?:move|relocat\w*)\b/i.test(line) &&
      /\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:met(?:re|er)s?|feet|foot|inches|cm|ft)\b/i.test(
        line,
      ) &&
      !/\b(?:if|could|maybe|possibly)\b/i.test(line),
  );
  if (allowed.some(([id]) => id === 'move') && distances.length === 1) facts.move = distances[0];
  const leaks = statements.filter((line) => /\bleak(?:s|ing)?\b/i.test(line));
  if (
    allowed.some(([id]) => id === 'leak') && leaks.length === 1 &&
    /\b(?:no|without)\s+(?:[a-z]+\s+){0,2}leaks?\b/i.test(leaks[0])
  )
    facts.leak = leaks[0];
  return facts;
}
