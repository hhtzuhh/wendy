import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Folder, Phone, ClipboardList } from 'lucide-react';
import { defaultTemplate, recordRows, templateRows } from './case-fields.mjs';
import {ToolFrame} from './ToolFrame.jsx';
import {caseWidgetContext} from './case-widget.mjs';
import {TemplateEditor} from './TemplateEditor.jsx';
import {useWorkspaceCalendar} from './WorkspaceCalendar.jsx';
import {ConstructionTracking} from './PhoneSurvey.jsx';
import {VisitDetails} from './VisitActions.jsx';
import {TechnicianCallback} from './TechnicianCallback.jsx';
import { AIIntake } from './AIIntake.jsx';
import { paths, caption } from './call-samples.mjs';
import { liveIntake } from './live-intake.mjs';
import { extractCase, caseModel, transcribeSegment } from './call-inference.mjs';
import { request } from './store.mjs';
import './cases.css';

const demoNumber = '+12125550142';
const audioUrl = (id) => '/workspace/audio/' + id + '.mp3';
const newCall = (phone) => ({
  id: 'sim-' + crypto.randomUUID(),
  source: 'simulation',
  at: new Date().toISOString(),
  phone,
});
const errorText = (err) => err?.message || 'Could not process this call.';

function LegacyWidgetResult({widget, folder, template, record}) {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const context = React.useMemo(() => caseWidgetContext(folder, template), [folder, template]);
  return <>
    <span hidden><ToolFrame tool={widget} context={context} initialState={record.state}
      onPreview={setSummary} onStatus={setError}/></span>
    {error || summary === '' ? JSON.stringify(record.state, null, 2) : summary ?? 'Loading saved result…'}
  </>;
}

function CaseSection({title, children}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return <>
    <button type="button" className="case-section-toggle" aria-expanded={open}
      aria-controls={panelId} onClick={() => setOpen(value => !value)}>
      {title}
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    <div id={panelId} hidden={!open}>{open && children}</div>
  </>;
}

const pricingFields = new Set(['material', 'priceUnit', 'unitPrice']);
const showInWorkOrderDetails = ([id]) => !pricingFields.has(id);

