import React from 'react';
import {mapLocation, mapsUrl, visitReference} from './visit-tools.mjs';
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

export function VisitDetails({folder}) {
  const address = mapLocation(folder.facts);
  const {visit, visitNote} = folder.facts;
  const start = visit && resolveVisitStart(visit,visitReference(folder));
  return <section className="case-visit">
    <h3>Site visit</h3>
    {address ? <VisitMap address={address}/> : <p>Street address pending.</p>}
    {visit && <p>Agreed in the call · {visit}</p>}
    {visitNote && <p><strong>Visit note</strong> · {visitNote}</p>}
    <p><strong>Visit start</strong> · {start ? <time dateTime={start}>
      {new Date(start).toLocaleString('en-US',{dateStyle:'full',timeStyle:'short'})} ({Intl.DateTimeFormat().resolvedOptions().timeZone})
    </time> : 'To be confirmed'}</p>
  </section>;
}
