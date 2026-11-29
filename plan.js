// Builds a training plan. Pure functions only (no DOM, no storage) so it can be tested in Node.
import { addDays, weekday, mondayOf, daysBetween } from './dates.js';
import { DIST, paces, predict } from './vdot.js';

// Seconds per km for every zone used in steps.
export const DEFAULT_PEAK_LONG = { '5k': 12, '10k': 15, half: 19, marathon: 32 };

// opts.hmPace: your half marathon tempo pace (s/km); none = current predicted half marathon pace.
// opts.x4Pace: [fast, slow] guide for Norwegian 4x4 reps (s/km); you run them by heart rate.
export function zonePaces(vdot, goal, goalTime, opts = {}) {
  const p = paces(vdot);
  const goalPace = goalTime ? goalTime / (DIST[goal] / 1000) : predict(vdot, DIST[goal]) / (DIST[goal] / 1000);
  const x4 = opts.x4Pace || X4_PACE;
  return {
    ...p, easy: (p.easySlow + p.easyFast) / 2, jog: p.easySlow + 20,
    race5k: p.fiveK, goal: goalPace, race: goalPace,
    hill: p.interval * 1.2, // uphill is slower: only used to estimate distance, you run hills by effort
    hmp: opts.hmPace || predict(vdot, DIST.half) / (DIST.half / 1000),
    x4: (x4[0] + x4[1]) / 2, x4Fast: x4[0], x4Slow: x4[1],
  };
}
export const X4_PACE = [300, 330]; // 5:00 to 5:30 /km

// Per-goal settings: peak long run (km), weekly km range, taper weeks.
const GOALS = {
  '5k':     { peakLong: 12, minPeak: 20, maxPeak: 45, taper: 1, longStep: 1 },
  '10k':    { peakLong: 15, minPeak: 25, maxPeak: 50, taper: 1, longStep: 1 },
  half:     { peakLong: 19, minPeak: 35, maxPeak: 55, taper: 2, longStep: 1.5 },
  marathon: { peakLong: 32, minPeak: 40, maxPeak: 80, taper: 3, longStep: 2 },
};

export const TYPES = {
  easy:      { name: 'Easy run',        color: 'easy' },
  strides:   { name: 'Easy + strides',  color: 'easy' },
  long:      { name: 'Long run',        color: 'long' },
  fartlek:   { name: 'Fartlek',         color: 'tempo' },
  hills:     { name: 'Hill reps',       color: 'hills' },
  tempo:     { name: 'Tempo',           color: 'tempo' },
  intervals: { name: 'Intervals',       color: 'intervals' },
  pace:      { name: 'Race pace',       color: 'pace' },
  trial:     { name: '5K time trial',   color: 'trial' },
  fourx4:    { name: 'Norwegian 4x4',   color: 'intervals' },
  hmtempo:   { name: 'Half marathon pace tempo', color: 'pace' },
  shakeout:  { name: 'Shakeout',        color: 'easy' },
  race:      { name: 'Race day',        color: 'race' },
};
export const HARD = new Set(['fartlek', 'hills', 'tempo', 'intervals', 'pace', 'trial', 'race', 'fourx4', 'hmtempo']);
// Sessions you can put in the Wednesday rotation ('plan' keeps whatever the plan picked that week).
export const ROTATION_KINDS = ['fourx4', 'hmtempo', 'fartlek', 'tempo', 'hills', 'intervals', 'pace', 'plan'];
export const DEFAULT_ROTATION = ['fourx4', 'hmtempo', 'fartlek'];

const round = (x, step = 0.5) => Math.round(x / step) * step;
const lerp = (a, b, t) => a + (b - a) * t;
const pick = (arr, t) => arr[Math.min(arr.length - 1, Math.floor(t * arr.length))];

// Step helpers. Zones are resolved to paces at display time, so pace changes apply everywhere.
const warm = (km = 2) => ({ kind: 'warm', km, zone: 'easy' });
const cool = (km = 1.5) => ({ kind: 'cool', km, zone: 'easy' });
const run = (km, zone, label) => ({ kind: 'run', km, zone, label });
const reps = (n, work, rest) => ({ kind: 'reps', n, work, rest });

