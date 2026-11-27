// Fictional English adaptations of a renovation intake. Clip captions are optional test inputs.
export const clips = {
  introduction: [
    [
      'Technician',
      'Thanks for calling. What is your name and where is the job?',
    ],
    [
      'Caller',
      'My name is Ben Chen. The job is in the Upper West Side, Manhattan, near Broadway and West Eighty-sixth Street. I am renovating the bathroom and kitchen in an older apartment.',
    ],
  ],
  symptoms: [
    ['Technician', 'What problems have you noticed?'],
    [
      'Caller',
      'There is no bathroom leak. The shower has low water pressure. The breaker trips when the microwave and kettle run together. We want to move the sink.',
    ],
  ],
  detailed: [
    [
      'Technician',
      'How far is the move? What about the panel and new appliances?',
    ],
    [
      'Caller',
      'The sink will move about two meters to the window wall. The panel looks old. I do not know its amperage. We are adding a dishwasher and might add an induction stove.',
    ],
  ],
  schedule: [
    ['Technician', 'When does the work start?'],
    [
      'Caller',
      'Demolition starts December fourteenth. We hope to finish by the end of January.',
    ],
    [
      'Technician',
      'Can I inspect the apartment next Wednesday at two in the afternoon?',
    ],
    [
      'Caller',
      'Yes, next Wednesday at two works. I will send the full street address later.',
    ],
  ],
  address: [
    ['Technician', 'Thanks for calling back. Which job is this?'],
    ['Caller', 'My name is Ben Chen. The job is in the Upper West Side, Manhattan. The full address is 128 West 86th Street, apartment 4B.'],
  ],
  contractor: [
    ['Technician', 'Who is coordinating demolition?'],
    ['Caller', 'Our general contractor is handling demolition.'],
  ],
};
export const paths = {
  callback: ['address'],
  busy: ['introduction', 'symptoms', 'schedule'],
  detailed: ['introduction', 'symptoms', 'detailed', 'contractor', 'schedule'],
};
export const caption = (path) =>
  path
    .flatMap((id) =>
      clips[id].map(([speaker, words]) => speaker + ': ' + words),
    )
    .join('\n');
