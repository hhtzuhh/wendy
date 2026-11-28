// The rehearsal calendar models recurring shop hours and one occupied service visit.
const businessHours = [9 * 60, 17 * 60];
const bookings = [{day:'Thursday', start:15 * 60, end:16 * 60}];
const duration = 60;
const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const hours = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
const clock = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?|in the morning|in the afternoon)?\b/i;

function startTime(text) {
  const normalized = text.toLowerCase()
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, h => String(hours.indexOf(h)+1))
    .replace(/(\d) (fifteen|thirty|forty[- ]five)\b/g, (_,h,m)=>h+':'+(m==='fifteen'?'15':m==='thirty'?'30':'45'));
  const times = [...normalized.matchAll(new RegExp(clock,'gi'))];
  if (times.length !== 1 || /\b(?:hours?|dollars?|rooms?|weeks?|units?)\b/.test(normalized)) return null;
  const [,hour,mins,period] = times[0];
  let h = Number(hour);
  if (period) h = h % 12 + (/^(?:p|in the afternoon)/i.test(period) ? 12 : 0);
  else if (h < 9) h += 12;
  return h*60 + Number(mins || 0);
}

const format = minutes => (Math.floor(minutes/60)%12 || 12) + ':' +
  String(minutes%60).padStart(2,'0') + (minutes<720?' AM':' PM');

export function visitCheck(turns) {
  let day, start, agreed = false, status;
  for (const {text,speaker} of turns) {
    const dayWord = days.find(d=>new RegExp('\\b'+d+'\\b','i').test(text));
    const answer = speaker === 'Customer' && !text.includes('?') &&
      /\b(?:works for me|works for us|sounds good|that works|yes|let.s do that)\b/i.test(text);
    if (/\b(?:cancel|never mind|won't work|doesn.t work|can.t (?:do|make))\b/i.test(text)) {
      start = null; agreed = false; status = 'Please confirm a new visit time.'; continue;
    }
    const scheduling = dayWord || (day && /\b(?:at|instead|make it|how about|what about|works|o.clock|afternoon|morning|am|pm)\b/i.test(text)) ||
      (day && /^\s*(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[.!?]?\s*$/i.test(text));
    if (!scheduling && !(day && start != null && answer)) continue;
    if (dayWord && dayWord !== day) { start = null; agreed = false; }
    day = dayWord || day;
    const time = scheduling ? startTime(text) : null;
    if (time !== null) { start = time; agreed = false; }
    if (answer && start != null) agreed = true;
    if (start == null) { status = 'Please confirm the visit time on ' + day + '.'; continue; }
    const overlap = at => bookings.find(b=>b.day===day && at<b.end && b.start<at+duration);
    const slot = day+' at '+format(start);
    if (start < businessHours[0] || start+duration > businessHours[1]) {
      status = slot+' is outside shop hours.'; continue;
    }
    if (overlap(start)) {
      let candidate = start;
      while (overlap(candidate)) candidate = overlap(candidate).end;
      status = slot+' overlaps an existing job.' + (candidate+duration<=businessHours[1] ? ' Next opening: '+format(candidate)+'.' : '');
    } else status = slot + (agreed ? ' · Customer agreed.' : ' · Available for a one-hour visit.');
  }
  return status;
}
