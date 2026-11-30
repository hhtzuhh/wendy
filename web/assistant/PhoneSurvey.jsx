import {newUUID} from './uuid.mjs';
import React, {useEffect, useRef, useState} from 'react';
import QRCode from 'qrcode';
import {Camera} from 'lucide-react';
import {formatSurveyResult} from './field-survey.mjs';
import {request} from './store.mjs';
import demoCapture from './demo-survey/capture.json' with {type:'json'};

export const surveyPrompt = 'Build an iPhone site survey tool. Tap four corners of a flat surface in order with ARKit. Measure every edge in meters, calculate its area and perimeter, and add 10% spare to the perimeter. Capture a clean photo and a copy marked with the four points. Save the results to Construction tracking.';
export const cabinetPrompt = 'Build an iPhone tool to measure the front of a large cabinet. Let me move between the four outer corners of the same vertical face and mark each actual corner with ARKit. Report the width and height in meters and the front area in square meters. Take an original photo and a copy with the four corners marked. Save the result to Construction tracking.';

export function PhoneHandoff({workspaceKey,folderId,widgetId}) {
  const [qr,setQr] = useState('');
  const [error,setError] = useState('');
  useEffect(() => {
    let current = true;
    setQr(''); setError('');
    async function prepare(){
      const response = await fetch('/api/workspace/config');
      if (!response.ok) throw Error('Could not load the iPhone workspace address.');
      const {mobileOrigin} = await response.json();
      const url = new URL('/workspace/', mobileOrigin || location.origin);
      if (['localhost','127.0.0.1','[::1]'].includes(url.hostname))
        throw Error('Set WENDY_MOBILE_ORIGIN to the workspace address reachable by your iPhone.');
      const fragment = new URLSearchParams({w:workspaceKey,view:'tools'});
      if (widgetId) fragment.set('tool',widgetId);
      if (folderId) fragment.set('case',folderId);
      url.hash = fragment;
      const link = 'wendymeasure://open?' + new URLSearchParams({url:url.href});
      const image = await QRCode.toDataURL(link,{width:240,margin:4});
      if (current) setQr(image);
    }
    prepare().catch(err => {if (current) setError(err.message);});
    return () => {current=false;};
  },[workspaceKey,folderId,widgetId]);
  return <div className="phone-handoff">
    {widgetId && <strong>Open on iPhone</strong>}
    {qr && <><img src={qr} width="200" height="200" alt={widgetId ? 'QR code for this tool and case' : 'QR code for this Wendy workspace'}/>
      <small>Scan with iPhone Camera to open {widgetId ? 'this tool' : 'this workspace'} in Wendy Measure.</small></>}
    {!qr && !error && <small role="status">Preparing QR code…</small>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function PhoneSurvey({widget,folder,workspaceKey,onSaved}) {
  const {survey} = widget;
  const button = useRef(null);
  const [native,setNative] = useState(() => document.documentElement.hasAttribute('data-wendy-arkit'));
  const [pending,setPending] = useState(null);
  const [status,setStatus] = useState('');
  const [saving,setSaving] = useState(false);
  useEffect(() => {
    const ready = () => setNative(document.documentElement.hasAttribute('data-wendy-arkit'));
    document.addEventListener('wendy-arkit-ready',ready);
    ready();
    return () => document.removeEventListener('wendy-arkit-ready',ready);
  },[]);
  useEffect(() => {
    const node = button.current;
    if (!node) return;
    function receive(event) {
      try {
        const raw = typeof event.detail === 'string' ? event.detail : node.getAttribute('data-wendy-survey-result');
        const {error,result} = JSON.parse(raw);
        if (error) throw Error(error);
        if (!result) return;
        const {originalPhoto,annotatedPhoto,...measurement} = result;
        if (!formatSurveyResult(survey,measurement)) throw Error('Incomplete capture. Measure the surface again.');
        setPending({captureId:newUUID(), measurement, photos:{original:originalPhoto,annotated:annotatedPhoto}});
        setStatus('');
      } catch(err) {setStatus(err.message);}
    }
    node.addEventListener('wendy-survey-result',receive);
    return () => node.removeEventListener('wendy-survey-result',receive);
  },[native,survey]);
  async function save() {
    if (!pending || saving) return;
    setSaving(true);
    try {
      const data = await request(workspaceKey,{type:'file-survey',caseId:folder.id,widgetId:widget.id,...pending});
      onSaved(data); setPending(null); setStatus('Saved to Construction tracking.');
    } catch(err) {setStatus(err.message);}
    finally {setSaving(false);}
  }
  return <section className="case-widget phone-survey">
    <p>{survey.instructions}</p>
    {native ? <button className="solid" ref={button} disabled={saving} data-wendy-survey=""
      data-mode={survey.mode} data-unit={survey.unit} data-keep-space={String(survey.keepSpace)} data-photos={survey.photos}
      data-surface-orientation={survey.surfaceOrientation || 'any'}
      data-instructions={survey.instructions} data-case-id={folder.id} data-workspace-key={workspaceKey}>
      <Camera size={16}/>{pending ? 'Measure again' : 'Start AR measurement'}
    </button> : <PhoneHandoff workspaceKey={workspaceKey} folderId={folder.id} widgetId={widget.id}/>}
    {pending && <><p>{formatSurveyResult(survey,pending.measurement)}</p>
      {survey.keepSpace && <p>{pending.measurement.spaceSaved ? 'AR space saved on this iPhone.' : 'The scan had too little detail to save the AR space.'}</p>}
      <div className="survey-photos">
      {Object.entries(pending.photos).filter(([,src])=>src).map(([kind,src])=><figure key={kind}><img src={src} alt={photoLabels[kind]}/><figcaption>{photoLabels[kind]}</figcaption></figure>)}
    </div><button className="solid" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save to Construction tracking'}</button></>}
    {status && <p role="status">{status}</p>}
  </section>;
}

const photoLabels = {original:'Original photo',annotated:'Marked photo'};

function PhotoLink({src,kind,error}) {
  return <figure>{src && <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={photoLabels[kind]}/></a>}
    <figcaption>{photoLabels[kind]}{error && ' · '+error}</figcaption></figure>;
}

function SurveyPhoto({kind,caseId,captureId,workspaceKey}) {
  const [src,setSrc] = useState('');
  const [error,setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let url;
    async function load(){
      const query = new URLSearchParams({case:caseId,capture:captureId,kind});
      const res = await fetch('/api/workspace/survey-photo?'+query,{headers:{Authorization:'Bearer '+workspaceKey},signal:controller.signal});
      if (!res.ok) throw Error('Photo unavailable.');
      const blob = await res.blob();
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob); setSrc(url);
    }
    load().catch(err=>{if(!controller.signal.aborted)setError(err.message);});
    return () => {controller.abort();if(url)URL.revokeObjectURL(url);};
  },[kind,caseId,captureId,workspaceKey]);
  return <PhotoLink src={src} kind={kind} error={error}/>;
}

export function ConstructionTracking({folder,workspaceKey}){
  const entries = (folder.surveys || []).slice().reverse();
  if (folder.recordedSurvey && !entries.some(entry => entry.id === demoCapture.id)) entries.push(demoCapture);
  if (!entries.length) return <p>No construction updates yet.</p>;
  return entries.map(entry=><article className="tracking-entry" key={entry.id}>
    <h3>{entry.title}</h3><small>{new Date(entry.at).toLocaleString()}</small>
    <ul>{entry.summary.split(' · ').map(line=><li key={line}>{line}</li>)}</ul>
    <div className="survey-photos">{entry.photos.map(kind => entry === demoCapture
      ? <PhotoLink key={kind} kind={kind} src={'/workspace/demo-survey/'+kind+'.jpg'}/>
      : <SurveyPhoto key={kind} kind={kind} caseId={folder.id} captureId={entry.id} workspaceKey={workspaceKey}/>)}</div>
  </article>);
}