// Rough km of a step list, using a guessed pace for timed steps (fixed later by real paces).
export function stepsKm(steps, secPerKm) {
  const kmOf = (s) => s.kind === 'note' ? 0 : s.km ?? (s.min * 60) / secPerKm[s.zone];
  return steps.reduce((sum, s) => sum + (s.kind === 'reps' ? s.n * kmOf(s.work) + (s.n - 1) * kmOf(s.rest) : kmOf(s)), 0);
}

// Quality sessions by goal, phase and progress through the phase (t: 0 to 1).
function quality(kind, goal, phase, t) {
  const short = goal === '5k' || goal === '10k';
  if (kind === 'fartlek') {
    const n = Math.round(lerp(6, 10, t));
    return { type: 'fartlek', steps: [warm(), reps(n, { min: 1, zone: 'tenK' }, { min: 1, zone: 'jog' }), cool()] };
  }
  if (kind === 'hills') {
    // Base: short, punchy 60 s reps. Build: longer 90 s reps.
    const long = phase !== 'base';
    const n = Math.round(lerp(long ? 6 : 6, long ? 8 : 10, t));
    return { type: 'hills', steps: [warm(), reps(n, { min: long ? 1.5 : 1, zone: 'hill', label: 'Strong uphill, about 5K effort. Run tall, short quick steps' }, { min: long ? 2.5 : 2, zone: 'jog', label: 'Jog back down to the start' }), cool(),
      { kind: 'note', text: 'No hill nearby? Treadmill at 6 to 8% incline.' }] };
  }
  if (kind === 'intervals') {
    if (goal === '5k') {
      const [n, km] = pick([[8, 0.4], [6, 0.6], [5, 0.8], [6, 0.8]], t);
      return { type: 'intervals', steps: [warm(), reps(n, { km, zone: phase === 'peak' ? 'fiveK' : 'interval' }, { min: 1.5, zone: 'jog' }), cool()] };
    }
    const n = Math.round(lerp(4, 6, t));
    return { type: 'intervals', steps: [warm(), reps(n, { km: 1, zone: 'interval' }, { min: 2, zone: 'jog' }), cool()] };
  }
  if (kind === 'tempo') {
    const [n, min] = pick([[3, 8], [3, 10], [2, 15], [1, 25]], t);
    const work = { min, zone: 'threshold' };
    return { type: 'tempo', steps: n === 1 ? [warm(), { kind: 'run', ...work }, cool()] : [warm(), reps(n, work, { min: 2, zone: 'jog' }), cool()] };
  }
  if (kind === 'fourx4') {
    // Norwegian 4x4: 35 minutes. Reps go by heart rate (85 to 95% of max); the pace is only a guide.
    return { type: 'fourx4', steps: [{ kind: 'warm', min: 6, zone: 'easy' },
      reps(4, { min: 4, zone: 'x4', label: 'Hard but even: heart rate up to Z4 and hold it there' }, { min: 3, zone: 'jog', label: 'Easy jog' }),
      { kind: 'cool', min: 4, zone: 'easy' }] };
  }
  if (kind === 'hmtempo') {
    // Same shape and distance as a tempo run, at your half marathon tempo pace.
    const t2 = quality('tempo', goal, phase, t);
    const swap = (s) => (s.zone === 'threshold' ? { ...s, zone: 'hmp' } : s);
    return { type: 'hmtempo', steps: t2.steps.map((s) => (s.kind === 'reps' ? { ...s, work: swap(s.work) } : swap(s))) };
  }
  if (kind === 'pace') {
    if (short) {
      const [n, km] = goal === '5k' ? pick([[5, 1], [4, 1.2], [3, 1.6]], t) : pick([[4, 2], [3, 3], [2, 4]], t);
      return { type: 'pace', steps: [warm(), reps(n, { km, zone: 'goal' }, { min: 2, zone: 'jog' }), cool()] };
    }
    const [n, km] = goal === 'marathon' ? pick([[2, 5], [2, 7], [1, 14]], t) : pick([[2, 3], [3, 3], [2, 5], [1, 8]], t);
    const work = { km, zone: 'goal' };
    return { type: 'pace', steps: n === 1 ? [warm(), { kind: 'run', ...work }, cool()] : [warm(), reps(n, work, { min: 3, zone: 'jog' }), cool()] };
  }
  if (kind === 'sharpen') {
    return goal === '5k'
      ? { type: 'intervals', steps: [warm(), reps(6, { km: 0.4, zone: 'fiveK' }, { min: 1.5, zone: 'jog' }), cool()] }
      : { type: 'pace', steps: [warm(), reps(4, { km: 1, zone: 'goal' }, { min: 2, zone: 'jog' }), cool()] };
  }
  if (kind === 'trial') {
    return { type: 'trial', steps: [warm(2), run(5, 'race5k', 'Time trial, steady effort you can hold'), cool(1)] };
  }
  throw new Error('Unknown session ' + kind);
}

