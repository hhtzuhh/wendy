import {recordRows,templateRows} from './case-fields.mjs';

export function caseWidgetContext(folder, template) {
  const requested = new Set(folder.calls.flatMap(call => call.followUp || []));
  return {
    name: folder.name, area: folder.area, stage: folder.stage || 'Intake',
    facts: folder.facts,
    followUp: recordRows(template).filter(([id]) => requested.has(id) && !folder.facts[id])
      .map(([id, label, question]) => ({id, label, question})),
  };
}

export const previewCase = caseWidgetContext({
  name: 'Morgan', area: 'Chelsea, Manhattan', stage: 'Intake',
  facts: {name:'Morgan', area:'Chelsea, Manhattan', scope:'Move a kitchen sink'},
  calls: [{followUp:['address','move']}],
});

export const hoursExample = {
  title: 'Crew hours',
  code: `function render(context, state, action, fields) {
  if (action === 'calculate') {
    const crew = Math.max(0, Number(fields.crew) || 0);
    const hours = Math.max(0, Number(fields.hours) || 0);
    state = {crew, hours};
  }
  const crew = Number(state.crew) || 0;
  const hours = Number(state.hours) || 0;
  const html = '<label>People<input name="crew" type="number" value="' + crew + '"></label>' +
    '<label>Hours per person<input name="hours" type="number" value="' + hours + '"></label>' +
    '<button data-action="calculate">Calculate</button><p>Total labor: <strong>' +
    crew * hours + ' person-hours</strong></p>';
  return {html, state, summary: crew * hours + ' person-hours (' + crew + ' people × ' + hours + ' hours)'};
}`,
};

export function caseWidgetInstructions(template) {
  return [
    'Placement: the workspace tool dock with a selected case. context describes only the open case. Access context.facts by field ID. Missing keys are normal. context.followUp lists unresolved follow-up items explicitly recorded for this case; do not list every missing field.',
    'Case field dictionary: ' + JSON.stringify(Object.fromEntries(templateRows(template).map(([id,label]) => [id,label]))),
    'Fictional preview context: ' + JSON.stringify(previewCase),
    'Return all persistent results and user choices in state, a plain JSON object per case and widget. Use named text, date or number inputs and buttons with data-action for every change. For checklists use toggle buttons. Also return summary, a short plain-text result with its units for the work order. The host supplies Save to case. Read saved state on the initial render. Do not use data-select.',
    'Example runnable widget (implement the actual request): ' + hoursExample.code,
  ].join('\n');
}
