import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import {hoursExample, caseWidgetContext} from '../assistant/case-widget.mjs';
import {resolveWorkspaceId} from '../device-link.mjs';
import { workspaceRequest } from '../workspaces.mjs';

test('two clients see the same published tool and selection, with independent workspaces and concurrent notes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'folio-test-'));
  const prior = process.env.WORKSPACE_DATA_DIR;
  process.env.WORKSPACE_DATA_DIR = dir;
  t.after(async () => {
    if (prior === undefined) delete process.env.WORKSPACE_DATA_DIR;
    else process.env.WORKSPACE_DATA_DIR = prior;
    await rm(dir, { recursive: true, force: true });
  });
  const server = http.createServer(workspaceRequest).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const href = 'http://127.0.0.1:' + server.address().port;
  const key = randomUUID().replaceAll('-', ''),
    other = randomUUID().replaceAll('-', '');
  const call = (token, op) =>
    fetch(href, {
      method: op ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token },
      body: op && JSON.stringify(op),
    });
  assert.equal((await call('', undefined)).status, 401);
  assert.equal((await call(key, { type: 'create', sample: true })).status, 200);
  await Promise.all(
    ['Customer', 'Supplier'].map((title) =>
      call(key, { type: 'note', title, text: 'Follow up tomorrow.' }),
    ),
  );
  await call(key, {
    type: 'publish',
    tool: {
      title: 'Quote totals',
      code: 'function render(){return {html:"<p>Quotes</p>",state:{}};}',
    },
  });
  await call(key, { type: 'select', id: 'express' });
  const state = await (await call(key)).json();
  assert.equal(state.notes.length, 4);
  assert.equal(state.tools[0].title, 'Quote totals');
  assert.equal(state.selection, 'express');
  const removeTool = {type:'remove-tool',id:state.tools[0].id};
  assert.equal((await call(key, removeTool)).status,200);
  const afterRemoval = await (await call(key, removeTool)).json();
  assert.deepEqual(afterRemoval.tools,[]);
  assert.equal(afterRemoval.selection,'express');
  assert.equal((await call(key, { type: 'select', id: 'bogus' })).status, 400);
  assert.equal((await call(other)).status, 404);
  const blank = await (
    await call(other, { type: 'create', title: 'Event team' })
  ).json();
  assert.deepEqual(blank.notes, []);
  assert.equal(blank.job, null);

  const base = state.workOrderTemplate;
  assert.deepEqual(base.fields.map(field => field.id), ['name','scope','area','address','visit']);
  const field = {id:'materialSource', label:'Material source', question:'Who supplies the materials?'};
  const add = {type:'add-template-field', field, version:base.version};
  await call(key, add);
  const saved = await (await call(key, add)).json();
  assert.deepEqual(saved.workOrderTemplate, {version:2, fields:[...base.fields, field]});
  assert.deepEqual((await (await call(other)).json()).workOrderTemplate, base);
  assert.equal((await call(key, {...add, field:{...field,id:'supplier',label:'Supplier'}})).status,400);

  const intake = {source:'simulation',id:'sim-'+randomUUID(),at:new Date().toISOString()};
  const transcript = 'The owner supplies the faucet.';
  const filed = await (await call(key, {type:'file-call',call:intake,transcript,
    facts:{name:'Alex',area:'Manhattan',materialSource:'The owner',guess:'store'}})).json();
  const folder = filed.cases[0];
  assert.equal(folder.createdWithTemplateVersion, 2);
  assert.equal(folder.facts.materialSource, 'The owner');
  assert.equal(folder.facts.guess, undefined);
  await call(key, {type:'confirm-case-item',id:folder.id,field:'materialSource',value:'Supplier confirmed'});
  const updated = (await (await call(key)).json()).cases[0];
  assert.equal(updated.facts.materialSource, 'Supplier confirmed');
  assert.equal(updated.calls[0].transcript, transcript);
  assert.equal(updated.calls[0].facts.materialSource, 'The owner');
});

