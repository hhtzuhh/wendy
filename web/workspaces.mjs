import {prepareSurvey,surveyMediaDirectory} from './survey-records.mjs';
import { randomUUID } from 'node:crypto';
import {resolveWorkspaceId} from './device-link.mjs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { recordCall, confirmCaseItem } from './case-records.mjs';
import {defaultTemplate} from './assistant/case-fields.mjs';
import {analyticsExample} from './assistant/analytics-data.mjs';
import {compileSurveyTool} from './assistant/field-survey.mjs';
import { example } from './assistant/sample.mjs';

import {callerKey, protectCallRecords} from './caller-privacy.mjs';

const queues = new Map();
const valid = (v, max) =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;

function update(current, op) {
  if (op.type === 'create') {
    if (current) throw new Error('Workspace already exists.');
    if (op.sample === 'analytics') {
      const sample = analyticsExample();
      if (process.env.WENDY_WORKSPACE_BUCKET) {
        const eric = sample.cases.shift();
        eric.name = 'Eric';
        eric.recordedSurvey = true;
        Object.assign(eric.facts, {name:'Eric', scope:'Install new lights on the kitchen ceiling'});
        eric.calls[0].transcript = 'Caller: Hi, I’m Eric. I’m planning to add new lighting on the kitchen ceiling.\nAI receptionist: What neighborhood is the job in?\nCaller: Chelsea, New York.';
        sample.cases.push(eric);
      }
      return sample;
    }
    if (op.sample) return {...structuredClone(example),workOrderTemplate:defaultTemplate};
    if (!valid(op.title, 100))
      throw new Error('Enter a workspace name (up to 100 characters).');
    return {
      title: op.title.trim(),
      workOrderTemplate: defaultTemplate,
      notes: [],
      job: null,
      selection: null,
      tools: [],
    };
  }
  if (!current) throw new Error('Workspace is missing.');
  switch (op.type) {
    case 'add-template-field': {
      const template = current.workOrderTemplate || defaultTemplate;
      const {id,label,question} = op.field || {};
      if (typeof id !== 'string' || !/^[a-z][a-zA-Z0-9]{0,47}$/.test(id) || id === 'stage' || id in Object.prototype ||
          !valid(label,80) || !valid(question,180)) throw Error('Check the field name and question.');
      const type = op.field.type || 'text';
      if (!['text','number'].includes(type)) throw Error('Choose a text or numeric field.');
      const existing = template.fields.find(f => f.id === id);
      if (existing?.label === label.trim() && existing.question === question.trim() && (existing.type || 'text') === type) break;
      if (op.version !== template.version) throw Error('The template changed. Refresh the page and review the field again.');
      if (existing || template.fields.some(f => f.label.toLowerCase() === label.trim().toLowerCase())) throw Error('Choose a new field name and identifier.');
      current.workOrderTemplate = {version:template.version+1, fields:[...template.fields,{id,label:label.trim(),question:question.trim(), ...(type === 'number' && {type})}]};
      break;
    }
    case 'delete-case': {
      const index = current.cases?.findIndex((folder) => folder.id === op.id) ?? -1;
      if (index < 0) throw new Error('Case folder not found.');
      current.cases.splice(index, 1);
      break;
    }
    case 'confirm-case-item':
      confirmCaseItem(current, op);
      break;
    case 'call-progress':
    case 'incoming-call':
    case 'file-call':
      recordCall(current, op);
      break;
    case 'note':
      if (
        !valid(op.text, 4000) ||
        !valid(op.title, 100) ||
        current.notes.length >= 80
      )
        throw new Error('Use a shorter note or a new workspace.');
      current.notes.push({
        id: randomUUID(),
        title: op.title.trim(),
        text: op.text.trim(),
      });
      break;
    case 'install-case-widget': {
      const proposed = op.widget;
      const widget = proposed?.survey === undefined ? proposed : {...compileSurveyTool(proposed),id:proposed.id};
      if (!valid(widget?.title, 80) || !valid(widget.code, 32000) ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(widget.id))
        throw Error('Invalid case widget.');
      const widgets = current.caseWidgets ??= [];
      const existing = widgets.find(item => item.id === widget.id);
      if (existing) {
        if (existing.removed) throw Error('This widget has been removed.');
        const existingCode = existing.survey ? compileSurveyTool(existing).code : existing.code;
        if (existingCode !== widget.code || existing.title !== widget.title || Boolean(existing.survey) !== Boolean(widget.survey)) throw Error('Widget ID already in use.');
        break;
      }
      if (widgets.filter(item => !item.removed).length >= 30) throw Error('This workspace has reached its widget limit.');
      widgets.push({id: widget.id, title: widget.title, code: widget.code, placement: 'case',
        ...(widget.survey && {survey:widget.survey})});
      break;
    }
    case 'remove-tool': {
      if (!valid(op.id, 80)) throw Error('Choose an installed tool.');
      if (current.tools) current.tools = current.tools.filter(tool => tool.id !== op.id);
      const widget = current.caseWidgets?.find(item => item.id === op.id);
      if (widget) widget.removed = true;
      break;
    }
    case 'delete-widget-result':
    case 'save-widget-state': {
      const folder = current.cases?.find(item => item.id === op.caseId);
      const widget = current.caseWidgets?.find(item => item.id === op.widgetId);
      if (op.type === 'delete-widget-result' && folder && !widget && !folder.widgetResults?.[op.widgetId]?.state) break;
      if (!folder || !widget || (widget.removed && op.type === 'save-widget-state'))
        throw Error('Choose a filed case and an installed widget.');
      const records = folder.widgetResults ??= {};
      const previous = records[op.widgetId];
      if (op.type === 'delete-widget-result') {
        if (!previous?.state) break;
        if (previous.revision !== op.revision)
          throw Error('This result changed. Refresh the case and review it before deleting.');
        // Keep the revision so a delayed request cannot overwrite a later result.
        records[op.widgetId] = {revision: previous.revision + 1};
        break;
      }
      if (!op.state || typeof op.state !== 'object' || Array.isArray(op.state) ||
          JSON.stringify(op.state).length > 16000) throw Error('Widget results must fit in a 16 KB JSON object.');
      if (op.summary !== undefined && (typeof op.summary !== 'string' || op.summary.length > 4000))
        throw Error('The widget summary must fit in 4,000 characters.');
      if ((previous?.revision || 0) !== op.revision) {
        if (previous && JSON.stringify(previous.state) === JSON.stringify(op.state) &&
            (op.summary === undefined || previous.summary === op.summary)) break;
        throw Error('This result changed in another window. Reopen the case to use its saved result.');
      }
      records[op.widgetId] = {revision: op.revision + 1, state: op.state,
        ...(op.summary !== undefined && {summary:op.summary})};
      break;
    }
    case 'publish':
      if (
        !valid(op.tool?.title, 80) ||
        !valid(op.tool?.code, 32000) ||
        current.tools.length >= 30
      )
        throw new Error('This tool exceeds the workspace limits.');
      current.tools.push({
        id: randomUUID(),
        title: op.tool.title.trim(),
        code: op.tool.code,
      });
      break;
    case 'select':
      if (!current.job?.quotes.some((q) => q.id === op.id))
        throw new Error('Unknown quote.');
      current.selection = op.id;
      break;
    default:
      throw new Error('Unknown action.');
  }
  if (current.caseWidgets && ['remove-tool', 'delete-case', 'delete-widget-result'].includes(op.type)) {
    // Older case records need the original renderer until their last saved result is deleted.
    current.caseWidgets = current.caseWidgets.filter(widget => {
      if (!widget.removed) return true;
      const results = (current.cases || []).map(folder => folder.widgetResults?.[widget.id]).filter(record => record?.state);
      if (results.every(record => record.summary)) delete widget.code;
      return results.length > 0;
    });
  }
  return current;
}

