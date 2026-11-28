import React, {useState} from 'react';
import {suggestTemplateField} from './ai.mjs';
import {request} from './store.mjs';

export function TemplateEditor({template, workspaceKey, onSaved}) {
  const [instruction,setInstruction] = useState('');
  const [draft,setDraft] = useState(null);
  const [pending,setPending] = useState(false);
  const [message,setMessage] = useState('');
  async function propose() {
    setPending(true); setMessage(''); setDraft(null);
    try {
      const field = await suggestTemplateField(instruction.trim(),template);
      setDraft({field, version:template.version});
    } catch (err) {setMessage(err.message);}
    finally {setPending(false);}
  }
  async function confirm() {
    setPending(true); setMessage('');
    try {
      const updated = await request(workspaceKey,{type:'add-template-field',...draft});
      onSaved(updated); setInstruction(''); setDraft(null);
      setMessage('Field added to the workspace template.');
    } catch (err) {setMessage(err.message);}
    finally {setPending(false);}
  }
  return <details className="template-editor">
    <summary>Work order template · {template.fields.length} fields</summary>
    <p>{template.fields.map(f => f.label).join(' · ')}</p>
    <label>Describe a field to add
      <input value={instruction} disabled={pending} maxLength={400}
        placeholder="Track who supplies the materials"
        onChange={e => {setInstruction(e.target.value); setDraft(null); setMessage('');}}/>
    </label>
    <button className="share" disabled={!instruction.trim() || pending} onClick={propose}>Suggest field with Gemini</button>
    {draft && <div className="next-question"><strong>{draft.field.label}{draft.field.type === 'number' && ' · Number'}</strong><p>{draft.field.question}</p>
      <button className="solid" disabled={pending} onClick={confirm}>Add field to template</button>
    </div>}
    <p role="status">{pending ? 'Working…' : message}</p>
  </details>;
}
