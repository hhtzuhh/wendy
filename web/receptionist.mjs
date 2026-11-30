import {fields, supportedFacts} from './assistant/case-fields.mjs';

import {openTranscriptionSession, transcribeSegment} from './assistant/call-inference.mjs';
import areas from './assistant/manhattan-areas.json' with {type:'json'};
import {confirmsReadback, confirmsFollowup, followupDate} from './followup-date.mjs';

const labels = Object.fromEntries(fields.map(([id, label]) => [id, label]));
const questions = Object.fromEntries(fields.map(([id, , question]) => [id, question]));
const neighborhoods = [...new Set(areas.flatMap(({name}) => name.split('-')
  .map(part => part.replace(/\s*\([^)]*\)/g, ''))))];
const cityOnly = /^(?:new york(?: city)?|nyc?|manhattan|brooklyn|queens|(?:the )?bronx|staten island)(?:,? (?:new york|ny))?$/i;
function confirmsArea(heard, pending) {
  if (confirmsReadback(heard)) return true;
  const repeated = /^(?:yes|yeah|yep)[\s,.]+(.+?)[.!]*$/i.exec(heard)?.[1].toLowerCase();
  const place = pending.toLowerCase();
  return repeated === place || repeated === place.split(/,|\s+in\s+/)[0].trim();
}
function spokenArea(heard, extracted, target) {
  if (target !== 'area') return extracted || '';
  const text = heard.replace(/^(?:(?:uh+|um+|well|no|actually|yes|yeah|sorry|i meant|it['’]s|the job is in)\b[\s,.!]*)+/i, '')
    .replace(/[.!]+$/, '').trim();
  if (!text || /[?]|\b(?:not|instead of|or|don't know|not sure)\b/i.test(text) || confirmsReadback(text)) return '';
  const spelling = /^(?:spelled\s+)?([a-z](?:[\s,-]+[a-z]\b){2,})(?:,? (?:in )?(New York|Manhattan))?$/i.exec(text);
  if (spelling) {
    const letters = spelling[1].replace(/[^a-z]/gi,'').toLowerCase();
    const place = neighborhoods.find(name => name.toLowerCase().replace(/[^a-z]/g,'') === letters)
      || letters[0].toUpperCase() + letters.slice(1);
    return place + (spelling[2] ? ', ' + spelling[2] : '');
  }
  // Keep the neighborhood even if the extractor only offered the city.
  if (/^[a-z][a-z'’.-]*(?: [a-z][a-z'’.-]*){0,3}(?:,\s*| in )(?:new york(?: city)?|manhattan|brooklyn|queens|nyc)$/i.test(text)) return text;
  const knownPlace = neighborhoods.find(name => name.toLowerCase() === text.toLowerCase());
  if (extracted || knownPlace) return extracted || knownPlace;
  if (/^(?:nope|wrong|incorrect|negative|sorry|pardon|what|right|okay)$/i.test(text)) return '';
  return /^[A-Z][a-z'’-]+(?: [A-Z][a-z'’-]+){0,3}$/.test(text) ? text : '';
}
const introduction = 'Thanks for calling Wendy Plumbing and Electrical. This is Wendy, your AI receptionist.';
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

export async function synthesizeSpeech(text, caller, signal) {
  const response = await fetch('/api/receptionist/speech', {method:'POST', signal,
    headers:{'Content-Type':'application/json'}, body:JSON.stringify({text, caller})});
  if (!response.ok) throw Error('Speech synthesis is unavailable. Retry this step.');
  return response.json();
}

// Prepare the next audio session while the current question is being spoken.
export function createReceptionistTurn(report = () => {}) {
  const lifetime = new AbortController();
  let prepared;
  function warmAudio() {
    if (prepared || lifetime.signal.aborted) return;
    const session = openTranscriptionSession(lifetime.signal);
    prepared = session;
    session.catch(() => { if (prepared === session) prepared = undefined; });
  }
  async function listen(audio, signal, question, target, confirmingArea) {
    signal.throwIfAborted();
    report('Transcribing and updating the work order on this device…');
    const sessionPromise = prepared || openTranscriptionSession(signal);
    prepared = undefined;
    // Keep the question out of the transcription prompt for short confirmations.
    if (target === 'followupPreference' || confirmingArea) {
      const transcript = await transcribeSegment(audio, signal, sessionPromise);
      return {transcript, updateWorkOrder:[]};
    }
    const session = await sessionPromise;
    try {
      const prompt = [
        'Transcribe only the caller audio verbatim in English. For silence use an empty transcript.',
        'Supply updateWorkOrder arguments for facts the caller explicitly states. Use a short exact quote from the transcript for each value. Omit missing, uncertain or declined fields. For no updates use an empty array.',
        'name is the caller’s own name, scope includes both the requested action and what needs work, area is the job neighborhood and city. A preferred callback is not a confirmed site visit.',
        target === 'area' ? 'Listen for a neighborhood name or spelled letters. Local spellings include ' + neighborhoods.join(', ') + '. Other places are possible. Preserve uncertainty; never substitute a nearby name or drop the neighborhood and keep only the city.' : '',
        'The receptionist asked about ' + labels[target] + ': ' + question,
      ].join('\n');
      const raw = await session.prompt([{role:'user',content:[
        {type:'text',value:prompt}, {type:'audio',value:audio},
      ]}], {signal,responseConstraint:audioTurnSchema});
      const result = JSON.parse(raw);
      if (typeof result?.transcript !== 'string' || !Array.isArray(result.updateWorkOrder))
        throw Error('Could not read the caller’s reply. Retry this step.');
      return result;
    } finally {
      session.destroy();
    }
  }
  async function run(data, signal) {
    if (data.op === 'voice') {
      signal.throwIfAborted();
      if (data.next) warmAudio();
      report('Preparing the spoken reply…');
      return synthesizeSpeech(data.text, false, signal);
    }
    return receptionistTurn(data, signal, {listen, speak:synthesizeSpeech});
  }
  run.close = () => lifetime.abort();
  return run;
}

const unknown = /\b(?:not sure|do not know|don't know|not (?:yet )?agreed|haven't agreed|have not agreed|not (?:yet )?(?:scheduled|booked)|rather not|prefer not|no idea|will (?:check|send|confirm)|get back to you|to be (?:decided|confirmed))\b/i;
const audioTurnSchema = {type:'object',properties:{
  transcript:{type:'string'},
  updateWorkOrder:{type:'array',maxItems:6,items:{type:'object',properties:{field:{type:'string',enum:Object.keys(labels)},value:{type:'string'}},required:['field','value']}},
},required:['transcript','updateWorkOrder']};
const cues = {
  followupPreference: /call me (?:back|at|on|after|before|next|tomorrow)|call back|callback|come (?:by|out|(?:and )?(?:take a )?look)|site visit|stop by/i,
  callbackNumber: /phone number|callback number|reach me at/i,
  name: /\b(?:my name is|I'm|I am|this is|call me|name's)\b/i,
  area: /\b(?:neighbou?rhood|borough|city|(?:I'm|I am|this is|my name is) .+? (?:in|from) |in Manhattan|in Brooklyn|job is (?:in|on)|located in)\b/i,
  scope: /renovat|remodel|replac|repair|install|refit|rebuild|flicker|stopped working|power (?:is )?out|keeps tripping/i,
  address: /\b(?:address|apartment|street|avenue|road|lane)\b/i,
  visit: /visit|appointment|booked|agreed|scheduled/i,
  visitNote: /\b(?:use (?:the |our )?.*entrance|ring (?:the |our )?(?:bell|buzzer)|check in (?:with|at))\b/i,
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

// Speech recognition sometimes transcribes line tones as captions or loops a short phrase.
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
  const nameOnly = /^(?:(?:Hi|Hello|Hey)[,.!]?\s+)?(?:I'm|I’m|I am|My name is|This is) ([A-Z][a-z'-]+(?: [A-Z][a-z'-]+){0,2})[.!]?$/i;
  if (target === 'scope') {
    const name = nameOnly.exec(heard)?.[1];
    if (name && !unknown.test(heard) && name.split(' ').every(part => /^[A-Z]/.test(part)))
      return {name};
  }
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
    let candidate = preserve.includes(id) && evidence ? evidence : value;
    if (id === 'area' && target === 'area' && value) {
      const place = heard.replace(/^(?:(?:uh+|um+|well)[,\s]+)+/i,'').replace(/[.!]+$/,'');
      if (/^[A-Z][\w'-]*(?: [A-Z][\w'-]*){0,3},\s*[A-Z][\w'-]*(?: [A-Z][\w'-]*){0,3}$/.test(place))
        candidate = place;
    }
    if (id === 'scope' && candidate && proposed.name) {
      const intro = /^(?:(?:hi|hello|hey)[\s,.!]+)?(?:my name is|this is|i am|i['’]m)\s+/i.exec(candidate);
      const afterIntro = intro && candidate.slice(intro[0].length);
      if (afterIntro && afterIntro.toLowerCase().startsWith(proposed.name.toLowerCase())) {
        const work = afterIntro.slice(proposed.name.length).replace(/^[\s,.!]+(?:and\s+)?/i,'');
        if (work) candidate = work;
      }
    }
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
function pickFacts(input) {
  return Object.fromEntries(Object.entries(input || {}).filter(([id, value]) =>
    Object.hasOwn(labels, id) && typeof value === 'string' && value.trim() && value.length <= 450));
}

export async function receptionistTurn(data, signal, {listen, speak}) {
  const {op, target, callerId} = data;
  if (op === 'caller' && Object.hasOwn(callerLines, target)) {
    const text = data.text ?? ((data.pendingFollowup && target === 'followupPreference' || data.pendingArea && target === 'area') ? "Yes, that's right." : callerLines[target]);
    if (typeof text !== 'string' || !text.trim() || text.length > 400) throw Error('Invalid caller reply.');
    return speak(text, true, signal);
  }
  const known = pickFacts(data.known);
  const deferred = new Set((data.deferred || []).filter(id => Object.hasOwn(labels, id)));
  const attempts = {...data.attempts};
  const started = new Date(data.startedAt || Date.now());
  if (!Number.isFinite(started.getTime())) throw Error('Invalid call date.');
  const pending = target === 'followupPreference' && typeof data.pendingFollowup === 'string' &&
    data.pendingFollowup.length <= 450 ? data.pendingFollowup : '';
  let pendingArea = typeof data.pendingArea === 'string' && data.pendingArea.length <= 160 ? data.pendingArea : '';
  let pendingFollowup = '', followupQuestion = '', areaQuestion = '';
  let heard = '', changes = {};
  if (op === 'answer') {
    if (!Object.hasOwn(labels, target) || !(data.audio instanceof Blob) || !data.audio.size)
      throw Error('Invalid caller audio.');
    const result = await listen(data.audio, signal, data.question || questions[target], target, target === 'area' && !!pendingArea);
    signal.throwIfAborted();
    heard = callerSpeech(result.transcript);
    changes = verifiedChanges(heard, target, result.updateWorkOrder);
    attempts[target] = (Number(attempts[target]) || 0) + 1;
    if (target === 'area' && pendingArea && confirmsArea(heard, pendingArea)) {
      changes.area = pendingArea;
      pendingArea = '';
    } else if (target === 'area' || changes.area) {
      const candidate = spokenArea(heard, changes.area, target);
      delete changes.area;
      pendingArea = '';
      const place = candidate.split(/,|\s+in\s+/i)[0].trim();
      const unclearNY = /(?:,|\bin)\s*(?:New York|Manhattan)\b/i.test(candidate)
        && !neighborhoods.some(name => name.toLowerCase() === place.toLowerCase());
      if (candidate && !cityOnly.test(candidate) && candidate.length <= 160
          && !(unclearNY && (attempts.area || 0) < 2)) {
        pendingArea = candidate;
        attempts.area = 0;
      } else {
        areaQuestion = 'Could you repeat or spell the neighborhood name?';
      }
    }
    if (pending && confirmsFollowup(heard, pending, started)) {
      changes.followupPreference = pending;
    } else {
      const preference = target === 'followupPreference' ? heard : changes.followupPreference;
      if (preference || pending) {
        delete changes.followupPreference;
        pendingFollowup = preference && !unknown.test(preference) ? followupDate(preference, started) || '' : '';
        if (pendingFollowup) {
          followupQuestion = 'For the follow-up, I have ' + pendingFollowup + '. Is that right?';
          attempts.followupPreference = 0;
        } else if (pending && attempts[target] < 2 &&
            /^(?:[.,!\s]*|pardon[.!]?|sorry[.!]?|what[?]?)$/i.test(heard)) {
          pendingFollowup = pending;
          followupQuestion = 'Did I get that right: ' + pending + '?';
        } else {
          followupQuestion = 'Which day should I put down for the follow-up?';
        }
      }
    }
    Object.assign(known, changes);
    for (const field of Object.keys(changes)) deferred.delete(field);
    if (!known[target] && !(target === 'area' && pendingArea) && !pendingFollowup && (unknown.test(heard) || attempts[target] >= 2)) deferred.add(target);
    if (/\b(?:call me back|call me later|have to go|got to go|need to go|can't talk)\b/i.test(heard)) {
      pendingArea = '';
      for (const id of relevantFields(known, callerId)) {
        if (!known[id] && id !== 'callbackNumber') deferred.add(id);
      }
    }
  } else if (op !== 'start') throw Error('Invalid intake action.');
  const next = pendingFollowup ? 'followupPreference' : pendingArea ? 'area' : nextField(known, [...deferred], callerId);
  const acknowledge = next && target === 'scope' && unknown.test(heard) ? "That's okay. The technician can take a look. " : '';
  let reply;
  if (op === 'start') reply = introduction + ' ' + (next === 'scope' && !known.name ? "What's your name, and how can I help you today?" :
    next ? questions[next] : 'We already have your intake details. Thank you for calling.');
  else if (!next) reply = deferred.has('followupPreference')
    ? "Thank you. I'll let the technician know your callback time is still open."
    : "Thank you. I'll pass your request to the technician.";
  else if (followupQuestion && next === 'followupPreference') reply = followupQuestion;
  else if (next === 'area' && pendingArea) reply = 'I heard ' + pendingArea + '. Is that the right neighborhood?';
  else if (next === 'area' && areaQuestion) reply = areaQuestion;
  else if (next === 'scope' && changes.name) reply = 'Thanks, ' + changes.name + '. How can I help you today?';
  else if (next === target) reply = clarifications[next];
  else reply = acknowledge + questions[next];
  return {heard, changes, next, reply, attempts, pendingFollowup, pendingArea, deferred:[...deferred]};
}
