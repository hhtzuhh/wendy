import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';

const form = readFileSync(new URL('./judge-login.html', import.meta.url), 'utf8');
const cookieName = '__Host-wendy_judge';
const sessionSeconds = 24 * 60 * 60;
const hash = value => createHash('sha256').update(value).digest();

function showForm(res, failed = false) {
  res.writeHead(failed ? 401 : 200, {
    'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'Referrer-Policy':'same-origin',
  });
  res.end(form.replace('<!-- error -->', failed ? '<p role="alert">Incorrect password. Try again.</p>' : ''));
}

export function judgeAccess(handler, password, mintToken) {
  if (!password || password.length < 16) throw Error('Configure the hosted judging password in Secret Manager.');
  const digest = hash(password);
  const sign = value => createHmac('sha256',password).update('judge-session:' + value).digest('base64url');
  return async (req,res) => {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const path = req.url.split('?')[0];
    const entry = path === '/' || path === '/workspace/';
    if (entry && req.method === 'POST') {
      if (req.headers.origin !== 'https://' + req.headers.host ||
          req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
        res.writeHead(403); return res.end();
      }
      const parts = [];
      let bytes = 0;
      try {
        for await (const part of req) {
          bytes += part.length;
          if (bytes > 2048) {res.writeHead(413); return res.end();}
          parts.push(part);
        }
      } catch { res.writeHead(400); return res.end(); }
      const supplied = new URLSearchParams(Buffer.concat(parts).toString()).get('password') || '';
      if (!timingSafeEqual(hash(supplied),digest)) return showForm(res,true);
      const value = (Math.floor(Date.now()/1000) + sessionSeconds) + '.' + randomBytes(16).toString('hex');
      res.setHeader('Set-Cookie',cookieName+'='+value+'.'+sign(value)+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+sessionSeconds);
      res.writeHead(303,{Location:path === '/' ? '/workspace/#view=intake' : '/workspace/'});
      return res.end();
    }
    const cookie = (req.headers.cookie || '').split(/;\s*/).find(item => item.startsWith(cookieName+'='));
    const token = /^(\d{10}\.[a-f0-9]{32})\.([\w-]{43})$/.exec(cookie?.slice(cookieName.length+1) || '');
    const authorized = token && Number(token[1].split('.')[0]) > Date.now()/1000 &&
      timingSafeEqual(Buffer.from(sign(token[1])),Buffer.from(token[2]));
    if (!authorized) {
      if (entry && req.method === 'GET') return showForm(res);
      res.writeHead(401,{'Content-Type':'application/json'});
      return res.end(JSON.stringify({error:'Enter the judging password to open Wendy.'}));
    }
    if (path === '/api/judge/app-check') {
      if (req.method !== 'POST' || req.headers.origin !== 'https://' + req.headers.host) {
        res.writeHead(403); return res.end();
      }
      try {
        const result = await mintToken();
        res.writeHead(200,{'Content-Type':'application/json'}); return res.end(JSON.stringify(result));
      } catch {res.writeHead(503); return res.end('Could not authorize AI access.');}
    }
    return handler(req,res);
  };
}

let authClient;
export async function mintJudgeToken() {
  const {GoogleAuth} = await import('google-auth-library');
  authClient ??= new GoogleAuth({scopes:['https://www.googleapis.com/auth/cloud-platform']});
  const {appId,projectId} = JSON.parse(process.env.FIREBASE_WEB_CONFIG_JSON);
  const url = 'https://firebaseappcheck.googleapis.com/v1/projects/'+encodeURIComponent(projectId)+'/apps/'+encodeURIComponent(appId)+':mintAppCheckToken';
  const client = await authClient.getClient();
  const {data} = await client.request({url,method:'POST',data:{tokenTtl:'1800s'}});
  if (!data.token || !/^\d+(\.\d+)?s$/.test(data.ttl)) throw Error('Invalid App Check response.');
  return {token:data.token, expireTimeMillis:Date.now() + parseFloat(data.ttl)*1000};
}
