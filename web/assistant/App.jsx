import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  CirclePlus,
  ClipboardList,
  FileText,
  Folder,
  Layers2,
  Menu,
  MessageSquare,
  NotebookPen,
  Phone,
  Plus,
  Save,
  Shapes,
  Sparkles,
  SquareTerminal,
  X,
} from 'lucide-react';
import {mapPrompt} from './analytics-data.mjs';
import { ask } from './ai.mjs';
import {PhoneIntake} from './PhoneIntake.jsx';
import { CalendarProvider } from './WorkspaceCalendar.jsx';
import { CaseDesk } from './CaseDesk.jsx';
import {RemoveToolDialog, ToolDock, ToolLibrary} from './Tools.jsx';
import {
  openWorkspace,
  newKey,
  remember,
  recentWorkspaces,
  request,
} from './store.mjs';
import './style.css';

const modes = {
  ask: {
    label: 'Ask',
    icon: MessageSquare,
    hint: 'Ask about this workspace…',
    submit: 'Ask on device',
  },
  note: {
    label: 'Note',
    icon: NotebookPen,
    hint: 'Capture a call note or a decision…',
    submit: 'Save note',
  },
};
const compare =
  'Build a quote comparison showing parts plus labor, installation date, budget overage, and missed deadlines. Let me select a quote for follow-up.';
const usd = (n) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(n);
const date = (value) =>
  new Date(value + 'T12:00:00').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
