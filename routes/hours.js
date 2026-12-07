// Rushly opening hours: is a restaurant open right now, and when does it open or close?
// Hours live in data/restaurants.json, in the restaurant's own local time:
//   "hours": { "mon": "11:00-22:00", "tue": "11:30-14:30, 17:00-21:30", "fri": "11:00-01:00", ... }
// A missing day (or "closed") means closed all day. A closing time earlier than the opening time
// runs past midnight ("17:00-01:00"); "24:00" means midnight at the end of the day.
// A restaurant with no "hours" at all is always open.
// Times use the restaurant's "timezone" if it has one, otherwise TIMEZONE in .env, otherwise US Eastern.

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_MIN = 1440, WEEK_MIN = 7 * DAY_MIN;
const CLOSING_SOON_MIN = 30;
const zoneOf = r => r.timezone || process.env.TIMEZONE || 'America/New_York';

// "11:30" -> 690 minutes after midnight
function toMinutes(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m || Number(m[1]) > 24 || Number(m[2]) > 59 || (Number(m[1]) === 24 && m[2] !== '00')) throw new Error(`bad time "${text}"`);
  return Number(m[1]) * 60 + Number(m[2]);
}

// The week's open periods as [start, end] minutes from Sunday 00:00
function periods(hours) {
  const list = [];
  for (const [key, value] of Object.entries(hours)) {
    const d = DAYS.indexOf(key);
    if (d < 0) throw new Error(`unknown day "${key}" (use ${DAYS.join(', ')})`);
    if (!value || /^closed$/i.test(value)) continue;
    for (const range of String(value).split(',')) {
      const [a, b] = range.split('-');
      if (b === undefined) throw new Error(`"${range.trim()}" should look like 11:00-22:00`);
      const start = toMinutes(a);
      let end = toMinutes(b);
      if (end <= start) end += DAY_MIN;   // runs past midnight
      list.push([d * DAY_MIN + start, d * DAY_MIN + end]);
    }
  }
  return list;
}

// Checks every restaurant's hours; returns a list of problems (empty when all is well)
function checkHours(restaurants) {
  const problems = [];
  for (const r of restaurants) {
    if (!r.hours) continue;
    try { periods(r.hours); new Intl.DateTimeFormat('en-US', { timeZone: zoneOf(r) }); }
    catch (err) { problems.push(`${r.name}: ${err.message}`); }
  }
  return problems;
}

// Day of the week and minutes after midnight in the restaurant's time zone
function localNow(r, now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zoneOf(r), weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'
  }).formatToParts(now).map(p => [p.type, p.value]));
  return { day: DAYS.indexOf(parts.weekday.toLowerCase()), minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}

// 1320 -> "10 PM", 690 -> "11:30 AM", 0 -> "midnight", 720 -> "noon"
function clock(minutes) {
  const m = ((minutes % DAY_MIN) + DAY_MIN) % DAY_MIN;
  if (m === 0) return 'midnight';
  if (m === 720) return 'noon';
  const h = Math.floor(m / 60), min = m % 60;
  return `${h % 12 || 12}${min ? ':' + String(min).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

// What the app shows: { open, closingSoon, label, opens (when closed), week: [{ day, text, today }] }
function openStatus(r, now = new Date()) {
  if (!r.hours) return { open: true, closingSoon: false, label: '', week: [] };
  const list = periods(r.hours);
  const { day, minutes } = localNow(r, now);
  const t = day * DAY_MIN + minutes;
  // Look at last week, this week and next week so Saturday-night-into-Sunday works
  const all = [-WEEK_MIN, 0, WEEK_MIN].flatMap(shift => list.map(([s, e]) => [s + shift, e + shift]));

  const week = [1, 2, 3, 4, 5, 6, 0].map(d => {
    const today = list.filter(([s]) => Math.floor(s / DAY_MIN) === d).sort((a, b) => a[0] - b[0]);
    return { day: DAY_NAMES[d], today: d === day,
      text: today.length ? today.map(([s, e]) => `${clock(s)} – ${clock(e)}`).join(', ') : 'Closed' };
  });

  const now_ = all.find(([s, e]) => s <= t && t < e);
  if (now_) {
    // If another period starts right when this one ends (open overnight), report the later closing time
    let end = now_[1];
    for (let next; (next = all.find(([s]) => s === end));) end = next[1];
    const left = end - t;
    return { open: true, closingSoon: left <= CLOSING_SOON_MIN, week,
      label: left <= CLOSING_SOON_MIN ? `Closing soon · ${clock(end)}` : `Open until ${clock(end)}` };
  }

  const next = all.filter(([s]) => s > t).sort((a, b) => a[0] - b[0])[0];
  if (!next) return { open: false, closingSoon: false, label: 'Closed', week };
  const daysAhead = Math.floor(next[0] / DAY_MIN) - day;
  const when = daysAhead === 0 ? '' : daysAhead === 1 ? 'tomorrow ' : DAY_NAMES[((Math.floor(next[0] / DAY_MIN) % 7) + 7) % 7] + ' ';
  const opens = `${when}${clock(next[0])}`;
  return { open: false, closingSoon: false, week, opens, label: `Closed · opens ${opens}` };
}

module.exports = { openStatus, checkHours };
