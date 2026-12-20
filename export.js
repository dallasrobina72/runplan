// "Share for AI": your runs as one plain-text (Markdown) file that ChatGPT, Claude or any AI chat
// can read. It starts with context (goal, paces, heart rate zones) so the AI knows what "easy" means
// for you, then lists every planned run (done, skipped or missed) next to what you did, plus extra
// runs, and your daily resting heart rate from Garmin. Pure, so it can be tested.
import { fmtDate, addDays, daysBetween } from './dates.js';
import { fmtTime, fmtPace } from './vdot.js';

export const CHOICES = {
  last: { label: 'Last run', file: 'last-run' },
  last5: { label: 'Last 5 runs', file: 'last-5-runs' },
  weeks4: { label: 'Last 4 weeks', file: 'last-4-weeks' },
  all: { label: 'All runs', file: 'all-runs' },
};

// Which runs a choice covers. runs: oldest first.
export function pickRuns(runs, choice, today) {
  const done = runs.filter((r) => r.date <= today && r.km > 0);
  if (choice === 'last') return done.slice(-1);
  if (choice === 'last5') return done.slice(-5);
  if (choice === 'weeks4') return done.filter((r) => r.date > addDays(today, -28));
  if (choice && choice.startsWith('id:')) return done.filter((r) => r.id === choice.slice(3));
  if (choice && choice.startsWith('cross:')) return [];
  return done;
}

const year = (d) => d.slice(0, 4);
const longDate = (d) => `${fmtDate(d)} ${year(d)}`;
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const line = (label, parts) => { const v = parts.filter(Boolean).join(' · '); return v ? `- ${label}: ${v}\n` : ''; };

// One run's section.
function runText(r, c) {
  const planned = r.planned;
  const title = r.type === 'extra' ? (r.name || 'Extra run (not in the plan)') : c.typeName(r.type);
  let t = `### ${longDate(r.date)} · ${title}\n`;
  if (planned) t += `- Planned: ${planned.km} km. ${planned.steps.join('; ')}\n`;
  else if (r.type === 'extra') t += `- Planned: nothing, an extra run\n`;
  t += line('Done', [`${Math.round(r.km * 100) / 100} km`, r.sec && `time ${fmtTime(r.sec)}`, r.sec && r.km && `pace ${fmtPace(r.sec / r.km)} /km`,
    r.sec && r.km && `${(r.km / (r.sec / 3600)).toFixed(1)} km/h`, r.treadmill ? 'treadmill' : 'outdoor']);
  t += line('Heart rate', [r.hr && `average ${Math.round(r.hr)} bpm`, r.maxHr && `max ${Math.round(r.maxHr)} bpm`,
    r.hr && r.sec && r.km && `${Math.round((r.hr * r.sec) / 60 / r.km)} heartbeats per km`, restOn(c, r.date) && `resting ${restOn(c, r.date)} bpm that day`]);
  const z = c.zonesFor(r);
  if (z && z.total) {
    t += `- Time in zones${z.estimated ? ' (estimated from average heart rate)' : ''}: ${z.sec.map((s, i) => `Z${i + 1} ${fmtTime(Math.round(s))} (${pct(s, z.total)}%)`).join(', ')}\n`;
  }
  t += line('Cadence', [r.cad && `average ${Math.round(r.cad)} spm`, r.maxCad && `max ${Math.round(r.maxCad)} spm`]);
  if (r.walkSec >= 30 && r.runSec) t += `- Running ${fmtTime(r.runSec)} (${pct(r.runSec, r.runSec + r.walkSec)}%), walking ${fmtTime(r.walkSec)}\n`;
  t += line('Other', [r.elev && `climb ${Math.round(r.elev)} m`, r.cal && `${Math.round(r.cal)} calories`, r.load && `training load ${Math.round(r.load)}`]);
  if (r.resultSec) t += `- Result: ${fmtTime(r.resultSec)}\n`;
  t += line('How it felt', [r.rpe && `effort ${r.rpe}/10`, r.note && `notes: "${r.note.replace(/\s+/g, ' ').trim()}"`]);
  const gym = c.gymOn(r.date);
  if (gym.length) t += `- Same day: ${gym.join(', ')}\n`;
  return t;
}

const restOn = (c, date) => (c.daily || []).find((d) => d.date === date)?.rhr || null;

// A planned run with no run data: skipped, missed, or still to do today.
function planText(w, today, c) {
  let t = `### ${longDate(w.date)} · ${c.typeName(w.type)}\n- Planned: ${w.km} km. ${w.steps.join('; ')}\n`;
  t += `- Done: ${w.status === 'skipped' ? `skipped${w.note ? ` ("${w.note}")` : ''}`
    : w.status === 'done' ? 'ticked off, no run data'
      : w.date === today ? 'not yet, it is today' : 'not done, nothing recorded'}\n`;
  const gym = c.gymOn(w.date);
  if (gym.length) t += `- Same day: ${gym.join(', ')}\n`;
  return t;
}

