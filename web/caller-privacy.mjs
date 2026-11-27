import {createHmac, randomBytes, randomUUID} from 'node:crypto';
import {link, mkdir, readFile, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {maskedPhone, maskPhoneText} from './client/caller-display.mjs';

export async function callerKey(dir) {
  const file = join(dir,'.caller-id-key');
  try { return await readFile(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await mkdir(dir,{recursive:true,mode:0o700});
  const temp = file + '.' + randomUUID();
  await writeFile(temp,randomBytes(32),{flag:'wx',mode:0o600});
  try { await link(temp,file); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  finally { await unlink(temp); }
  return readFile(file);
}

export function protectCallRecords(workspace, key, workspaceId) {
  let changed = false;
  function set(object, field, value) {
    if (object[field] !== value) { object[field] = value; changed = true; }
  }
  function fields(facts) {
    for (const [id, value] of Object.entries(facts || {})) {
      if (id === 'callbackNumber' && value) set(facts,id,maskedPhone(value) || 'Number withheld');
      else set(facts,id,maskPhoneText(value));
    }
  }
  function call(entry) {
    if (typeof entry.phone === 'string') {
      const digits = entry.phone.replace(/\D/g,'');
      const prefix = maskedPhone(entry.phone);
      if (prefix && prefix !== entry.phone) {
        const canonical = !entry.phone.startsWith('+') && digits.length === 10 ? '1' + digits : digits;
        set(entry,'callerId',createHmac('sha256',key).update(workspaceId + ':' + canonical).digest('hex'));
      }
      set(entry,'phone',prefix);
    }
    fields(entry.facts);
  }
  for (const entry of workspace.inbox || []) call(entry);
  for (const folder of workspace.cases || []) {
    for (const entry of folder.calls) call(entry);
    fields(folder.facts);
  }
  return changed;
}
