import React, {useEffect, useRef, useState} from 'react';
import {fields} from './case-fields.mjs';
import {request} from './store.mjs';

import {createReceptionistTurn} from '../receptionist.mjs';
import {prepareAudioModel} from './call-inference.mjs';
import {decodePhone, wav} from './call-audio.mjs';
import {requestTurn} from './receptionist-request.mjs';

async function play(context, encoded, signal) {
  signal.throwIfAborted();
  const pcm = decodePhone(encoded);
  const buffer = context.createBuffer(1, pcm.length, 8000);
  buffer.copyToChannel(pcm, 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  const stop = () => source.stop();
  await new Promise(resolve => {
    source.onended = resolve;
    source.start();
    signal.addEventListener('abort', stop, {once:true});
  });
  signal.removeEventListener('abort', stop);
  signal.throwIfAborted();
}
export function AIIntake({folders, workspaceKey, phone, newCall, working, run, cancel, onFiled}) {
  const [destination, selectCase] = useState('new');
  const [custom, setCustom] = useState(false);
  const [turns, setTurns] = useState([]);
  const [facts, showFacts] = useState({});
  const [deferred, setDeferred] = useState([]);
  const [status, setStatus] = useState('');
  const [answer, setAnswer] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [pending, setPending] = useState(null);
  const input = useRef(null);
  const [retry, setRetry] = useState(null);
  useEffect(() => () => input.current?.(''), []);
  async function save(op) {
    const data = await request(workspaceKey, op);
    const folder = data.cases.find(f => f.calls.some(c => c.id === op.call.id));
    onFiled(data, folder.id, op.call.id);
    setPending(null);
    setStatus('Call filed in ' + folder.name + ' · ' + folder.area + '.');
  }
  function start() {
    run(async signal => {
      if (phone && !/^\+[1-9]\d{6,14}$/.test(phone)) throw Error('Enter an international number with +, or leave it blank.');
      const folder = folders.find(f => f.id === destination);
      const call = newCall(phone);
      const known = {...folder?.facts};
      const collected = {};
      const conversation = [];
      const stage = folder?.stage || 'Intake';
      const context = new AudioContext();
      const runTurn = createReceptionistTurn(setStatus);
      function turn(data) {
        return requestTurn({...data, startedAt:call.at, callerId:phone}, signal, message => new Promise((resolve, reject) => {
          const stop = () => reject(signal.reason);
          signal.addEventListener('abort', stop, {once:true});
          setStatus('Call paused. Your intake draft is still open.');
          setRetry({message, resume() {
            signal.removeEventListener('abort', stop);
            setRetry(null);
            setStatus('Retrying the interrupted step…');
            resolve();
          }});
        }), runTurn);
      }
      setTurns([]); setDeferred([]); showFacts({...known}); setAnswer(''); setStatus('Answering the call…');
      try {
        await prepareAudioModel(signal, percent => setStatus('Downloading Gemini Nano · ' + percent + '%'));
        await context.resume();
        let packet = await turn({op:'start', known, stage});
        while (true) {
          signal.throwIfAborted();
          Object.assign(known, packet.changes);
          Object.assign(collected, packet.changes);
          showFacts({...known});
          setDeferred(packet.deferred);
          if (packet.heard) conversation.push(['Customer',packet.heard]);
          conversation.push(['AI receptionist',packet.reply]);
          setTurns([...conversation]);
          const voice = await turn({op:'voice', text:packet.reply, next:packet.next});
          setStatus('AI receptionist speaking…');
          await play(context, voice.audio, signal);
          if (!packet.next) break;
          let text;
          if (custom) {
            setStatus('Waiting for your reply…');
            setWaiting(true);
            text = await new Promise(resolve => {
              const stop = () => resolve('');
              signal.addEventListener('abort', stop, {once:true});
              input.current = value => { signal.removeEventListener('abort', stop); resolve(value); };
            });
            signal.throwIfAborted();
            setWaiting(false);
          }
          setStatus('Customer speaking…');
          const {audio} = await turn({op:'caller', target:packet.next, text, pendingArea:packet.pendingArea, pendingFollowup:packet.pendingFollowup});
          await play(context, audio, signal);
          setStatus('Checking the intake form…');
          packet = await turn({op:'answer', target:packet.next, question:packet.reply, audio:wav(decodePhone(audio), 8000), known, stage,
            pendingArea:packet.pendingArea, pendingFollowup:packet.pendingFollowup, attempts:packet.attempts, deferred:packet.deferred});
        }
        if (!Object.keys(packet.attempts).length) {
          setStatus('This case already has the relevant intake details.');
          return;
        }
        const op = {type:'file-call', destination, facts:collected, transcript:conversation.map(([who,text])=>who+': '+text).join('\n'), call, followUp:packet.deferred};
        setPending(op);
        setStatus('Saving the call…');
        await save(op);
      } finally {
        runTurn.close();
        input.current = null; setWaiting(false); setRetry(null);
        if (signal.aborted) setStatus('Call cancelled.');
        await context.close();
      }
    });
  }
  return <>
    <section className="intake-card">
      <h2>AI receptionist</h2>
      <label>Case<select disabled={working || !!pending} value={destination} onChange={e=>selectCase(e.target.value)}>
        <option value="new">New case</option>
        {folders.map(f=><option key={f.id} value={f.id}>{f.name} · {f.area}</option>)}
      </select></label>
      <label>Customer<select disabled={working} value={custom ? 'custom':'sample'} onChange={e=>setCustom(e.target.value==='custom')}>
        <option value="sample">Simulated customer</option><option value="custom">Type my own spoken replies</option>
      </select></label>
      {working ? <button className="share" onClick={cancel} disabled={!!pending}>Cancel call</button> :
        <button className="solid" onClick={pending ? ()=>run(()=>save(pending)) : start}>{pending ? 'Retry filing' : 'Start AI call'}</button>}
      <p role="status">{status}</p>
      {retry && <div>
        <p role="alert">{retry.message}</p>
        <button className="solid" onClick={retry.resume}>Retry this step</button>
      </div>}
      {waiting && <form onSubmit={e=>{e.preventDefault(); if(answer.trim()) {input.current?.(answer.trim()); setAnswer(''); setWaiting(false);}}}>
        <label>Your reply<input autoFocus maxLength={400} value={answer} onChange={e=>setAnswer(e.target.value)}/></label>
        <button className="solid" disabled={!answer.trim()}>Speak reply</button>
      </form>}
      {!!turns.length && <div className="case-dialogue" role="log">{turns.slice(-4).map(([who,line],i)=><p key={i}><strong>{who}</strong> {line}</p>)}</div>}
    </section>
    {!!turns.length && <section className="intake-card"><h2>Intake form</h2><dl>
      {fields.filter(([id])=>facts[id] || deferred.includes(id)).map(([id,label])=>
        <div key={id}><dt>{label}</dt><dd>{facts[id] || 'Follow up'}</dd></div>)}
    </dl></section>}
  </>;
}
