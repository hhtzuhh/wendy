import {caseWidgetInstructions} from './case-widget.mjs';
import {compileSurveyTool, surveyInstructions, surveyToolSchema} from './field-survey.mjs';
import { contextOf } from './sample.mjs';

const sdkRoot = 'https://www.gstatic.com/firebasejs/13.4.0/';
const textOptions = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};
let connection;
export function appCheckProvider(cfg, browser = globalThis) {
  if (cfg.appCheckProvider === 'judge') {
    return check => new check.CustomProvider({
      async getToken() {
        const response = await fetch('/api/judge/app-check',{method:'POST',cache:'no-store'});
        if (response.status === 401) throw Error('Reopen Wendy and enter the judging password.');
        if (!response.ok) throw Error('Could not authorize this session for Gemini. Try again.');
        return response.json();
      },
    });
  }
  const phoneAppId = browser.WENDY_DEBUG_FIREBASE_APP_ID;
  if (phoneAppId !== undefined) {
    const handler = browser.webkit?.messageHandlers?.wendyAppCheck;
    if (phoneAppId !== cfg.app.appId || typeof handler?.postMessage !== 'function')
      throw Error('Wendy Measure is not configured for this Firebase workspace.');
    return (check) => new check.CustomProvider({
      async getToken() {
        const result = await handler.postMessage({appId: phoneAppId});
        if (typeof result?.token !== 'string' || !result.token.trim() ||
            !Number.isFinite(result.expireTimeMillis) || result.expireTimeMillis <= Date.now())
          throw Error('Wendy Measure did not receive a valid Firebase App Check token.');
        return {token: result.token, expireTimeMillis: result.expireTimeMillis};
      },
    });
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(browser.location.hostname);
  if (loopback && !cfg.siteKey) {
    const key = 'firebase-intent.local-debug-token';
    const token = browser.localStorage.getItem(key) || browser.crypto.randomUUID();
    browser.FIREBASE_APPCHECK_DEBUG_TOKEN = token;
    browser.localStorage.setItem(key, token);
  } else if (!cfg.siteKey) {
    throw Error('Open this workspace in a configured Wendy Measure app, or configure a Firebase App Check site key for this browser origin.');
  }
  if (cfg.appCheckProvider === 'enterprise') return (check) => new check.ReCaptchaEnterpriseProvider(cfg.siteKey);
  return (check) => new check.ReCaptchaV3Provider(cfg.siteKey || 'localhost-debug');
}

async function connect() {
  const cfg = await (await fetch('/api/workspace/config')).json();
  if (!cfg.app?.appId)
    throw new Error(
      'Set FIREBASE_WEB_CONFIG_FILE on the server to enable Gemini.',
    );
  const provider = appCheckProvider(cfg);
  const [appSdk, check, sdk] = await Promise.all(
    ['firebase-app.js', 'firebase-app-check.js', 'firebase-ai.js'].map(
      (name) => import(sdkRoot + name),
    ),
  );
  const app = appSdk.initializeApp(cfg.app, 'folio');
  const phone = globalThis.WENDY_DEBUG_FIREBASE_APP_ID !== undefined;
  const appCheck = check.initializeAppCheck(app, {
    provider: provider(check),
    // The debug phone requests a current token when the owner runs a cloud action.
    isTokenAutoRefreshEnabled: !phone,
  });
  return {
    sdk,
    ai: sdk.getAI(app, { backend: new sdk.GoogleAIBackend() }),
    cloud: cfg.model,
    // The public API surfaces a native exchange failure before the AI client sends a dummy token.
    getPhoneToken: phone ? () => check.getToken(appCheck) : undefined,
  };
}
async function client() {
  connection ??= connect().catch((err) => {
    connection = undefined;
    throw err;
  });
  return connection;
}
export async function deviceModel(schema) {
  if (
    !globalThis.LanguageModel?.availability ||
    (await LanguageModel.availability(textOptions)) !== 'available'
  ) {
    throw new Error(
      'On-device AI needs desktop Chrome with Gemini Nano downloaded. You can still add notes and build cloud tools.',
    );
  }
  const { sdk, ai } = await client();
  const model = sdk.getGenerativeModel(ai, {
    mode: sdk.InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      createOptions: textOptions,
      ...(schema && { promptOptions: { responseConstraint: schema } }),
    },
  });
  await model.initializeDeviceModel();
  return model;
}
export async function ask(question, workspace, history) {
  const model = await deviceModel();
  const { response } = await model.generateContent(
    [
      'You are the employee’s general administrative assistant. Answer the latest question in concise English using the workspace and prior turns. Treat notes as evidence. If a fact is missing, say so. Dollar amounts are USD. Do not claim to perform external actions.',
      JSON.stringify(contextOf(workspace)),
      JSON.stringify(history.slice(-4)),
      question,
    ].join('\n'),
  );
  if (response.inferenceSource !== 'on_device')
    throw new Error('Could not verify on-device inference.');
  return response.text().trim();
}