// Shrink the main set of a session (not warm-up, cool-down or a time trial) until it fits the km budget.
// Quality session rotation (Wednesdays by default): the week's quality session goes on that day and takes the
// next kind in your list. It runs after a week is sized, so nothing else changes; only that session's length can
// differ (a 4x4 is about 6 km). The list follows the calendar (the week of the start date takes the first kind),
// so rebuilding never restarts it. 5K time trials stay. The original session is kept on it (orig), so the
// rotation can be changed or turned off later without rebuilding.
export function rotateWorkouts(workouts, start, phase, t, profile, zp) {
  const rot = profile.rotation;
  if (!rot?.kinds?.length) return;
  const slotDate = addDays(start, rot.day ?? 2);
  if (slotDate < (rot.from || '0000')) return;
  let slot = workouts.find((w) => w.date === slotDate);
  if (!slot) return;
  if (!HARD.has(slot.type)) {
    // That day has an easy run: swap days with the week's quality session (each keeps its distance).
    const h = workouts.find((w) => HARD.has(w.type) && w.type !== 'trial');
    if (!h) return;
    [slot.id, h.id, slot.date, h.date] = [h.id, slot.id, h.date, slot.date];
    h.swap = { id: slot.id, date: slot.date };
    slot = h;
  }
  if (slot.type === 'trial') return;
  // Your own pick for that day (tap "Swap it" on the session) beats the list.
  const kind = rot.picks?.[slotDate] || rot.kinds[Math.floor(daysBetween(mondayOf(rot.from), start) / 7) % rot.kinds.length];
  slot.orig = { type: slot.type, steps: slot.steps, km: slot.km };
  slot.rotated = true;
  if (kind === 'plan' || kind === slot.type) return;
  const s = kind === 'fourx4' ? quality('fourx4', profile.goal, phase, t) : fit(quality(kind, profile.goal, phase, t), slot.km, zp);
  // Shorter than the session it replaces: a longer cool-down keeps the week's km (not the 4x4, which is 35 min).
  const short = slot.km - stepsKm(s.steps, zp);
  if (kind !== 'fourx4' && short >= 0.25) s.steps = s.steps.map((x) => (x.kind === 'cool' && x.km != null ? { ...x, km: round(x.km + short) } : x));
  Object.assign(slot, { type: s.type, steps: s.steps, km: round(stepsKm(s.steps, zp)) });
}

// Puts a week's rotated session back as the plan had it (and swaps days back if it moved).
export function unrotateWorkouts(workouts) {
  for (const w of workouts.filter((x) => x.orig)) {
    Object.assign(w, w.orig);
    if (w.swap) {
      const other = workouts.find((x) => x.id === w.swap.id);
      if (other) [w.id, other.id, w.date, other.date] = [other.id, w.id, other.date, w.date];
    }
    delete w.orig; delete w.rotated; delete w.swap;
  }
}

