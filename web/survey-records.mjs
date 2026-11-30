import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {formatSurveyResult} from './assistant/field-survey.mjs';

export function surveyMediaDirectory(dir, workspaceId, caseId) {
  const caseKey = createHash('sha256').update(caseId).digest('hex');
  return join(dir, 'survey-media', workspaceId, caseKey);
}

export function prepareSurvey(workspace, op) {
  const folder = workspace?.cases?.find(item => item.id === op.caseId);
  const tool = workspace?.caseWidgets?.find(item => item.id === op.widgetId && !item.removed);
  if (!folder || !tool?.survey || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(op.captureId)) {
    throw Error('Select a case and an installed iPhone tool.');
  }
  const {meters,edgeMeters,areaSquareMeters,points,spaceSaved,surfaceOrientation,widthMeters,heightMeters} = op.measurement || {};
  const corners = tool.survey.mode === 'surface' ? 4 : 2;
  if (!Array.isArray(points) || points.length !== corners ||
      !points.every(point => ['x','y','z'].every(axis => Number.isFinite(point?.[axis]))) ||
      !Number.isFinite(meters) || meters <= 0) throw Error('Invalid ARKit measurement points.');
  const measurement = {meters,edgeMeters,points:points.map(({x,y,z}) => ({x,y,z})),spaceSaved:spaceSaved === true};
  if (corners === 4) measurement.areaSquareMeters = areaSquareMeters;
  if (surfaceOrientation !== undefined || widthMeters !== undefined || heightMeters !== undefined)
    Object.assign(measurement, {surfaceOrientation,widthMeters,heightMeters});
  const summary = formatSurveyResult(tool.survey,measurement);
  if (!summary) throw Error('Incomplete measurement. Capture the points again.');
  const photos = {};
  const kinds = {none:[], original:['original'], paired:['original','annotated']}[tool.survey.photos];
  for (const kind of kinds) {
    const uri = op.photos?.[kind];
    const prefix = 'data:image/jpeg;base64,';
    if (typeof uri !== 'string' || uri.length > 1200000 || !uri.startsWith(prefix)) throw Error('Missing or oversized survey photo.');
    const bytes = Buffer.from(uri.slice(prefix.length),'base64');
    if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length-2) !== 0xffd9) throw Error('Invalid JPEG photo.');
    photos[kind] = bytes.toString('base64');
  }
  const record = {id:op.captureId,widgetId:tool.id,title:tool.title,measurement,summary,photos:kinds};
  const digest = createHash('sha256').update(JSON.stringify([record,photos])).digest('hex');
  const previous = folder.surveys?.find(s => s.id === record.id);
  if (previous && previous.digest !== digest) throw Error('This capture ID already belongs to another measurement.');
  if (!previous) (folder.surveys ??= []).push({...record,digest,at:new Date().toISOString()});
  return {photos,previous};
}
