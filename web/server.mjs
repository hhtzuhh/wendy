import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import twilio from 'twilio';
import {workspaceRequest} from './workspaces.mjs';
import {judgeAccess, mintJudgeToken} from './judge-access.mjs';

export const incomingPath = '/twilio/voice/incoming';
const outgoingPath = '/twilio/voice/outgoing';
const assets = new Map([
  ...['introduction','symptoms','detailed','contractor','schedule','address','technician-callback'].map(id => [
    '/workspace/audio/' + id + '.mp3', ['assistant/audio/' + id + '.mp3', 'audio/mpeg']
  ]),
  ...['original','annotated'].map(kind => [
    '/workspace/demo-survey/' + kind + '.jpg', ['assistant/demo-survey/' + kind + '.jpg','image/jpeg']
  ]),
  ['/workspace/', ['assistant/index.html', 'text/html; charset=utf-8']],
  ['/workspace/app.js', ['dist/app.js', 'text/javascript']],
  ['/workspace/app.css', ['dist/app.css', 'text/css']],
  ['/phone-receptionist.mjs', ['dist/phone-receptionist.mjs', 'text/javascript']],
  ['/phone-capture.js', ['assistant/speech-worklet.txt', 'text/javascript']],
  ['/caller-display.mjs', ['client/caller-display.mjs', 'text/javascript']],
  ['/desk.mjs', ['client/desk.mjs', 'text/javascript']],
  ['/streams.mjs', ['client/streams.mjs', 'text/javascript']],
  ['/desk.css', ['client/desk.css', 'text/css']],
  ['/twilio.min.js', ['node_modules/@twilio/voice-sdk/dist/twilio.min.js', 'text/javascript']]
]);

function reply(res, status, body = '', type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}

export function settings(env) {
  const staff = Object.entries(JSON.parse(env.VOICE_EMPLOYEES_JSON || '{}'));
  if (staff.length > 10 || staff.some(([id, key]) => !/^\w{1,100}$/.test(id) || typeof key !== 'string' || key.length < 24) ||
      new Set(staff.map(([, key]) => key)).size !== staff.length) {
    throw new Error('Configure up to ten unique employee identities with distinct access codes of at least 24 characters.');
  }
  const origin = env.PUBLIC_WEBHOOK_ORIGIN || '';
  if (origin && (new URL(origin).origin !== origin || !origin.startsWith('https://'))) {
    throw new Error('PUBLIC_WEBHOOK_ORIGIN must be an https origin without a trailing slash.');
  }
  const localDeskIdentity = env.VOICE_LOCAL_DESK_IDENTITY;
  if (localDeskIdentity && !staff.some(([id]) => id === localDeskIdentity))
    throw new Error('Choose a configured employee for VOICE_LOCAL_DESK_IDENTITY.');
  return { staff, localDeskIdentity, origin, account: env.TWILIO_ACCOUNT_SID, auth: env.TWILIO_AUTH_TOKEN,
    apiKey: env.TWILIO_API_KEY_SID, secret: env.TWILIO_API_KEY_SECRET,
    app: env.TWILIO_TWIML_APP_SID, number: env.TWILIO_PHONE_NUMBER };
}

async function body(req, limit = 65536) {
  const pieces = [];
  let size = 0;
  for await (const piece of req) {
    size += piece.length;
    if (size > limit) throw new RangeError('Request too large');
    pieces.push(piece);
  }
  return Buffer.concat(pieces).toString('utf8');
}

async function readLeg(cfg, id) {
  return twilio(cfg.account, cfg.auth).calls(id).fetch();
}

