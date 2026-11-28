import { randomUUID } from 'node:crypto';
import {maskPhoneText} from './client/caller-display.mjs';
import { numericValue, recordRows, stages } from './assistant/case-fields.mjs';

const normalized = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
function callHeader(input) {
  const patterns = new Map([
    ['twilio', /^CA[0-9a-f]{32}$/i],
    ['simulation', /^sim-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i],
  ]);
  if (!patterns.get(input?.source)?.test(input.id))
    throw Error('Invalid call reference.');
  if (!Number.isFinite(Date.parse(input.at))) throw Error('Invalid call time.');
  const phone = /^\+[1-9]\d{6,14}$/.test(input.phone) ? input.phone : null;
  return {
    id: input.id,
    source: input.source,
    at: new Date(input.at).toISOString(),
    phone,
  };
}
export function recordCall(workspace, op) {
  workspace.cases ??= [];
  workspace.inbox ??= [];
  const call = callHeader(op.call);
  if (
    workspace.cases.some((folder) =>
      folder.calls.some((entry) => entry.id === call.id),
    )
  )
    return;
  const waiting = workspace.inbox.find((entry) => entry.id === call.id);
  if (op.type === 'incoming-call' || op.type === 'call-progress') {
    if (op.call.returnOf) {
      const original = [...workspace.inbox, ...workspace.cases.flatMap(f => f.calls)]
        .find(c => c.id === op.call.returnOf && c.source === 'twilio' && !c.returnOf);
      if (!original || !original.phone) throw Error('Select the original incoming call.');
      Object.assign(call, {returnOf:original.id, phone:original.phone, callerId:original.callerId});
    }
    if (call.source !== 'twilio') throw Error('Expected a Twilio call.');
    if (op.type === 'call-progress') {
      if (typeof op.transcript !== 'string') throw Error('Invalid transcript draft.');
      const snapshot = maskPhoneText(op.transcript);
      const entry = waiting || call;
      if (snapshot.length > (entry.transcript || '').length) entry.transcript = snapshot;
    }
    if (!waiting) workspace.inbox.push(call);
    return;
  }
  const fields = recordRows(workspace.workOrderTemplate);
  const facts = {};
  for (const [key] of fields) {
    const value = op.facts?.[key];
    if (value == null || value === '') continue;
    if (typeof value !== 'string' || value.length > 450)
      throw Error('Check the case fields before filing.');
    if (workspace.workOrderTemplate?.fields.some(field => field.id === key && field.type === 'number') && numericValue(value) === null) continue;
    if (value.trim()) facts[key] = value.trim();
  }
  if (call.source === 'twilio' && !waiting)
    throw Error('Select a received call from the inbox.');
  const matches = workspace.cases.filter(
    (folder) =>
      facts.name &&
      facts.area &&
      normalized(folder.name) === normalized(facts.name) &&
      normalized(folder.area) === normalized(facts.area),
  );
  const originalId = waiting?.returnOf || call.id;
  const linked = workspace.cases.find(f => f.calls.some(c => c.id === originalId || c.returnOf === originalId));
  let folder = linked;
  if (linked && op.destination && op.destination !== linked.id)
    throw Error('This call is linked to its original case.');
  if (!linked && op.destination && op.destination !== 'new') {
    folder = workspace.cases.find((item) => item.id === op.destination);
    if (!folder) throw Error('Choose an existing case.');
  } else if (!linked && op.destination !== 'new') {
    if (matches.length > 1)
      throw Error(
        'More than one case matches this name and location. Choose a folder.',
      );
    folder = matches[0];
    if (
      folder?.facts.address &&
      facts.address &&
      normalized(folder.facts.address) !== normalized(facts.address)
    )
      throw Error(
        'The street address differs. Choose the intended case or a new folder.',
      );
  }
  if (!folder) {
    folder = {
      id: randomUUID(),
      createdWithTemplateVersion: workspace.workOrderTemplate?.version || 1,
      name: facts.name || 'Customer to confirm',
      area: facts.area || 'Location to confirm',
      stage:
        facts.name && facts.area && facts.visit ? stages[1][0] : stages[0][0],
      facts: {},
      calls: [],
    };
    workspace.cases.push(folder);
  }
  const followUp = fields.map(([id]) => id).filter(id => Array.isArray(op.followUp) && op.followUp.includes(id) && !facts[id]);
  if (op.transcript != null && typeof op.transcript !== 'string') throw Error('Invalid call transcript.');
  const transcript = maskPhoneText(op.transcript ?? waiting?.transcript ?? '');
  const laterFields = new Set(folder.calls.filter(entry => entry.at > call.at).flatMap(entry => Object.keys(entry.facts || {})));
  folder.calls.push({ ...(waiting || call), facts, transcript, ...(op.incomplete === true && {incomplete:true}), ...(followUp.length ? {followUp} : {}) });
  const merged = { ...folder.facts, ...facts };
  for (const key of laterFields) if (folder.facts[key]) merged[key] = folder.facts[key];
  if (op.destination === folder.id || linked) {
    // A linked call may contain a different transcription of this case's identity.
    for (const key of ['name', 'area'])
      if (folder.facts[key]) merged[key] = folder.facts[key];
  }
  folder.facts = merged;
  folder.name = folder.facts.name || folder.name;
  folder.area = folder.facts.area || folder.area;
  workspace.inbox = workspace.inbox.filter((entry) => entry.id !== call.id);
}

export function confirmCaseItem(workspace, op) {
  const folder = workspace.cases?.find((item) => item.id === op.id);
  if (!folder) throw Error('Choose an existing case.');
  if (op.field === 'stage') {
    if (!stages.some(([stage]) => stage === op.value))
      throw Error('Unknown stage.');
    folder.stage = op.value;
    return;
  }
  if (
    !recordRows(workspace.workOrderTemplate).some(([key]) => key === op.field) ||
    typeof op.value !== 'string' ||
    !op.value.trim() ||
    op.value.length > 450
  )
    throw Error('Enter the confirmed detail.');
  if (workspace.workOrderTemplate?.fields.some(field => field.id === op.field && field.type === 'number') && numericValue(op.value) === null)
    throw Error('Enter a number for this field.');
  folder.facts[op.field] = op.value.trim();
  if (op.field === 'name' || op.field === 'area')
    folder[op.field] = op.value.trim();
}
