const modes = ['length','surface'];
const surfaceOrientations = ['any','vertical'];
const units = ['m','cm','ft'];
const photoOptions = ['none','original','paired'];

const surveyFields = {
  mode:{type:'string',enum:modes},
  surfaceOrientation:{type:'string',enum:surfaceOrientations},
  unit:{type:'string',enum:units},
  photos:{type:'string',enum:photoOptions},
  keepSpace:{type:'boolean'},
  allowancePercent:{type:'number'},
  instructions:{type:'string'},
};

export const surveyToolSchema = {
  type:'object',
  properties:{
    title:{type:'string'},
    survey:{type:'object',properties:surveyFields,required:Object.keys(surveyFields)},
  },
  required:['title','survey'],
};

export const surveyInstructions = [
  'Design one custom field measurement tool for the Wendy iPhone app. Return its English title (1–80 characters) and one survey configuration.',
  'mode "length" measures two ARKit points. mode "surface" measures four corners around a flat surface in perimeter order, yielding all four edge lengths plus quadrilateral area. Use surface when length and area are both requested. The iPhone can suggest a visible rectangular outline with Find four corners for the operator to confirm, or the operator can aim and press Add corner for each point.',
  'For the front of a cabinet, door, wall, or other upright face, choose mode "surface" and surfaceOrientation "vertical" to measure width, height and front area. For a large face, instruct the operator to move between corners and add each real outer corner of the same face in perimeter order. Use surfaceOrientation "any" for other surveys and for two-point length. All dimensions come from measured corners.',
  'Set unit to m, cm, or ft according to the request (default m). allowancePercent adds the requested spare percentage to measured lengths (0–100, default 0). Preserving a scanned space means keepSpace true. Do not invent a material allowance for a request to remember the space.',
  'photos "paired" captures one original image and a copy with the measurement points overlaid. Use "original" for only a plain photo, "none" when photos are not requested. Set keepSpace true if asked to save the space for a later visit.',
  'Write short English instructions (1–400 characters) specific to the requested job, including how to place points in the chosen mode. Request text is the only input. No code or invented sensor readings.',
].join('\n');

function normalizedSurvey(value) {
  const orientation = value?.surfaceOrientation === undefined ? 'any' : value.surfaceOrientation;
  if (!value || !modes.includes(value.mode) || !units.includes(value.unit) ||
      !surfaceOrientations.includes(orientation) || (orientation === 'vertical' && value.mode !== 'surface') ||
      !photoOptions.includes(value.photos) || typeof value.keepSpace !== 'boolean' ||
      !Number.isFinite(value.allowancePercent) || value.allowancePercent < 0 || value.allowancePercent > 100 ||
      typeof value.instructions !== 'string' || !value.instructions.trim() || value.instructions.length > 400) {
    throw Error('The iPhone tool needs a valid measurement workflow. Try generating it again.');
  }
  return {mode:value.mode,surfaceOrientation:orientation,unit:value.unit,photos:value.photos,keepSpace:value.keepSpace,
    allowancePercent:value.allowancePercent,instructions:value.instructions.trim()};
}

// Also serialized into the sandboxed widget. Keep all dependencies inside the function.
export function formatSurveyResult(survey, result) {
  const edges = result?.edgeMeters;
  if (!Array.isArray(edges) || edges.length !== (survey.mode === 'surface' ? 4 : 1) ||
      !edges.every(value => Number.isFinite(value) && value > 0)) return '';
  const vertical = result.surfaceOrientation === 'vertical';
  if (vertical) {
    if (survey.mode !== 'surface' || ![result.widthMeters,result.heightMeters].every(value => Number.isFinite(value) && value > 0)) return '';
  } else if (survey.surfaceOrientation === 'vertical' || result.widthMeters !== undefined || result.heightMeters !== undefined ||
      (result.surfaceOrientation !== undefined && result.surfaceOrientation !== 'any')) return '';
  const factor = {m:1,cm:100,ft:1/0.3048}[survey.unit];
  const length = meters => (meters * factor).toFixed(2) + ' ' + survey.unit;
  const parts = [];
  const measured = edges.reduce((sum, meters) => sum + meters, 0);
  if (survey.mode === 'surface') {
    if (!Number.isFinite(result.areaSquareMeters) || result.areaSquareMeters <= 0) return '';
    if (vertical) parts.push('Width ' + length(result.widthMeters), 'Height ' + length(result.heightMeters));
    const areaLabel = vertical ? 'Front area ' : 'Area ';
    parts.push(areaLabel + (result.areaSquareMeters * factor * factor).toFixed(2) + ' ' + survey.unit + '²');
    parts.push('Edges ' + edges.map(length).join(' / '));
    parts.push('Perimeter ' + length(measured));
  } else {
    parts.push('Length ' + length(edges[0]));
  }
  if (survey.allowancePercent > 0) {
    const label = survey.mode === 'surface' ? 'Perimeter' : 'Length';
    parts.push(label + ' with ' + survey.allowancePercent + '% extra ' + length(measured * (1 + survey.allowancePercent / 100)));
  }
  return parts.join(' · ');
}

export function compileSurveyTool(tool) {
  if (typeof tool?.title !== 'string' || !tool.title.trim() || tool.title.length > 80) throw Error('The iPhone tool needs an English title of up to 80 characters.');
  const survey = normalizedSurvey(tool.survey);
  const escaped = survey.instructions.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const surfaceDescription = survey.surfaceOrientation === 'vertical' ? 'Four corners, width, height and front area' : 'Four edge lengths and surface area';
  const capabilities = [survey.mode === 'length' ? 'Two-point length' : surfaceDescription,
    survey.unit, ...(survey.photos === 'paired' ? ['Original and marked photos'] : survey.photos === 'original' ? ['Original photo'] : []),
    ...(survey.keepSpace ? ['Saved AR space'] : []),
    ...(survey.allowancePercent ? [survey.allowancePercent+'% extra length'] : [])].join(' · ');
  const preview = '<p>'+escaped+'</p><small>'+capabilities+'</small>';
  const code = 'function render(context, state) {\n' +
    '  const summary = ('+formatSurveyResult.toString()+')('+JSON.stringify(survey)+',state);\n' +
    '  return {state, summary, html:summary ? "<p>"+summary+"</p>" : '+JSON.stringify(preview)+'};\n}';
  return {title:tool.title.trim(),survey,code};
}
