import React, {useMemo, useRef, useState} from 'react';
import {Plus} from 'lucide-react';
import {buildTool} from './ai.mjs';
import {caseWidgetContext, hoursExample, previewCase} from './case-widget.mjs';
import {request} from './store.mjs';
import {ToolFrame} from './ToolFrame.jsx';

function InstalledWidget({widget, folder, context, workspaceKey, onSaved}) {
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
        widgetId:widget.id, revision:baseRevision.current, state:pending});
      onSaved(updated);
      setPending(null);
    } catch (err) { setMessage(err.message); }
    finally {setBusy(false);}
  }
  return <article className="case-widget">
    <h4>{widget.title}</h4>
    <div inert={busy ? true : undefined}>
      <ToolFrame tool={widget} context={context} initialState={record?.state}
        onStatus={setFrameError} onState={state => {setPending(state); setMessage('');}} />
    </div>
    <div className="case-actions">
      <button className="share" disabled={!pending || busy || !!frameError} onClick={save}>
        {busy ? 'Saving…' : 'Save to this case'}
      </button>
      <small role="status">{frameError || message || (pending ? 'Unsaved changes' : record ? 'Saved to this case' : '')}</small>
    </div>
  </article>;
}

export function CaseWidgets({folder, widgets = [], workspaceKey, onSaved}) {
  const [open,setOpen] = useState(false);
  const [prompt,setPrompt] = useState('');
  const [draft,setDraft] = useState(null);
  const [status,setStatus] = useState(null);
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const context = useMemo(() => caseWidgetContext(folder), [folder]);
  function preview(tool) {
    setStatus(null); setError('');
    setDraft({...tool, placement:'case', id:crypto.randomUUID()});
  }
  async function generate(e) {
    e.preventDefault();
    if (!prompt.trim()) return;
    setBusy('generate'); setDraft(null); setError('');
    try {preview(await buildTool(prompt.trim(),'case'));}
    catch (err) {setError(err.message);}
    finally {setBusy('');}
  }
  async function install() {
    setBusy('install'); setError('');
    try {
      onSaved(await request(workspaceKey,{type:'install-case-widget',widget:draft}));
      setDraft(null); setOpen(false); setPrompt('');
    } catch (err) {setError(err.message);}
    finally {setBusy('');}
  }
  return <section className="case-widgets">
    <div className="section-head"><h3>Case widgets</h3>
      <button className="share" disabled={!!busy} onClick={() => setOpen(!open)}>
        {open ? 'Close builder' : <><Plus size={14}/> Add widget</>}
      </button>
    </div>
    {open && <div className="widget-builder">
      <form onSubmit={generate}>
        <label>What should this widget do?
          <textarea autoFocus rows="2" value={prompt} maxLength={3000} disabled={!!busy}
            placeholder="Build a callback checklist from this case’s open follow-up items."
            onChange={e => {setPrompt(e.target.value); setDraft(null);}} />
        </label>
        <div className="case-actions">
          <button className="solid" disabled={!prompt.trim() || !!busy}>{busy === 'generate' ? 'Generating…' : 'Generate with Gemini'}</button>
          <button className="text-btn" type="button" disabled={!!busy} onClick={() => preview(hoursExample)}>Try crew-hours example</button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {draft && <article className="case-widget">
        <small>Preview with a fictional case</small><h4>{draft.title}</h4>
        <ToolFrame key={draft.id} tool={draft} context={previewCase} onStatus={setStatus}/>
        {status && <p role="alert">{status}</p>}
        <button className="solid" disabled={status !== '' || !!busy} onClick={install}>
          {busy === 'install' ? 'Adding…' : 'Add to case pages'}
        </button>
      </article>}
    </div>}
    {widgets.map(widget => <InstalledWidget key={widget.id + ':' + (folder.widgetResults?.[widget.id]?.revision || 0)}
      widget={widget} folder={folder} context={context} workspaceKey={workspaceKey} onSaved={onSaved}/>)}
  </section>;
}