test('installed widgets share code and keep independent, revision-checked case results', async t => {
  const dir = await mkdtemp(join(tmpdir(),'folio-case-widgets-'));
  const prior = process.env.WORKSPACE_DATA_DIR;
  process.env.WORKSPACE_DATA_DIR = dir;
  t.after(async () => {
    if (prior === undefined) delete process.env.WORKSPACE_DATA_DIR;
    else process.env.WORKSPACE_DATA_DIR = prior;
    await rm(dir,{recursive:true,force:true});
  });
  const server = http.createServer(workspaceRequest).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const token = randomUUID().replaceAll('-','');
  const request = op => fetch('http://127.0.0.1:'+server.address().port, {
    method:op ? 'POST' : 'GET', headers:{Authorization:'Bearer '+token}, body:op && JSON.stringify(op)
  });
  await request({type:'create',title:'Widget tests'});
  for (const name of ['Morgan','Alex']) {
    await request({type:'file-call',call:{source:'simulation',id:'sim-'+randomUUID(),at:new Date().toISOString()},
      facts:{name,area:'Manhattan'},followUp:['address','move']});
  }
  const widget = {...hoursExample, id:randomUUID()};
  const install = {type:'install-case-widget',widget};
  await request(install);
  const workspace = await (await request(install)).json();
  assert.equal(workspace.caseWidgets.length,1);
  const [a,b] = workspace.cases;
  assert.equal(caseWidgetContext(a).followUp.length,2);
  const save = {type:'save-widget-state',caseId:a.id,widgetId:widget.id,state:{hours:3},summary:'12 person-hours',revision:0};
  assert.equal((await request(save)).status,200);
  assert.equal((await request(save)).status,200);
  assert.equal((await request({...save,summary:'Other result'})).status,400);
  assert.equal((await request({...save,state:{hours:8}})).status,400);
  assert.equal((await request({...save,widgetId:randomUUID()})).status,400);
  assert.equal((await request({...save,caseId:b.id,state:{hours:7},summary:undefined})).status,200);
  const final = await (await request()).json();
  assert.deepEqual(final.cases.map(c => c.widgetResults[widget.id]),[
    {state:{hours:3},revision:1,summary:'12 person-hours'},{state:{hours:7},revision:1}]);
  const remove = {type:'delete-widget-result',caseId:a.id,widgetId:widget.id,revision:1};
  assert.equal((await request(remove)).status,200);
  const deleted = await (await request(remove)).json();
  assert.deepEqual(deleted.cases[0].widgetResults[widget.id],{revision:2});
  assert.deepEqual(deleted.cases[1].widgetResults,final.cases[1].widgetResults);
  assert.deepEqual(deleted.caseWidgets,final.caseWidgets);
  assert.equal((await request({...save,revision:1})).status,400);
  assert.equal((await request({...save,revision:2})).status,200);
  assert.equal((await request(remove)).status,400);
  const uninstall = {type:'remove-tool',id:widget.id};
  const otherWidget = {...widget,id:randomUUID()};
  await request({type:'install-case-widget',widget:otherWidget});
  await request(uninstall);
  const afterUninstall = await (await request(uninstall)).json();
  assert.deepEqual(afterUninstall.caseWidgets.filter(item => !item.removed).map(item => item.id),[otherWidget.id]);
  assert.equal(afterUninstall.cases[0].widgetResults[widget.id].summary,'12 person-hours');
  assert.equal(afterUninstall.caseWidgets.find(item => item.id === widget.id).code,widget.code);
  assert.equal((await request({...save,revision:3})).status,400);
  const afterLegacyDeletion = await (await request({...remove,caseId:b.id})).json();
  assert.equal(afterLegacyDeletion.caseWidgets.find(item => item.id === widget.id).code,undefined);
  const afterLastResult = await (await request({...remove,revision:3})).json();
  assert.deepEqual(afterLastResult.caseWidgets.map(item => item.id),[otherWidget.id]);
  const survey = {mode:'surface',unit:'m',photos:'paired',keepSpace:true,allowancePercent:10,instructions:'Tap all four corners.'};
  const surveyWidget = {title:'Countertop survey', id:randomUUID(), survey, code:'not the compiled survey'};
  const installSurvey = {type:'install-case-widget',widget:surveyWidget};
  const installed = await (await request(installSurvey)).json();
  const savedSurvey = installed.caseWidgets.find(item=>item.id === surveyWidget.id);
  assert.deepEqual(savedSurvey.survey,{...survey,surfaceOrientation:'any'});
  assert.notEqual(savedSurvey.code,surveyWidget.code);
  assert.equal((await request(installSurvey)).status,200);
  // A retry after upgrading the survey renderer also matches an older saved recipe.
  const {writeFile} = await import('node:fs/promises');
  delete savedSurvey.survey.surfaceOrientation;
  savedSurvey.code = 'function render() { return {state:{}, html:"Old survey preview"}; }';
  await writeFile(join(dir,await resolveWorkspaceId(dir,token)+'.json'),JSON.stringify(installed));
  assert.equal((await request(installSurvey)).status,200);
  assert.equal((await request({...installSurvey,widget:{...surveyWidget,survey:{...survey,unit:'ft'}}})).status,400);
  assert.equal((await request({...installSurvey,widget:{...surveyWidget,id:randomUUID(),survey:{...survey,allowancePercent:-1}}})).status,400);
});