export async function workspaceRequest(req, res) {
  const send = (status, data) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(data));
  };
  const token = /^Bearer ([\da-f]{32})$/.exec(
    req.headers.authorization || '',
  )?.[1];
  if (!token) return send(401, { error: 'Open a valid workspace link.' });
  const dir =
    process.env.WORKSPACE_DATA_DIR ||
    join(homedir(), '.local', 'share', 'folio-assistant');
  try {
    const cloud = process.env.WENDY_WORKSPACE_BUCKET
      ? (await import('./cloud-workspaces.mjs')).cloudWorkspace(process.env.WENDY_WORKSPACE_BUCKET, token) : null;
    const workspaceId = cloud?.id || await resolveWorkspaceId(dir,token);
    const file = join(dir, workspaceId + '.json');
    const load = async () => {
      if (cloud) return cloud.load();
      try {
        return JSON.parse(await readFile(file, 'utf8'));
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
    };
    const reading = req.method === 'GET';
    if (!reading && req.method !== 'POST')
      return send(405, { error: 'Unsupported method.' });
    let bytes = 0;
    const parts = [];
    for await (const chunk of req) {
      if ((bytes += chunk.length) > 4 * 1024 * 1024)
        return send(413, { error: 'Request too large.' });
      parts.push(chunk);
    }
    let op;
    try {
      if (!reading) op = JSON.parse(Buffer.concat(parts));
    } catch {
      return send(400, { error: 'Invalid request.' });
    }
    const task = (queues.get(file) || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const current = await load();
        if (reading && !current) return send(404, { error: 'Workspace not found.' });
        const photoRequest = new URL(req.url,'http://localhost');
        if (photoRequest.pathname === '/api/workspace/survey-photo') {
          if (!reading) return send(405,{error:'Use GET for survey photos.'});
          const query = photoRequest.searchParams;
          const folder = current.cases?.find(c => c.id === query.get('case'));
          const record = folder?.surveys?.find(c => c.id === query.get('capture'));
          const kind = query.get('kind');
          if (!record?.photos.includes(kind)) return send(404,{error:'Survey photo not found.'});
          const media = cloud ? await cloud.readPhotos(folder.id,record) :
            JSON.parse(await readFile(join(surveyMediaDirectory(dir,workspaceId,folder.id),record.id+'.json'),'utf8'));
          const bytes = Buffer.from(media[kind],'base64');
          res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
          return res.end(bytes);
        }
        const deletedFolder = op?.type === 'delete-case' ? current?.cases?.find(c => c.id === op.id) : null;
        let survey;
        let data;
        try {
          if (op?.type === 'file-survey') {
            survey = prepareSurvey(current,op);
            data = current;
          } else data = reading ? current : update(current, op);
        } catch (err) {
          return send(400, { error: err.message });
        }
        data.workOrderTemplate ??= defaultTemplate;
        const changed = (data.inbox?.length || data.cases?.length) &&
          protectCallRecords(data, cloud ? token : await callerKey(dir), workspaceId);
        if (reading && !changed) return send(200, data);
        if (cloud) {
          if (survey && !survey.previous && Object.keys(survey.photos).length) {
            const folder = data.cases.find(c => c.id === op.caseId);
            await cloud.savePhotos(folder.id,folder.surveys.find(c => c.id === op.captureId),survey.photos);
          }
          await cloud.save(data);
          if (deletedFolder) await cloud.removePhotos(deletedFolder);
          return send(200, data);
        }
        await mkdir(dir, { recursive: true, mode: 0o700 });
        if (survey && !survey.previous && Object.keys(survey.photos).length) {
          const mediaDir = surveyMediaDirectory(dir,workspaceId,op.caseId);
          await mkdir(mediaDir,{recursive:true,mode:0o700});
          await writeFile(join(mediaDir,op.captureId+'.json'),JSON.stringify(survey.photos),{mode:0o600});
        }
        const temp = file + '.' + randomUUID();
        await writeFile(temp, JSON.stringify(data), { mode: 0o600 });
        await rename(temp, file);
        if (op?.type === 'delete-case') await rm(surveyMediaDirectory(dir,workspaceId,op.id),{recursive:true,force:true});
        send(200, data);
      });
    queues.set(file, task);
    try {
      await task;
    } finally {
      if (queues.get(file) === task) queues.delete(file);
    }
  } catch (error) {
    if (error.code === 412) return send(409, {error:'The workspace changed. Refresh and try again.'});
    send(500, { error: 'Could not read or save the workspace.' });
  }
}
