function calendarEventsUrl(calendarId) {
  if (!calendarId || calendarId === 'primary') throw Error('Connect the work-order calendar before scheduling.');
  return 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendarId) + '/events';
}
const scopes = ['https://www.googleapis.com/auth/calendar.app.created', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'];

export function mapsUrl(address) {
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({api:'1',query:address});
}

export async function workOrderCalendar(token, account, clientId, send = fetch, {createIfMissing = true} = {}) {
  const root = 'https://www.googleapis.com/calendar/v3';
  const headers = {Authorization:'Bearer '+token};
  const legacyMarker = 'Folio work orders ('+clientId+').';
  const marker = 'Wendy work orders ('+clientId+').';
  async function findOrCreate() {
    let pageToken, calendar, owner;
    do {
      const params = new URLSearchParams({minAccessRole:'owner', showHidden:'true',
        fields:'nextPageToken,items(id,primary,description,summary,summaryOverride,hidden,selected)',maxResults:'250'});
      if (pageToken) params.set('pageToken',pageToken);
      const response = await send(root+'/users/me/calendarList?'+params,{headers,cache:'no-store'});
      await checkCalendarResponse(response, token, 'find the work-order calendar');
      const page = await response.json();
      for (const item of page.items || []) {
        if (item.primary) owner = item.id;
        else if (item.description === marker || item.description === legacyMarker) calendar ??= item;
      }
      pageToken = page.nextPageToken;
    } while (pageToken);
    if (!owner || (account && owner.toLowerCase() !== account.toLowerCase()))
      throw Error('Connect using the Google account shown in Calendar account.');
    if (calendar) return {id:calendar.id,owner,name:calendar.summaryOverride || calendar.summary || 'Wendy Work Orders',
      visible:!calendar.hidden && calendar.selected === true};
    if (!createIfMissing) throw Error('No Wendy work-order calendar was found for '+owner+'.');
    const created = await send(root+'/calendars',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({summary:'Wendy Work Orders',description:marker,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})});
    await checkCalendarResponse(created, token, 'create the work-order calendar');
    const result = await created.json();
    if (!result.id) throw Error('Google did not return a work-order calendar ID.');
    return {id:result.id,owner,name:result.summary || 'Wendy Work Orders'};
  }
  if (globalThis.navigator?.locks) return navigator.locks.request('folio-work-calendar-'+clientId,findOrCreate);
  return findOrCreate();
}

export function mapLocation(facts) {
  if (!facts.address?.trim()) return '';
  const address = facts.address.trim();
  const area = facts.area?.trim();
  return area && !address.toLowerCase().includes(area.toLowerCase()) ? address + ', ' + area : address;
}

export function visitReference(folder) {
  const call = folder.calls.filter(c => c.facts?.visit === folder.facts.visit)
    .sort((a,b) => b.at.localeCompare(a.at))[0];
  return call?.at;
}

export function localStart(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const pad = n => String(n).padStart(2, '0');
  const roundTrip = date.getFullYear() + '-' + pad(date.getMonth()+1) + '-' + pad(date.getDate()) +
    'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  return roundTrip === value ? date : null;
}

let identityScript;
export function loadGoogleIdentity() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  identityScript ??= new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = resolve;
    script.onerror = () => { script.remove(); identityScript = undefined; reject(Error('Could not load Google sign-in.')); };
    document.head.append(script);
  });
  return identityScript;
}

let calendarSession;
export function forgetCalendarToken(token) {
  if (calendarSession?.token === token) calendarSession = undefined;
}

export function currentCalendarToken(clientId, calendarId) {
  if (calendarSession && calendarSession.clientId === clientId && calendarSession.calendarId === calendarId &&
      calendarSession.expiresAt > Date.now()) return calendarSession.token;
  return '';
}

export function authorizeCalendar(clientId, calendarId) {
  const active = currentCalendarToken(clientId, calendarId);
  if (active) return Promise.resolve(active);
  return new Promise((resolve,reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id:clientId, scope:scopes.join(' '), include_granted_scopes:false, ...(calendarId && {login_hint:calendarId}),
      prompt: calendarId ? '' : 'select_account',
      callback: result => {
        if (result.error) {
          reject(Error(result.error === 'access_denied'
            ? 'Calendar access was declined. Connect again to grant access.'
            : 'Google sign-in failed ('+result.error+').'));
          return;
        }
        if (!result.access_token || !google.accounts.oauth2.hasGrantedAllScopes(result, ...scopes)) {
          reject(Error('Calendar access was not granted.'));
          return;
        }
        calendarSession = {clientId, calendarId, token:result.access_token,
          expiresAt:Date.now() + (Number(result.expires_in) - 30) * 1000};
        resolve(result.access_token);
      },
      error_callback: error => {
        const messages = {
          popup_failed_to_open: 'Allow pop-ups for this site, then connect Google Calendar again.',
          popup_closed: 'The Google sign-in window closed before connecting. Connect again to finish.'
        };
        reject(Error(messages[error?.type] || 'Google could not complete sign-in. Try connecting again.'));
      }
    });
    client.requestAccessToken();
  });
}

async function checkCalendarResponse(result, token, action) {
  if (result.ok) return;
  if (result.status === 401 && calendarSession?.token === token) calendarSession = undefined;
  if (result.status === 401) throw Error('Calendar authorization expired. Connect again.');
  const detail = await result.json().catch(() => null);
  throw Error('Google Calendar could not '+action+' (HTTP '+result.status+').'+
    (detail?.error?.message ? ' '+detail.error.message : ''));
}

