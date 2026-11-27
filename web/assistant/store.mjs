export const newKey = () => crypto.randomUUID().replaceAll('-', '');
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
  const existing = hash.get('w') || localStorage.getItem('folio.workspace');
  if (existing) {
    const data = await request(existing);
    remember(existing, data.title);
    return { key: existing, data };
  }
  const key = newKey();
  const data = await request(key, { type: 'create', sample: true });
  remember(key, data.title);
  return { key, data };
}
