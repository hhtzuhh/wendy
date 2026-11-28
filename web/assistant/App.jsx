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
  Cloud,
  Columns3,
  FileText,
  Folder,
  Layers2,
  Link2,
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
import { ask, buildTool } from './ai.mjs';
import {PhoneIntake} from './PhoneIntake.jsx';
import { CaseDesk } from './CaseDesk.jsx';
import { ToolFrame } from './ToolFrame.jsx';
import { contextOf } from './sample.mjs';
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
  build: {
    label: 'Build a tool',
    icon: SquareTerminal,
    hint: 'Describe the tool you want to add…',
    submit: 'Generate preview',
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
function Mark() {
  return (
    <span className="mark" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function App() {
  const [session, setSession] = useState(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [view, setView] = useState(() =>
      ['phone','intake'].includes(new URLSearchParams(location.hash.slice(1)).get('view'))
        ? 'cases'
        : new URLSearchParams(location.hash.slice(1)).get('view') === 'folders' ? 'folders' : 'desk',
    ),
    [mode, setMode] = useState('ask'),
    [text, setText] = useState('');
  const [phoneView, setPhoneView] = useState(() => new URLSearchParams(location.hash.slice(1)).get('view') === 'phone');
  const [phoneOpened, setPhoneOpened] = useState(phoneView);
  const [filedCase, setFiledCase] = useState(null);
  function openPhone() { setPhoneOpened(true); setPhoneView(true); go('cases'); }
  const [messages, setMessages] = useState([]),
    [busy, setBusy] = useState('');
  const [draft, setDraft] = useState(null),
    [toolId, setToolId] = useState(''),
    [frameStatus, setFrameStatus] = useState(null);
  const [mobileNav, setMobileNav] = useState(false),
    [newName, setNewName] = useState(''),
    [creating, setCreating] = useState(false);
  const input = useRef(null),
    lock = useRef(false),
    version = useRef(0);
  const data = session?.data,
    key = session?.key;
  const context = useMemo(() => (data ? contextOf(data) : null), [data]);
  useEffect(() => {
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
    setView(v);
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
      } else {
        const tool = await buildTool(prompt);
        setDraft(tool);
        setFrameStatus(null);
        setToolId('');
        setView('tool');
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
  const activeTool = toolId ? data?.tools.find((t) => t.id === toolId) : draft;
  const share = () =>
    task('Copy link', async () => {
      await navigator.clipboard.writeText(location.href);
      setNotice('Workspace edit link copied.');
    });
  const publish = () =>
    task('Save tool', async () => {
      const updated = await request(key, { type: 'publish', tool: draft });
      setSession({ key, data: updated });
      setToolId(updated.tools.at(-1).id);
      setDraft(null);
      setNotice('Tool added to this workspace.');
    });
  const create = (e) => {
    e.preventDefault();
    task('Create workspace', async () => {
      const next = newKey(),
        updated = await request(next, { type: 'create', title: newName });
      remember(next, updated.title);
      setSession({ key: next, data: updated });
      setCreating(false);
      setNewName('');
      setMessages([]);
      setDraft(null);
      setText('');
      setToolId('');
      go('desk');
    });
  };
  function nav(label, id, Icon, count) {
    return (
      <button
        className={'nav ' + (view === id ? 'active' : '')}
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
          <Mark /> Folio{' '}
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
        {nav('Call intake', 'cases', ClipboardList, data?.cases?.length)}
        {nav('Case folders', 'folders', Folder)}
        {nav('Source notes', 'notes', BookOpen, data?.notes.length)}
        {nav('My tools', 'tools', Shapes, data?.tools.length)}
        <div className="nav-label second">Channels</div>
        <button className="nav" onClick={openPhone}><Phone size={16}/> Call desk</button>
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
      <main>
        <header className="topbar">
          <button
            className="menu"
            aria-label="Open navigation"
            onClick={() => setMobileNav(true)}
          >
            <Menu />
          </button>
          <Folder size={15} />
          <span>Workspace</span>
          <ChevronRight size={13} />
          <b>{data?.title || 'Loading'}</b>
          {data && (
            <button className="share" onClick={share} disabled={!!busy}>
              <Link2 size={15} /> Share
            </button>
          )}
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
          {!data && (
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
                    : ['cases','folders'].includes(view)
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
                      : view === 'folders' ? 'Case folders.' : view === 'cases'
                        ? 'Call intake.'
                        : activeTool?.title || 'Tool preview'}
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
                        ) : mode === 'build' ? (
                          <Cloud />
                        ) : (
                          <Save />
                        )}
                        {mode === 'ask'
                          ? 'On-device Gemini'
                          : mode === 'build'
                            ? 'Cloud Gemini · sends your request'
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
                        compose(
                          'build',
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
              {view === 'cases' && <div className="modebar">
                <button className={phoneView ? 'selected' : ''} aria-pressed={phoneView} onClick={openPhone}>Phone call</button>
                <button className={!phoneView ? 'selected' : ''} aria-pressed={!phoneView} onClick={()=>setPhoneView(false)}>Simulation</button>
              </div>}
              {phoneOpened && <div hidden={view !== 'cases' || !phoneView}>
                <PhoneIntake key={key} workspaceKey={key} folders={data.cases || []} onOpenCase={id=>setFiledCase({id})} onFiled={(updated, id) => {
                  version.current++;
                  setSession({key,data:updated});
                  setFiledCase({id});
                }}/>
              </div>}
              {['cases','folders'].includes(view) && (
                <CaseDesk
                  phoneOnly={phoneView || view === 'folders'}
                  filedCase={filedCase}
                  key={key}
                  workspaceKey={key}
                  data={data}
                  onSaved={(updated) => {
                    version.current++;
                    setSession({ key, data: updated });
                  }}
                />
              )}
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
              {view === 'tools' && (
                <>
                  <div className="section-head">
                    <span>{data.tools.length} saved in this workspace</span>
                    <button className="solid" onClick={() => compose('build')}>
                      <Plus size={15} />
                      Build a tool
                    </button>
                  </div>
                  {draft && (
                    <button
                      className="tool-row"
                      onClick={() => {
                        setToolId('');
                        go('tool');
                      }}
                    >
                      <SquareTerminal />
                      Resume draft · {draft.title}
                      <ChevronRight />
                    </button>
                  )}
                  {data.tools.map((t) => (
                    <button
                      className="tool-row"
                      key={t.id}
                      onClick={() => {
                        setToolId(t.id);
                        setFrameStatus(null);
                        go('tool');
                      }}
                    >
                      <Columns3 />
                      {t.title}
                      <ChevronRight />
                    </button>
                  ))}
                  {!data.tools.length && !draft && (
                    <div className="empty">
                      <Shapes />
                      <h2>What would make this job easier?</h2>
                      <p>
                        Describe a tool in your own words, preview it, then add
                        it here.
                      </p>
                    </div>
                  )}
                </>
              )}
              {view === 'tool' && activeTool && (
                <>
                  <div className="section-head">
                    <span>
                      {toolId ? 'Saved workspace tool' : 'Generated preview'}
                    </span>
                    {!toolId && (
                      <button
                        className="solid"
                        onClick={publish}
                        disabled={frameStatus !== '' || !!busy}
                      >
                        <Plus size={15} />
                        Add to workspace
                      </button>
                    )}
                  </div>
                  <div className="tool-screen">
                    <ToolFrame
                      tool={activeTool}
                      context={context}
                      onStatus={setFrameStatus}
                      onSelect={toolId ? select : previewSelect}
                    />
                  </div>
                  {!toolId && (
                    <p className="status">
                      {frameStatus === null
                        ? 'Checking generated code…'
                        : frameStatus ||
                          'Preview ready. Add the tool to enable workspace changes.'}
                    </p>
                  )}
                  <button className="text-btn" onClick={() => go('tools')}>
                    Back to my tools
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </main>
      {creating && (
        <div className="overlay">
          <form className="dialog" onSubmit={create}>
            <h2>New workspace</h2>
            <p>Start with an empty notebook and tool library.</p>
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
function previewSelect() {}
createRoot(document.getElementById('root')).render(<App />);
