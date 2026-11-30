import {createHash, randomBytes} from 'node:crypto';
import {lstat, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const validId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const digest = token => createHash('sha256').update(token).digest('hex');
const linkDirectory = dir => join(dir,'device-links');

async function existingFile(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// Local operator API. An issued device token grants the same workspace access as its owner link.
export async function issueDeviceLink(dir, canonicalId) {
  if (!validId(canonicalId) || !(await existingFile(join(dir,canonicalId+'.json')))?.isFile()) {
    throw Error('Choose an existing workspace ID.');
  }
  const directory = linkDirectory(dir);
  await mkdir(directory,{recursive:true, mode:0o700});
  for (;;) {
    const token = randomBytes(16).toString('hex');
    const linkId = digest(token);
    if (await existingFile(join(dir,linkId+'.json'))) continue;
    try {
      await writeFile(join(directory,linkId),canonicalId,{flag:'wx',mode:0o600});
      return {token, linkId};
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

export async function revokeDeviceLink(dir, linkId) {
  if (!validId(linkId)) throw Error('Invalid device link ID.');
  await rm(join(linkDirectory(dir),linkId),{force:true});
}

export async function resolveWorkspaceId(dir, token) {
  const id = digest(token);
  try {
    const canonical = await readFile(join(linkDirectory(dir),id),'utf8');
    if (!validId(canonical)) throw Error('Invalid device link record.');
    return canonical;
  } catch (error) {
    if (error.code === 'ENOENT') return id;
    throw error;
  }
}