async function calendarEventId(id, workspaceKey) {
  if (typeof id !== 'string' || !id.trim()) throw Error('Select a filed case to schedule a visit.');
  if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) {
    return 'f01' + id.toLowerCase().replaceAll('-', '');
  }
  if (!workspaceKey) throw Error('Open the case in its workspace to schedule a visit.');
  const key = new TextEncoder().encode(JSON.stringify([workspaceKey, id]));
  const hash = await crypto.subtle.digest('SHA-256', key);
  return 'f02' + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function readVisit({id,workspaceKey,token,calendarId,owner}, send = fetch) {
  const eventId = await calendarEventId(id,workspaceKey);
  const result = await send(calendarEventsUrl(calendarId)+'/'+eventId,
    {method:'GET',headers:{Authorization:'Bearer '+token},cache:'no-store'});
  if (result.status === 404 || result.status === 410) return null;
  await checkCalendarResponse(result,token,'read this visit');
  const saved = await result.json();
  if (saved.status === 'cancelled') return null;
  if (saved.id !== eventId || saved.status !== 'confirmed' || !saved.htmlLink || !Number.isFinite(Date.parse(saved.start?.dateTime))) {
    throw Error('Google did not return a confirmed visit with an event link.');
  }
  const link = new URL(saved.htmlLink);
  if (owner) link.searchParams.set('authuser',owner);
  return {...saved,htmlLink:link.href};
}

export async function saveVisit({id, workspaceKey, start, address = '', customer = '', note = '', token, calendarId, owner}, send = fetch) {
  const date = localStart(start);
  if (!date) throw Error('Choose a valid visit date and time.');
  const eventId = await calendarEventId(id, workspaceKey);
  const event = {
    summary:customer.trim() ? 'Site visit · '+customer.trim() : 'Site visit',
    location:address.trim(),
    description:[
      note.trim().replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
      address.trim() && '<a href="'+mapsUrl(address.trim()).replaceAll('&','&amp;')+'">Open in Google Maps</a>',
    ].filter(Boolean).join('<br>'),
    start:{dateTime:date.toISOString()},
    end:{dateTime:new Date(date.getTime()+3600000).toISOString()}
  };
  const headers = {Authorization:'Bearer '+token, 'Content-Type':'application/json'};
  const calendarRoot = calendarEventsUrl(calendarId);
  const resource = calendarRoot+'/'+eventId;
  let result = await send(calendarRoot, {method:'POST', headers, body:JSON.stringify({id:eventId,...event})});
  if (result.status === 409) {
    result = await send(resource, {method:'PATCH', headers, body:JSON.stringify({...event,status:'confirmed'})});
  }
  await checkCalendarResponse(result, token, 'save this visit');
  const saved = await readVisit({id,workspaceKey,token,calendarId,owner},send);
  if (!saved || saved.summary !== event.summary || Date.parse(saved.start?.dateTime) !== date.getTime() ||
      Date.parse(saved.end?.dateTime) !== Date.parse(event.end.dateTime)) {
    throw Error('Google did not confirm the expected event and time in the selected calendar. Save the visit again to retry.');
  }
  return saved.htmlLink;
}

export function localDay(date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

export function calendarEmbedUrl(calendarId, day, owner) {
  const url = new URL('https://calendar.google.com/calendar/embed');
  const first = localStart(day.slice(0,7)+'-01T00:00');
  const last = new Date(first.getFullYear(), first.getMonth()+1, 0);
  url.search = new URLSearchParams({
    src:calendarId, authuser:owner, mode:'MONTH',
    ctz:Intl.DateTimeFormat().resolvedOptions().timeZone,
    dates:[first,last].map(date => localDay(date).replaceAll('-','')).join('/')
  });
  return url.href;
}

export function filedVisit(folder, callId) {
  const call = folder?.calls.find(entry => entry.id === callId);
  if (!call || call.incomplete || !call.facts?.visit || call.facts.visit !== folder.facts.visit ||
      call.followUp?.includes('visit') || call.at !== visitReference(folder)) return null;
  return {quote:call.facts.visit, reference:call.at};
}

export function latestFiledVisitCall(folder) {
  if (!folder?.facts?.visit) return null;
  const time = visitReference(folder);
  return folder.calls.find(call => call.at === time && call.facts?.visit === folder.facts.visit &&
    !call.incomplete && !call.followUp?.includes('visit')) || null;
}

// Keep the spoken date and time together when a caller explicitly accepts a visit.
export function acceptedCallbackVisit(customerTranscript, extracted) {
  const day = /\b(?:tomorrow|today|(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
  const time = /\b(?:at\s+(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)|\d{1,2}:\d{2}|noon|midnight)\b/i;
  let visit = '';
  for (const line of customerTranscript.split('\n')) {
    const text = line.replace(/^Customer:\s*/,'').trim().replace(/[’]/g,"'");
    if (/\b(?:cancel|reschedule|can't make|cannot make|won't work|doesn't work)\b/i.test(text)) {
      visit = '';
      continue;
    }
    if (/\?|\b(?:not|cannot|can't|maybe|if|might)\b/i.test(text)) continue;
    if (!/\b(?:let's book|book me|see you|works for me|that works|confirmed|yes|perfect)\b/i.test(text)) continue;
    if (!day.test(text) || !time.test(text)) continue;
    const relativeDay = /\b(?:next|this)\s+\w+day\b/i.exec(text)?.[0];
    visit = extracted && day.test(extracted) && time.test(extracted) && text.toLowerCase().includes(extracted.toLowerCase()) &&
      (!relativeDay || extracted.toLowerCase().includes(relativeDay.toLowerCase())) ? extracted : text;
  }
  return visit;
}
