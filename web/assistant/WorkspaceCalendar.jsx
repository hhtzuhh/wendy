import React, {createContext, useContext, useEffect, useRef, useState} from 'react';
import {resolveVisitStart} from '../followup-date.mjs';
import {authorizeCalendar, currentCalendarToken, forgetCalendarToken, calendarEmbedUrl, filedVisit,
  loadGoogleIdentity, localDay, mapLocation, readVisit, saveVisit, workOrderCalendar} from './visit-tools.mjs';

const Calendar = createContext(null);
export const useWorkspaceCalendar = () => useContext(Calendar);
const preference = 'folio.calendarAccount';
export function CalendarProvider({workspaceKey, children}) {
  const [config,setConfig] = useState(null);
  const [ready,setReady] = useState(false);
  const [account,setAccount] = useState(() => localStorage.getItem(preference) || '');
  const [day,setDay] = useState(() => localDay(new Date()));
  const [revision,refresh] = useState(0);
  const [status,setStatus] = useState('');
  const [savedEvent,setSavedEvent] = useState(null);
  const [setupError,setSetupError] = useState('');
  const [connecting,setConnecting] = useState(false);
  const [target,setTarget] = useState(null);
  const jobs = useRef(new Map());
  const queue = useRef(Promise.resolve());
  const calendarId = account.trim();
  const clientId = config?.calendarClientId;
  const token = currentCalendarToken(clientId, calendarId);
  const valid = !calendarId || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(calendarId);
  useEffect(() => {
    let active = true;
    async function configure() {
      const response = await fetch('/api/workspace/config');
      if (!response.ok) throw Error('Could not load Google service settings.');
      const settings = await response.json();
      if (!active) return;
      setConfig(settings);
      if (!settings.calendarClientId) throw Error('Set GOOGLE_CALENDAR_CLIENT_ID to connect Calendar.');
      await loadGoogleIdentity();
      if (active) setReady(true);
    }
    configure().catch(error => {if (active) setSetupError(error.message);});
    return () => {active = false; jobs.current.clear();};
  }, []);
  function changeAccount(value) {
    jobs.current.clear();
    setTarget(null);
    setSavedEvent(null);
    setAccount(value);
    setStatus('');
  }
  async function destination(createIfMissing = true) {
    const access = await authorizeCalendar(clientId, calendarId);
    try {
      const calendar = await workOrderCalendar(access,calendarId,clientId,fetch,{createIfMissing});
      setTarget(calendar);
      localStorage.setItem(preference,calendar.owner);
      return {access,calendar};
    } catch (err) {
      setTarget(null);
      forgetCalendarToken(access);
      throw err;
    }
  }
  function clearVisitStatus() {
    setSavedEvent(null);
    setStatus('');
  }
  async function connect() {
    setConnecting(true);
    clearVisitStatus();
    try {
      await destination();
      refresh(n => n+1);
    } catch (err) {setStatus(err.message);}
    finally {setConnecting(false);}
  }
  async function checkVisit(folder, callId) {
    setConnecting(true);
    setSavedEvent(null);
    setStatus('Checking Google Calendar…');
    try {
      const {access,calendar} = await destination(false);
      const saved = await readVisit({id:folder.id,workspaceKey,calendarId:calendar.id,owner:calendar.owner,token:access});
      const where = calendar.name+' · '+calendar.owner;
      if (!saved) {
        setStatus('No active event for this case in '+where+'.');
        return;
      }
      const actual = new Date(saved.start.dateTime);
      const visit = filedVisit(folder,callId);
      const expected = visit && resolveVisitStart(visit.quote,visit.reference);
      const matches = expected && new Date(expected).getTime() === actual.getTime();
      showSaved(localDay(actual));
      setSavedEvent({folderId:folder.id,callId,url:saved.htmlLink,needsUpdate:!matches});
      setStatus('Found '+saved.summary+' in '+where+' · '+actual.toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'})+
        (matches ? '.' : '. Save the agreed visit to update its time.'));
    } catch (err) {setStatus(err.message);}
    finally {setConnecting(false);}
  }
  function write(folder, start, access, calendar) {
    return saveVisit({id:folder.id, workspaceKey, start, address:mapLocation(folder.facts), customer:folder.facts.name,
      note:folder.facts.visitNote, token:access, calendarId:calendar.id, owner:calendar.owner});
  }
  function showSaved(start) {
    setDay(start.slice(0,10)); refresh(n => n+1);
  }
  function enqueue(task) {
    const result = queue.current.then(task);
    queue.current = result.catch(() => {});
    return result;
  }
  async function saveManual(folder, start) {
    jobs.current.delete(folder.id);
    const {access,calendar} = await destination();
    const url = await enqueue(() => write(folder, start, access, calendar));
    showSaved(start);
    setStatus('Verified in '+calendar.name+' · '+calendar.owner+'.');
    return url;
  }
  function scheduleFiledCall(folder, callId) {
    const visit = filedVisit(folder, callId);
    if (!visit || jobs.current.get(folder.id) === callId) return;
    const access = currentCalendarToken(clientId, calendarId);
    const calendar = target;
    setSavedEvent(null);
    if (!access || !calendar) {
      setStatus('Visit saved in Wendy. Connect Google Calendar to schedule it.');
      return;
    }
    jobs.current.set(folder.id,callId);
    const current = () => jobs.current.get(folder.id) === callId;
    setStatus('Reading the agreed visit time on this device…');
    return enqueue(async () => {
      if (!current()) return;
      const start = resolveVisitStart(visit.quote, visit.reference);
      if (!current()) return;
      if (!start) {
        throw Error('Visit time needs confirmation. Choose the date and time under Site visit and map in the case.');
      }
      if (new Date(start).getTime() <= Date.now()) throw Error('This visit time has passed. Confirm a new date and time in the case.');
      if (!currentCalendarToken(clientId, calendarId)) throw Error('Reconnect Calendar to schedule the filed visit.');
      const url = await write(folder,start,access,calendar);
      if (current()) {
        showSaved(start);
        setSavedEvent({folderId:folder.id,callId,url});
        setStatus('Verified in '+calendar.name+' · '+calendar.owner+' · '+new Date(start).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'})+'.');
      }
    }).catch(err => {if (current()) setStatus(err.message);})
      .finally(() => {if (current()) jobs.current.delete(folder.id);});
  }
  return <Calendar.Provider value={{account,changeAccount,calendarId,valid,config,ready,setupError,
    token,target,connect,checkVisit,clearVisitStatus,connecting,saveManual,scheduleFiledCall,day,revision,status,savedEvent}}>
    {children}
  </Calendar.Provider>;
}

export function CalendarOverview({folder, callId, currentCall}) {
  const cal = useWorkspaceCalendar();
  const target = cal.target;
  const saved = cal.savedEvent?.folderId === folder?.id && cal.savedEvent?.callId === callId && cal.savedEvent;
  const needsSave = callId && (!saved || saved.needsUpdate);
  const visit = callId && filedVisit(folder,callId);
  const resolved = visit && resolveVisitStart(visit.quote,visit.reference);
  const embed = target ? calendarEmbedUrl(target.id, cal.day, target.owner) : '';
  const open = new URL('https://calendar.google.com/calendar/');
  if (target) {
    open.searchParams.set('authuser',target.owner);
    open.searchParams.set('cid',target.id);
  }
  function rememberAccount() {
    if (cal.valid) localStorage.setItem(preference,cal.calendarId);
  }
  const connected = Boolean(cal.token && target);
  const visitActions = <>
    {needsSave && <p>Agreed visit · {resolved ? new Date(resolved).toLocaleString('en-US',{dateStyle:'full',timeStyle:'short'}) : folder.facts.visit}</p>}
    <div className="case-actions">
      {needsSave && <button className="share" disabled={!connected || cal.connecting}
        onClick={() => cal.scheduleFiledCall(folder,callId)}>Save agreed visit to Calendar</button>}
      <button className="text-btn" disabled={!cal.valid || !cal.ready || cal.connecting}
        onClick={() => cal.checkVisit(folder,callId)}>Check existing event</button>
      {saved?.url && <a href={saved.url} target="_blank" rel="noreferrer">View saved event</a>}
    </div>
  </>;
  return <section className="calendar-agenda" aria-label="Google Calendar">
    <header className="month-heading"><h2>Google Calendar</h2>
      <a href={open.href} target="_blank" rel="noreferrer">Open in Google Calendar</a>
    </header>
    <label>Calendar account<input type="email" placeholder="Enter an email or choose at sign-in" value={cal.account}
      disabled={cal.connecting} onChange={e => cal.changeAccount(e.target.value)} onBlur={rememberAccount}
      onKeyDown={e => {if (e.key === 'Enter') e.currentTarget.blur();}}/></label>
    {!cal.valid && <p>Enter a valid email address.</p>}
    {connected ? <p>Connected · {target.owner}</p> :
      <button className="share" disabled={!cal.valid || !cal.ready || cal.connecting} onClick={cal.connect}>
        {cal.connecting ? 'Connecting…' : 'Connect Google Calendar'}
      </button>}
    <p role="status">{cal.status || cal.setupError}</p>
    {callId && (currentCall ? visitActions :
      <details key={callId}><summary>Previous visit</summary>{visitActions}</details>)}
    {target?.visible === false && <p>To see these visits in Google Calendar, turn on {target.name} under My calendars for {target.owner}.</p>}
    {(!cal.token || !target) && <p>Sign in with the Google account where you want Wendy to schedule visits.</p>}
    {embed && <iframe key={cal.revision} src={embed} title="Google Calendar month view" referrerPolicy="no-referrer" />}
  </section>;
}