function CaseFolder({ workspaceKey, folder, inbox, working, save, onDelete, onDeleteResult, template, widgets }) {
  const visibleCalls = folder.calls.filter(call => !call.hiddenFromHistory);
  const [editing, setEditing] = useState(null);
  const [value, setValue] = useState('');
  const lastCallerId = folder.calls.filter(call => call.source === 'twilio' && call.phone).at(-1)?.phone;
  const facts = {callbackNumber:lastCallerId, ...folder.facts};
  const rows = templateRows(template).filter(showInWorkOrderDetails);
  const fields = recordRows(template);
  const detailFields = fields.filter(showInWorkOrderDetails);
  const savedWidgets = widgets.filter(widget => folder.widgetResults?.[widget.id]?.state);
  const visible = new Set(rows.map(([id]) => id));
  const previous = detailFields.filter(([id]) => !visible.has(id) && facts[id]);
  const followUp = detailFields.filter(([id]) => !facts[id] && folder.calls.some(c => c.followUp?.includes(id)));
  function renderField([key, label]) {
    return (
      <div key={key}>
        <dt>
          <button
            className="field-edit"
            title={'Update ' + label}
            disabled={working}
            onClick={() => {
              setEditing(key);
              setValue(facts[key] || '');
            }}
          >
            {label} <span aria-hidden="true">✎</span>
          </button>
        </dt>
        <dd className={facts[key] ? 'known' : 'pending'}>
          {facts[key] || 'To confirm'}
          {editing === key && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save(key, value, () => setEditing(null));
              }}
            >
              <input
                autoFocus
                type={template.fields.find(f => f.id === key)?.type === 'number' ? 'number' : 'text'}
                step="any"
                aria-label={'Confirmed ' + label}
                value={value}
                maxLength={450}
                onChange={(e) => setValue(e.target.value)}
              />
              <button
                className="text-btn"
                disabled={working || !value.trim()}
              >
                Save detail
              </button>{' '}
              <button
                type="button"
                className="text-btn"
                onClick={() => setEditing(null)}
              >
                Cancel
              </button>
            </form>
          )}
        </dd>
      </div>
    );
  }
  return (
    <section className="folder-sheet">
      <header>
        <Folder size={21} />
        <div>
          <h2>
            {folder.name} · {folder.area}
          </h2>
          <small>
            Case {folder.id} · {visibleCalls.length} filed call
            {visibleCalls.length === 1 ? '' : 's'}
          </small>
        </div>
        <button className="share" disabled={working} onClick={onDelete}>
          Delete case
        </button>
      </header>
      <CaseSection title="Work order details">
        <dl className="work-order-fields">
          {rows.map(renderField)}
        </dl>
        {!!savedWidgets.length && <section>
          <h3>Saved widget results</h3>
          <dl className="work-order-fields widget-results">{savedWidgets.map(widget => {
            const record = folder.widgetResults[widget.id];
            return <div key={widget.id}><dt>{widget.title}</dt><dd><span>{record.summary ||
              <LegacyWidgetResult key={folder.id + ':' + record.revision} widget={widget}
                folder={folder} template={template} record={record}/>}</span>
              <button type="button" className="text-btn delete-result" disabled={working}
                aria-label={'Delete saved result for ' + widget.title}
                onClick={() => onDeleteResult(widget.id, record.revision)}>Delete</button>
            </dd></div>;
          })}</dl>
        </section>}
        {!!previous.length && <details><summary>Additional recorded details ({previous.length})</summary>
          <dl className="work-order-fields">{previous.map(renderField)}</dl>
        </details>}
        {!!followUp.length && (
          <div className="next-question"><b>Follow up</b>{followUp.map(([, label]) => label).join(', ')}</div>
        )}
      </CaseSection>
      <CaseSection title="Site visit and map">
        <VisitDetails folder={folder}/>
      </CaseSection>
      <CaseSection title="Construction tracking">
        {folder.recordedSurvey && <figure>
          <img style={{width:'100%',maxWidth:700}} loading="lazy" src="/workspace/iphone-site-survey.jpg"
            alt="The iPhone tool, the four marked sink corners, and the measurements saved to the case"/>
          <figcaption>Recorded iPhone survey · 0.13 m² · Original and marked photos</figcaption>
        </figure>}
        {(!folder.recordedSurvey || folder.surveys?.length > 0) && <ConstructionTracking folder={folder} workspaceKey={workspaceKey}/>}
      </CaseSection>
      <h3>Call history</h3>
      <ul className="history">
        {visibleCalls.concat(inbox.filter(c => c.transcript && folder.calls.some(original => original.id === c.returnOf))
          .map(c=>({...c,incomplete:true,draft:true})))
          .sort((a,b) => b.at.localeCompare(a.at))
          .map((call) => (
            <li key={call.id}>
              <Phone size={14} />
              <div>
                {call.phone || 'Caller ID unavailable'} ·{' '}
                {call.source === 'simulation'
                  ? 'Simulated call'
                  : call.returnOf ? 'Callback' : 'Incoming call'}{' '}
                · {new Date(call.at).toLocaleString('en-US')}
                {call.transcript ? <details>
                  <summary>{call.draft ? 'Transcript draft' : call.incomplete ? 'Partial transcript' : 'Conversation transcript'}</summary>
                  <p className="history-transcript">{call.transcript}</p>
                </details> : <p>{call.transcript === '' ? 'No speech was transcribed.' : 'Transcript unavailable for this call.'}</p>}
                {!call.draft && <details>
                  <summary>Fields from this call</summary>
                  {Object.entries(call.facts || {}).map(([key, value]) => (
                    <p key={key}>
                      {
                        fields.find(([id]) => id === key)?.[1] || key
                      }{' '}
                      · {value}
                    </p>
                  ))}
                  <small>{call.id}</small>
                </details>}
              </div>
            </li>
          ))}
      </ul>
    </section>
  );
}

