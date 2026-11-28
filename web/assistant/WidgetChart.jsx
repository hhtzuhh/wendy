import React, {useState} from 'react';
import areas from './manhattan-areas.json';
import {locateArea} from './chart-data.mjs';
import './widget-chart.css';

const format = new Intl.NumberFormat('en-US',{maximumFractionDigits:4});
function Trend({points}) {
  const left=59, right=344, top=16, bottom=134;
  const values=points.map(p=>p.value), times=points.map(p=>Date.parse(p.label));
  const low=Math.min(...values), high=Math.max(...values);
  const start=times[0], end=times.at(-1);
  const x = time => start===end ? (left+right)/2 : left+(time-start)/(end-start)*(right-left);
  const y = value => low===high ? (top+bottom)/2 : bottom-(value-low)/(high-low)*(bottom-top);
  const ticks = low===high ? [low] : [low,(low+high)/2,high];
  return <svg viewBox="0 0 354 162" aria-hidden="true">
    {ticks.map(v=><g key={v}><path className="guide" d={`M${left} ${y(v)}H${right}`}/><text x={left-7} y={y(v)+4} textAnchor="end">{format.format(v)}</text></g>)}
    <polyline className="trend" points={points.map((p,i)=>x(times[i])+','+y(p.value)).join(' ')}/>
    {points.map((p,i)=><circle key={i} cx={x(times[i])} cy={y(p.value)} r="3" className="point"/>)}
    <text x={left} y="155">{points[0].label}</text>{start!==end && <text x={right} y="155" textAnchor="end">{points.at(-1).label}</text>}
  </svg>;
}

function RegionMap({points}) {
  const [selected,setSelected]=useState('');
  const places=points.map(p=>({...p,center:locateArea(p.label,areas)}));
  const mapped=places.filter(p=>p.center && p.value>0);
  const max=Math.max(1,...mapped.map(p=>p.value));
  const missing=places.filter(p=>!p.center);
  const focus=places.find(p=>p.label===selected);
  return <>
    <svg viewBox="0 0 202 324" className="area-map" aria-hidden="true">
      {areas.map(area=><path key={area.name} d={area.path} className="district"/>)}
      {mapped.slice().sort((a,b)=>b.value-a.value).map((p,i)=><g key={i}>
        <circle cx={p.center[0]} cy={p.center[1]} r={Math.sqrt(p.value/max)*12} className="map-point"/>
        <title>{p.label} · {format.format(p.value)}</title></g>)}
      {focus?.center && <circle cx={focus.center[0]} cy={focus.center[1]} r={Math.sqrt(Math.max(0,focus.value)/max)*12+3} className="map-selection"/>}
    </svg>
    <ul className="map-legend" aria-label="Highlight a neighborhood">{places.map((p,i)=><li key={i}>
      <button type="button" aria-pressed={p.label===selected} onClick={()=>setSelected(selected===p.label?'':p.label)}>
        <span>{p.label}</span><b>{format.format(p.value)}</b>
      </button>
    </li>)}</ul>
    <p className="chart-note">Circles show totals at approximate neighborhood centers. Map: NYC Planning, 2020 NTAs.</p>
    {missing.length>0 && <p className="chart-note">Unmapped: {missing.map(p=>p.label+' ('+format.format(p.value)+')').join(', ')}.</p>}
  </>;
}

function Bars({points}) {
  const low=Math.min(0,...points.map(p=>p.value)), high=Math.max(0,...points.map(p=>p.value));
  const pos = v => (v-low)/(high-low || 1)*100;
  return <ul className="chart-bars">{points.map((p,i)=><li key={i}>
    <span>{p.label}</span><b>{format.format(p.value)}</b><div aria-hidden="true"><i style={{left:Math.min(pos(p.value),pos(0))+'%',width:Math.abs(pos(p.value)-pos(0))+'%'}}/></div>
  </li>)}</ul>;
}

export function WidgetChart({chart}) {
  const {type,title,unit,points}=chart;
  return <figure className="widget-chart">
    <figcaption>{title}</figcaption>{unit && <small>{unit}</small>}
    {!points.length ? <p>No matching records.</p> : <>
      {type==='map' ? <RegionMap points={points}/> : type==='line' ? <Trend points={points}/> : <Bars points={points}/>}
      {type==='line' && <details><summary>Data · {points.length} {points.length===1?'row':'rows'}</summary>
        <table><thead><tr><th>Date</th><th>{unit || 'Value'}</th></tr></thead>
          <tbody>{points.map((p,i)=><tr key={i}><td>{p.label}</td><td>{format.format(p.value)}</td></tr>)}</tbody></table>
      </details>}
    </>}
  </figure>;
}
