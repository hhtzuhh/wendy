import {PhoneReceptionist, ReceptionistInput} from './phone-receptionist.mjs';
import { publishStreams, getVoiceStreams, voiceAudio } from './streams.mjs';

import {maskedPhone, maskPhoneText} from './caller-display.mjs';

const ui = Object.fromEntries(['login', 'code', 'registration', 'offline', 'call-status',
  'accept', 'accept-ai','phone-intake','phone-status','phone-dialogue','phone-facts','retry-ai','workspace-link','reject', 'end', 'local', 'remote', 'message'].map(id => [id, document.getElementById(id)]));
let device;
let currentCall;
let workspace = new URLSearchParams(globalThis.location?.hash.slice(1)).get('w') || globalThis.localStorage?.getItem('folio.workspace');
const embedded = new URLSearchParams(globalThis.location?.hash.slice(1)).get('embedded') === '1' && window.parent !== window;
function notifyParent(event, data = {}) {
  if (embedded) window.parent.postMessage({type:'folio-phone',event,...data},location.origin);
}
if (embedded) {
  document.body.classList.add('embedded');
  new ResizeObserver(()=>notifyParent('resize',{height:Math.ceil(document.querySelector('main').getBoundingClientRect().height)+4})).observe(document.querySelector('main'));
}
const phoneInput = new ReceptionistInput();
let phoneSession;
let humanEnd;
let callMetadata;
if (workspace && ui['workspace-link']) ui['workspace-link'].href = '/workspace/#view=intake&w=' + workspace;
async function prepareWorkspace() {
  if (/^[a-f0-9]{32}$/.test(workspace)) return;
  const key = crypto.randomUUID().replaceAll('-', '');
  const res = await fetch('/api/workspace', {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
    body:JSON.stringify({type:'create',title:'Phone intake'})});
  if (!res.ok) throw Error('Could not open a workspace for the call.');
  workspace = key;
  localStorage.setItem('folio.workspace', key);
  ui['workspace-link'].href = '/workspace/#view=intake&w=' + key;
}
const pendingIntakes = new Map();
async function fileIntake(metadata, facts, followUp) {
  try {
    for (const op of [{type:'incoming-call',call:metadata},{type:'file-call',call:metadata,facts,followUp}]) {
      const res = await fetch('/api/workspace', {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+workspace},body:JSON.stringify(op)});
      if (!res.ok) throw Error('Could not file the call.');
      if (embedded && op.type === 'file-call') {
        const updated = await res.json();
        const folder = updated.cases.find(f=>f.calls.some(c=>c.id===metadata.id));
        if (folder) notifyParent('filed',{workspace:updated,caseId:folder.id,callId:metadata.id});
      }
    }
    pendingIntakes.delete(metadata.id);
    if (!currentCall) ui['phone-status'].textContent='Call filed. Open the workspace to see the job.';
  } catch {
    pendingIntakes.set(metadata.id, [metadata, facts, followUp]);
    ui.message.textContent='The intake is waiting to be saved. Retry before closing the desk.';
  }
  retrySave.hidden = !pendingSaves.size && !pendingIntakes.size;
}
const retrySave = document.getElementById('retry-call-save');
const pendingSaves = new Map();
async function saveReceivedCall(metadata) {
  try {
    const result = await fetch('/api/workspace', {method:'POST',
      headers:{Authorization:'Bearer '+workspace,'Content-Type':'application/json'},
      body:JSON.stringify({type:'incoming-call',call:metadata})});
    if (!result.ok) throw Error('Could not save the incoming call.');
    pendingSaves.delete(metadata.id);
  } catch {
    pendingSaves.set(metadata.id,metadata);
    ui.message.textContent='Caller details are waiting to be saved. Retry before closing the desk.';
  }
  if (retrySave) retrySave.hidden = !pendingSaves.size && !pendingIntakes.size;
}
if (retrySave) retrySave.onclick = () => Promise.all([...pendingSaves.values()].map(saveReceivedCall).concat([...pendingIntakes.values()].map(args=>fileIntake(...args))));

let employeeCode = '';
let inputProcessor;
export function setInputProcessor(processor) {
  inputProcessor = processor;
}
let streamTimer;
let phase = 'idle';
let identity;

