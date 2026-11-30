import {defaultTemplate} from './case-fields.mjs';

export const sampleWorkspaceTitle = 'Manhattan service calls · sample data';

const extraFields = [
  {id:'material', label:'Material', question:'Which material and specification were quoted?'},
  {id:'priceUnit', label:'Price unit', question:'What unit is this material sold in?'},
  {id:'unitPrice', label:'Unit price (USD)', question:'What is the quoted price in dollars per unit?', type:'number'},
];

export const mapPrompt = 'Count work orders by neighborhood across all cases and show them on a Manhattan map. Count each case once and include unknown areas in the totals.';
export const pricePrompt = 'Plot the unit price of 12/2 NM-B cable in USD per foot by filing date across all cases. Use only matching materials and units with recorded prices. Average observations on the same date.';

// These standalone render functions also let judges open a working tool before configuring Gemini.
function areaCounts(context) {
  const counts = new Map();
  for (const item of context.cases) {
    const area = item.area?.trim() || 'Unknown';
    counts.set(area, (counts.get(area) || 0) + 1);
  }
  const points = Array.from(counts, ([label,value]) => ({label,value})).sort((a,b) => b.value-a.value);
  return {html:'', state:{}, chart:{type:'map', title:'Work orders by neighborhood', unit:'Cases', points}};
}

function cablePrices(context) {
  const days = new Map();
  for (const item of context.cases) {
    const {material,priceUnit} = item.facts;
    const price = item.numbers.unitPrice;
    if (material?.trim().toLowerCase() !== '12/2 nm-b cable' ||
        !['ft','foot','feet'].includes(priceUnit?.trim().toLowerCase()) ||
        !item.filedOn || !Number.isFinite(price)) continue;
    const day = days.get(item.filedOn) || {sum:0,count:0};
    day.sum += price;
    day.count++;
    days.set(item.filedOn,day);
  }
  const points = Array.from(days, ([label,day]) => ({label,value:day.sum/day.count}));
  return {html:'', state:{}, chart:{type:'line', title:'12/2 NM-B cable by filing date', unit:'USD / ft', points}};
}

export function analyticsExample() {
  const records = [
    ['Alex','Chelsea','2026-09-03','1.12','215 W 23rd St, Chelsea, New York, NY 10011'], ['Sam','East Village','2026-09-11','1.18','118 E 9th St, East Village, New York, NY 10003'],
    ['Jo','Chelsea','2026-09-24','1.15','320 W 18th St, Chelsea, New York, NY 10011'], ['Lee','Tribeca','2026-10-08','1.27','75 Franklin St, Tribeca, New York, NY 10013'],
    ['Morgan','Chelsea','2026-10-23','1.24','240 W 27th St, Chelsea, New York, NY 10001'], ['Avery','East Village','2026-11-04','1.31','214 E 10th St, East Village, New York, NY 10003'],
    ['Robin','West Village','2026-11-18','1.29','92 Perry St, West Village, New York, NY 10014'], ['Taylor','Chelsea','2026-11-21','0.79','145 W 21st St, Chelsea, New York, NY 10011'],
  ];
  return {
    title:sampleWorkspaceTitle, notes:[], job:null, selection:null,
    tools:[
      {id:'sample-area-counts',title:'Neighborhood coverage',code:'const render = '+areaCounts.toString()},
      {id:'sample-cable-prices',title:'Cable unit prices',code:'const render = '+cablePrices.toString()},
    ],
    workOrderTemplate:{version:2,fields:[...defaultTemplate.fields,...extraFields]},
    cases:records.map(([name,area,date,unitPrice,address],i) => {
      const conduit = i === records.length-1;
      const facts = {name,area,address,scope:conduit?'Replace conduit':'Replace kitchen wiring',
        material:conduit?'1/2-inch EMT conduit':'12/2 NM-B cable', priceUnit:'ft', unitPrice};
      const id = (i+1).toString(16).padStart(8,'0')+'-0000-4000-8000-000000000000';
      return {id,name,area,facts,createdWithTemplateVersion:2,
        calls:[{id:'sim-'+id,source:'simulation',at:date+'T12:00:00Z',facts,transcript:''}]};
    }),
  };
}