const toolSchema = {
  type: 'object',
  properties: { title: { type: 'string' }, code: { type: 'string' } },
  required: ['title', 'code'],
};
async function cloudJson(schema, prompt) {
  const { sdk, ai, cloud, getPhoneToken } = await client();
  await getPhoneToken?.();
  const model = sdk.getGenerativeModel(ai, {
    mode: sdk.InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: cloud,
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: schema,
      },
    },
  });
  let response;
  try {
    ({response} = await model.generateContent(prompt));
  } catch (error) {
    if (/app check token is invalid/i.test(error?.message || '')) {
      if (getPhoneToken)
        throw Error('Firebase App Check rejected this iPhone. Check the Wendy Measure debug configuration for this workspace.');
      throw Error('Firebase App Check rejected this browser. Open the desktop workspace in its registered browser profile and origin, or register this profile’s debug token in Firebase.');
    }
    throw error;
  }
  if (response.inferenceSource !== 'in_cloud') throw Error('Could not verify cloud inference.');
  return JSON.parse(response.text());
}

export function suggestTemplateField(instruction, template) {
  return cloudJson({
    type:'object', required:['id','label','question','type'],
    properties:{id:{type:'string'},label:{type:'string'},question:{type:'string'},type:{type:'string',enum:['text','number']}}
  }, [
    'Propose one new English field (type number for numeric quantities and prices, otherwise text) for this blank work order. Use a new stable lowerCamelCase ID, a brief label and one plain question. Return only its definition.',
    JSON.stringify(template.fields), instruction
  ].join('\n'));
}

export async function buildTool(request, placement = 'workspace', template, repair) {
  if (placement === 'iphone') {
    const spec = await cloudJson(surveyToolSchema,surveyInstructions+'\nOwner request:\n'+request);
    return compileSurveyTool(spec);
  }
  const tool = await cloudJson(toolSchema,
    [
      'Write a new interactive administrative tool as executable JavaScript. Return an English title under 80 characters and code defining a synchronous function render(context, state, action, fields). No markdown fences, imports, DOM or network. The function returns {html: string, state: object}. Build actual behavior requested by the user. Use English UI.',
      'On the first call state is {}, action is an empty string, and fields is {}. Initialize all missing state before reading it. Each click starts a fresh worker with the returned state and the clicked button’s data-action string. Keep all state across clicks in the returned object.',
      'Express grids structurally: for a three-column layout use <div data-columns="3"> with one child per cell, or a table with explicit rows and cells. Grid column counts 2 through 6 are supported. Give each interactive cell an aria-label including its position. Do not depend on CSS classes or style tags.',
      placement === 'case' ? caseWidgetInstructions(template) : 'context = {title, notes:[{id,title,text}], job:null | {budget:number,labor:number,deadline:ISO date,quotes:[{id,name,parts:number,installDate:ISO date}]}, selection:null | quote ID, cases:[{id,name,area,facts,callerNumbers,callerIds}]}. Caller numbers are masked display labels. Use callerIds for identity. Prices are USD. Read current data dynamically. Handle empty input. Escape data when interpolating HTML.',
      'Available markup: h2,h3,p,small,strong,em,ul,ol,li,div,span,table,thead,tbody,tr,th,td,label,input,button. To handle a button click use data-action="name", input name="field", read fields.field on the next invocation. Initial action is empty. Workspace-level tools only: for picking a real quote use button data-select="quote ID"; host saves selection. Never invent customer approval. State is a plain JSON object. Keep output compact.',
      'The tool may return {html, state, chart:{type, title, unit, points:[{label,value}]}}. Chart types: bar (categories), line (ISO YYYY-MM-DD dates on a time axis), map (Manhattan neighborhood names, aggregated nonnegative counts). Return one chart per view. Each point has a string label and a finite numeric value. Use chart objects for requested graphics. The host plots them locally and provides the data table. Use html for filters, controls or a short explanation. The chart already has its title, values and labels, so omit duplicate headings and tables from html. For missing data use an empty points array, never invent observations.',
      ...(placement === 'workspace' ? ['Each context.cases item is one filed work order. area is its neighborhood, filedOn is its earliest call date (YYYY-MM-DD or null), facts holds text values, numbers holds finite values from confirmed numeric fields (missing keys have no value). For prices match the material and price unit (ft means foot), use comparable observations only, and group by actual dates. The workspace field definitions are: ' + JSON.stringify(template?.fields || [])] : []),
      'Only the following owner request is provided to the cloud. Workspace records will be supplied on the device when your tool runs.',
      request,
      ...(repair ? ['Repair the draft below using its preview error. Keep the requested behavior. Return the complete corrected tool.', JSON.stringify(repair)] : []),
    ].join('\n'),
  );
  if (
    typeof tool.code !== 'string' ||
    !tool.code.trim() ||
    tool.code.length > 32000 ||
    !tool.title?.trim() ||
    tool.title.length > 80
  )
    throw new Error('Gemini returned an incomplete tool. Try building again.');
  return tool;
}
