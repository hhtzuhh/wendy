import {parse} from 'chrono-node/en';

const businessDay = new Intl.DateTimeFormat('en-CA', {
  timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit',
});
const spokenDate = new Intl.DateTimeFormat('en-US', {
  timeZone:'UTC', weekday:'long', month:'long', day:'numeric', year:'numeric',
});

const hours = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
const hour = '(?:1[0-2]|0?[1-9]|' + hours.join('|') + ')';
const clock = new RegExp(String.raw`\b(?:(at|after|before|by|until|around|about)\s+)?(noon|midnight|${hour})(?::([0-5]\d)|\s+(thirty|fifteen|forty-five))?(?:\s*(a\.?m\.?|p\.?m\.?))?(?![\w:])`, 'gi');

function clockWindow(text) {
  for (const match of text.matchAll(clock)) {
    const [, prefix, rawHour, minutes, spokenMinutes, period] = match;
    const special = /^(noon|midnight)$/i.test(rawHour);
    // A bare number can be the day of the month, not an hour.
    if (!prefix && !special && !minutes && !spokenMinutes && !period) continue;
    const number = hours.indexOf(rawHour.toLowerCase()) + 1 || Number(rawHour);
    const minute = minutes || {thirty:'30', fifteen:'15', 'forty-five':'45'}[spokenMinutes?.toLowerCase()];
    const suffix = period ? ' ' + period.replace(/\./g,'').toUpperCase() : '';
    const time = special ? rawHour.toLowerCase() : number + (minute ? ':' + minute : '') + suffix;
    return {match:match[0], label:(prefix?.toLowerCase() || 'at') + ' ' + time};
  }
  return null;
}

// Use the business's calendar day, even on a server in another time zone.
export function followupDate(words, instant) {
  const today = businessDay.format(new Date(instant));
  const reference = new Date(today + 'T12:00:00Z');
  const text = words.trim()
    .replace(/^(?:(?:uh+|um+|hmm+|yeah|yep|yes)\b[\s,.!]*)+/i, '')
    .replace(/^i['’]m\s+(?=tomorrow\b|today\b)/i, '')
    .replace(/[.!?]+$/, '');
  if (!text || /\b(?:or|except|not|can't|cannot|anytime|weekend|sometime)\b/i.test(text)) return null;
  const window = clockWindow(text);
  const dateText = window ? text.replace(window.match, ' ').trim() : text;
  const results = parse(dateText, {instant:reference, timezone:0}, {forwardDate:true});
  if (results.length !== 1 || results[0].end) return null;
  const {start, text:matched} = results[0];
  const specificDay = start.isCertain('day') || start.isCertain('weekday') ||
    /\b(?:today|tomorrow|tonight|this (?:morning|afternoon|evening))\b/i.test(matched);
  if (!specificDay || /\b(?:next|this) (?:week|month|year)\b/i.test(matched) && !start.isCertain('weekday')) return null;
  const day = new Date(Date.UTC(start.get('year'), start.get('month') - 1, start.get('day')));
  if (day.toISOString().slice(0,10) < today) return null;
  const date = spokenDate.format(day);
  const part = /\b(morning|afternoon|evening|tonight)\b/i.exec(text)?.[1].toLowerCase();
  const remainder = dateText.replace(matched, '').replace(/\b(?:well|i think|please|have the technician|call me|back|on|no|actually|instead|yes|would work(?: for me)?|works(?: for me)?)\b/gi, '').replace(/[\s,.!?]/g,'');
  if (remainder || start.isCertain('hour')) return null;
  const daypart = part ? ' in the ' + (part === 'tonight' ? 'evening' : part) : '';
  return date + (window ? ' ' + window.label : '') + daypart;
}

const yes = /^(?:(?:yes|yeah|yep|correct|right|exactly|sure|okay|ok|please|thank you|thanks|that works(?: for me)?|sounds good|that(?:'s| is) (?:right|correct|fine)|it is)[\s,.!]*)+$/i;

export function confirmsReadback(words) {
  return yes.test(words.trim().replace(/^(?:(?:uh+|um+)\b[\s,.!]*)+/i, ''));
}

export function confirmsFollowup(words, pending, instant) {
  const text = words.trim().replace(/^(?:(?:uh+|um+)\b[\s,.!]*)+/i, '');
  if (confirmsReadback(text)) return true;
  if (!/^(?:yes|yeah|yep)\b/i.test(text) || /\b(?:no|actually|instead)\b/i.test(text)) return false;
  const repeated = followupDate(text, instant);
  // A caller can confirm the full readback while repeating just its day.
  return !!repeated && (pending === repeated || /^\w+, \w+ \d+, \d{4}$/.test(repeated) && pending.startsWith(repeated + ' '));
}
