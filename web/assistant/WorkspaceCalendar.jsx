import React, {createContext, useContext, useEffect, useRef, useState} from 'react';
import {deviceModel} from './ai.mjs';
import {authorizeCalendar, currentCalendarToken, forgetCalendarToken, calendarEmbedUrl, filedVisit,
  loadGoogleIdentity, localDay, mapLocation, proposeVisit, saveVisit, workOrderCalendar} from './visit-tools.mjs';

const Calendar = createContext(null);
export const useWorkspaceCalendar = () => useContext(Calendar);
const preference = 'folio.calendarAccount';
const timeSchema = {type:'object', properties:{start:{type:'string'}}, required:['start']};
export async function readVisitTime(quote, reference) {
  return proposeVisit(quote, reference, await deviceModel(timeSchema));
}

export function CalendarProvider({workspaceKey, children}) {
  const [config,setConfig] = useState(null);
  const [ready,setReady] = useState(false);
  const [account,setAccount] = useState(() => localStorage.getItem(preference) || '');
  const [day,setDay] = useState(() => localDay(new Date()));
  const [revision,refresh] = useState(0);
  const [status,setStatus] = useState('');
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
      const owner = localStorage.getItem(preference);
      const cachedId = owner && localStorage.getItem('folio.workCalendar.'+settings.calendarClientId+'.'+owner);
      if (cachedId) setTarget({id:cachedId,owner});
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
    setAccount(value);
    setStatus('');
  }
  async function destination() {
    const access = await authorizeCalendar(clientId, calendarId);
    try {
      const calendar = await workOrderCalendar(access,calendarId,clientId);
      setTarget(calendar);
      localStorage.setItem('folio.workCalendar.'+clientId+'.'+calendar.owner,calendar.id);
      localStorage.setItem(preference,calendar.owner);
      return {access,calendar};
    } catch (err) {
      setTarget(null);
      forgetCalendarToken(access);
      throw err;
    }
  }
  async function connect() {
    setConnecting(true);
    try {
      await destination();
      setStatus('Work-order calendar connected.');
      refresh(n => n+1);
    } catch (err) {setStatus(err.message);}
    finally {setConnecting(false);}
  }
  function write(folder, start, access, destinationId) {
    return saveVisit({id:folder.id, workspaceKey, start, address:mapLocation(folder.facts), customer:folder.facts.name, token:access, calendarId:destinationId});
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
    const url = await enqueue(() => write(folder, start, access, calendar.id));
    showSaved(start);
    setStatus('Site visit saved.');
    return url;
  }
  function scheduleFiledCall(folder, callId) {
    const visit = filedVisit(folder, callId);
    if (!visit || jobs.current.get(folder.id) === callId) return;
    jobs.current.set(folder.id,callId);
    const current = () => jobs.current.get(folder.id) === callId;
    const access = currentCalendarToken(clientId, calendarId);
    if (!access || !target) {
      setStatus('Visit filed. Connect Calendar and save the visit from its case.');
      return;
    }
    setStatus('Reading the agreed visit time on this device…');
    enqueue(async () => {
      if (!current()) return;
      const start = await readVisitTime(visit.quote, visit.reference);
      if (!current()) return;
      if (!start) {
        setStatus('Visit time needs confirmation. Choose a date and time in the case.');
        return;
      }
      if (!currentCalendarToken(clientId, calendarId)) throw Error('Reconnect Calendar to schedule the filed visit.');
      await write(folder,start,access,target.id);
      if (current()) {
        showSaved(start);
        setStatus('Agreed site visit scheduled automatically.');
      }
    }).catch(err => {if (current()) setStatus('Visit filed. '+err.message+' Open the case to save manually.');});
  }
  return <Calendar.Provider value={{account,changeAccount,calendarId,valid,config,ready,setupError,
    token,target,connect,connecting,saveManual,scheduleFiledCall,day,revision,status}}>
    {children}
  </Calendar.Provider>;
}

export function CalendarOverview() {
  const cal = useWorkspaceCalendar();
  const target = cal.target;
  const embed = target ? calendarEmbedUrl(target.id, cal.day, target.owner) : '';
  const open = new URL('https://calendar.google.com/calendar/');
  if (target) {
    open.searchParams.set('authuser',target.owner);
    open.searchParams.set('cid',target.id);
  }
  function rememberAccount() {
    if (cal.valid) localStorage.setItem(preference,cal.calendarId);
  }
  return <section className="calendar-agenda" aria-label="Google Calendar">
    <header className="month-heading"><h2>Google Calendar</h2>
      <a href={open.href} target="_blank" rel="noreferrer">Open in Google Calendar</a>
    </header>
    <label>Calendar account<input type="email" placeholder="Use signed-in Google account" value={cal.account}
      disabled={cal.connecting} onChange={e => cal.changeAccount(e.target.value)} onBlur={rememberAccount}
      onKeyDown={e => {if (e.key === 'Enter') e.currentTarget.blur();}}/></label>
    {!cal.valid && <p>Enter a valid email address.</p>}
    <button className="share" disabled={!cal.valid || !cal.ready || cal.connecting} onClick={cal.connect}>
      {cal.token && target ? 'Refresh calendar' : 'Connect Google Calendar'}
    </button>
    <p role="status">{cal.status || cal.setupError}</p>
    {(!cal.token || !target) && <p>Connect to create or open your work-order calendar and schedule agreed visits there.</p>}
    {embed && <iframe key={cal.revision} src={embed} title="Google Calendar month view" referrerPolicy="no-referrer" />}
  </section>;
}
