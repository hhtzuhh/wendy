// This validation function is also embedded in the isolated preview frame.
export function chartData(spec) {
  if (spec == null) return null;
  if (!['line','map','bar'].includes(spec.type) || typeof spec.title !== 'string' ||
      !spec.title.trim() || !Array.isArray(spec.points) || spec.points.length > 500)
    throw Error('Return a chart type, title and up to 500 aggregated points.');
  const points = spec.points.map(point => {
    if (typeof point?.label !== 'string' || !point.label.trim() || !Number.isFinite(point.value))
      throw Error('Each chart point needs a label and a finite numeric value.');
    const label = point.label.trim().slice(0,120);
    if (spec.type === 'line' && (!/^\d{4}-\d{2}-\d{2}$/.test(label) ||
        !Number.isFinite(Date.parse(label)) || new Date(label).toISOString().slice(0,10) !== label))
      throw Error('Line charts require valid YYYY-MM-DD dates.');
    if (spec.type === 'map' && point.value < 0) throw Error('Map counts must be nonnegative.');
    return {label,value:point.value};
  });
  if (spec.type === 'line') points.sort((a,b) => a.label.localeCompare(b.label));
  return {type:spec.type,title:spec.title.trim().slice(0,160),unit:String(spec.unit ?? '').slice(0,60),points};
}

export function locateArea(label, areas) {
  const normalize = s => s.toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9]+/g,' ').trim();
  const query = normalize(label).replace(/^(?:manhattan|nyc) /,'').replace(/(?: (?:manhattan|new york|nyc|ny))+$/,'').trim();
  if (!query) return null;
  const matches = areas.filter(({name}) => normalize(name) === query || name.split('-').some(part =>
    normalize(part.replace(/\s*\([^)]*\)/g,'')) === query));
  if (!matches.length) return null;
  return [0,1].map(axis => matches.reduce((sum,a) => sum+a.center[axis],0)/matches.length);
}
