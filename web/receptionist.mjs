import {fields, supportedFacts} from './assistant/case-fields.mjs';

const labels = Object.fromEntries(fields.map(([id, label]) => [id, label]));
const questions = Object.fromEntries(fields.map(([id, , question]) => [id, question]));
const greeting = "Thanks for calling. I'm the AI receptionist. How can I help you today?";
Object.assign(questions, {
  scope: "What's happening at the property?",
  name: 'Who should the technician ask for?',
  area: 'What neighborhood is the job in?',
  followupPreference: 'When would be a good time for the technician to follow up?',
});
const clarifications = {
  scope: "I didn't catch that. What are you calling about?",
  name: "I missed your name. Could you say it again?",
  area: "I missed the location. Which neighborhood is that?",
  followupPreference: "I missed the timing. When works for you?",
  callbackNumber: "I missed the number. Could you say it again?",
};
// First contact is a service request. The full construction checklist stays available for staff.
export function relevantFields(facts, callerId) {
  const contact = callerId === true || /^\+[1-9]\d{6,14}$/.test(callerId || '') ? [] : ['callbackNumber'];
  return ['scope', 'name', ...contact, ...(!facts.address ? ['area'] : []), 'followupPreference'];
}
export function nextField(facts, deferred, callerId) {
  return relevantFields(facts, callerId).find(id => !facts[id] && !deferred.includes(id)) || null;
}

// Only the simulated customer sees this bank. Recognition and extraction receive audio.
const callerLines = {
  followupPreference: 'Please have the technician call me tomorrow afternoon.',
  callbackNumber: 'My callback number is 212 555 0142.',
  name: 'My name is Ben Chen. The job is on the Upper West Side in Manhattan.',
  area: 'The job is on the Upper West Side in Manhattan.',
  scope: 'We are renovating the bathroom and replacing the shower.',
  address: 'The address is 128 West 86th Street, apartment four B.',
  visit: 'We have not agreed on a visit yet.',
  start: 'Demolition starts December fourteenth.',
  finish: 'We hope to finish by the end of January.',
  coordinator: 'Our general contractor is coordinating the work.',
  budget: "I don't know the budget yet. I will check.",
  leak: 'There is no bathroom leak.',
  pressure: 'The shower has low water pressure.',
  move: 'The sink will move about two meters to the window wall.',
  appliances: 'We are adding a dishwasher.',
  possible: 'We might add an induction stove.',
  breaker: 'The breaker trips when the microwave and kettle run together.',
  panel: 'The electrical panel looks old.',
  amps: "I don't know the panel amperage.",
  survey: 'The site inspection is still pending.',
  estimate: 'We have not received a quote yet.',
};

export class ReceptionError extends Error {}

