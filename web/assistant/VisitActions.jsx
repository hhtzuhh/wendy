import React, {useEffect, useState} from 'react';
import {localStart, mapLocation, mapsUrl, visitReference} from './visit-tools.mjs';
import {useWorkspaceCalendar} from './WorkspaceCalendar.jsx';

import {resolveVisitStart} from '../followup-date.mjs';

export function VisitMap({address}) {
  const {config} = useWorkspaceCalendar();
  const embedKey = config?.mapsEmbedKey;
  const map = embedKey
    ? 'https://www.google.com/maps/embed/v1/place?' + new URLSearchParams({key:embedKey,q:address})
    : 'https://maps.google.com/maps?' + new URLSearchParams({q:address,output:'embed'});
  return <div className="visit-map">
    <p>{address}</p>
    <iframe loading="lazy" title="Job location on Google Maps" src={map}
      referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />
    <a href={mapsUrl(address)} target="_blank" rel="noreferrer">Open in Google Maps</a>
  </div>;
}

export function VisitActions({folder}) {
  const {config, ready, valid, setupError, saveManual} = useWorkspaceCalendar();
  const [start,setStart] = useState('');
  const [status,setStatus] = useState('');
  const [link,setLink] = useState('');
  const [busy,setBusy] = useState(false);
  const [edited,setEdited] = useState(false);
  const address = mapLocation(folder.facts);
  const quote = folder.facts.visit;
  const reference = visitReference(folder);
  useEffect(() => {
    if (!quote || !reference || edited) return;
    const value = resolveVisitStart(quote,reference);
    setStart(value);
    setStatus(value ? '' : 'Choose the visit date and time.');
  }, [quote,reference,edited]);
  async function save() {
    setBusy(true); setStatus('Connecting to Google Calendar…'); setLink('');
    try {
      const url = await saveManual(folder,start);
      setStatus('Visit saved to your Google Calendar.');
      setLink(url || '');
    } catch (err) { setStatus(err.message); }
    finally { setBusy(false); }
  }
  return <section className="case-visit">
    <h3>Site visit</h3>
    {address ? <VisitMap address={address}/> : <p>You can schedule this visit now. Add a street address to the case for directions, then save again to update the event.</p>}
    {quote && <p>Agreed in the call · {quote}</p>}
    {folder.facts.visitNote && <p><strong>Visit note</strong> · {folder.facts.visitNote}</p>}
    <label>Visit start · {Intl.DateTimeFormat().resolvedOptions().timeZone}
      <input type="datetime-local" value={start} disabled={busy}
        onChange={e => {setEdited(true); setStart(e.target.value); setStatus(''); setLink('');}} />
    </label>
    <div className="case-actions">
      <button className="solid" onClick={save} disabled={!localStart(start) || !ready || !valid || busy}>Save one-hour visit to Calendar</button>
      {link && <a href={link} target="_blank" rel="noreferrer">View saved event</a>}
    </div>
    <p role="status">{setupError || (config && !config.calendarClientId ? 'Set GOOGLE_CALENDAR_CLIENT_ID to connect Calendar.' :
      !ready ? 'Loading Google sign-in…' : status || (!localStart(start) ? 'Choose a visit date and time to enable Calendar.' : ''))}</p>
  </section>;
}