export function webhook(cfg, lookup = id => readLeg(cfg, id)) {
  return async (req, res) => {
    if (![incomingPath, outgoingPath].includes(req.url)) return reply(res, 404);
    if (req.method !== 'POST') return reply(res, 405);
    if (!cfg.auth || !cfg.origin || !cfg.account) return reply(res, 503, 'Voice webhook is not configured.');
    if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return reply(res, 415);
    try {
      const params = Object.create(null);
      for (const [key, value] of new URLSearchParams(await body(req))) {
        if (Object.hasOwn(params, key)) return reply(res, 400);
        params[key] = value;
      }
      const valid = twilio.validateRequest(cfg.auth, req.headers['x-twilio-signature'] || '', cfg.origin + req.url, params);
      if (!valid || params.AccountSid !== cfg.account) return reply(res, 403);
      const xml = new twilio.twiml.VoiceResponse();
      if (req.url === outgoingPath) {
        const employee = cfg.staff.some(([id]) => params.From === 'client:' + id);
        if (!employee || !/^CA[0-9a-f]{32}$/i.test(params.ReturnCall || '') || !cfg.number) {
          xml.reject();
        } else {
          const leg = await lookup(params.ReturnCall);
          const parent = leg.to === params.From && leg.parentCallSid ? await lookup(leg.parentCallSid) : null;
          if (parent?.direction === 'inbound' && parent.to === cfg.number &&
              /^\+[1-9]\d{6,14}$/.test(parent.from) && parent.from !== cfg.number) {
            xml.dial({callerId:cfg.number, answerOnBridge:true, timeout:30}).number(parent.from);
          } else xml.reject();
        }
      } else {
        if (!cfg.number || !cfg.staff.length || !cfg.app || !cfg.apiKey || !cfg.secret) return reply(res, 503, 'Complete the voice configuration.');
        if (params.To !== cfg.number || params.Direction !== 'inbound') return reply(res, 403);
        const dial = xml.dial({ answerOnBridge: true, timeout: 25 });
        for (const [identity] of cfg.staff) dial.client(identity);
      }
      reply(res, 200, xml.toString(), 'text/xml; charset=utf-8');
    } catch (err) { reply(res, err instanceof RangeError ? 413 : 400); }
  };
}

const digest = value => createHash('sha256').update(value).digest();
export function issueVoiceToken(cfg, identity) {
  const Token = twilio.jwt.AccessToken;
  const token = new Token(cfg.account, cfg.apiKey, cfg.secret, { identity, ttl: 3600 });
  token.addGrant(new Token.VoiceGrant({ incomingAllow: true, outgoingApplicationSid: cfg.app }));
  return { identity, token: token.toJwt() };
}
// Only the private listener can serve the one-click operator desk.
function isLocalDesk(req, cfg) {
  if (!cfg.localDeskIdentity || req.socket.localAddress !== '127.0.0.1' ||
      req.socket.remoteAddress !== '127.0.0.1') return false;
  const port = req.socket.localPort === 80 ? '' : ':' + req.socket.localPort;
  return ['localhost' + port, '127.0.0.1' + port].includes(req.headers.host) &&
    !Object.keys(req.headers).some(name => name === 'forwarded' || name.startsWith('x-forwarded-'));
}

