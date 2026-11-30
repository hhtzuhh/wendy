import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {compileSurveyTool, formatSurveyResult} from '../assistant/field-survey.mjs';

const tool = {title:'Countertop finish',survey:{
  mode:'surface',unit:'m',keepSpace:true,photos:'paired',allowancePercent:10,
  instructions:'Tap the four corners in perimeter order, then capture your photo.',
}};

test('a generated surface survey previews its instructions and reports true area and order perimeter', () => {
  const {code,survey} = compileSurveyTool(tool);
  assert.equal(survey.surfaceOrientation,'any');
  const render = runInNewContext(code+';render');
  assert.match(render({},{}).html,/Tap the four corners/);
  assert.match(render({},{}).html,/Original and marked photos/);
  const measured = {edgeMeters:[2,1,2,1],areaSquareMeters:2};
  const result = render({},measured);
  assert.equal(result.summary,formatSurveyResult(survey,measured));
  assert.match(result.summary,/Area 2.00 m²/);
  assert.match(result.summary,/Edges 2.00 m \/ 1.00 m \/ 2.00 m \/ 1.00 m/);
  assert.match(result.summary,/Perimeter 6.00 m/);
  assert.match(result.summary,/Perimeter with 10% extra 6.60 m/);
  assert.equal(result.state,measured);
});

test('survey variations apply the requested unit and percentage and reject invalid configurations', () => {
  const variation = {...tool.survey,mode:'length',allowancePercent:15,unit:'ft',keepSpace:false,photos:'none'};
  assert.match(formatSurveyResult(variation,{edgeMeters:[0.3048]}),/Length 1.00 ft · Length with 15% extra 1.15 ft/);
  const cm = formatSurveyResult({...tool.survey,unit:'cm'},{edgeMeters:[1,.5,1,.5],areaSquareMeters:.5});
  assert.match(cm,/Area 5000.00 cm²/);
  assert.equal(formatSurveyResult(tool.survey,{edgeMeters:[1],areaSquareMeters:1}),'');
  for (const patch of [{mode:'camera'},{surfaceOrientation:null},{surfaceOrientation:'horizontal'},
    {surfaceOrientation:'vertical',mode:'length'},{allowancePercent:-1},{instructions:''},{keepSpace:'true'},{unit:'kg'},{photos:'video'}]) {
    assert.throws(()=>compileSurveyTool({...tool,survey:{...variation,...patch}}));
  }
  const safe = compileSurveyTool({...tool,survey:{...variation,instructions:'Tap A < B.'}});
  assert.match(runInNewContext(safe.code+';render')({},{}).html,/A &lt; B/);
});

test('vertical captures show measured extents and quadrilateral area in the selected unit', () => {
  const {survey,code} = compileSurveyTool({...tool,survey:{...tool.survey,surfaceOrientation:'vertical',unit:'cm'}});
  const render = runInNewContext(code+';render');
  assert.match(render({},{}).html,/width, height and front area/);
  const capture = {surfaceOrientation:'vertical',widthMeters:3,heightMeters:2,areaSquareMeters:5,
    edgeMeters:[3,Math.sqrt(5),2,2]};
  const summary = formatSurveyResult(survey,capture);
  assert.match(summary,/Width 300.00 cm · Height 200.00 cm · Front area 50000.00 cm²/);
  assert.equal(render({},capture).summary,summary);
  assert.equal(formatSurveyResult({...tool.survey,unit:'cm'},capture),summary);
  const genericCapture = {edgeMeters:[3,2,3,2],areaSquareMeters:6};
  assert.equal(formatSurveyResult(survey,genericCapture),'');
  for (const patch of [{widthMeters:0},{heightMeters:undefined},{surfaceOrientation:'any'}])
    assert.equal(formatSurveyResult(tool.survey,{...capture,...patch}),'');
});
