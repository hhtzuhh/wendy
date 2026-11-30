import React, {useState} from 'react';
import {mapsUrl} from './visit-tools.mjs';

const cues = [
  [0, "Hi, it's Jo from Wendy. I'm calling back about the kitchen lights. Have you got a minute?"],
  [4.7, "Yeah, thanks for calling. We'd like lights under the cabinets, too. Can you come take a look?"],
  [10, "Absolutely. What's the street address?"],
  [12.3, "The address is 215 West 23rd Street, New York, New York."],
  [16.7, "Thanks. How should I get into the building?"],
  [18.9, "Please use the side entrance and ring the bell for the super."],
  [22.6, "Got it. I've got an opening next Wednesday at ten in the morning. Would that work?"],
  [27.1, "Yes, let's book next Wednesday at 10 a.m. I'll meet you downstairs."],
  [31.6, "Great, I'll see you downstairs. Thanks!"],
];

export function CallbackReplay() {
  const [time,setTime] = useState(-1);
  const turn = cues.filter(([start]) => start <= time).length - 1;
  return <section className="intake-card">
    <h3>Callback replay</h3>
    <p>Follow the recorded conversation with timed captions and sample work-order updates. No model download required.</p>
    <audio controls preload="none" aria-label="Recorded kitchen lighting callback"
      onTimeUpdate={event => setTime(event.currentTarget.currentTime)} src="/workspace/audio/technician-callback.mp3"/>
    {turn >= 0 && <p><strong>{turn % 2 ? 'Customer' : 'Technician'}</strong> · {cues[turn][1]}</p>}
    {turn >= 4 && <dl className="work-order-fields">
      <div><dt>Job address</dt><dd><a href={mapsUrl('215 West 23rd Street, New York, New York')} target="_blank" rel="noreferrer">215 West 23rd Street, New York, New York</a></dd></div>
      {turn >= 6 && <div><dt>Visit note</dt><dd>Use the side entrance and ring the bell for the super.</dd></div>}
      {turn >= 8 && <div><dt>Agreed visit</dt><dd>Next Wednesday at 10 a.m.</dd></div>}
    </dl>}
  </section>;
}