export function CaseDesk({ data, workspaceKey, onSaved, section, active, setActive, openCase, folders = data.cases || [] }) {
  const {scheduleFiledCall} = useWorkspaceCalendar();
  const template = data.workOrderTemplate || defaultTemplate;
  const fields = templateRows(template);
  const [mode, setMode] = useState(() => folders.some(f => !f.hiddenFromCaseList) ? 'callback' : 'human');
  const [scenario, setScenario] = useState('busy'),
    [source, setSource] = useState('audio');
  const [phone, setPhone] = useState(demoNumber),
    [audioFile, setAudioFile] = useState(null),
    [recording, setRecording] = useState(false);
  const [clipIndex, setClipIndex] = useState(0),
    [transcript, setTranscript] = useState(''),
    [facts, setFacts] = useState(null);
  const [call, setCall] = useState(null),
    [destination, setDestination] = useState('');
  const [status, setStatus] = useState(''),
    [error, setError] = useState(''),
    [working, setWorking] = useState(false);
  const controller = useRef(null),
    player = useRef(null),
    autoplay = useRef(false),
    finishMic = useRef(null),
    alive = useRef(true);
  const inbox = (data.inbox || []).filter(call => !call.hiddenFromHistory);
  const real = call?.source === 'twilio';
  const path = paths[scenario] || [];
  const [recordUrl, setRecordUrl] = useState('');
  const [editedTranscript, setEditedTranscript] = useState(false);
  const transcriptBox = useRef(null);
  useEffect(() => {
    const box = transcriptBox.current;
    if (box && working) box.scrollTop = box.scrollHeight;
  }, [transcript, working]);
  useEffect(() => {
    if (!audioFile) {
      setRecordUrl('');
      return;
    }
    const url = URL.createObjectURL(audioFile);
    setRecordUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audioFile]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);
  function reset() {
    controller.current?.abort();
    controller.current = null;
    finishMic.current = null;
    setRecording(false);
    autoplay.current = false;
    player.current?.pause();
    setTranscript('');
    setEditedTranscript(false);
    setFacts(null);
    setStatus('');
    setError('');
    setCall(null);
    setDestination('');
    setClipIndex(0);
    setWorking(false);
  }
  async function run(fn) {
    if (controller.current) return;
    const control = new AbortController();
    controller.current = control;
    setWorking(true);
    setError('');
    try {
      await fn(control.signal);
    } catch (e) {
      if (!control.signal.aborted) {
        setError(errorText(e));
        setStatus('');
      }
    } finally {
      if (controller.current === control) {
        controller.current = null;
        if (alive.current) setWorking(false);
      }
    }
  }
  const currentFolder = folders.find((f) => f.id === active) || folders.at(-1);
  function deleteResult(widgetId, revision) {
    run(async signal => {
      const updated = await request(workspaceKey, {
        type: 'delete-widget-result', caseId: currentFolder.id, widgetId, revision,
      });
      signal.throwIfAborted();
      onSaved(updated);
    });
  }
  function deleteCase() {
    const { id, name, area } = currentFolder;
    if (!window.confirm(`Delete the case for ${name} · ${area} and its filed call history? This cannot be undone.`)) return;
    run(async (signal) => {
      const updated = await request(workspaceKey, { type: 'delete-case', id });
      signal.throwIfAborted();
      onSaved(updated);
      if (destination === id) setDestination('');
      setActive('');
      setStatus('Case deleted.');
    });
  }
  function analyze() {
    run(async (signal) => {
      if (!real && phone && !/^\+[1-9]\d{6,14}$/.test(phone))
        throw Error('Enter an international number with +, or leave it blank.');
      let text = transcript.trim();
      if (!real && source === 'audio' && !editedTranscript) {
        player.current?.pause();
        autoplay.current = false;
        setFacts({});
        setTranscript('');
        setCall(null);
        setStatus('Opening the audio input…');
        const files = scenario === 'custom' ? (audioFile ? [audioFile] : []) : path.map(audioUrl);
        const asMic = !files.length;
        let model;
        try {
          await liveIntake(files, signal, {
            ready: (finish) => {
              if (asMic) {
                finishMic.current = finish;
                setRecording(true);
              }
              setStatus(asMic ? 'Listening to the microphone…' : 'Playing the call and listening for pauses…');
            },
            transcribe: (blob) => transcribeSegment(blob, signal),
            extract: async (history) => {
              model ??= await caseModel(fields);
              return extractCase(history, model, fields);
            },
            heard: setTranscript,
            draft: setFacts,
            progress: ({received, processed, ended}) => {
              const state = ended ? 'Finishing' : asMic ? 'Listening' : 'Playing';
              setStatus(state + ' · ' + processed + ' of ' + received + ' speech segments processed.');
            },
          });
        } finally {
          if (!signal.aborted) {
            finishMic.current = null;
            setRecording(false);
          }
        }
        signal.throwIfAborted();
        setCall(newCall(phone));
        setStatus('Call complete. Review the draft and file the call.');
        return;
      }
      if (!text && !real && source === 'captions') {
        text = caption(path);
        setTranscript(text);
      }
      if (!text) throw Error('Enter the words heard on this call.');
      setStatus('Extracting case fields on this device…');
      const result = await extractCase(text, undefined, fields);
      signal.throwIfAborted();
      setFacts(result);
      setCall(call || newCall(phone));
      setStatus(
        'Local extraction complete. Check the name, location and fields before filing.',
      );
    });
  }
  function handleEnded() {
    if (clipIndex + 1 < path.length) {
      autoplay.current = true;
      setClipIndex((i) => i + 1);
    } else {
      autoplay.current = false;
      setClipIndex(0);
    }
  }
  function confirmItem(field, value, after) {
    run(async (signal) => {
      const updated = await request(workspaceKey, {
        type: 'confirm-case-item',
        id: currentFolder.id,
        field,
        value,
      });
      signal.throwIfAborted();
      onSaved(updated);
      after?.();
      setStatus('Case updated.');
    });
  }
  function file() {
    run(async (signal) => {
      const updated = await request(workspaceKey, {
        type: 'file-call',
        call: real ? call : { ...call, phone },
        facts,
        transcript,
        destination,
      });
      signal.throwIfAborted();
      onSaved(updated);
      const folder = updated.cases.find((f) =>
        f.calls.some((entry) => entry.id === call.id),
      );
      setActive(folder.id);
      scheduleFiledCall(folder, call.id);
      setCall(null);
      setFacts(null);
      setTranscript('');
      setEditedTranscript(false);
      setDestination('');
      setStatus('Filed in ' + folder.name + ' · ' + folder.area);
    });
  }
  return (
    <div className="case-desk">
      {section === 'simulation' ? <>

      {!!inbox.length && (
        <section className="intake-card">
          <h2>Received calls</h2>
          {inbox.map((item) => (
            <button
              className="tool-row"
              key={item.id}
              disabled={working || recording}
              onClick={() => {
                reset();
                setMode('human');
                setCall(item);
                setTranscript(item.transcript || '');
                setStatus('Add the call transcript to extract case fields.');
              }}
            >
              <Phone size={15} />
              {item.phone || 'Unknown caller'} ·{' '}
              {new Date(item.at).toLocaleString('en-US')}
            </button>
          ))}
        </section>
      )}
      {!real && !document.body.hasAttribute('data-hosted-demo') && <label>Conversation
        <select value={mode} disabled={working || recording} onChange={e => { reset(); setMode(e.target.value); }}>
          <option value="callback">Technician callback</option>
          <option value="human">Human answers</option>
          <option value="ai">AI answers</option>
        </select>
      </label>}
      {mode === 'callback' && !real ? <>
        <TechnicianCallback folders={folders.filter(f => !f.hiddenFromCaseList)} active={active}
          workspaceKey={workspaceKey} working={working} run={run} cancel={reset} openCase={openCase}
          onFiled={(updated, folderId) => {onSaved(updated); setActive(folderId);}}/>
        {error && <p role="alert" className="alert">{error}</p>}
      </> : mode === 'ai' && !real ? <>
        <AIIntake folders={folders} workspaceKey={workspaceKey} phone={phone}
          newCall={newCall} working={working} run={run} cancel={reset}
          onFiled={(updated, id, callId) => {
            onSaved(updated); setActive(id);
            scheduleFiledCall(updated.cases.find(f => f.id === id), callId);
          }} />
        {error && <p role="alert" className="alert">{error}</p>}
      </> : <>
      <section className="intake-card">
        <h2>{real ? 'Received call' : 'Simulate a call'}</h2>
        <fieldset disabled={working || recording}>
          <div className="inputs">
            {!real && (
              <label>
                Call sample
                <select
                  value={scenario}
                  onChange={(e) => {
                    reset();
                    setScenario(e.target.value);
                    setAudioFile(null);
                    setSource('audio');
                  }}
                >
                  <option value="busy">Short renovation call</option>
                  <option value="detailed">
                    Detailed renovation call
                  </option>
                  <option value="callback">Address follow-up · Manhattan</option>
                  <option value="custom">My own role-play</option>
                </select>
              </label>
            )}
            <label>
              {real ? 'Twilio caller ID' : 'Simulated caller ID'}
              <input
                value={real ? call.phone || '' : phone}
                readOnly={real}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Caller ID unavailable"
              />
            </label>
          </div>
        </fieldset>
        {!real && scenario === 'custom' && (
          <div className="inputs">
            <label>
              English audio clip (leave empty to use your microphone)
              <input
                type="file"
                accept="audio/*"
                disabled={working || recording}
                onChange={(e) => {
                  reset();
                  setAudioFile(e.target.files[0] || null);
                }}
              />
            </label>
          </div>
        )}
        {!working && !real && (recordUrl || path.length > 0) && (
          <audio
            controls
            ref={player}
            src={recordUrl || audioUrl(path[clipIndex])}
            onEnded={scenario === 'custom' ? undefined : handleEnded}
            onLoadedData={() => {
              if (autoplay.current)
                player.current?.play().catch(() => {
                  autoplay.current = false;
                });
            }}
          />
        )}
        {!real && !!path.length && (
          <label>
            Input for local extraction
            <select
              disabled={working}
              value={source}
              onChange={(e) => {
                reset();
                setSource(e.target.value);
              }}
            >
              <option value="audio">Transcribe the audio on this device</option>
              <option value="captions">Use complete sample captions (text only)</option>
            </select>
          </label>
        )}
        {(real || transcript) && (
          <label>
            Call transcript
            <textarea
              ref={transcriptBox}
              rows={5}
              value={transcript}
              disabled={working}
              onChange={(e) => {
                setTranscript(e.target.value);
                setEditedTranscript(true);
                setFacts(null);
                setStatus('');
              }}
            />
          </label>
        )}
        <div className="case-actions">
          <button
            className="solid"
            disabled={working || recording}
            onClick={analyze}
          >
            <ClipboardList size={16} />
            {scenario === 'custom' && !audioFile && !real && !editedTranscript ? 'Extract from microphone' : transcript && !real && path.length && source === 'audio' && !editedTranscript ? 'Replay and extract' : transcript ? 'Extract fields again' : 'Extract case fields'}
          </button>
          {recording && (
            <button className="share" onClick={() => { finishMic.current?.(); setRecording(false); }}>
              Finish speaking
            </button>
          )}
          {(working || real) && (
            <button className="share" onClick={reset}>
              Cancel
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
        {status && (
          <p role="status" className="status">
            {status}
          </p>
        )}
      </section>
      {working && facts && !call && (
        <section className="intake-card">
          <h2>Live case draft</h2>
          {Object.keys(facts).length ? (
            <dl>{fields.filter(([id]) => facts[id]).map(([id, label]) => (
              <div key={id}><dt>{label}</dt><dd>{facts[id]}</dd></div>
            ))}</dl>
          ) : <p>Listening for job details…</p>}
        </section>
      )}
      {facts && (!working || call) && (
        <section className="intake-card">
          <h2>Review extracted fields</h2>
          <div className="edit-grid">
            {fields.map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type={template.fields.find(f => f.id === key)?.type === 'number' ? 'number' : 'text'}
                  step="any"
                  value={facts[key] || ''}
                  maxLength={450}
                  disabled={working}
                  placeholder="To confirm"
                  onChange={(e) =>
                    setFacts({ ...facts, [key]: e.target.value })
                  }
                />
              </label>
            ))}
          </div>
          {(!facts.name?.trim() || !facts.area?.trim()) && (
            <p className="status">
              File as an unidentified job now and confirm the missing details
              later.
            </p>
          )}
          {folders.some(
            (f) =>
              f.area.toLowerCase() === facts.area?.trim().toLowerCase() &&
              f.name.toLowerCase() !== facts.name?.trim().toLowerCase(),
          ) && (
            <p className="next-question">
              An existing case has this job location. Check the spelling of the
              name or select its folder below.
            </p>
          )}
          <label>
            File under
            <select
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            >
              <option value="">Match customer name and job location</option>
              <option value="new">Create a separate case</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} · {f.area} · {f.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <button className="solid" disabled={working || !call} onClick={file}>
            File call
          </button>
        </section>
      )}
      </>}
      </> : <>
      <div className="section-head">
        <h2>Case folders</h2>
        <span>{folders.length} saved</span>
      </div>
      <TemplateEditor template={template} workspaceKey={workspaceKey} onSaved={onSaved}/>
      {!!folders.length && (
        <label>
          Open case
          <select
            value={currentFolder.id}
            onChange={(e) => setActive(e.target.value)}
          >
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} · {f.area} · {f.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p role="alert" className="alert">{error}</p>}
      {currentFolder ? (
        <CaseFolder workspaceKey={workspaceKey}
          key={currentFolder.id}
          folder={currentFolder}
          template={template}
          widgets={data.caseWidgets || []}
          inbox={inbox}
          onDelete={deleteCase}
          onDeleteResult={deleteResult}
          save={confirmItem}
          working={working}
        />
      ) : (
        <p className="intro">
          Filed calls appear here, grouped by customer and job location.
        </p>
      )}
      </>}
    </div>
  );
}