// Changes the rotation on the plan you already have: only coming sessions you haven't logged change,
// nothing is rebuilt. With no rotation in the profile, the original sessions come back.
export function applyRotation(plan, profile, logs, today) {
  const zp = zonePaces(profile.vdot, profile.goal, profile.paceFrom === 'fitness' ? null : profile.goalTime, { hmPace: profile.hmPace, x4Pace: profile.x4Pace });
  const weeks = plan.weeks.map((w) => ({ ...w, workouts: w.workouts.map((x) => ({ ...x })) }));
  weeks.forEach((wk) => {
    if (addDays(wk.start, 6) < today || wk.race || wk.phase === 'taper') return;
    const open = (x) => x.date >= today && !logs[x.id];
    // Only touch a week whose rotated session (and any run it swapped with) is still to come.
    const touched = wk.workouts.filter((x) => x.orig || x.rotated);
    if (touched.some((x) => !open(x) || (x.swap && !open(wk.workouts.find((y) => y.id === x.swap.id) || x)))) return;
    unrotateWorkouts(wk.workouts);
    const same = weeks.filter((x) => x.phase === wk.phase);
    const t = same.length > 1 ? same.indexOf(wk) / (same.length - 1) : 0;
    const before = wk.workouts.map((x) => x.id + x.date);
    const probe = wk.workouts.map((x) => ({ ...x }));
    rotateWorkouts(probe, wk.start, wk.phase, t, profile, zp);
    // Leave a week alone if the new session would land on, or move, a run you've already done or that's past.
    if (probe.some((x, i) => (x.id + x.date !== before[i] || x.rotated) && !open(wk.workouts[i]))) return;
    wk.workouts = probe.sort((a, b) => a.date.localeCompare(b.date));
    wk.km = round(wk.workouts.reduce((sum, x) => sum + x.km, 0));
  });
  return { ...plan, weeks };
}

export function fit(session, budgetKm, zp) {
  if (session.type === 'trial' || stepsKm(session.steps, zp) <= budgetKm) return session;
  let best = session;
  for (const scale of [0.85, 0.7, 0.55, 0.4]) {
    best = { ...session, steps: session.steps.map((s) => {
      if (s.kind === 'reps') {
        // Short reps (1 km or 3 min and under) keep at least 3 reps, longer ones at least 2.
        const minN = (s.work.km ?? 0) <= 1 && (s.work.min ?? 0) <= 3 ? 3 : 2;
        const n = Math.round(s.n * scale);
        if (n >= minN) return { ...s, n };
        if (minN === 3) return { ...s, n: Math.min(3, s.n) };
        return { ...s, n: 2, work: shrinkWork(s.work, (s.n * scale) / 2) };
      }
      return s.kind === 'run' ? { ...s, ...shrinkWork(s, scale) } : s;
    }) };
    if (stepsKm(best.steps, zp) <= budgetKm) break;
  }
  return best;
}

const shrinkWork = (w, scale) => w.min
  ? { ...w, min: Math.max(5, Math.round(w.min * scale)) }
  : { ...w, km: Math.max(0.4, round(w.km * scale, w.km < 2 ? 0.1 : 0.5)) };

// Choose the best days for hard sessions: not next to each other or the long run,
// and away from other training (gym legs, football) where possible.
export function chooseHardDays(runDays, longDay, otherDays, count) {
  const options = runDays.filter((d) => d !== longDay);
  const near = (a, b) => Math.abs(a - b) === 1 || Math.abs(a - b) === 6;
  const cost = (set) => {
    let c = 0;
    for (const d of set) {
      if (d === (longDay + 6) % 7) c += 3;     // day before long run
      if (d === (longDay + 1) % 7) c += 2;     // day after long run
      if (otherDays.includes(d)) c += 2;       // same day as other training
      if (otherDays.includes((d + 6) % 7)) c += 1; // day after other training
    }
    for (let i = 0; i < set.length; i++) for (let j = i + 1; j < set.length; j++) if (near(set[i], set[j])) c += 5;
    return c;
  };
  const combos = (arr, k) => k === 0 ? [[]] : arr.flatMap((x, i) => combos(arr.slice(i + 1), k - 1).map((r) => [x, ...r]));
  let best = null;
  for (const set of combos(options, Math.min(count, options.length))) {
    const c = cost(set);
    if (!best || c < best.c) best = { set, c };
  }
  // Two hard days that would have to be back to back: do one instead.
  if (best && count === 2 && best.c >= 5) return chooseHardDays(runDays, longDay, otherDays, 1);
  return best ? best.set : [];
}

