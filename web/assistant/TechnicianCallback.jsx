import React, {useEffect, useRef, useState} from 'react';
import {Phone} from 'lucide-react';
import {caseModel, extractCase, openTranscriptionSession, prepareAudioModel, transcribeSegment} from './call-inference.mjs';
import {fields, supportedFacts} from './case-fields.mjs';
import {wav} from './call-audio.mjs';
import {liveIntake} from './live-intake.mjs';
import {request} from './store.mjs';
import {acceptedCallbackVisit, latestFiledVisitCall, mapLocation} from './visit-tools.mjs';
import {CalendarOverview, useWorkspaceCalendar} from './WorkspaceCalendar.jsx';
import {VisitMap} from './VisitActions.jsx';
import {CallbackReplay} from './CallbackReplay.jsx';

const visitFields = ['address','visit','visitNote'].map(key => fields.find(([id]) => id === key));

export function TechnicianCallback({folders, active, workspaceKey, working, run, cancel, onFiled, openCase}) {
  const hosted = document.body.hasAttribute('data-hosted-demo');
  const [selection, select] = useState('');
  const folder = folders.find(f => f.id === (selection || active)) || folders.at(-1);
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState({});
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(null);
  const agreedCall = !working && !pending && latestFiledVisitCall(folder);
  const [filed, setFiled] = useState('');
  const [saving, setSaving] = useState(false);
  const calendar = useWorkspaceCalendar();
  const [unscheduled, setUnscheduled] = useState(null);
  const conversation = useRef(null);
  useEffect(() => {
    if (!unscheduled) return;
    calendar.scheduleFiledCall(unscheduled.folder, unscheduled.callId);
    setUnscheduled(null);
  }, [unscheduled, calendar]);
  function clear() {
    setTurns([]); setDraft({}); setStatus(''); setPending(null); setFiled(''); setUnscheduled(null); calendar.clearVisitStatus();
  }
  async function file(op) {
    setSaving(true);
    try {
      const updated = await request(workspaceKey, op);
      const saved = updated.cases.find(f => f.id === op.destination);
      onFiled(updated, op.destination);
      if (!hosted || calendar.config?.calendarClientId) setUnscheduled({folder:saved,callId:op.call.id});
      setPending(null); setFiled(op.call.id); setStatus('Callback saved to the case.');
    } finally { setSaving(false); }
  }
  function start() {
    if (!folder) return;
    run(async signal => {
      clear();
      const call = {source:'simulation', id:'sim-' + crypto.randomUUID(), at:new Date().toISOString()};
      setStatus('Preparing on-device listening…');
      await prepareAudioModel(signal, percent => setStatus('Preparing Gemini Nano · ' + percent + '%'));
      let transcript = '', facts = {};
      const anchor = await openTranscriptionSession(signal);
      try {
        setStatus('Warming up audio on this device…');
        const warmup = await anchor.clone({signal});
        try {
          // Initialize the audio encoder before playback so the first turn can appear live.
          await warmup.prompt([{role:'user',content:[
            {type:'text',value:'Is there any speech? Answer yes or no.'},
            {type:'audio',value:wav(new Float32Array(3200),16000)},
          ]}],{signal});
        } finally {warmup.destroy();}
        signal.throwIfAborted();
        await liveIntake(['/workspace/audio/technician-callback.mp3'], signal, {
          stereoCall:true,
          ready() {setStatus('Call connected');},
          speaking(speaker) {setStatus(speaker + ' speaking…');},
          transcribe:audio => transcribeSegment(audio,signal,anchor.clone({signal})),
          heard(text, history) {
            transcript = text; setTurns(history);
            requestAnimationFrame(() => conversation.current?.scrollTo(0, conversation.current.scrollHeight));
          },
          extract(history) {
            // Render explicit instructions while Nano is still transcribing the next turn.
            const lines = history.split('\n').filter(line => line.startsWith('Customer: '));
            const customer = lines.join('\n');
            const claims = [];
            for (const line of lines) {
              const address = /\b(?:address is|located at|we're at)\s+(\d+\s+[^?!]+?)[.!]?$/i.exec(line)?.[1];
              if (address) claims.push({field:'address',value:address});
              for (const sentence of line.slice('Customer: '.length).split(/(?<=[.!?])\s+/)) {
                if (/^(?:please |you can |you should )/i.test(sentence)) claims.push({field:'visitNote',value:sentence});
              }
            }
            const visit = acceptedCallbackVisit(customer);
            return {...supportedFacts(customer,claims,visitFields), ...(visit && {visit})};
          },
          draft(latest) {facts = latest; setDraft(latest);},
          progress({ended}) {if (ended) setStatus('Call ended · Finishing on-device notes…');},
        });
      } finally {anchor.destroy();}
      signal.throwIfAborted();
      const customer = transcript.split('\n').filter(line => line.startsWith('Customer: ')).join('\n');
      if (customer) {
        const inferred = await extractCase(customer, await caseModel(visitFields), visitFields);
        signal.throwIfAborted();
        const visit = acceptedCallbackVisit(customer,inferred.visit);
        const {address,visitNote} = {...facts,...inferred};
        facts = {...(address && {address}), ...(visit && {visit}), ...(visitNote && {visitNote})};
        setDraft(facts);
      }
      const op = {type:'file-call',destination:folder.id,call,transcript,facts,
        followUp:['address','visit'].filter(id => !facts[id])};
      setPending(op); setStatus('Saving the callback…');
      await file(op);
    });
  }
  return <>
    {hosted && !working && <CallbackReplay/>}
    <section className="intake-card callback-simulation">
    <h2>Kitchen lighting callback</h2>
    <label>Case<select value={folder?.id || ''} disabled={working || !!pending} onChange={e => {clear(); select(e.target.value);}}>
      {folders.map(f => <option key={f.id} value={f.id}>{f.name} · {f.area}</option>)}
    </select></label>
    {hosted && <p>Run live inference in desktop Chrome with audio-capable Gemini Nano. Chrome may download the model on first use.</p>}
    <p>Wendy listens for the address, visit time and access instructions during this recorded call.</p>
    <div className="case-actions">
      {working ? <button className="share" disabled={saving} onClick={() => {cancel(); clear();}}>Cancel</button> :
        <button className="solid" disabled={!folder} onClick={pending ? () => run(() => file(pending)) : start}>
          <Phone size={16}/>{pending ? 'Retry saving callback' : hosted ? 'Try on-device AI' : 'Start simulated callback'}
        </button>}
      {filed && <button className="text-btn" onClick={() => openCase(folder.id)}>Open case</button>}
    </div>
    {!folder && <p>File a work order first to run a callback.</p>}
    <p role="status">{status}</p>
    {(working || pending || filed) && <div className="phone-live-grid">
      <section><h3>Work order</h3><dl>{visitFields.map(([id,label]) =>
        <div key={id}><dt>{label}</dt><dd>{draft[id] || 'Awaiting confirmation'}</dd></div>)}</dl>
      </section>
      <section><h3>Conversation</h3><div className="phone-turns" role="log" ref={conversation}>
        {turns.map(({speaker,text},i) => <p key={i}><strong>{speaker}</strong><br/>{text}</p>)}
      </div></section>
    </div>}
    <div className="callback-visit-tools">
      <section className="callback-map"><h3>Job location</h3>
        {draft.address ? <VisitMap address={mapLocation({...draft,area:folder?.area})}/> :
          <p>The map appears when the customer gives a street address.</p>}
      </section>
      {hosted && !calendar.config?.calendarClientId ? <section><h3>Visit preview</h3>
        <p>{draft.visit || 'The agreed time appears here during live inference.'}</p>
        <small>Calendar writes are available in a connected workspace.</small></section> :
        <CalendarOverview folder={folder} callId={agreedCall?.id} currentCall={!!filed && filed === agreedCall?.id}/>}
    </div>
  </section></>;
}
