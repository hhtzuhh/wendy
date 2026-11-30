import assert from 'node:assert/strict';
import test from 'node:test';
import {appCheckProvider} from '../assistant/ai.mjs';

const cfg = {app:{appId:'fixture-app-id'}};
const providers = {
  CustomProvider: class { constructor({getToken}) { this.getToken = getToken; } },
  ReCaptchaV3Provider: class { constructor(siteKey) { this.siteKey = siteKey; } },
};
const lan = {location:{hostname:'wendy.local'}};
function phone(postMessage) {
  return {...lan, WENDY_DEBUG_FIREBASE_APP_ID: cfg.app.appId,
    webkit:{messageHandlers:{wendyAppCheck:{postMessage}}}};
}

test('the configured iPhone obtains a short-lived token from its host for this app ID', async () => {
  const expireTimeMillis = Date.now() + 60000;
  const browser = phone(async (request) => {
    assert.deepEqual(request, {appId:cfg.app.appId});
    return {token:'fixture-short-lived-token', expireTimeMillis};
  });
  const provider = appCheckProvider({...cfg, siteKey:'desktop-site-key'}, browser)(providers);
  assert.ok(provider instanceof providers.CustomProvider);
  assert.deepEqual(await provider.getToken(), {token:'fixture-short-lived-token', expireTimeMillis});
  assert.equal(browser.FIREBASE_APPCHECK_DEBUG_TOKEN, undefined);
});

test('incorrect app ID and missing native bridge are rejected', () => {
  const browser = phone(() => assert.fail('an unauthorized exchange was requested'));
  assert.throws(() => appCheckProvider({app:{appId:'different-app'}}, browser), /not configured/);
  assert.throws(() => appCheckProvider(cfg, {...browser, webkit:undefined}), /not configured/);
});

test('the phone surfaces native exchange failures and rejects missing or expired tokens', async () => {
  const failure = phone(async () => { throw Error('Firebase rejected this device'); });
  await assert.rejects(appCheckProvider(cfg, failure)(providers).getToken(), /rejected this device/);
  for (const result of [null, {token:'', expireTimeMillis:Date.now() + 10000},
    {token:'fixture-token'}, {token:'fixture-token', expireTimeMillis:Date.now() - 1}]) {
    const provider = appCheckProvider(cfg, phone(async () => result))(providers);
    await assert.rejects(provider.getToken(), /valid Firebase App Check token/);
  }
});

test('ordinary LAN browsers require a site key, even if an unconfigured handler is present', () => {
  const browser = {...lan, webkit:phone(() => assert.fail('unexpected exchange')).webkit};
  assert.throws(() => appCheckProvider(cfg, browser), /site key/);
  const provider = appCheckProvider({...cfg, siteKey:'fixture-site-key'}, browser)(providers);
  assert.equal(provider.siteKey, 'fixture-site-key');
  assert.equal(browser.FIREBASE_APPCHECK_DEBUG_TOKEN, undefined);
});

test('localhost preserves the registered browser debug token across reloads', () => {
  const data = new Map();
  const browser = {
    location:{hostname:'localhost'}, crypto:{randomUUID:() => 'fixture-debug-token'},
    localStorage:{getItem:key=>data.get(key), setItem:(key,value)=>data.set(key,value)},
  };
  assert.equal(appCheckProvider(cfg, browser)(providers).siteKey, 'localhost-debug');
  assert.equal(browser.FIREBASE_APPCHECK_DEBUG_TOKEN, 'fixture-debug-token');
  delete browser.FIREBASE_APPCHECK_DEBUG_TOKEN;
  browser.crypto.randomUUID = () => assert.fail('the existing token must be reused');
  appCheckProvider(cfg, browser);
  assert.equal(browser.FIREBASE_APPCHECK_DEBUG_TOKEN, 'fixture-debug-token');
});
