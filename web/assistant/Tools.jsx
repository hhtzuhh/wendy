import {newUUID} from './uuid.mjs';
import React, {useMemo, useRef, useState} from 'react';
import {ChevronRight, Layers2, PanelsTopLeft, Smartphone, Plus, X} from 'lucide-react';
import {contextOf, example} from './sample.mjs';
import {analyticsExample, mapPrompt, pricePrompt} from './analytics-data.mjs';
import {buildTool} from './ai.mjs';
import {caseWidgetContext, hoursExample, previewCase} from './case-widget.mjs';
import {request} from './store.mjs';
import {cabinetPrompt, PhoneHandoff, PhoneSurvey, surveyPrompt} from './PhoneSurvey.jsx';
import {ToolFrame} from './ToolFrame.jsx';

function InstalledWidget({widget, folder, template, workspaceKey, onSaved}) {
  const context = useMemo(() => caseWidgetContext(folder,template), [folder,template]);
  const record = folder.widgetResults?.[widget.id];
  const [pending,setPending] = useState(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [frameError,setFrameError] = useState('');
  const baseRevision = useRef(record?.revision || 0);
  async function save() {
    setBusy(true);
    try {
      const updated = await request(workspaceKey, {type:'save-widget-state', caseId:folder.id,
        widgetId:widget.id, revision:baseRevision.current, ...pending});
      onSaved(updated);
      setPending(null);
    } catch (err) { setMessage(err.message); }
    finally {setBusy(false);}
  }
  return <article className="case-widget">
    <div inert={busy ? true : undefined}>
      <ToolFrame tool={widget} context={context} initialState={record?.state}
        onStatus={setFrameError} onState={(state,summary) => {setPending({state,summary}); setMessage('');}} />
    </div>
    <div className="case-actions">
      <button className="share" disabled={!pending || busy || !!frameError} onClick={save}>
        {busy ? 'Saving…' : 'Save to this case'}
      </button>
      <small role="status">{frameError || message || (pending ? 'Unsaved changes' : record?.state ? 'Saved to this case' : '')}</small>
    </div>
  </article>;
}

const sampleCases = analyticsExample();
const exampleWorkspace = contextOf({...example, cases:sampleCases.cases, workOrderTemplate:sampleCases.workOrderTemplate});
const shortName = title => title.trim().split(/\s+/).slice(0,2).map(word => word[0]).join('').toUpperCase();
const scopeLabel = tool => tool.survey ? 'iPhone tool' : tool.placement === 'case' ? 'Case widget' : 'Workspace tool';

export function ToolLibrary({tools, workspaceKey, onSaved, onLaunch, onRemove, seed, template}) {
  const [pairing,setPairing] = useState(false);
  const [scope,setScope] = useState(() => {
    if (seed) return 'workspace';
    const requested = new URLSearchParams(location.hash.slice(1)).get('scope');
    if (['case','workspace','iphone'].includes(requested)) return requested;
    return navigator.userAgent.includes('WendyMeasure/1') ? 'iphone' : 'case';
  });
  const [prompt,setPrompt] = useState(seed);
  const [draft,setDraft] = useState(null);
  const [status,setStatus] = useState(null);
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const repairAttempt = useRef(null);
  function preview(tool, placement) {
    setStatus(null); setError('');
    setDraft({...tool, placement, id:newUUID()});
  }
  async function generate(e) {
    e.preventDefault();
    if (!prompt.trim()) return;
    setBusy('generate'); setDraft(null); setError('');
    try {preview({...await buildTool(prompt.trim(),scope,template), request:prompt.trim()},scope === 'iphone' ? 'case' : scope);}
    catch (err) {setError(err.message);}
    finally {setBusy('');}
  }
  async function previewStatus(message, initial) {
    setStatus(message);
    if (!initial || !message || !draft.request || draft.survey || repairAttempt.current === draft.id) return;
    repairAttempt.current = draft.id;
    setBusy('repair');
    try {
      const tool = await buildTool(draft.request, draft.placement, template, {code:draft.code, error:message});
      preview(tool,draft.placement);
    } catch (err) {setError(err.message);}
    finally {setBusy('');}
  }
  async function install() {
    setBusy('install'); setError('');
    try {
      const isCase = draft.placement === 'case';
      const op = isCase ? {type:'install-case-widget',widget:draft} : {type:'publish',tool:draft};
      const updated = await request(workspaceKey,op);
      onSaved(updated);
      setDraft(null); setPrompt('');
      onLaunch(isCase ? draft.id : updated.tools.at(-1).id);
    } catch (err) {setError(err.message);}
    finally {setBusy('');}
  }
  return <section className="tool-library">
    <div className="workspace-pair">
      <button className="share" type="button" aria-expanded={pairing} onClick={() => setPairing(value => !value)}>
        <Smartphone size={16}/> Connect iPhone
      </button>
      {pairing && <PhoneHandoff key={workspaceKey} workspaceKey={workspaceKey}/>}
    </div>
    <form className="composer" onSubmit={generate}>
      <div className="modebar" aria-label="Tool data source">
        {[['case','Case widget',PanelsTopLeft],['workspace','Workspace tool',Layers2],['iphone','iPhone tool',Smartphone]].map(([id,label,Icon]) =>
          <button type="button" key={id} disabled={!!busy} className={scope === id ? 'selected' : ''}
            aria-pressed={scope === id} onClick={() => {setScope(id); setDraft(null);}}>
            <Icon size={15}/>{label}
          </button>)}
      </div>
      <textarea aria-label="Describe your tool" rows="3" value={prompt} maxLength={3000} disabled={!!busy}
        placeholder={scope === 'iphone' ? 'Describe what to measure, calculate and photograph…' : scope === 'case' ? 'Build a callback checklist from the open case…' : 'Build a comparison of the quotes in my workspace…'}
        onChange={e => {setPrompt(e.target.value); setDraft(null);}}/>
      {(scope === 'workspace' || scope === 'iphone') && <div className="analysis-prompts">
        {(scope === 'iphone' ? [[surveyPrompt,'Four-point site survey'],[cabinetPrompt,'Cabinet front']] :
          [[mapPrompt,'Map cases by area'],[pricePrompt,'Plot material prices']]).map(([instruction,label]) =>
          <button type="button" className="text-btn" key={label} disabled={!!busy}
            onClick={() => {setPrompt(instruction); setDraft(null);}}>{label}</button>)}
      </div>}
      <div className="composer-foot">
        {scope === 'case' && <button className="text-btn" type="button" disabled={!!busy} onClick={() => preview(hoursExample,'case')}>Try crew-hours example</button>}
        {scope === 'workspace' && <span>Uses all cases in this workspace</span>}
        <button className="solid" disabled={!prompt.trim() || !!busy}>{busy === 'generate' ? 'Generating…' : 'Generate with Gemini'}</button>
      </div>
    </form>
    {error && <p role="alert" className="alert">{error}</p>}
    {draft && <article className="tool-screen">
      <small>{draft.survey ? 'iPhone tool preview' : 'Preview with sample data'}</small><h2>{draft.title}</h2>
      <ToolFrame key={draft.id} tool={draft} context={draft.placement === 'case' ? previewCase : exampleWorkspace} onStatus={previewStatus}/>
      {busy === 'repair' ? <p role="status">Gemini is repairing the preview…</p> : status && <p role="alert">{status}</p>}
      <button className="solid" disabled={status !== '' || !!busy} onClick={install}>{busy === 'install' ? 'Adding…' : 'Add to Dock'}</button>
    </article>}
    <div className="section-head"><h2 id="installed-tools-heading" tabIndex={-1}>Installed tools</h2><span>{tools.length} installed</span></div>
    {tools.map(tool => <div className="installed-tool" key={tool.id}>
      <button className="tool-row" onClick={() => onLaunch(tool.id)}>
        <span className="dock-glyph">{shortName(tool.title)}</span><strong>{tool.title}</strong><small>{scopeLabel(tool)}</small><ChevronRight/>
      </button>
      <button type="button" className="text-btn tool-delete"
        aria-label={'Delete ' + tool.title} onClick={() => onRemove(tool)}>Delete</button>
    </div>)}
    {!tools.length && <p className="intro">Tools you add appear in the Dock.</p>}
  </section>;
}

export function RemoveToolDialog({tool, workspaceKey, onSaved, onClose}) {
  const dialog = useRef(null);
  const [removing,setRemoving] = useState(false);
  const [error,setError] = useState('');
  React.useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  async function remove() {
    if (removing) return;
    setRemoving(true);
    setError('');
    try {
      onSaved(await request(workspaceKey, {type:'remove-tool', id:tool.id}));
    } catch (err) {
      setError(err.message || 'Could not delete this tool. Please try again.');
      setRemoving(false);
    }
  }
  return <dialog ref={dialog} className="dialog remove-tool-dialog" aria-labelledby="remove-tool-title"
      aria-describedby="remove-tool-description" onCancel={e => {e.preventDefault(); if (!removing) onClose();}}>
      <h2 id="remove-tool-title">Delete tool?</h2>
      <p id="remove-tool-description">Remove <strong>{tool.title}</strong> from My tools and the Dock?</p>
      {error && <p role="alert" className="alert">{error}</p>}
      <div>
        <button type="button" disabled={removing} onClick={onClose}>Cancel</button>
        <button type="button" className="solid" disabled={removing} onClick={remove}>
          {removing ? 'Deleting…' : 'Delete tool'}
        </button>
      </div>
    </dialog>;
}

export function ToolDock({tools, activeId, onLaunch, onLibrary, libraryVisible, onRemove, workspace, workspaceKey,
  folder, onCase, onSaved, onSelect}) {
  const active = tools.find(tool => tool.id === activeId);
  const [error,setError] = useState('');
  const context = useMemo(() => contextOf(workspace), [workspace]);
  const launcher = useRef(null);
  function close() {
    onLaunch('');
    launcher.current?.focus();
  }
  React.useEffect(() => {
    if (!active) return;
    function escape(e) { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close(); }
    window.addEventListener('keydown',escape);
    return () => window.removeEventListener('keydown',escape);
  }, [activeId]);
  return <>
    <nav className={'tool-dock' + (libraryVisible && !active ? ' tool-library-dock' : '')} aria-label="Tool dock">
      <div className="dock-items">{tools.map(tool =>
        <button key={tool.id} title={tool.title} aria-label={'Open '+tool.title} aria-pressed={activeId === tool.id}
          onClick={e => {launcher.current=e.currentTarget; setError(''); onLaunch(activeId === tool.id ? '' : tool.id);}}>
          {shortName(tool.title)}
        </button>)}</div>
      <button className="dock-add" title="Build a tool in My tools" aria-label="Build a tool in My tools" onClick={onLibrary}><Plus size={20}/></button>
    </nav>
    {active && <aside className="dock-panel" aria-label={active.title}>
      <header><div><small>{scopeLabel(active)}</small><h2>{active.title}</h2></div>
        <button type="button" className="text-btn tool-delete" aria-label="Delete open tool" onClick={() => onRemove(active)}>Delete tool</button>
        <button aria-label="Close tool" className="dock-close" onClick={close}><X size={18}/></button></header>
      {active.placement === 'case' ? (folder ? <>
        <label className="dock-case">Case<select value={folder.id} onChange={e => onCase(e.target.value)}>
          {workspace.cases.filter(c => !c.hiddenFromCaseList).map(c => <option value={c.id} key={c.id}>{c.name} · {c.area}</option>)}
        </select></label>
        {active.survey ? <PhoneSurvey key={active.id+':'+folder.id} widget={active} folder={folder} workspaceKey={workspaceKey} onSaved={onSaved}/> :
        <InstalledWidget key={[active.id,folder.id,folder.widgetResults?.[active.id]?.revision || 0].join(':')}
          widget={active} folder={folder} template={workspace.workOrderTemplate} workspaceKey={workspaceKey} onSaved={onSaved}/>}
      </> : <p>File a call in Cases to use this widget.</p>) : <div className="tool-screen">
        <ToolFrame key={active.id} tool={active} context={context} onStatus={setError} onSelect={onSelect}/>
        {error && <p role="alert">{error}</p>}
      </div>}
    </aside>}
  </>;
}