function App() {
  const [session, setSession] = useState(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const hosted = document.body.hasAttribute('data-hosted-demo');
  const initialRoute = new URLSearchParams(location.hash.slice(1)).get('view');
  const [view, setView] = useState(() =>
    ['phone','intake'].includes(initialRoute) ? 'calls' :
    ['folders','cases'].includes(initialRoute) ? 'cases' :
    ['notes','tools'].includes(initialRoute) ? initialRoute : 'desk');
  const [callMode, setCallMode] = useState(hosted || initialRoute === 'intake' ? 'intake' : 'phone');
  const [phoneOpened, setPhoneOpened] = useState(!hosted && initialRoute === 'phone');
  const [simulationOpened, setSimulationOpened] = useState(hosted || initialRoute === 'intake');
  const [activeCase,setActiveCase] = useState(() => new URLSearchParams(location.hash.slice(1)).get('case') || '');
  const [openTool,setOpenTool] = useState(() => new URLSearchParams(location.hash.slice(1)).get('tool') || '');
  const [removal,setRemoval] = useState(null);
  const [builder,setBuilder] = useState({seed:'',serial:0});
  const [mode, setMode] = useState('ask'), [text, setText] = useState('');
  const [messages, setMessages] = useState([]), [busy, setBusy] = useState('');
  const [mobileNav, setMobileNav] = useState(false),
    [newName, setNewName] = useState(''),
    [creating, setCreating] = useState(false);
  const input = useRef(null),
    lock = useRef(false),
    version = useRef(0);
  const data = session?.data,
    key = session?.key;
  const needsPhonePairing = !key && navigator.userAgent.includes('WendyMeasure/1') &&
    !new URLSearchParams(location.hash.slice(1)).get('w') && !localStorage.getItem('folio.workspace');
  const tools = useMemo(() => [...(data?.tools || []), ...(data?.caseWidgets || []).filter(widget => !widget.removed)], [data]);
  const folder = data?.cases?.find(c => c.id === activeCase) || data?.cases?.filter(c => !c.hiddenFromCaseList).at(-1);
  function saved(updated) {
    version.current++;
    setSession(prev => prev?.key === key ? {key,data:updated} : prev);
  }
  function confirmRemoval(tool) {
    setRemoval({workspaceKey:key, tool});
  }
  function removed(updated) {
    saved(updated);
    if (openTool === removal.tool.id) setOpenTool('');
    setRemoval(null);
    requestAnimationFrame(() => {
      const next = view === 'tools' ? document.getElementById('installed-tools-heading') : document.querySelector('.dock-add');
      next?.focus({preventScroll:true});
    });
  }
  function openLibrary(seed) {
    if (seed) setBuilder(prev => ({seed,serial:prev.serial+1}));
    setOpenTool('');
    go('tools');
  }
  function chooseCallMode(mode) {
    setCallMode(mode);
    if (mode === 'phone') setPhoneOpened(true);
    else setSimulationOpened(true);
    route(mode);
  }
  function route(target) {
    const hash = new URLSearchParams(location.hash.slice(1));
    hash.set('view',target);
    history.replaceState(null,'','#'+hash);
  }
  useEffect(() => {
    if (needsPhonePairing) return;
    openWorkspace()
      .then(setSession)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!key) return;
    async function refresh() {
      const serial = version.current;
      if (lock.current) return;
      try {
        const fresh = await request(key);
        if (!lock.current && serial === version.current)
          setSession((prev) =>
            prev?.key === key &&
            JSON.stringify(prev.data) !== JSON.stringify(fresh)
              ? { key, data: fresh }
              : prev,
          );
      } catch {
        /* The next focus or manual action retries the server. */
      }
    }
    window.addEventListener('focus', refresh);
    const interval = setInterval(() => {
      if (!document.hidden) refresh();
    }, 8000);
    return () => {
      window.removeEventListener('focus', refresh);
      clearInterval(interval);
    };
  }, [key]);
  async function task(label, fn) {
    if (lock.current) return;
    lock.current = true;
    version.current++;
    setBusy(label);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(e.message || 'Please try again.');
    } finally {
      version.current++;
      lock.current = false;
      setBusy('');
    }
  }
  function go(v) {
    if (v === 'tools') setOpenTool('');
    setView(v);
    if (v === 'calls') chooseCallMode(callMode);
    else route(v === 'cases' ? 'folders' : v);
    setMobileNav(false);
    setError('');
    setNotice('');
  }
  function compose(m, prompt = '') {
    go('desk');
    setMode(m);
    setText(prompt);
    requestAnimationFrame(() => input.current?.focus());
  }
  async function submit(e) {
    e?.preventDefault();
    const prompt = text.trim();
    if (!prompt || !session) return;
    await task(modes[mode].submit, async () => {
      if (mode === 'ask') {
        const answer = await ask(prompt, data, messages);
        setMessages((prev) => [...prev, { question: prompt, answer }]);
      } else if (mode === 'note') {
        const updated = await request(key, {
          type: 'note',
          title: 'Workspace note',
          text: prompt,
        });
        setSession({ key, data: updated });
        setNotice('Note saved to the workspace.');
      }
      setText('');
    });
  }
  const select = useCallback(
    (id) =>
      task('Save selection', async () => {
        setSession({ key, data: await request(key, { type: 'select', id }) });
        setNotice('Quote selected for follow-up.');
      }),
    [key],
  );
  const create = (e, sample) => {
    e.preventDefault();
    task('Create workspace', async () => {
      const next = newKey(),
        updated = await request(next, { type: 'create', title: newName, sample });
      remember(next, updated.title);
      setSession({ key: next, data: updated });
      setCreating(false);
      setNewName('');
      setMessages([]);
      setOpenTool('');
      setActiveCase('');
      setBuilder({seed:sample === 'analytics' ? mapPrompt : '',serial:0});
      setText('');
      go(sample === 'analytics' ? 'tools' : 'desk');
    });
  };
  const listedCases = (data?.cases || []).filter(folder => !folder.hiddenFromCaseList);
  function nav(label, id, Icon, count) {
    return (
      <button
        className={'nav ' + (view === id ? 'active' : '')}
        aria-current={view === id ? 'page' : undefined}
        onClick={() => go(id)}
      >
        <Icon size={17} />
        {label}
        {count != null && <small>{count}</small>}
      </button>
    );
  }
  const noteList = data?.notes.map((n) => (
    <article key={n.id} className="note">
      <div className="note-icon">
        <FileText size={17} />
      </div>
      <div>
        <h3>{n.title}</h3>
        <p>{n.text}</p>
      </div>
    </article>
  ));
  return (
    <div className="shell">
      <aside className={mobileNav ? 'sidebar open' : 'sidebar'}>
        <div className="brand">
          <span className="mark" aria-hidden="true" /> Wendy
          <button
            className="mobile-close"
            aria-label="Close navigation"
            onClick={() => setMobileNav(false)}
          >
            <X />
          </button>
        </div>
        <div className="nav-label">Workspace</div>
        {nav('Assistant', 'desk', Sparkles)}
        {nav('Cases', 'cases', ClipboardList, listedCases.length)}
        {nav('Call desk', 'calls', Phone)}
        {nav('Source notes', 'notes', BookOpen, data?.notes.length)}
        {nav('My tools', 'tools', Shapes, tools.length)}
        <div className="sidebar-bottom">
          {recentWorkspaces().length > 1 && (
            <label className="switcher">
              Switch workspace
              <select
                value={key || ''}
                disabled={!!busy}
                onChange={(e) => {
                  const url = new URL(location.href);
                  url.hash = 'w=' + e.target.value;
                  location.replace(url);
                  location.reload();
                }}
              >
                {recentWorkspaces().map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            className="nav"
            disabled={!!busy}
            onClick={() => {
              setCreating(true);
              setMobileNav(false);
            }}
          >
            <CirclePlus size={17} />
            New workspace
          </button>
        </div>
      </aside>
      <main className="workspace-main">
        <header className="topbar">
          <button
            className="menu"
            aria-label="Open navigation"
            onClick={() => setMobileNav(true)}
          >
            <Menu />
          </button>
          <Folder size={15} />
          <span className="breadcrumb-label">Workspace</span>
          <b className="mobile-brand">Wendy</b>
          <ChevronRight size={13} />
          <b>{data?.title || (needsPhonePairing ? 'Choose a workspace' : 'Loading')}</b>
        </header>
        <div className="content">
          {error && (
            <div role="alert" className="alert">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="notice">
              <Check size={15} />
              {notice}
            </div>
          )}
          {needsPhonePairing && (
            <>
              <h1>Open your workspace.</h1>
              <p className="intro">On your Mac, go to <strong>My tools → Connect iPhone</strong>.
                Scan the QR code with iPhone Camera to open your cases and tools here.</p>
            </>
          )}
          {!data && !needsPhonePairing && (
            <p>
              {error
                ? 'Open an existing workspace link or create a workspace.'
                : 'Opening workspace…'}
            </p>
          )}
          {data && (
            <>
              <div className="section-label">
                <span className="line" />
                {view === 'desk'
                  ? 'Assistant desk'
                  : view === 'notes'
                    ? 'Workspace memory'
                    : view === 'cases' || view === 'calls'
                      ? 'Field service'
                      : 'Tool library'}
              </div>
              <h1>
                {view === 'desk'
                  ? 'Your workspace.'
                  : view === 'notes'
                    ? 'Source notes.'
                    : view === 'tools'
                      ? 'My tools.'
                      : view === 'calls' ? 'Call desk.' : 'Cases.'}
              </h1>
              {view === 'desk' && (
                <>
                  <p className="intro">
                    Ask a question, capture a detail, or build a tool for the
                    way you work.
                  </p>
                  <form className="composer" onSubmit={submit}>
                    <div className="modebar">
                      {Object.entries(modes).map(([id, m]) => (
                        <button
                          type="button"
                          key={id}
                          className={id === mode ? 'selected' : ''}
                          aria-pressed={id === mode}
                          disabled={!!busy}
                          onClick={() => setMode(id)}
                        >
                          <m.icon size={15} />
                          {m.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      ref={input}
                      aria-label={modes[mode].hint}
                      placeholder={modes[mode].hint}
                      value={text}
                      maxLength={mode === 'note' ? 4000 : 3000}
                      disabled={!!busy}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter')
                          submit(e);
                      }}
                    />
                    <div className="composer-foot">
                      <span>
                        {mode === 'ask' ? (
                          <Layers2 />
                        ) : (
                          <Save />
                        )}
                        {mode === 'ask'
                          ? 'On-device Gemini'
                          : 'Shared workspace note'}
                      </span>
                      <button
                        className="send"
                        aria-label={modes[mode].submit}
                        disabled={!text.trim() || !!busy}
                      >
                        <ArrowUp size={20} />
                      </button>
                    </div>
                  </form>
                  {busy && (
                    <p className="status" role="status">
                      {busy}…
                    </p>
                  )}
                  {messages.map((m, i) => (
                    <article className="reply" key={i}>
                      <strong>{m.question}</strong>
                      <p>{m.answer}</p>
                      <small>On-device Gemini</small>
                    </article>
                  ))}
                  <div className="section-head">
                    <h2>Working context</h2>
                    <span>Current workspace</span>
                  </div>
                  <section className="case">
                    <div className="case-top">
                      <div className="case-icon">
                        <ClipboardList size={22} />
                      </div>
                      <div>
                        <small>
                          {data.job ? 'Sample work order' : 'Workspace'}
                        </small>
                        <h2>{data.title}</h2>
                      </div>
                    </div>
                    {data.job && (
                      <div className="facts">
                        <div>
                          <small>Approved total</small>
                          <b>{usd(data.job.budget)}</b>
                        </div>
                        <div>
                          <small>Install by</small>
                          <b>{date(data.job.deadline)}</b>
                        </div>
                        <div>
                          <small>Labor</small>
                          <b>{usd(data.job.labor)}</b>
                        </div>
                      </div>
                    )}
                    {data.selection && (
                      <p>
                        Selected for follow-up ·{' '}
                        {
                          data.job.quotes.find((q) => q.id === data.selection)
                            ?.name
                        }
                      </p>
                    )}
                    <button className="text-btn" onClick={() => go('notes')}>
                      <BookOpen size={15} />
                      {data.notes.length} source notes{' '}
                      <ChevronRight size={14} />
                    </button>
                  </section>
                  <div className="suggestions">
                    <button
                      onClick={() =>
                        compose(
                          'ask',
                          data.job
                            ? 'Which faucet can we install by the deadline, and do we need to call the homeowner?'
                            : 'Summarize the current workspace and next steps.',
                        )
                      }
                    >
                      <MessageSquare />
                      Ask about this work
                      <ArrowUpRight />
                    </button>
                    <button
                      onClick={() =>
                        openLibrary(
                          data.job
                            ? compare
                            : 'Build a searchable index of my workspace notes.',
                        )
                      }
                    >
                      <SquareTerminal />
                      {data.job
                        ? 'Build a quote comparison'
                        : 'Build a note finder'}
                      <ArrowUpRight />
                    </button>
                  </div>
                </>
              )}
              <CalendarProvider key={key} workspaceKey={key}>
                {view === 'cases' && <CaseDesk data={data} workspaceKey={key} section="files" folders={listedCases}
                  active={activeCase} setActive={setActiveCase} onSaved={saved}/>}
                <section aria-label="Call desk" hidden={view !== 'calls'}>
                  {hosted ? <div className="case-actions"><button className="share" onClick={() => openLibrary(mapPrompt)}>Build a tool with cloud Gemini</button>
                    <button className="text-btn" onClick={() => go('cases')}>View case and iPhone survey</button></div> : <div className="modebar call-modes" role="group" aria-label="Call mode">
                    {[['phone', 'Phone call'], ['intake', 'Simulation']].map(([id, label]) =>
                      <button key={id} className={callMode === id ? 'selected' : ''}
                        aria-pressed={callMode === id} onClick={() => chooseCallMode(id)}>{label}</button>)}
                  </div>}
                  {phoneOpened && <div hidden={callMode !== 'phone'}>
                    <PhoneIntake template={data.workOrderTemplate} workspaceKey={key} folders={data.cases || []}
                      onOpenCase={setActiveCase} onFiled={(updated,id) => {saved(updated); setActiveCase(id);}}/>
                  </div>}
                  {simulationOpened && <div hidden={callMode !== 'intake'}>
                    <CaseDesk data={data} workspaceKey={key} section="simulation" openCase={id => {setActiveCase(id); go('cases');}}
                      active={activeCase} setActive={setActiveCase} onSaved={saved}/>
                  </div>}
                </section>
              </CalendarProvider>
              {view === 'notes' && (
                <>
                  <div className="section-head">
                    <span>{data.notes.length} saved in this workspace</span>
                    <button className="solid" onClick={() => compose('note')}>
                      <Plus size={15} />
                      Add note
                    </button>
                  </div>
                  {noteList}
                  {!noteList.length && (
                    <p>
                      Add a call detail or decision to give your assistant
                      context.
                    </p>
                  )}
                </>
              )}
              <div hidden={view !== 'tools'}>
                <ToolLibrary key={key + ':' + builder.serial} tools={tools} workspaceKey={key}
                  template={data.workOrderTemplate} seed={builder.seed} onSaved={saved} onLaunch={setOpenTool} onRemove={confirmRemoval}/>
              </div>
            </>
          )}
        </div>
      </main>
      {data && <ToolDock tools={tools} activeId={openTool} onLaunch={setOpenTool}
        onLibrary={() => openLibrary()} libraryVisible={view === 'tools'} onRemove={confirmRemoval} workspace={data} workspaceKey={key} folder={folder}
        onCase={setActiveCase} onSaved={saved} onSelect={select}/>}
      {removal && removal.workspaceKey === key && <RemoveToolDialog tool={removal.tool} workspaceKey={key}
        onSaved={removed} onClose={() => setRemoval(null)}/>}
      {creating && (
        <div className="overlay">
          <form className="dialog" onSubmit={create}>
            <h2>New workspace</h2>
            <p>Start empty or explore eight fictional Manhattan work orders with recorded material prices.</p>
            <button type="button" disabled={!!busy} onClick={e => create(e,'analytics')}>Open sample work orders</button>
            <label>
              Workspace name
              <input
                autoFocus
                required
                maxLength={100}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
            <div>
              <button type="button" onClick={() => setCreating(false)}>
                Cancel
              </button>
              <button className="solid" disabled={!!busy || !newName.trim()}>
                Create
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')).render(<App />);