test('caller identity survives filing and legacy reads without exposing the original number', async t => {
  const {readFile,writeFile} = await import('node:fs/promises');
  const {createHash} = await import('node:crypto');
  const dir = await mkdtemp(join(tmpdir(),'folio-private-'));
  const prior = process.env.WORKSPACE_DATA_DIR;
  process.env.WORKSPACE_DATA_DIR = dir;
  t.after(async () => {
    if (prior === undefined) delete process.env.WORKSPACE_DATA_DIR;
    else process.env.WORKSPACE_DATA_DIR = prior;
    await rm(dir,{recursive:true,force:true});
  });
  const server = http.createServer(workspaceRequest).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const key = randomUUID().replaceAll('-','');
  const file = join(dir,createHash('sha256').update(key).digest('hex')+'.json');
  const raw = '+12125550142';
  const call = {source:'twilio',id:'CA'+'a'.repeat(32),at:new Date().toISOString(),phone:raw};
  await writeFile(file,JSON.stringify({cases:[],inbox:[call]}));
  async function request(op) {
    const response = await fetch('http://127.0.0.1:'+server.address().port,{
      method:op ? 'POST' : 'GET',headers:{Authorization:'Bearer '+key},body:op && JSON.stringify(op)});
    assert.equal(response.status,200);
    const body = await response.text();
    assert.ok(!body.includes(raw));
    assert.ok(!(await readFile(file,'utf8')).includes(raw));
    return JSON.parse(body);
  }
  const legacy = await request();
  assert.equal(legacy.workOrderTemplate.fields.length,5);
  const entry = legacy.inbox[0];
  assert.equal(entry.phone,'212•••••••');
  assert.match(entry.callerId,/^[a-f0-9]{64}$/);
  const state = await request({type:'file-call',call:entry,facts:{callbackNumber:raw}});
  assert.equal(state.cases[0].calls[0].callerId,entry.callerId);
  assert.equal(state.cases[0].facts.callbackNumber,entry.phone);
  const again = await request({type:'incoming-call',call:{...call,id:'CA'+'b'.repeat(32)}});
  assert.equal(again.inbox[0].callerId,entry.callerId);
  const other = await request({type:'incoming-call',call:{...call,id:'CA'+'c'.repeat(32),phone:'+12125550143'}});
  assert.notEqual(other.inbox.at(-1).callerId,entry.callerId);
});
