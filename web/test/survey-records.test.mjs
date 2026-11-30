import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {workspaceRequest} from '../workspaces.mjs';
import {compileSurveyTool} from '../assistant/field-survey.mjs';

test('a phone files paired photos and calculated results into one case, with idempotent capture retries',async t => {
  const dir = await mkdtemp(join(tmpdir(),'wendy-surveys-'));
  const prev = process.env.WORKSPACE_DATA_DIR;
  process.env.WORKSPACE_DATA_DIR = dir;
  const srv = http.createServer(workspaceRequest).listen(0,'127.0.0.1');
  await once(srv,'listening');
  t.after(async () => {
    await new Promise(resolve=>srv.close(resolve));
    if(prev===undefined) delete process.env.WORKSPACE_DATA_DIR; else process.env.WORKSPACE_DATA_DIR=prev;
    await rm(dir,{recursive:true,force:true});
  });
  const url = 'http://127.0.0.1:'+srv.address().port+'/api/workspace';
  const headers = {Authorization:'Bearer '+randomUUID().replaceAll('-',''),'Content-Type':'application/json'};
  const post = op=>fetch(url,{method:'POST',headers,body:JSON.stringify(op)});
  const data = await (await post({type:'create',sample:'analytics'})).json();
  const widget = {...compileSurveyTool({title:'Surface survey',survey:{mode:'surface',unit:'m',allowancePercent:10,keepSpace:false,photos:'paired',instructions:'Tap four corners.'}}),id:randomUUID()};
  assert.equal((await post({type:'install-case-widget',widget})).status,200);
  const jpeg=Buffer.from([255,216,255,217]), uri='data:image/jpeg;base64,'+jpeg.toString('base64');
  const points=[{x:0,y:0,z:0},{x:3,y:0,z:0},{x:3,y:2,z:0},{x:0,y:2,z:0}];
  const op={type:'file-survey',widgetId:widget.id,caseId:data.cases[0].id,captureId:randomUUID(),
    measurement:{meters:3,points,edgeMeters:[3,2,3,2],areaSquareMeters:6},photos:{original:uri,annotated:uri}};
  assert.equal((await post({...op,photos:{original:uri}})).status,400);
  for(const res of await Promise.all([post(op),post(op)])){
    assert.equal(res.status,200);
    const saved=await res.json(); const [entry]=saved.cases[0].surveys;
    assert.equal(saved.cases[0].surveys.length,1);
    assert.match(entry.summary,/Area 6.00 m²/); assert.match(entry.summary,/11.00 m/);
    assert.deepEqual(entry.photos,['original','annotated']); assert.ok(!JSON.stringify(saved).includes('base64'));
  }
  for(const kind of ['original','annotated']){
    const photo=url+'/survey-photo?'+new URLSearchParams({case:op.caseId,capture:op.captureId,kind});
    assert.deepEqual(Buffer.from(await (await fetch(photo,{headers})).arrayBuffer()),jpeg);
    assert.equal((await fetch(photo)).status,401);
    assert.equal((await fetch(photo,{headers:{Authorization:'Bearer '+'f'.repeat(32)}})).status,404);
  }
  assert.equal((await post({...op,measurement:{...op.measurement,areaSquareMeters:9}})).status,400);
  const cabinet = {...op,captureId:randomUUID(),measurement:{...op.measurement,
    surfaceOrientation:'vertical',widthMeters:3,heightMeters:2}};
  assert.equal((await post({...cabinet,measurement:{...cabinet.measurement,heightMeters:0}})).status,400);
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await post(cabinet)).status,200);
  const saved = (await (await fetch(url,{headers})).json()).cases[0].surveys;
  assert.equal(saved.length,2);
  assert.deepEqual(saved[1].measurement,{...cabinet.measurement,spaceSaved:false});
  assert.match(saved[1].summary,/Width 3.00 m · Height 2.00 m · Front area 6.00 m²/);
});
