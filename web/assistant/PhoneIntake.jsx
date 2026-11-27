import React, {useEffect, useRef, useState} from 'react';
import {maskedPhone, maskPhoneText} from '../client/caller-display.mjs';
import {liveIntake} from './live-intake.mjs';
import {transcribeSegment, extractCase, caseModel} from './call-inference.mjs';
import {fields, stages} from './case-fields.mjs';

export function PhoneIntake({workspaceKey, onFiled}) {
  const frame = useRef(null);
  const filed = useRef(onFiled);
  filed.current = onFiled;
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
      let facts = {}, model;
      const update = patch => {
        if (visibleCall === id && !control.signal.aborted) setDraft(prev => ({...prev,...patch}));
      };
      setDraft({callId:id,mode:'human',phone:number,facts:{},deferred:[],changed:[],localStatus:'Listening on this device…'});
      setDialogue([]);
      try {
        await liveIntake([],control.signal,{
          phone, ready() {},
          transcribe: blob => transcribeSegment(blob,control.signal),
          extract: async text => {
            model ??= await caseModel();
            return extractCase(text,model);
          },
          heard: text => { if (visibleCall === id) setDialogue(text.split('\n').map(line=>['Call transcript',maskPhoneText(line)])); },
          draft: next => {
            const changed = Object.keys(next).filter(key=>facts[key] !== next[key]);
            facts = next;
            update({facts,changed,localStatus:'Updated on this device · Gemini Nano'});
          },
          progress: ({received,processed,ended}) => {
            update({localStatus:(ended ? 'Finishing on this device' : 'On-device processing') + ' · ' + processed + '/' + received + ' segments'});
          },
        });
        update({ended:true, localStatus:'Processed on this device · Gemini Nano'});
      } catch (error) {
        update({ended:phone.ended.aborted, localStatus:'Local intake: ' + error.message});
      } finally {
        running.delete(control);
        if (!control.signal.aborted && Object.keys(facts).length) {
          if (phone.ended.aborted) await phone.save(facts);
          else phone.ended.addEventListener('abort',()=>phone.save(facts),{once:true});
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
        setDraft(prev=>prev?.callId === data.callId ? {...prev,saved:true,next:null} : prev);
        filed.current(data.workspace, data.caseId);
      }
    }
    window.addEventListener('message',receive);
    return () => {
      window.removeEventListener('message',receive);
      iframe.removeEventListener('folio-human-call',observe);
      for (const control of running) control.abort();
    };
  }, []);
  const next = fields.find(([key])=>key === draft?.next);
  return <div className="case-desk phone-intake">
    <iframe ref={frame} title="Twilio phone controls" allow="microphone; autoplay"
      style={{height}} src={'/desk/#embedded=1&w='+workspaceKey} />
    {!draft && <section className="intake-card"><h2>Live intake form</h2><p>Accept to see on-device notes during your conversation, or choose Accept with AI for the receptionist.</p></section>}
    {draft && <div className="phone-live-grid">
      <section className="intake-card">
        <h2>{draft.saved ? 'Filed intake' : draft.ended ? 'Call ended' : 'Live intake form'}</h2>
        {draft.localStatus && <p role="status">{draft.localStatus}</p>}
        {draft.phone && <p>Caller ID · {draft.phone}</p>}
        {next && <p className="next-question">Asking about <b>{next[1]}</b></p>}
        <dl>{stages.flatMap(([stage,rows])=>rows.filter(([id])=>stage==='Intake' ||
          draft.facts[id] || draft.deferred.includes(id) || id===draft.next).map(([id,label])=>
          <div key={id} className={draft.changed.includes(id) ? 'phone-updated' : ''}>
            <dt>{label}</dt><dd>{(id === 'callbackNumber' && draft.facts[id] ? maskedPhone(draft.facts[id]) || 'Number withheld' : maskPhoneText(draft.facts[id])) || (draft.deferred.includes(id) ? 'Follow up' : 'Awaiting answer')}</dd>
          </div>))}</dl>
      </section>
      <section className="intake-card"><h2>Conversation</h2>
        <div role="log" className="phone-turns" ref={node=>{if(node) node.scrollTop=node.scrollHeight}}>
          {dialogue.map(([speaker,line],i)=><p key={i}><strong>{speaker}</strong><br/>{line}</p>)}
        </div>
      </section>
    </div>}
  </div>;
}