// Garmin's resting heart rate for each day from..to (and sleeping heart rate when Garmin sends it).
function dailyText(days, from, to, title) {
  const d = (days || []).filter((x) => x.date >= from && x.date <= to && (x.rhr || x.sleepHr));
  if (!d.length) return '';
  const avg = (k) => { const v = d.map((x) => x[k]).filter(Boolean); return v.length ? `${Math.round(v.reduce((a, b) => a + b, 0) / v.length)} bpm over ${v.length} day${v.length === 1 ? '' : 's'}` : null; };
  const sleep = d.some((x) => x.sleepHr);
  let t = `\n## Daily heart rate (from Garmin)${title}\n`;
  t += line('Average', [avg('rhr') && `resting ${avg('rhr')}`, sleep && `asleep ${avg('sleepHr')}`]);
  t += `\n| Date | Resting HR |${sleep ? ' Asleep HR |' : ''}\n|---|---|${sleep ? '---|' : ''}\n`;
  for (const x of [...d].reverse()) t += `| ${longDate(x.date)} | ${x.rhr ?? '-'} |${sleep ? ` ${x.sleepHr ?? '-'} |` : ''}\n`;
  return t;
}

// One session of other training (rowing, cardio, HIIT...).
function crossText(x, c) {
  const max = c.hr.max;
  const ofMax = (v) => (max ? ` (${Math.round((100 * v) / max)}% of max)` : '');
  let t = `### ${longDate(x.date)} · ${x.name === x.kind ? x.kind : `${x.name} (${x.kind}`}${x.name === x.kind ? ' (from Garmin)' : ', from Garmin)'}\n`;
  t += line('Done', [`time ${fmtTime(x.sec)}`, x.km && `${x.km} km`]);
  t += line('Heart rate', [x.hr && `average ${Math.round(x.hr)} bpm${ofMax(x.hr)}`, x.maxHr && `max ${Math.round(x.maxHr)} bpm${ofMax(x.maxHr)}`]);
  const z = c.zonesFor(x);
  if (z && z.total) t += `- Time in zones: ${z.sec.map((s, i) => `Z${i + 1} ${fmtTime(Math.round(s))} (${pct(s, z.total)}%)`).join(', ')}\n`;
  const f = c.effortsFor(x);
  if (f) t += `- Hard efforts above ${f.threshold} bpm (85% of max): ${f.count}. ${f.efforts.map((e) => `#${e.n} at ${fmtTime(e.start)}: ${fmtTime(e.sec)} above, average ${e.avgHr}, peak ${e.maxHr} (${e.pctMax}% of max)`).join('; ')}\n`;
  t += line('Other', [x.cal && `${Math.round(x.cal)} calories`, x.load && `training load ${Math.round(x.load)}`]);
  const gym = c.gymOn(x.date);
  if (gym.length) t += `- Planned that day: ${gym.join(', ')}\n`;
  return t;
}

// c: everything about you the app already knows (see app.js exportContext()).
export function buildExport(allRuns, choice, today, c) {
  const runs = pickRuns(allRuns, choice, today);
  const single = choice.startsWith('cross:') ? (c.cross || []).filter((x) => x.id === choice.slice(6)) : null;
  // Other training in the same stretch of time as the runs (none for a single run).
  const from = choice === 'weeks4' ? addDays(today, -27) : runs[0]?.date;
  const cross = single || (choice.startsWith('id:') || !from ? [] : (c.cross || []).filter((x) => x.date >= (choice === 'all' ? '0' : from) && x.date <= today));
  // Several runs: the whole stretch of time, so planned runs that weren't done show up too.
  const many = !single && !choice.startsWith('id:') && choice !== 'last';
  const plans = many && from ? (c.planned || []).filter((w) => w.date >= (choice === 'all' ? '0' : from) && w.date <= today) : [];
  const label = single ? 'One session of other training' : choice.startsWith('id:') ? 'One run' : CHOICES[choice].label;
  let t = `# My running data (from Runplan)\n\n`;
  t += single ? `Exported ${longDate(today)}. ${label}.\n` : `Exported ${longDate(today)}. ${label}: ${runs.length} run${runs.length === 1 ? '' : 's'}${runs.length ? `, ${longDate(runs[0].date)} to ${longDate(runs.at(-1).date)}` : ''}${cross.length ? `, plus ${cross.length} session${cross.length === 1 ? '' : 's'} of other training` : ''}.\n`;
  t += `Paces are minutes:seconds per km. Heart rate zones use heart rate reserve (resting to max).\n\n`;

  t += `## About me\n`;
  if (c.goal) t += `- Goal: ${c.goal}\n`;
  t += `- Plan: ${c.planLine}\n`;
  t += `- Fitness score (VDOT): ${c.vdot}. Predicted: ${c.predictions.map((p) => `${p.name} ${p.time}`).join(', ')}\n`;
  t += `- Training paces: ${c.paces.map((p) => `${p.name} ${p.text}`).join('; ')}\n`;
  t += `- Heart rate: max ${c.hr.max ?? 'not set'} (${c.hr.maxSource}), resting ${c.hr.rest} (${c.hr.restSource})${c.vo2 ? `. Garmin VO2 max ${c.vo2}` : ''}\n`;
  if (c.zones) t += `- Zones: ${c.zones.map((z, i) => `Z${i + 1} ${z.name.replace(/^Z\d /, '')} ${z.to ? `${z.from}-${z.to}` : `${z.from}+`}`).join(', ')}\n`;
  if (c.usualWeek) t += `- Usual week of gym and other training: ${c.usualWeek}\n`;
  t += '\n';

  if (many && (runs.length > 1 || plans.length)) {
    const km = runs.reduce((s, r) => s + (r.km || 0), 0);
    const timed = runs.filter((r) => r.sec && r.km);
    const sec = timed.reduce((s, r) => s + r.sec, 0), tkm = timed.reduce((s, r) => s + r.km, 0);
    const withHr = runs.filter((r) => r.hr && r.sec);
    const hrAvg = withHr.length ? withHr.reduce((s, r) => s + r.hr * r.sec, 0) / withHr.reduce((s, r) => s + r.sec, 0) : null;
    t += `## Summary\n- ${runs.length} run${runs.length === 1 ? '' : 's'}, ${Math.round(km * 10) / 10} km${sec ? `, ${fmtTime(sec)} running, average pace ${fmtPace(sec / tkm)} /km` : ''}${hrAvg ? `, average heart rate ${Math.round(hrAvg)} bpm` : ''}\n`;
    if (plans.length) {
      const n = (f) => plans.filter(f).length;
      const missed = n((w) => !w.status && w.date < today), skipped = n((w) => w.status === 'skipped'), todo = n((w) => !w.status && w.date === today);
      t += `- Planned runs in this time: ${plans.length}. Done ${n((w) => w.status === 'done')}, skipped ${skipped}, not done ${missed}${todo ? `, ${todo} still to do today` : ''}. Extra runs: ${runs.filter((r) => r.type === 'extra').length}\n`;
    }
    const z = c.zonesTotal(runs);
    if (z && z.total) t += `- Time in zones, all these runs: ${z.sec.map((s, i) => `Z${i + 1} ${pct(s, z.total)}%`).join(', ')}\n`;
    if (c.weeks.length) {
      t += `\n| Week | Starts | Planned km | Done km |\n|---|---|---|---|\n`;
      for (const w of c.weeks.filter((w) => w.end >= (runs[0]?.date || from) && w.start <= today)) t += `| ${w.n} | ${fmtDate(w.start)} | ${w.planned} | ${w.done} |\n`;
    }
    t += '\n';
  }

  if (!single && !many) {
    t += `## Run\n\n`;
    t += runs.length ? runs.map((r) => runText(r, c)).join('\n') : 'No runs yet.\n';
  }
  if (many) {
    // Every planned run in this time next to what was done, plus extra runs. Newest first.
    const ids = new Set(runs.map((r) => r.id));
    const items = [...runs.map((r) => ({ date: r.date, text: () => runText(r, c) })),
      ...plans.filter((w) => !ids.has(w.id)).map((w) => ({ date: w.date, text: () => planText(w, today, c) }))]
      .sort((a, b) => b.date.localeCompare(a.date));
    t += `## Planned vs done (newest first)\nEvery run in my plan for this time with what I actually did, plus runs I added.\n\n`;
    t += items.length ? items.map((x) => x.text()).join('\n') : 'No runs yet.\n';
  }
  const one = single ? single[0] : !many ? runs[0] : null;
  t += one ? dailyText(c.daily, addDays(one.date, -6), one.date, ', the 7 days up to this one')
    : many ? dailyText(c.daily, from, today, '') : '';
  if (cross.length) t += `${single ? '' : '\n'}## Other training${single ? '' : ' (newest first)'}\nRowing, cardio, HIIT and similar, recorded on a Garmin watch.${single ? '' : ' Not counted in the run numbers above.'}\n\n${[...cross].reverse().map((x) => crossText(x, c)).join('\n')}`;
  if (c.next.length) t += `\n## Coming up\n${c.next.map((w) => `- ${longDate(w.date)}: ${c.typeName(w.type)}, ${w.km} km`).join('\n')}\n`;
  if (c.raceDate) t += `\nRace day is ${longDate(c.raceDate)}, ${daysBetween(today, c.raceDate)} days from the export.\n`;
  const file = single ? `session-${single[0]?.date || today}` : choice.startsWith('id:') ? `run-${runs[0]?.date || today}` : `${CHOICES[choice].file}-${today}`;
  return { text: t, count: runs.length + (single ? single.length : 0), file: `Runplan-${file}.txt` };
}