function controls(next, label) {
  phase = next;
  ui['call-status'].textContent = label;
  ui.accept.disabled = ui.reject.disabled = next !== 'ringing';
  if (ui['accept-ai']) ui['accept-ai'].disabled = next !== 'ringing' || !!inputProcessor;
  ui.end.disabled = next !== 'active' && next !== 'connecting';
  ui.offline.disabled = next !== 'idle';
}

async function getToken() {
  const response = await fetch('/api/voice/token', {
    method: 'POST', headers: employeeCode ? { Authorization: 'Bearer ' + employeeCode } : {},
    cache: 'no-store', signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(await response.text() || 'Could not authorize the employee.');
  return response.json();
}

function refreshAudio(call) {
  if (call !== currentCall || phase !== 'active') return;
  const local = call.getLocalStream() || null;
  const remote = call.getRemoteStream() || null;
  publishStreams(local, remote);
  if (remote?.getAudioTracks().some(track => track.readyState === 'live')) phoneSession?.attach(remote);
  for (const [side, stream] of Object.entries({ local, remote })) {
    const live = stream?.getAudioTracks().some(track => track.readyState === 'live');
    ui[side].textContent = side === 'local' && phoneSession ? 'AI voice' : live ? 'Live' : 'Waiting for audio';
  }
}

function finish(call, message) {
  if (call !== currentCall) return;
  clearInterval(streamTimer);
  if (humanEnd) {
    humanEnd.abort();
    humanEnd = null;
  }
  if (phoneSession) {
    const session = phoneSession;
    phoneInput.session = phoneSession = null;
    session.close();
    notifyParent('ended',{callId:callMetadata?.id});
    ui['retry-ai'].hidden = true;
    ui['phone-status'].textContent = 'Call ended.';
    if (callMetadata && (Object.keys(session.facts).length || session.deferred.length))
      void fileIntake(callMetadata,{...session.facts},[...session.deferred]);
  }
  callMetadata = null;
  currentCall = null;
  publishStreams();
  ui.local.textContent = ui.remote.textContent = 'Idle';
  controls('idle', message);
}

function incoming(call) {
  if (currentCall) { call.ignore(); return; }
  currentCall = call;
  controls('ringing', 'Incoming call from ' + (maskedPhone(call.parameters.From) || 'unknown caller'));
  ui.message.textContent = '';
  call.on('accept', () => {
    if (currentCall !== call) return;
    if (/^[a-f0-9]{32}$/.test(workspace) && call.parameters.CallSid) {
      callMetadata = {source:'twilio', id:call.parameters.CallSid,
        phone:call.parameters.From || null, at:new Date().toISOString()};
      void saveReceivedCall(callMetadata);
    }
    if (phoneSession) notifyParent('connected',{phone:maskedPhone(call.parameters.From),callId:call.parameters.CallSid});
    if (!phoneSession && embedded && callMetadata) {
      humanEnd = new AbortController();
      const metadata = callMetadata;
      // Both frames share an origin. MediaStream objects stay in the local browser.
      window.frameElement.dispatchEvent(new CustomEvent('folio-human-call', {detail:{
        metadata:{...metadata,phone:maskedPhone(metadata.phone)}, ended:humanEnd.signal,
        subscribe(onStreams) {
          const change = event => onStreams(event.detail);
          voiceAudio.addEventListener('change',change);
          onStreams(getVoiceStreams());
          return () => voiceAudio.removeEventListener('change',change);
        },
        save: facts => fileIntake(metadata, facts, []),
      }}));
    }
    controls('active', 'Connected to ' + (maskedPhone(call.parameters.From) || 'caller'));
    clearInterval(streamTimer);
    refreshAudio(call);
    streamTimer = setInterval(() => refreshAudio(call), 500);
  });
  call.on('audio', () => refreshAudio(call));
  call.on('disconnect', () => finish(call, 'Call ended'));
  call.on('cancel', () => finish(call, 'Caller disconnected or another employee answered'));
  call.on('reject', () => finish(call, 'Call declined'));
  call.on('error', error => {
    if (call !== currentCall) return;
    ui.message.textContent = error.message;
    call.disconnect();
    finish(call, 'Call failed');
  });
}

function goOffline() {
  const oldDevice = device;
  device = undefined;
  employeeCode = '';
  if (currentCall) finish(currentCall, 'Call ended');
  oldDevice?.destroy();
  ui.login.hidden = false;
  ui.login.querySelector('button').disabled = false;
  ui.offline.hidden = true;
  ui.registration.textContent = 'Offline';
}

ui.login.onsubmit = async event => {
  event.preventDefault();
  const submit = ui.login.querySelector('button');
  if (submit.disabled) return;
  submit.disabled = true;
  employeeCode = ui.code?.value || '';
  if (ui.code) ui.code.value = '';
  ui.message.textContent = '';
  try {
    const grant = await getToken();
    identity = grant.identity;
    const active = new Twilio.Device(grant.token, { tokenRefreshMs: 60000 });
    device = active;
    if (active.audio) await active.audio.addProcessor(inputProcessor || phoneInput, false);
    active.on('incoming', call => { if (device === active) incoming(call); });
    active.on('registered', () => {
      if (device !== active) return;
      ui.registration.textContent = 'Available as ' + identity;
      ui.login.hidden = true;
      ui.offline.hidden = false;
    });
    active.on('unregistered', () => {
      if (device === active) ui.registration.textContent = 'Disconnected. Go offline and reconnect if this persists.';
    });
    active.on('error', error => { if (device === active) ui.message.textContent = error.message; });
    active.on('tokenWillExpire', async () => {
      try {
        const grant = await getToken();
        if (active === device) active.updateToken(grant.token);
      } catch (err) { if (active === device) ui.message.textContent = 'Token refresh failed. ' + err.message; }
    });
    ui.registration.textContent = 'Connecting…';
    await active.register();
  } catch (err) {
    goOffline();
    ui.message.textContent = err.message;
  }
};
ui.accept.onclick = () => {
  if (!currentCall || phase !== 'ringing') return;
  controls('connecting', 'Connecting microphone and caller…');
  try { currentCall.accept(); }
  catch (err) {
    ui.message.textContent = err.message;
    currentCall?.reject();
  }
};
ui['accept-ai'].onclick = async () => {
  if (!currentCall || phase !== 'ringing' || inputProcessor) return;
  const call = currentCall;
  controls('connecting','Preparing the AI voice…');
  let session;
  try {
    session = new PhoneReceptionist({
      callerId:!!maskedPhone(call.parameters.From),
      report: text => { ui['phone-status'].textContent = text; },
      render(packet,facts) {
        facts = Object.fromEntries(Object.entries(facts).map(([id,value]) =>
          [id,id === 'callbackNumber' ? maskedPhone(value) || 'Number withheld' : maskPhoneText(value)]));
        notifyParent('turn',{facts,deferred:packet.deferred,next:packet.next,changes:packet.changes,heard:maskPhoneText(packet.heard),reply:packet.reply});
        if (embedded) return;
        for (const [who,line] of [['Caller',maskPhoneText(packet.heard)],['AI',packet.reply]]) {
          if (!line) continue;
          const p = document.createElement('p');
          p.textContent = who + ': ' + line;
          ui['phone-dialogue'].appendChild(p);
        }
        const rows = [];
        for (const [id,value] of [...Object.entries(facts), ...packet.deferred.map(key=>[key,'Follow up'])]) {
          const dt = document.createElement('dt'), dd = document.createElement('dd');
          dt.textContent = id; dd.textContent = value; rows.push(dt,dd);
        }
        ui['phone-facts'].replaceChildren(...rows);
      },
      complete: () => call.disconnect(),
      failed(message,resume) {
        ui['phone-status'].textContent = message;
        ui['retry-ai'].hidden = false;
        ui['retry-ai'].onclick = () => { ui['retry-ai'].hidden = true; void resume(); };
      },
    });
    await Promise.all([session.prepare(),prepareWorkspace()]);
    if (currentCall !== call || phase !== 'connecting') { session.close(); return; }
    phoneInput.session = phoneSession = session;
    ui['phone-intake'].hidden = false;
    ui['phone-dialogue'].replaceChildren();
    ui['phone-facts'].replaceChildren();
    call.accept();
  } catch (error) {
    session?.close();
    if (currentCall === call) {
      phoneSession = phoneInput.session = null;
      controls('ringing','Incoming call');
      ui.message.textContent = error.message;
    }
  }
};
ui.reject.onclick = () => { if (phase === 'ringing') currentCall?.reject(); };
ui.end.onclick = () => { currentCall?.disconnect(); };
ui.offline.onclick = goOffline;
window.addEventListener('pagehide', goOffline);
