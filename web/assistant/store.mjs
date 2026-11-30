import {newUUID} from './uuid.mjs';
import {sampleWorkspaceTitle} from './analytics-data.mjs';

const retiredTitle = 'Kitchen faucet replacement';
export const newKey = () => newUUID().replaceAll('-', '');
export async function request(key, op) {
  const result = await fetch('/api/workspace', {
    method: op ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + key,
      ...(op && { 'Content-Type': 'application/json' }),
    },
    body: op ? JSON.stringify(op) : undefined,
    cache: 'no-store',
  });
  const json = await result.json();
  if (!result.ok) throw new Error(json.error || 'Workspace request failed.');
  return json;
}
export function recentWorkspaces() {
  try {
    return JSON.parse(localStorage.getItem('folio.recent')) || [];
  } catch {
    return [];
  }
}
export function remember(key, title) {
  const recent = recentWorkspaces().filter((entry) => entry.key !== key);
  localStorage.setItem(
    'folio.recent',
    JSON.stringify([{ key, title }, ...recent].slice(0, 20)),
  );
  localStorage.setItem('folio.workspace', key);
  const hash = new URLSearchParams(location.hash.slice(1));
  hash.set('w', key);
  history.replaceState(null, '', '#' + hash);
}
export async function openWorkspace() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const linked = hash.get('w');
  const last = localStorage.getItem('folio.workspace');
  const recent = recentWorkspaces();
  // Old browser profiles only stored the title. Verify the sample before
  // removing its shortcut so a user-created workspace with that name survives.
  const oldSamples = new Set();
  for (const entry of recent.filter(item => item.title === retiredTitle)) {
    try {
      const data = await request(entry.key);
      if (data.job && data.title === entry.title) oldSamples.add(entry.key);
    } catch {
      // Keep the shortcut if this server cannot identify the workspace.
    }
  }
  const visible = recent.filter(entry => !oldSamples.has(entry.key));
  if (oldSamples.size) localStorage.setItem('folio.recent', JSON.stringify(visible));

  const sampleKey = visible.find(entry => entry.title === sampleWorkspaceTitle)?.key;
  let key = linked || last;
  if (!key || (!linked && oldSamples.has(key))) {
    key = sampleKey;
  }
  let data;
  if (key) {
    data = await request(key);
    if (data.job && data.title === retiredTitle) {
      if (linked) return {key, data};
      key = sampleKey;
      if (key) data = await request(key);
    }
  }
  if (!key) {
    key = newKey();
    data = await request(key, { type: 'create', sample: 'analytics' });
  }
  remember(key, data.title);
  return { key, data };
}
