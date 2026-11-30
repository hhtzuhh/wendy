import {PhoneReceptionist, ReceptionistInput, CallPlayback, prepareAudioModel, audioModelStatus} from './phone-receptionist.mjs';
import { publishStreams, getVoiceStreams, voiceAudio } from './streams.mjs';

import {maskedPhone, maskPhoneText} from './caller-display.mjs';

const ui = Object.fromEntries(['login', 'code', 'registration', 'offline', 'call-status',
  'audio-source','source-status','two-way','business','customer','returns','return-list','return-call','microphone','accept', 'accept-ai','phone-intake','phone-status','phone-dialogue','phone-facts','retry-ai','workspace-link','reject', 'end', 'local', 'remote', 'message'].map(id => [id, document.getElementById(id)]));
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
const prepareModel = document.getElementById('prepare-model');
const modelStatus = document.getElementById('model-status');
const modelProgress = document.getElementById('model-progress');
audioModelStatus().then(status => {
  prepareModel.hidden = status === 'available' || status === 'unavailable';
  modelStatus.textContent = {
    available: 'Gemini Nano is ready for calls.',
    downloadable: 'Prepare Gemini Nano before your first call.',
    downloading: 'Chrome is preparing Gemini Nano. Select Prepare Gemini Nano to see progress.',
    unavailable: 'Audio-capable Gemini Nano is unavailable in this browser.',
  }[status];
}).catch(error => { modelStatus.textContent = error.message; });
prepareModel.onclick = async () => {
  prepareModel.disabled = true;
  modelProgress.removeAttribute('value');
  modelProgress.hidden = false;
  modelStatus.textContent = 'Waiting for Chrome to report progress…';
  try {
    await prepareAudioModel(undefined, percent => {
      modelProgress.value = percent;
      modelStatus.textContent = percent === 100
        ? 'Starting Gemini Nano…'
        : 'Preparing Gemini Nano · ' + percent + '%';
    });
    prepareModel.hidden = true;
    modelStatus.textContent = 'Gemini Nano is ready for calls.';
  } catch (error) {
    modelStatus.textContent = error.message;
  } finally {
    modelProgress.hidden = true;
    prepareModel.disabled = false;
  }
};
const phoneInput = new ReceptionistInput();
const playback = new CallPlayback();
const modes = ['two-way','business','customer'];
let audioMode = 'two-way';
function syncAudioMode() {
  phoneInput.solo = audioMode !== 'two-way' && !phoneSession && !inputProcessor;
  playback.setMuted(phoneInput.solo);
  ui['audio-source'].disabled = !!phoneSession || !!inputProcessor;
  ui.microphone.disabled = !!phoneSession || phoneInput.solo;
  for (const mode of modes) ui[mode].ariaPressed = String(mode === audioMode);
  ui['source-status'].textContent = phoneInput.solo
    ? 'Solo test · Call playback is off. Speak into the selected microphone.'
    : 'Both people can speak and hear each other.';
}
for (const mode of modes) ui[mode].onclick = () => {
  if (phoneSession || inputProcessor) return;
  audioMode = mode;
  syncAudioMode();
  if (currentCall && phase !== 'ringing') {
    currentCall.mute(phoneInput.solo || phoneInput.microphoneMuted);
    refreshAudio(currentCall);
  }
};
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
async function fileIntake(metadata, facts, followUp, transcript = '', incomplete = false) {
  try {
    for (const op of [{type:'incoming-call',call:metadata},{type:'file-call',call:metadata,facts,followUp,transcript,incomplete}]) {
      const res = await fetch('/api/workspace', {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+workspace},body:JSON.stringify(op)});
      if (!res.ok) throw Error('Could not file the call.');
      if (op.type === 'file-call') {
        const updated = await res.json();
        rememberWorkspaceCalls(updated);
        const folder = updated.cases.find(f=>f.calls.some(c=>c.id===metadata.id));
        if (folder) notifyParent('filed',{workspace:updated,caseId:folder.id,callId:metadata.id});
      }
    }
    pendingIntakes.delete(metadata.id);
    if (!currentCall) ui['phone-status'].textContent='Call filed. Open the workspace to see the job.';
  } catch {
    pendingIntakes.set(metadata.id, [metadata, facts, followUp, transcript, incomplete]);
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

const returnCalls = new Map();
let registered = false;
let dialing;

function rememberCalls(calls) {
  for (const item of calls) {
    if (item.hiddenFromHistory) {
      returnCalls.delete(item.id);
      continue;
    }
    if (item.source === 'twilio' && !item.returnOf && maskedPhone(item.phone)) {
      returnCalls.set(item.id, {id:item.id,phone:maskedPhone(item.phone),at:item.at,caseLabel:item.caseLabel || returnCalls.get(item.id)?.caseLabel});
    }
  }
  const selected = ui['return-list'].value;
  const ordered = [...returnCalls.values()].sort((a,b)=>b.at.localeCompare(a.at));
  ui['return-list'].replaceChildren(...ordered.map(item => new Option(
    [item.caseLabel || 'Unfiled call', item.phone, new Date(item.at).toLocaleString('en-US')].join(' · '), item.id)));
  if (returnCalls.has(selected)) ui['return-list'].value = selected;
  ui.returns.hidden = !ordered.length;
  ui['return-call'].disabled = !ordered.length || !registered || phase !== 'idle';
}

function rememberWorkspaceCalls(data) {
  const filed = (data.cases || []).flatMap(folder => folder.calls.map(call => ({
    ...call, caseLabel:[folder.name, folder.area].filter(Boolean).join(' · '),
    hiddenFromHistory:folder.hiddenFromCaseList || call.hiddenFromHistory,
  })));
  rememberCalls([...(data.inbox || []), ...filed]);
}

async function loadReturnCalls() {
  if (!workspace) return;
  try {
    const res = await fetch('/api/workspace', {headers:{Authorization:'Bearer '+workspace}});
    if (!res.ok) return;
    const data = await res.json();
    rememberWorkspaceCalls(data);
  } catch { /* The current call remains available if history cannot be loaded. */ }
}

function controls(next, label) {
  phase = next;
  syncAudioMode();
  ui['return-call'].disabled = !registered || next !== 'idle' || !returnCalls.size;
  ui['call-status'].textContent = label;
  ui.accept.disabled = ui.reject.disabled = next !== 'ringing';
  if (ui['accept-ai']) ui['accept-ai'].disabled = next !== 'ringing' || !!inputProcessor;
  ui.end.disabled = next !== 'active' && next !== 'connecting';
  ui.offline.disabled = next !== 'idle';
}

async function getToken() {
  const response = await fetch('/api/voice/token', {
    method: 'POST', headers: employeeCode ? { Authorization: 'Bearer ' + employeeCode } : { 'X-Wendy-Desk': 'local' },
    cache: 'no-store', signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(await response.text() || 'Could not authorize the employee.');
  return response.json();
}

function refreshAudio(call) {
  if (call !== currentCall || phase !== 'active') return;
  const muted = phoneInput.solo ? audioMode === 'customer' : phoneInput.microphoneMuted && !phoneSession;
  const local = muted ? null : phoneInput.solo ? phoneInput.microphone : call.getLocalStream() || null;
  const remote = phoneInput.solo && audioMode === 'business' ? null : call.getRemoteStream() || null;
  publishStreams(local, remote);
  if (remote?.getAudioTracks().some(track => track.readyState === 'live')) phoneSession?.attach(remote);
  for (const [side, stream] of Object.entries({ local, remote })) {
    const live = stream?.getAudioTracks().some(track => track.readyState === 'live');
    ui[side].textContent = live ? 'Live' : 'Waiting for audio';
    if (side === 'local' && muted) ui.local.textContent = 'Muted';
    if (side === 'remote' && phoneInput.solo && audioMode === 'business') ui.remote.textContent = 'Muted';
    if (side === 'local' && phoneSession) ui.local.textContent = 'AI voice';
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
    if (callMetadata) {
      const followUp = new Set(session.deferred);
      if (session.packet?.next === 'area' || session.packet?.pendingArea) followUp.add('area');
      if (session.packet?.next === 'followupPreference') followUp.add('followupPreference');
      void fileIntake(callMetadata,{...session.facts},[...followUp],session.transcript.join('\n'));
    }
  }
  callMetadata = null;
  currentCall = null;
  publishStreams();
  ui.local.textContent = phoneInput.microphoneMuted ? 'Muted' : 'Idle';
  ui.remote.textContent = 'Idle';
  controls('idle', message);
}

function bindCall(call, original) {
  const number = original?.phone || call.parameters.From;
  if (!original && (currentCall || dialing)) { call.ignore(); return; }
  currentCall = call;
  if (original && (phoneInput.microphoneMuted || phoneInput.solo)) call.mute(true);
  if (!original) controls('ringing', 'Incoming call from ' + (maskedPhone(number) || 'unknown caller'));
  ui.message.textContent = '';
  const connected = () => {
    if (currentCall !== call || phase === 'active') return;
    if (!phoneSession && (phoneInput.microphoneMuted || phoneInput.solo)) call.mute(true);
    if (/^[a-f0-9]{32}$/.test(workspace) && call.parameters.CallSid) {
      callMetadata = {source:'twilio', id:call.parameters.CallSid,
        phone:number || null, at:new Date().toISOString(), ...(original && {returnOf:original.id})};
      if (!original) rememberCalls([callMetadata]);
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
        checkpoint: async transcript => {
          const response = await fetch('/api/workspace', {method:'POST',
            headers:{Authorization:'Bearer '+workspace,'Content-Type':'application/json'},
            body:JSON.stringify({type:'call-progress',call:metadata,transcript})});
          if (!response.ok) throw Error('The transcript draft could not be saved.');
        },
        save: (facts, transcript, incomplete) => fileIntake(metadata, facts, [], transcript, incomplete),
      }}));
    }
    controls('active', 'Connected to ' + (maskedPhone(number) || 'caller'));
    clearInterval(streamTimer);
    refreshAudio(call);
    streamTimer = setInterval(() => refreshAudio(call), 500);
  };
  call.on('accept',connected);
  if (original && call.status() === 'open') connected();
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
  dialing = null;
  registered = false;
  ui['return-call'].disabled = true;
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
    if (active.audio) {
      await active.audio.addProcessor(inputProcessor || phoneInput, false);
      if (!inputProcessor) await active.audio.addProcessor(playback, true);
    }
    active.on('incoming', call => { if (device === active) bindCall(call); });
    active.on('registered', () => {
      if (device !== active) return;
      registered = true;
      void loadReturnCalls();
      ui.registration.textContent = 'Available as ' + identity;
      ui.login.hidden = true;
      ui.offline.hidden = false;
    });
    active.on('unregistered', () => {
      if (device !== active) return;
      registered = false;
      ui['return-call'].disabled = true;
      ui.registration.textContent = 'Disconnected. Go offline and reconnect if this persists.';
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
ui.microphone.onclick = () => {
  if (phoneSession || phoneInput.solo) return;
  phoneInput.microphoneMuted = !phoneInput.microphoneMuted;
  const muted = phoneInput.microphoneMuted;
  ui.microphone.textContent = muted ? 'Unmute computer mic' : 'Mute computer mic';
  ui.local.textContent = muted ? 'Muted' : 'Idle';
  if (currentCall && phase !== 'ringing') {
    currentCall.mute(muted);
    refreshAudio(currentCall);
  }
};
ui.accept.onclick = () => {
  if (!currentCall || phase !== 'ringing') return;
  controls('connecting', 'Connecting microphone and caller…');
  try {
    if (phoneInput.microphoneMuted || phoneInput.solo) currentCall.mute(true);
    currentCall.accept();
  }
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
    syncAudioMode();
    call.mute(false);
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
ui['return-call'].onclick = async () => {
  const original = returnCalls.get(ui['return-list'].value);
  if (!original || !registered || phase !== 'idle' || currentCall || dialing) return;
  const attempt = {};
  dialing = attempt;
  controls('connecting','Calling ' + original.phone + '…');
  ui.message.textContent = '';
  try {
    const call = await device.connect({params:{ReturnCall:original.id}});
    if (dialing !== attempt) { call.disconnect(); return; }
    if (call.status() === 'closed') throw Error('Call ended before connecting.');
    bindCall(call,original);
  } catch {
    if (dialing === attempt) controls('idle','Could not connect the callback.');
  } finally {
    if (dialing === attempt) dialing = null;
  }
};
ui.end.onclick = () => {
  if (currentCall) currentCall.disconnect();
  else if (dialing) { dialing = null; device?.disconnectAll(); controls('idle','Call cancelled'); }
};
ui.offline.onclick = goOffline;
window.addEventListener('pagehide', goOffline);

void loadReturnCalls();