async function remote(origin, path, data) {
  const operation = {'/listen':'Speech recognition', '/speak':'Speech synthesis', '/api/chat':'The intake language model'}[path];
  try {
    const response = await fetch(new URL(path, origin), {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data), signal:AbortSignal.timeout(90000)});
    if (!response.ok) throw Error('upstream HTTP ' + response.status);
    return await response.json();
  } catch (cause) {
    throw new ReceptionError(operation + ' is unavailable. Retry this step.', {cause});
  }
}
const voice = (path, body) => remote(process.env.RECEPTION_SPEECH_ORIGIN || 'http://127.0.0.1:4186', path, body);
async function chat(prompt, format, limit) {
  const body = {model: process.env.RECEPTION_MODEL || 'folio-gemma', stream:false,
    messages:[{role:'user', content:prompt}], options:{temperature:0, num_predict:limit, num_ctx:4096}};
  if (format) body.format = format;
  const result = await remote(process.env.OLLAMA_ORIGIN || 'http://127.0.0.1:11504', '/api/chat', body);
  if (typeof result?.message?.content !== 'string') throw new ReceptionError('The intake language model returned an empty response. Retry this step.');
  return result.message.content.trim();
}
const unknown = /\b(?:not sure|do not know|don't know|not (?:yet )?agreed|haven't agreed|have not agreed|not (?:yet )?(?:scheduled|booked)|rather not|prefer not|no idea|will (?:check|send|confirm)|get back to you|to be (?:decided|confirmed))\b/i;
const extractionSchema = {type:'object',properties:{
  facts:{type:'array',maxItems:6,items:{type:'object',properties:{field:{type:'string',enum:Object.keys(labels)},value:{type:'string'}},required:['field','value']}},
},required:['facts']};
const cues = {
  followupPreference: /call me (?:back|at|on|after|before|next|tomorrow)|call back|callback|come (?:by|out|(?:and )?(?:take a )?look)|site visit|stop by/i,
  callbackNumber: /phone number|callback number|reach me at/i,
  name: /\b(?:my name is|I'm|I am|this is|call me|name's)\b/i,
  area: /\b(?:neighbou?rhood|borough|city|(?:I'm|I am|this is|my name is) .+? (?:in|from) |in Manhattan|in Brooklyn|job is (?:in|on)|located in)\b/i,
  scope: /renovat|remodel|replac|repair|install|refit|rebuild|flicker|stopped working|power (?:is )?out|keeps tripping/i,
  address: /\b(?:address|apartment|street|avenue|road|lane)\b/i,
  visit: /visit|appointment|booked|agreed|scheduled/i,
  start: /demolition|starts?|begins?/i, finish: /finish|complet|deadline/i,
  coordinator: /coordinat|contractor|project manager/i, budget: /budget|dollars|\$|spend/i,
  leak: /leak/i, pressure: /pressure/i, breaker: /breaker|trips?/i,
  move: /move|relocat/i, panel: /electri.*panel|panel.*(?:old|new|condition)/i,
  amps: /amp(?:s|erage|eres)?\b/i, appliances: /adding|installing|appliance/i,
  possible: /might|considering|possibly/i, survey: /inspect/i, estimate: /quote|estimate/i,
};
const timing = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\b(?:january|february|march|april|may|june|july|august|september|october|november|december|tomorrow|today|week|month|spring|summer|fall|winter)\b|\b\d{1,4}[-/]\d{1,2}(?:[-/]\d{1,4})?\b|\b\d{1,2}(?::\d{2}|\s*[ap]m)\b/i;

// A fragment answering a specific question can be complete without repeating its subject.
const month = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const day = '(?:[1-9]|[12][0-9]|3[01])(?:st|nd|rd|th)?';
const weekday = '(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)';
const bareDate = new RegExp('^(?:(?:by|on|around) )?(?:' + month + '(?: (?:the )?(?:' + day +
  '|first|second|third|fourth|fifth|tenth|fifteenth))?(?:,? [0-9]{4})?|(?:next |this )?' +
  weekday + '|tomorrow|today|next (?:week|month)|(?:the )?end of ' + month + ')$', 'i');

// Whisper sometimes transcribes line tones as captions or loops a short phrase.
function callerSpeech(raw) {
  const text = raw.replace(/\[[^\]]*\]|\((?:buzz(?:er|ing)?|music|silence|ringing|noise|inaudible)\)/gi, ' ').replace(/\s+/g,' ').trim();
  const words = text.toLowerCase().replace(/[^a-z0-9' ]+/g,' ').trim().split(/\s+/).join(' ');
  if (!words || /\b(\w+(?: \w+){0,3})(?: \1){3,}\b/.test(words)) return '';
  return text;
}

function directReply(heard, target) {
  const text = heard.trim().replace(/[.!]+$/, '');
  if (!text || unknown.test(text) || text.length > 160 || /[?!]/.test(text)) return '';
  if (target === 'callbackNumber') {
    const digits = text.replace(/[^0-9]/g,'');
    if (/^[+0-9() .-]+$/.test(text) && digits.length >= 7 && digits.length <= 15) return text;
  }
  if (target === 'followupPreference' && !/[.;]/.test(text) && (timing.test(text) || cues.followupPreference.test(text)) && text.split(/\s+/).length < 18) return text;
  if (['start','finish','visit'].includes(target) && bareDate.test(text)) return text;
  if (target === 'coordinator' && /^(?:me|myself|I am|I will|my (?:wife|husband|partner|contractor))$/i.test(text)) return text;
  if (target === 'scope' && /^(?:(?:the|our|my|a|an) )?(?:(?:bathroom|kitchen|shower|roof|sink|flooring|windows?|plumbing|electrical)(?: and (?:the )?(?:bathroom|kitchen|shower|roof|sink|flooring|windows?|plumbing|electrical))?)(?: (?:renovation|remodel|repair|replacement|installation))?$/i.test(text)) return text;
  return '';
}

export function verifiedChanges(heard, target, items) {
  heard = callerSpeech(heard);
  if (!heard || /^(?:hi|hello|hey|okay|yeah|yes|uh|um)[.!?]*$/i.test(heard)) return {};
  const sentences = heard.split(/(?<=[.!?])\s+|,\s+(?=(?:my|our|the)\s)|\s+but\s+/i);
  const proposed = supportedFacts(heard, items);
  // Explicit introductions can supply several fields in one answer.
  for (const sentence of sentences) {
    if (unknown.test(sentence) || /[?]/.test(sentence)) continue;
    const intro = /\b(?:I'm|I am|my name is|this is)\s+([A-Z][a-z'-]*(?:\s+[A-Z][a-z'-]*){0,2})\s+(?:in|from)\s+([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*){0,4})(?=[.,!?]|$)/.exec(sentence);
    if (intro) {
      proposed.name = intro[1];
      proposed.area = intro[2];
    }
    const place = /^(?:the |my |our )?job is (?:located )?(?:on|in) (?:the )?([^.!?]+?)[.!]?$/i.exec(sentence)?.[1];
    if (place && !proposed.area && /[a-z]/i.test(place)) proposed.area = place;
    const address = /^(?:the |my |our )?(?:full )?(?:street )?address is (\d+\s+[^.!?]+?)[.!]?$/i.exec(sentence)?.[1];
    if (address && !proposed.address) proposed.address = address;
  }
  const checked = {};
  for (const [id] of fields) {
    const value = proposed[id];
    const evidence = sentences.find(line => cues[id].test(line) &&
      !unknown.test(line) && !line.endsWith('?') && (id === 'scope' || !value || line.toLowerCase().includes(value.toLowerCase())));
    // A volunteered value needs independent evidence for its field in the same statement.
    const answer = evidence || (id === target && value && sentences.find(line =>
      !unknown.test(line) && !line.endsWith('?') && line.toLowerCase().includes(value.toLowerCase())));
    if (!answer) continue;
    if (['visit','start','finish'].includes(id) && (!timing.test(answer) ||
        /\b(?:not|never|either|instead of)\b/i.test(answer))) continue;
    if (id === 'visit' && /not|never|haven't|hasn't|prefer|could|would|hope/i.test(answer)) continue;
    if (id === 'budget' && !/\d|hundred|thousand|dollars/i.test(answer)) continue;
    if (['survey','estimate'].includes(id) && id !== target) continue;
    if (['appliances','possible'].includes(id) && id !== target && !value) continue;
    if (id === 'callbackNumber' && !(value && /^\+?[\d ()-]{7,23}$/.test(value) && value.replace(/\D/g,'').length >= 7)) continue;
    if (id === 'visit' && /(?:would like|prefer|can you|please|could)/i.test(answer)) continue;
    if (['name','area','scope'].includes(id) && /^(?:(?:at|around|after|before)\s+)?[\d\s:.-]+(?:\s*[ap]\.?m\.?)?$/i.test(answer.trim())) continue;
    if (id === 'area' && (!value || /^(?:kitchen|bathroom|shower|sink)$/i.test(value))) continue;
    if (id === 'name' && !value) continue;
    if (id === 'address' && !/\b\d+\s+\w+/i.test(answer)) continue;
    const preserve = ['followupPreference','scope','start','finish','pressure','leak','breaker','panel','visit','coordinator','survey','estimate'];
    const candidate = preserve.includes(id) && evidence ? evidence : value;
    if (candidate) Object.assign(checked, supportedFacts(answer, [{field:id,value:candidate}]));
  }
  const requested = sentences.find(line =>
    /\b(?:can|could|would) (?:you|someone|the (?:technician|electrician))\b/i.test(line) &&
    /call me\b|come (?:by|out|(?:and )?(?:take a )?look)|stop by|visit\b/i.test(line));
  if (requested) checked.followupPreference = requested.trim();
  const direct = directReply(heard, target);
  if (direct) return {[target]:direct};
  return checked;
}
async function interpret(heard, target, question) {
  if (!heard) return {};
  const direct = directReply(heard, target);
  if (direct) return {[target]:direct};
  const prompt = [
    'Extract information from a renovation caller. The last question was: ' + (question || questions[target]),
    'Only extract facts explicitly answered, including volunteered facts about other fields. Copy a short EXACT substring for every value. Never infer. Unknown or declined information gets no entry. A proposed visit is not an agreed visit. Use only the personal name for name, and only the place for area.',
    JSON.stringify(labels), 'Caller said: ' + JSON.stringify(heard),
  ].join('\n');
  const raw = await chat(prompt, extractionSchema, 420);
  let items;
  try {
    items = JSON.parse(raw)?.facts;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const changes = verifiedChanges(heard, target, Array.isArray(items) ? items : []);
  if (changes[target] || unknown.test(heard)) return changes;
  // A short conversational answer often has no field label. Ask for just that answer,
  // using the actual preceding question, independently of the general form extractor.
  const schema = {type:'object',properties:{answer:{type:'string'}},required:['answer']};
  const focused = await chat([
    'Question: ' + (question || questions[target]), 'Customer: ' + JSON.stringify(heard),
    'Does this reply supply the ' + labels[target] + '? Copy the exact answer from the customer, including negation.',
    'A short phrase is sufficient. An unrelated reply, an unanswered question or uncertainty gets an empty string.',
  ].join('\n'), schema, 100);
  let answer;
  try { answer = JSON.parse(focused)?.answer; } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (typeof answer !== 'string') throw new ReceptionError('The intake model could not read this reply. Retry the answer.');
  return {...changes, ...verifiedChanges(heard, target, [{field:target, value:answer}])};
}
function pickFacts(input) {
  return Object.fromEntries(Object.entries(input || {}).filter(([id, value]) =>
    Object.hasOwn(labels, id) && typeof value === 'string' && value.trim() && value.length <= 450));
}

export async function receptionistTurn(data) {
  const {op, target, callerId} = data;
  if (op === 'caller' && Object.hasOwn(callerLines, target)) {
    const text = data.text ?? callerLines[target];
    if (typeof text !== 'string' || !text.trim() || text.length > 400) throw Error('Invalid caller reply.');
    return voice('/speak', {text, caller:true});
  }
  const known = pickFacts(data.known);
  const deferred = new Set((data.deferred || []).filter(id => Object.hasOwn(labels, id)));
  const attempts = {...data.attempts};
  let heard = '', changes = {};
  if (op === 'answer') {
    if (!Object.hasOwn(labels, target) || typeof data.audio !== 'string' || !data.audio.length || data.audio.length > 320000)
      throw Error('Invalid caller audio.');
    ({heard} = await voice('/listen', {audio:data.audio}));
    heard = callerSpeech(heard);
    changes = await interpret(heard, target, typeof data.question === 'string' ? data.question.slice(0, 220) : '');
    Object.assign(known, changes);
    for (const field of Object.keys(changes)) deferred.delete(field);
    attempts[target] = (Number(attempts[target]) || 0) + 1;
    if (!known[target] && (unknown.test(heard) || attempts[target] >= 2)) deferred.add(target);
    if (/\b(?:call me back|call me later|have to go|got to go|need to go|can't talk)\b/i.test(heard)) {
      for (const id of relevantFields(known, callerId)) {
        if (!known[id] && id !== 'callbackNumber') deferred.add(id);
      }
    }
  } else if (op !== 'start') throw Error('Invalid intake action.');
  const next = nextField(known, [...deferred], callerId);
  const acknowledge = next && target === 'scope' && unknown.test(heard) ? "That's okay. The technician can take a look. " : '';
  let reply;
  if (!next) reply = "Thank you. I'll pass your request to the technician.";
  else if (op === 'start' && next === 'scope') reply = greeting;
  else if (next === target) reply = clarifications[next];
  else reply = acknowledge + questions[next];
  const {audio} = await voice('/speak', {text:reply});
  return {heard, changes, next, reply, audio, attempts, deferred:[...deferred]};
}