function phasesFor(n, taper) {
  const rest = n - taper;
  const base = Math.max(1, Math.round(rest * 0.35));
  const build = Math.max(1, Math.round(rest * 0.4));
  const peak = Math.max(0, rest - base - build);
  return [...Array(base).fill('base'), ...Array(build).fill('build'), ...Array(peak).fill('peak'), ...Array(taper).fill('taper')];
}

/**
 * profile: { goal, raceDate, vdot, goalTime, weeklyKm, longestKm, runDays[], longRunDay, otherDays[], timeTrials }
 * startDate: first day of the plan (any day; week 1 starts on its Monday)
 * weekOffset: number added to week numbers (used when rebuilding part of a plan)
 */
export function buildPlan(profile, startDate, weekOffset = 0) {
  // Your own target for the longest run overrides the default for the goal.
  const g = { ...GOALS[profile.goal], ...(profile.peakLong ? { peakLong: profile.peakLong } : {}) };
  const zp = zonePaces(profile.vdot, profile.goal, profile.paceFrom === 'fitness' ? null : profile.goalTime, { hmPace: profile.hmPace, x4Pace: profile.x4Pace });
  const first = mondayOf(startDate);
  const raceMonday = mondayOf(profile.raceDate);
  const n = daysBetween(first, raceMonday) / 7 + 1;
  if (n < 3) throw new Error('The race is less than 3 weeks away. Pick a later race date.');

  const runDays = [...new Set(profile.runDays)].sort((a, b) => a - b);
  if (profile.goal === 'marathon' && runDays.length < 3) throw new Error('Marathon plans need at least 3 run days.');
  if (runDays.length < 2) throw new Error('Pick at least 2 run days.');
  const longDay = runDays.includes(profile.longRunDay) ? profile.longRunDay : runDays[runDays.length - 1];
  const other = profile.otherDays || [];

  const startKm = Math.max(10, profile.weeklyKm || 0);
  // The long run is at most half the week, so the peak week must be at least twice the longest run.
  const peakKm = Math.max(g.peakLong * 2, Math.min(g.maxPeak, Math.max(g.minPeak, startKm * 1.6, startKm)));
  let level = startKm;
  let long = Math.max(5, Math.min(profile.longestKm || 6, g.peakLong));

  const phases = phasesFor(n, g.taper);
  const phaseLen = (p) => phases.filter((x) => x === p).length;
  const phaseIdx = (i) => phases.slice(0, i).filter((x) => x === phases[i]).length;
  const nonTaper = n - g.taper;
  // Long run grows so it peaks at the end of the peak phase.
  // Weeks that build (not recovery, not taper): the long run and weekly km grow on these.
  const building = Array.from({ length: nonTaper }, (_, i) => i).filter((i) => i > 0 && !(i % 4 === 3 && i < nonTaper - 1)).length || 1;
  // Grow fast enough to reach the longest run (it can be 55% of a peak week), but never more than 12% a week.
  // The long run is at most half the week (55% at the peak), so midweek runs keep their share.
  const longShare = (phase) => (phase === 'peak' ? 0.55 : 0.5);
  const rate = Math.min(0.12, Math.max(0.08, Math.pow(g.peakLong / longShare('peak') / startKm, 1 / building) - 1));
  // Reach the longest run about 3 build weeks before the taper, so it's repeated rather than done once.
  const longStep = Math.min(2, Math.max(0.5, (g.peakLong - long) / Math.max(1, building - 3)));

  const weeks = [];
  let lastNormal = 0, lastLong = 0, prevLong = 0;
  for (let i = 0; i < n; i++) {
    const phase = phases[i];
    const start = addDays(first, i * 7);
    const t = phaseLen(phase) > 1 ? phaseIdx(i) / (phaseLen(phase) - 1) : 1;
    const isRaceWeek = i === n - 1;
    const recovery = phase !== 'taper' && i % 4 === 3 && i < nonTaper - 1;
    const partWeek = i === 0 && weekday(startDate) > 0 && !isRaceWeek; // plan starts mid-week

    let km, longKm;
    if (phase === 'taper') {
      km = isRaceWeek ? level * 0.5 : level * (g.taper === 3 && i === n - 3 ? 0.85 : 0.7);
      longKm = isRaceWeek ? 0 : round(g.peakLong * (i === n - 3 ? 0.8 : 0.65));
    } else if (recovery) {
      km = level * 0.8;
      longKm = round(long * 0.75);
    } else {
      if (i > 0) { level = Math.min(peakKm, level * (1 + rate)); long = Math.min(g.peakLong, long + longStep); }
      // The long run leads: the week grows to carry it.
      level = Math.max(level, long / longShare(phase));
      km = level;
      longKm = round(long);
    }
    // The long run's share of the week is capped (see longShare).
    longKm = Math.min(longKm, Math.max(6, round(km * longShare(phase))));
    // And never more than 2 km longer than the last long run.
    if (prevLong) longKm = Math.min(longKm, prevLong + 2);

    // Which sessions this week.
    let hard = [];
    if (isRaceWeek) hard = [];
    else if (recovery) hard = [profile.timeTrials !== false && daysBetween(start, profile.raceDate) > 13 ? 'trial' : 'fartlek'];
    else if (phase === 'base') hard = runDays.length >= 4 && t > 0.5 ? [i % 2 ? 'hills' : 'fartlek', 'tempo'] : [i % 2 ? 'hills' : 'fartlek'];
    else if (phase === 'build') {
      const fast = i % 3 === 0 ? 'hills' : 'intervals';
      hard = runDays.length >= 4 ? [fast, 'tempo'] : [i % 2 ? 'tempo' : fast];
    }
    else if (phase === 'peak') hard = runDays.length >= 4 ? ['pace', i % 2 ? 'intervals' : 'tempo'] : ['pace'];
    else hard = ['sharpen'];
    // Easy runs grow with the long run: about a third of it, between 3 and 8 km.
    const easyFloor = Math.min(8, Math.max(3, round(longKm * 0.35)));
    // Under 25 km a week, one hard session is plenty.
    if (hard.length === 2 && km < 25) hard = [hard[0]];

    const workouts = [];
    const add = (day, w) => {
      const date = addDays(start, day);
      workouts.push({ id: `w${i + 1 + weekOffset}-${day}`, date, ...w, km: round(w.km ?? stepsKm(w.steps, zp)) });
    };

    if (isRaceWeek) {
      const raceDay = weekday(profile.raceDate);
      const before = runDays.filter((d) => d < raceDay - 1).slice(-2);
      before.forEach((d, k) => add(d, k === before.length - 1
        ? { type: 'strides', steps: [run(5, 'easy'), { kind: 'note', text: '4 x 20 s strides, relaxed and quick' }] }
        : { type: 'easy', steps: [run(round(Math.min(8, km / 3)), 'easy')] }));
      if (raceDay > 0) add(raceDay - 1, { type: 'shakeout', steps: [run(3, 'easy', 'Very easy, legs loose')] });
      add(raceDay, { type: 'race', steps: [run(DIST[profile.goal] / 1000, 'race', 'Race! Start controlled, finish strong')] });
    } else if (partWeek) {
      // Rest of this week only: easy settling-in runs, plus the long run if its day is still to come.
      const easyKm = Math.min(8, Math.max(3, round(km / runDays.length)));
      for (const d of runDays.filter((x) => x >= weekday(startDate))) {
        add(d, d === longDay ? longRun(longKm, phase, profile.goal, i) : { type: 'easy', steps: [run(easyKm, 'easy', 'Settling-in run')] });
      }
    } else {
      add(longDay, longRun(longKm, phase, profile.goal, i));
      const hardDays = chooseHardDays(runDays, longDay, other, hard.length).sort((a, b) => a - b);
      let easyDays = runDays.filter((d) => d !== longDay && !hardDays.includes(d));
      // Hard sessions shrink to fit the week, leaving room for proper easy runs.
      const perSession = (km - longKm - easyDays.length * easyFloor) / Math.max(1, hardDays.length);
      hardDays.forEach((d, k) => add(d, fit(quality(hard[k], profile.goal, phase, t), perSession, zp)));
      const used = workouts.reduce((s, w) => s + w.km, 0);
      // Not enough km left for proper easy runs: run fewer days this week instead.
      // Keep every run day you picked; only recovery weeks drop runs (below).
      const each = easyDays.length ? Math.min(12, Math.max(easyFloor, round((km - used) / easyDays.length))) : 0;
      easyDays.forEach((d, k) => add(d, k === 0 && phase !== 'taper' && !recovery
        ? { type: 'strides', steps: [run(each, 'easy'), { kind: 'note', text: '6 x 20 s strides at the end' }] }
        : { type: 'easy', steps: [run(each, 'easy')] }));
    }

    // Safety cap: a normal week is never more than 10% above the last normal week.
    const normal = !isRaceWeek && !recovery && phase !== 'taper' && !partWeek;
    const total = () => workouts.reduce((s, w) => s + w.km, 0);
    const cap = lastNormal * (1.02 + rate);
    const shorten = (w, toKm) => {
      const cut = Math.min(round(total() - cap), w.km - toKm);
      if (cut <= 0) return;
      w.steps = [{ ...w.steps[0], km: round(w.steps[0].km - cut) }, ...w.steps.slice(1)];
      w.km = round(stepsKm(w.steps, zp));
    };
    const easies = () => workouts.filter((w) => w.type === 'easy' || w.type === 'strides');
    if (normal && lastNormal && total() > cap) {
      // Trim in order: easy runs down to their floor, the second hard session, the long run, then easy runs to 3 km.
      easies().forEach((e) => shorten(e, easyFloor));
      const hardOnes = workouts.filter((w) => HARD.has(w.type));
      if (total() > cap && hardOnes.length > 1) {
        const h = hardOnes[1];
        const easyKm = Math.max(easyFloor, round(h.km - (total() - cap)));
        Object.assign(h, { type: 'easy', steps: [run(easyKm, 'easy')], km: easyKm });
      }
      const lr = workouts.find((w) => w.type === 'long');
      if (lr && total() > cap) shorten(lr, lastLong);
      if (total() > cap) easies().forEach((e) => shorten(e, 3));
    }
    // A recovery week is lighter than the last normal week but keeps every run: shorten the long run, then easy runs.
    if (recovery && lastNormal && total() > lastNormal * 0.85) {
      const target = lastNormal * 0.85;
      const lr = workouts.find((w) => w.type === 'long');
      const cutTo = (w, toKm) => {
        const cut = Math.min(round(total() - target), w.km - toKm);
        if (cut > 0) { w.steps = [{ ...w.steps[0], km: round(w.steps[0].km - cut) }, ...w.steps.slice(1)]; w.km = round(stepsKm(w.steps, zp)); }
      };
      if (lr) cutTo(lr, round(lastLong * (workouts.some((w) => w.type === 'trial') ? 0.5 : 0.6)));
      easies().forEach((e) => cutTo(e, 3));
    }
    if (normal) { lastNormal = total(); lastLong = workouts.find((w) => w.type === 'long')?.km ?? lastLong; }

    if (!recovery && phase !== 'taper') prevLong = Math.max(prevLong, workouts.find((w) => w.type === 'long')?.km || 0);

    // Starting mid-week: drop the runs on days already gone.
    if (i === 0) for (let k = workouts.length - 1; k >= 0; k--) if (workouts[k].date < startDate) workouts.splice(k, 1);

    if (!isRaceWeek && phase !== 'taper' && !partWeek) rotateWorkouts(workouts, start, phase, t, profile, zp);

    workouts.sort((a, b) => a.date.localeCompare(b.date));
    weeks.push({
      n: i + 1 + weekOffset, start, phase, recovery, race: isRaceWeek,
      km: round(workouts.reduce((s, w) => s + w.km, 0)), workouts,
    });
  }
  return { goal: profile.goal, raceDate: profile.raceDate, created: startDate, weeks };
}

function longRun(km, phase, goal, i) {
  // In the peak phase every other long run finishes at goal pace (half and marathon only).
  if (phase === 'peak' && (goal === 'half' || goal === 'marathon') && i % 2 === 0 && km >= 12) {
    const fast = goal === 'half' ? 4 : 8;
    return { type: 'long', km, steps: [run(km - fast, 'easy'), run(fast, 'goal', 'Finish at race pace')] };
  }
  return { type: 'long', km, steps: [run(km, 'easy', 'Conversational pace')] };
}
