import test from 'node:test';
import assert from 'node:assert/strict';
import {chartData, locateArea} from '../assistant/chart-data.mjs';
import areas from '../assistant/manhattan-areas.json' with {type:'json'};
import {analyticsExample} from '../assistant/analytics-data.mjs';
import {contextOf} from '../assistant/sample.mjs';
import {confirmCaseItem} from '../case-records.mjs';

test('workspace tools receive editable numeric evidence with actual filing dates', () => {
  const workspace = analyticsExample();
  const [folder] = workspace.cases;
  assert.equal(contextOf(workspace).cases.length,8);
  assert.equal(contextOf(workspace).cases[0].filedOn,'2026-09-03');
  const update = value => confirmCaseItem(workspace,{id:folder.id,field:'unitPrice',value});
  assert.throws(()=>update('unknown'));
  update('0');
  assert.equal(contextOf(workspace).cases[0].numbers.unitPrice,0);
  delete folder.facts.unitPrice;
  assert.deepEqual(contextOf(workspace).cases[0].numbers,{});
});
test('an offline map recognizes Manhattan neighborhoods and leaves unsupported locations unmapped', () => {
  assert.deepEqual(locateArea('Chelsea, Manhattan',areas),locateArea('Chelsea-Hudson Yards',areas));
  assert.ok(locateArea('Upper West Side',areas));
  assert.equal(locateArea('Manhattan',areas),null);
  assert.equal(locateArea('Unknown location',areas),null);
});
test('charts accept empty results, sort actual dates and reject invalid observations', () => {
  const line={type:'line',title:'Price',unit:'USD / ft',points:[{label:'2026-11-02',value:0},{label:'2026-09-03',value:1.18}]};
  assert.equal(chartData(line).points[0].value,1.18);
  assert.deepEqual(chartData({...line,points:[]}).points,[]);
  for (const p of [{label:'2026-02-31',value:1},{label:'November',value:1},{label:'2026-11-02',value:null}])
    assert.throws(()=>chartData({...line,points:[p]}));
});

test('included analysis tools recalculate comparable prices and neighborhood counts after edits', async () => {
  const {runInNewContext} = await import('node:vm');
  const workspace = analyticsExample();
  // Exercise only the two checked-in demo functions. User-generated tools run in the browser sandbox.
  function result(index) {
    const program = workspace.tools[index].code + '; render(context, {}, "", {}).chart';
    return chartData(runInNewContext(program,{context:contextOf(workspace)}));
  }
  assert.equal(result(0).points.find(p => p.label === 'Chelsea').value,4);
  assert.equal(result(1).points.length,7);
  const first = workspace.cases[0];
  confirmCaseItem(workspace,{id:first.id,field:'unitPrice',value:'1.45'});
  assert.equal(result(1).points[0].value,1.45);
  confirmCaseItem(workspace,{id:first.id,field:'priceUnit',value:'spool'});
  assert.equal(result(1).points.length,6);
  confirmCaseItem(workspace,{id:first.id,field:'area',value:'Tribeca'});
  assert.equal(result(0).points.find(p => p.label === 'Tribeca').value,2);
});
