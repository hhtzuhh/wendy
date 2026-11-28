import React, {useEffect, useState} from 'react';
import {deviceModel} from './ai.mjs';
import {authorizeCalendar, loadGoogleIdentity, localStart, mapLocation, proposeVisit, saveVisit, visitReference} from './visit-tools.mjs';

const timeSchema = {type:'object', properties:{start:{type:'string'}}, required:['start']};

export function VisitActions({folder}) {
  const [config,setConfig] = useState(null);
  const [start,setStart] = useState('');
  const [status,setStatus] = useState('');
  const [link,setLink] = useState('');
  const [busy,setBusy] = useState(false);
  const [identityReady,setIdentityReady] = useState(false);
  const [setupError,setSetupError] = useState('');
  const [edited,setEdited] = useState(false);
  const address = mapLocation(folder.facts);
  const quote = folder.facts.visit;
  const reference = visitReference(folder);
  useEffect(() => {
    let current = true;
    async function configure() {
      const response = await fetch('/api/workspace/config');
      if (!response.ok) throw Error('Could not load Google service settings.');
      const settings = await response.json();
      if (!current) return;
      setConfig(settings);
      if (settings.calendarClientId) {
        await loadGoogleIdentity();
        if (current) setIdentityReady(true);
      }
    }
    configure().catch(err => {if (current) setSetupError(err.message);});
    return () => { current = false; };
  }, []);
  useEffect(() => {
    if (!quote || !reference || edited) return;
    let current = true;
    setStatus('Reading the agreed time on this device…');
    deviceModel(timeSchema).then(model => proposeVisit(quote,reference,model)).then(value => {
      if (current) {
        setStart(value);
        setStatus(value ? '' : 'Choose the visit date and time.');
      }
    }).catch(() => { if (current) setStatus('Enter the visit date and time to continue.'); });
    return () => { current = false; };
  }, [quote,reference,edited]);
  async function save() {
    setBusy(true); setStatus('Connecting to Google Calendar…'); setLink('');
    try {
      const token = await authorizeCalendar(config.calendarClientId);
      setStatus('Saving visit…');
      const url = await saveVisit({id:folder.id, start, address, token});
      setStatus('Visit saved to your Google Calendar.');
      setLink(url || '');
    } catch (err) { setStatus(err.message); }
    finally { setBusy(false); }
  }
  const search = 'https://www.google.com/maps/search/?' + new URLSearchParams({api:'1',query:address});
  return <section className="case-visit">
    <h3>Site visit</h3>
    {address ? <>
      <p>{address} · <a href={search} target="_blank" rel="noreferrer">Open in Google Maps</a></p>
      {config?.mapsEmbedKey && <iframe loading="lazy" title="Job location on Google Maps"
        referrerPolicy="strict-origin-when-cross-origin" allowFullScreen
        src={'https://www.google.com/maps/embed/v1/place?' + new URLSearchParams({key:config.mapsEmbedKey,q:address})} />}
    </> : <p>Add the full street address in the case details to locate this visit.</p>}
    {quote && <p>Agreed in the call · {quote}</p>}
    <label>Visit start · {Intl.DateTimeFormat().resolvedOptions().timeZone}
      <input type="datetime-local" value={start} disabled={busy}
        onChange={e => {setEdited(true); setStart(e.target.value); setStatus(''); setLink('');}} />
    </label>
    <div className="case-actions">
      <button className="solid" onClick={save} disabled={!address || !localStart(start) || !identityReady || busy}>Save one-hour visit to Calendar</button>
      {link && <a href={link} target="_blank" rel="noreferrer">View saved event</a>}
    </div>
    <p role="status">{setupError || status || (config && !config.calendarClientId ? 'Set GOOGLE_CALENDAR_CLIENT_ID to connect Calendar.' : '')}</p>
  </section>;
}