export function desk(cfg) {
  return async (req, res) => {
    if (req.url === '/api/receptionist/speech') {
      if (req.method !== 'POST') return reply(res, 405);
      if (req.headers['content-type'] !== 'application/json' ||
          (req.headers.origin && !['http://','https://'].some(scheme => req.headers.origin === scheme + req.headers.host))) return reply(res, 403);
      try {
        const {text, caller} = JSON.parse(await body(req, 4096));
        if (typeof text !== 'string' || !text.trim() || text.length > 600) return reply(res,400);
        const origin = process.env.RECEPTION_SPEECH_ORIGIN || 'http://127.0.0.1:4186';
        const audio = await fetch(new URL('/speak', origin), {method:'POST',
          headers:{'Content-Type':'application/json'}, body:JSON.stringify({text,caller:caller === true}),
          signal:AbortSignal.timeout(90000)});
        if (!audio.ok) throw Error('Speech synthesis failed.');
        return reply(res,200,await audio.text(),'application/json');
      } catch (err) {
        return reply(res, err instanceof RangeError ? 413 : 503, JSON.stringify({error:'Speech synthesis is unavailable.'}), 'application/json');
      }
    }
    if (req.url === '/api/workspace' || req.url?.startsWith('/api/workspace/survey-photo?')) return workspaceRequest(req, res);
    if (req.method === 'GET' && req.url === '/api/workspace/config') {
      try {
        const raw = process.env.FIREBASE_WEB_CONFIG_FILE
          ? JSON.parse(await readFile(process.env.FIREBASE_WEB_CONFIG_FILE, 'utf8')) : JSON.parse(process.env.FIREBASE_WEB_CONFIG_JSON || '{}');
        const app = Object.fromEntries(['apiKey','appId','projectId','authDomain','messagingSenderId'].map(key => [key,raw[key]]));
        return reply(res,200,JSON.stringify({app,
          mobileOrigin:process.env.WENDY_MOBILE_ORIGIN || '',
          calendarClientId:process.env.GOOGLE_CALENDAR_CLIENT_ID || '', mapsEmbedKey:process.env.GOOGLE_MAPS_EMBED_KEY || '',
          appCheckProvider:process.env.FIREBASE_APP_CHECK_PROVIDER || 'v3',
          siteKey:process.env.FIREBASE_RECAPTCHA_SITE_KEY || '',
          model:process.env.FIREBASE_CLOUD_MODEL || 'gemini-4-hydrogen'}),'application/json');
      } catch { return reply(res,503,JSON.stringify({error:'Check the Firebase web configuration file.'}),'application/json'); }
    }
    if (req.url === '/api/voice/token') {
      if (req.method !== 'POST') return reply(res, 405);
      if (!cfg.account || !cfg.apiKey || !cfg.secret || !cfg.app || !cfg.staff.length) {
        return reply(res, 503, 'Voice credentials are missing on the server.');
      }
      const code = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
      const employee = code && cfg.staff.find(([, key]) => timingSafeEqual(digest(key), digest(code)));
      let identity = employee?.[0];
      if (!req.headers.authorization && isLocalDesk(req, cfg) &&
          req.headers.origin === 'http://' + req.headers.host &&
          req.headers['sec-fetch-site'] === 'same-origin' && req.headers['x-wendy-desk'] === 'local') {
        identity = cfg.localDeskIdentity;
      }
      if (!identity) return reply(res, 401, 'Could not authorize this employee line.');
      return reply(res, 200, JSON.stringify(issueVoiceToken(cfg, identity)), 'application/json');
    }
    if (req.method === 'GET' && ['/', '/desk/'].includes(req.url)) {
      const page = await readFile(new URL('client/index.html', import.meta.url), 'utf8');
      const credential = isLocalDesk(req, cfg) ? '' :
        '<label for="code">Employee access code</label><input type="password" id="code" autocomplete="off" required>';
      res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
      return reply(res, 200, page.replace('<!-- employee-credential -->', credential), 'text/html; charset=utf-8');
    }
    const asset = assets.get(req.url);
    if (!asset || req.method !== 'GET') return reply(res, 404);
    try {
      const bytes = await readFile(new URL(asset[0], import.meta.url));
      if (asset[1] === 'audio/mpeg') {
        res.setHeader('Accept-Ranges', 'bytes');
        const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
          if (start > end) {
            res.setHeader('Content-Range', 'bytes */' + bytes.length);
            return reply(res,416);
          }
          res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + bytes.length);
          res.setHeader('Content-Length',end - start + 1);
          return reply(res,206,bytes.subarray(start,end + 1),asset[1]);
        }
        res.setHeader('Content-Length',bytes.length);
      }
      if (req.url === '/workspace/' && process.env.K_SERVICE)
        return reply(res,200,bytes.toString().replace('<body>', '<body data-hosted-demo>'),asset[1]);
      reply(res, 200, bytes, asset[1]);
    }
    catch { reply(res, 500, 'Install dependencies and restart the desk.'); }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.K_SERVICE && process.env.PORT) {
    const handler = desk(settings({}));
    const hosted = (req,res) => {
      if (req.url === '/') {
        res.writeHead(302, {Location:'/workspace/#view=intake'});
        return res.end();
      }
      if (!req.url?.startsWith('/workspace/') && req.url !== '/api/workspace/config' &&
          req.url !== '/api/workspace' && !req.url?.startsWith('/api/workspace/survey-photo?'))
        return reply(res,404);
      return handler(req,res);
    };
    http.createServer(judgeAccess(hosted,process.env.WENDY_JUDGE_PASSWORD,mintJudgeToken))
      .listen(Number(process.env.PORT), '0.0.0.0');
  } else {
    if (process.env.VOICE_ENV_FILE) process.loadEnvFile(process.env.VOICE_ENV_FILE);
    const cfg = settings(process.env);
    for (const [port, handler, name] of [
      [Number(process.env.DESK_PORT || 8788), desk(cfg), 'Employee desk'],
      [Number(process.env.WEBHOOK_PORT || 8789), webhook(cfg), 'Webhook listener']
    ]) {
      http.createServer(handler).listen(port, '127.0.0.1', () => console.log(name + ' at http://127.0.0.1:' + port));
    }
    if (process.env.WENDY_MOBILE_HOST) {
      const port = Number(process.env.WENDY_MOBILE_PORT || 8790);
      const handler = desk(settings({}));
      http.createServer((req,res) => {
        if (!['/workspace/','/workspace/app.js','/workspace/app.css','/api/workspace','/api/workspace/config'].includes(req.url) &&
            !req.url?.startsWith('/api/workspace/survey-photo?')) return reply(res,404);
        return handler(req,res);
      }).listen(port,process.env.WENDY_MOBILE_HOST,() => console.log('iPhone workspace listener ready on port '+port));
    }
    if (cfg.origin) console.log('Number webhook (POST): ' + cfg.origin + incomingPath);
  }
}
