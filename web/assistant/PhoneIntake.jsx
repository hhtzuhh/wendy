import React, {useEffect, useRef, useState} from 'react';
import {maskedPhone, maskPhoneText} from '../client/caller-display.mjs';
import {useWorkspaceCalendar} from './WorkspaceCalendar.jsx';
import {liveIntake} from './live-intake.mjs';
import {transcribeSegment, extractCase, caseModel} from './call-inference.mjs';
import {recordRows, templateRows} from './case-fields.mjs';

export function PhoneIntake({workspaceKey, folders, template, onOpenCase, onFiled}) {
  const frame = useRef(null);
  const cases = useRef();
  cases.current = {folders, onOpenCase, template};
  const {scheduleFiledCall} = useWorkspaceCalendar();
  const filed = useRef();
  filed.current = (data, caseId, callId) => {
    onFiled(data,caseId);
    scheduleFiledCall(data.cases.find(folder => folder.id === caseId),callId);
  };
  const [height, setHeight] = useState(250);
  const [draft, setDraft] = useState(null);
  const [dialogue, setDialogue] = useState([]);
  useEffect(() => {
    const iframe = frame.current;
    const running = new Set();
    let visibleCall;
    async function observe(event) {
      const phone = event.detail;
      const {id, phone:number} = phone.metadata;
      visibleCall = id;
      const control = new AbortController();
      running.add(control);
      const original = phone.metadata.returnOf;
      const folder = original && cases.current.folders.find(f => f.calls.some(c => c.id === original || c.returnOf === original));
      if (folder) cases.current.onOpenCase(folder.id);
      const previous = folder?.facts || {};
      const fields = templateRows(cases.current.template);
      let facts = {}, transcript = '', model, extractionError, fieldTimeout = false;
      let checkpoint = Promise.resolve();
      let incomplete = false;
      const update = patch => {
        if (visibleCall === id && !control.signal.aborted) setDraft(prev => ({...prev,...patch}));
      };
      setDraft({callId:id,mode:'human',phone:number,facts:previous,deferred:[],changed:[],localStatus:'Listening on this device…'});
      setDialogue([]);
      try {
        await liveIntake([],control.signal,{
          phone, ready() {},
          transcribe: async blob => {
            const slow = setTimeout(() => update({slow:true}), 30000);
            try { return await transcribeSegment(blob,control.signal); }
            finally { clearTimeout(slow); update({slow:false}); }
          },
          extract: async text => {
            try {
              if (fieldTimeout) return facts;
              const deadline = AbortSignal.timeout(90000);
              let fail;
              const limit = new Promise((_,reject) => {
                fail = () => { fieldTimeout = true; reject(Error('Field extraction timed out.')); };
                deadline.addEventListener('abort',fail,{once:true});
              });
              const inference = async () => {
                model ??= await caseModel(fields);
                deadline.throwIfAborted();
                return extractCase(text,model,fields);
              };
              let latest;
              try { latest = await Promise.race([inference(),limit]); }
              finally { deadline.removeEventListener('abort',fail); }
              extractionError = null;
              return latest;
            } catch (error) {
              extractionError = error.message;
              return facts;
            }
          },
          heard: (text,turns) => {
            transcript = maskPhoneText(text);
            const snapshot = transcript;
            checkpoint = checkpoint.then(() => {
              if (snapshot === transcript) return phone.checkpoint(snapshot);
            }).catch(() => { update({checkpointError:true}); });
            if (visibleCall !== id) return;
            setDialogue(turns.map(turn=>[turn.speaker,maskPhoneText(turn.text)]));
          },
          draft: next => {
            const changed = Object.keys(next).filter(key=>facts[key] !== next[key]);
            facts = next;
            const combined = {...previous,...facts};
            for (const key of ['name','area']) if (previous[key]) combined[key] = previous[key];
            update({facts:combined,changed,localStatus:'Updated on this device · Gemini Nano'});
          },
          progress: ({received,recognized,processed,ended}) => {
            let status = (ended ? 'Call ended' : 'Listening on this device') +
              ' · Transcribed ' + recognized + ' of ' + received + ' segments';
            if (recognized > processed) status += ended && recognized === received
              ? ' · Updating final intake fields…' : ' · Intake fields through segment ' + processed;
            if (extractionError) status += ' · Field extraction: ' + extractionError;
            update({ended,localStatus:status});
          },
        });
        update({ended:true, localStatus:extractionError ? 'Transcript retained. Field extraction: ' + extractionError : 'Processed on this device · Saving to call history…'});
      } catch (error) {
        incomplete = true;
        update({ended:phone.ended.aborted, localStatus:'Local intake: ' + error.message});
      } finally {
        running.delete(control);
        if (!control.signal.aborted) {
          if (phone.ended.aborted) await phone.save(facts,transcript,incomplete);
          else phone.ended.addEventListener('abort',()=>phone.save(facts,transcript,incomplete),{once:true});
        }
      }
    }
    iframe.addEventListener('folio-human-call',observe);
    function receive(event) {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow ||
          event.data?.type !== 'folio-phone') return;
      const data = event.data;
      if (data.event === 'resize') setHeight(Math.min(900, Math.max(160, data.height)));
      if (data.event === 'connected') {
        visibleCall = data.callId;
        setDraft({facts:{},deferred:[], next:null, phone:data.phone, callId:data.callId, changed:[], ended:false, saved:false});
        setDialogue([]);
      }
      if (data.event === 'turn') {
        setDraft(prev => ({...prev,facts:data.facts, deferred:data.deferred,
          next:data.next, changed:Object.keys(data.changes || {})}));
        setDialogue(prev => [...prev, ...(data.heard ? [['Caller',data.heard]] : []), ['AI receptionist',data.reply]]);
      }
      if (data.event === 'ended') {
        setDraft(prev=>prev?.callId === data.callId ? {...prev,ended:true,next:null} : prev);
      }
      if (data.event === 'filed') {
        setDraft(prev=>prev?.callId === data.callId ? {...prev,saved:true,next:null,localStatus:prev.localStatus?.includes('Saving to call history') ? 'Saved to call history.' : prev.localStatus} : prev);
        filed.current(data.workspace, data.caseId, data.callId);
      }
    }
    window.addEventListener('message',receive);
    return () => {
      window.removeEventListener('message',receive);
      iframe.removeEventListener('folio-human-call',observe);
      for (const control of running) control.abort();
    };
  }, []);
  const fields = draft?.mode === 'human' ? templateRows(template) : recordRows(template);
  const next = fields.find(([key])=>key === draft?.next);
  return <div className="case-desk phone-intake">
    <iframe ref={frame} title="Twilio phone controls" allow="microphone; autoplay"
      style={{height}} src={'/desk/#embedded=1&w='+workspaceKey} />
    {!draft && <section className="intake-card"><h2>Live intake form</h2><p>Accept to see on-device notes during your conversation, or choose Accept with AI for the receptionist.</p></section>}
    {draft && <div className="phone-live-grid">
      <section className="intake-card">
        <h2>{draft.saved ? 'Filed intake' : draft.ended ? 'Call ended' : 'Live intake form'}</h2>
        {draft.localStatus && <p role="status">{draft.localStatus}</p>}
        {draft.slow && <p role="status">Still transcribing this segment on your device. Keep this tab open.</p>}
        {draft.checkpointError && !draft.saved && <p role="alert">A transcript autosave failed. Keep the desk open until the call is filed.</p>}
        {draft.phone && <p>Caller ID · {draft.phone}</p>}
        {next && <p className="next-question">Asking about <b>{next[1]}</b></p>}
        <dl>{fields.filter(([id])=>draft.mode === 'human' || ['name','scope','area'].includes(id) ||
          draft.facts[id] || draft.deferred.includes(id) || id===draft.next).map(([id,label])=>
          <div key={id} className={draft.changed.includes(id) ? 'phone-updated' : ''}>
            <dt>{label}</dt><dd>{(id === 'callbackNumber' && draft.facts[id] ? maskedPhone(draft.facts[id]) || 'Number withheld' : maskPhoneText(draft.facts[id])) || (draft.deferred.includes(id) ? 'Follow up' : 'Awaiting answer')}</dd>
          </div>)}</dl>
      </section>
      <details className="intake-card" open={draft.mode !== 'human' || undefined}><summary>Conversation</summary>
        <div role="log" className="phone-turns" ref={node=>{if(node) node.scrollTop=node.scrollHeight}}>
          {dialogue.map(([speaker,line],i)=><p key={i}><strong>{speaker}</strong><br/>{line}</p>)}
        </div>
      </details>
    </div>}
  </div>;
}
