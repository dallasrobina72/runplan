// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { vdotFromRace, predict, paces, parseTime, fmtTime, fmtPace } from '../vdot.js';
import { buildPlan, HARD, chooseHardDays } from '../plan.js';
import { rebuild, paceCheck, volumeCheck, weekStats, vdotFromResult } from '../adapt.js';
import { applyRuns } from '../sync.js';
import { addDays, weekday, daysBetween, mondayOf } from '../dates.js';

const dallas = {
  goal: 'half', raceDate: '2027-02-28', vdot: 43.4, goalTime: null, weeklyKm: 20, longestKm: 10,
  runDays: [1, 3, 5, 6], longRunDay: 6, otherDays: [0, 2, 4], timeTrials: true,
};

test('VDOT matches the published Daniels table', () => {
  const v = vdotFromRace(5000, 19 * 60 + 57);
  assert.ok(Math.abs(v - 50) < 0.3, `got ${v}`);
  assert.ok(Math.abs(predict(50, 21097.5) - (91 * 60 + 35)) < 30); // 1:31:35
  const p = paces(50);
  assert.ok(Math.abs(p.threshold - 255) < 4); // 4:15 /km
  assert.ok(Math.abs(p.interval - 235) < 4); // 3:55 /km
});

test('time parsing', () => {
  assert.equal(parseTime('22:30'), 1350);
  assert.equal(parseTime('1:45:00'), 6300);
  assert.equal(parseTime('abc'), null);
  assert.equal(fmtTime(6300), '1:45:00');
});

test('dates survive daylight saving changes', () => {
  assert.equal(addDays('2027-03-27', 2), '2027-03-29');
  assert.equal(addDays('2026-10-24', 7), '2026-10-31');
  assert.equal(weekday('2027-02-28'), 6);
  assert.equal(mondayOf('2026-11-07'), '2026-11-02');
});

test('Dallas half marathon plan: shape', () => {
  const plan = buildPlan(dallas, '2026-11-09');
  assert.equal(plan.weeks.length, 16);
  assert.equal(plan.weeks[0].start, '2026-11-09');
  const last = plan.weeks.at(-1).workouts.at(-1);
  assert.equal(last.type, 'race');
  assert.equal(last.date, '2027-02-28');
  assert.equal(last.km, 21);
});

const profiles = [];
for (const goal of ['5k', '10k', 'half', 'marathon'])
  for (const runDays of [[1, 4], [1, 3, 6], [1, 3, 5, 6], [0, 1, 3, 5, 6], [0, 1, 2, 3, 4, 5]])
    for (const raceDate of ['2027-02-28', '2027-02-27', '2027-03-03', '2027-04-25'])
      for (const weeklyKm of [0, 15, 40])
        if (!(goal === 'marathon' && runDays.length < 3)) profiles.push({ ...dallas, goal, runDays, longRunDay: runDays.at(-1), raceDate, weeklyKm, longestKm: weeklyKm / 3 });

test(`plan rules hold for ${profiles.length} different setups`, () => {
  for (const p of profiles) {
    const plan = buildPlan(p, '2026-11-09');
    const tag = JSON.stringify({ g: p.goal, d: p.runDays, r: p.raceDate, k: p.weeklyKm });
    let lastNormal = null;
    const all = plan.weeks.flatMap((w) => w.workouts);
    for (const w of plan.weeks) {
      const dates = w.workouts.map((x) => x.date);
      assert.equal(new Set(dates).size, dates.length, `two runs on one day ${tag}`);
      for (const x of w.workouts) {
        assert.ok(x.date >= w.start && x.date <= addDays(w.start, 6), `run outside its week ${tag}`);
        assert.ok(x.date <= p.raceDate, `run after race ${tag}`);
        assert.ok(Number.isFinite(x.km) && x.km > 0, `bad km ${x.km} ${tag}`);
        assert.ok(x.steps.length > 0);
      }
      const long = w.workouts.find((x) => x.type === 'long');
      if (long && p.runDays.length >= 3) assert.ok(long.km <= w.km * 0.6 + 0.5, `long run too big a share in week ${w.n} ${tag}`);
      // Normal weeks never jump more than 15% over the previous normal week.
      if (!w.recovery && w.phase !== 'taper') {
        if (lastNormal && p.weeklyKm >= 15) assert.ok(w.km <= lastNormal * 1.15 + 1.5, `week ${w.n} ${w.km} vs ${lastNormal} ${tag}`);
        lastNormal = w.km;
      }
    }
    // Never two hard sessions on consecutive days.
    const hard = all.filter((x) => HARD.has(x.type)).map((x) => x.date).sort();
    for (let i = 1; i < hard.length; i++) assert.ok(daysBetween(hard[i - 1], hard[i]) > 1, `hard days back to back ${hard[i - 1]} ${hard[i]} ${tag}`);
  }
});

test('hard days avoid other training where possible', () => {
  // Runs Tue Thu Sat Sun, long Sun, football Mon Wed Fri: best hard days are Tue and Thu? Both follow an other day,
  // but Sat is the day before the long run, so Tue + Thu is the least bad.
  assert.deepEqual(chooseHardDays([1, 3, 5, 6], 6, [0, 2, 4], 2).sort(), [1, 3]);
  // No other training: Tue and Thu, away from Sun long run.
  assert.deepEqual(chooseHardDays([1, 2, 3, 6], 6, [], 2).sort(), [1, 3]);
});

test('race too close, or too few days for a marathon, is refused', () => {
  assert.throws(() => buildPlan({ ...dallas, raceDate: '2026-11-15' }, '2026-11-09'));
  assert.throws(() => buildPlan({ ...dallas, goal: 'marathon', runDays: [2, 6] }, '2026-11-09'));
});

test('rebuild keeps past weeks and the race date, uses real volume', () => {
  const plan = buildPlan(dallas, '2026-11-09');
  const logs = {};
  // Ran only half of weeks 1 and 2.
  for (const w of plan.weeks.slice(0, 2)) for (const x of w.workouts.slice(0, 2)) logs[x.id] = { status: 'done', km: x.km };
  const t = '2026-11-25'; // Wednesday of week 3
  const vc = volumeCheck(plan, logs, [], t);
  assert.equal(vc.direction, 'under');
  const re = rebuild(dallas, plan, logs, [], t);
  assert.equal(re.weeks.length, 16);
  assert.deepEqual(re.weeks.slice(0, 3), plan.weeks.slice(0, 3));
  assert.deepEqual(re.weeks.map((w) => w.n), Array.from({ length: 16 }, (_, i) => i + 1));
  assert.equal(re.weeks.at(-1).workouts.at(-1).date, '2027-02-28');
  assert.ok(re.weeks[3].km < plan.weeks[4].km, 'rebuilt weeks start lower');
  assert.ok(re.weeks[3].start === '2026-11-30');
});

test('pace check suggests faster after 3 easy-feeling sessions', () => {
  const plan = buildPlan(dallas, '2026-11-09');
  const hard = plan.weeks.flatMap((w) => w.workouts).filter((x) => HARD.has(x.type) && x.type !== 'trial').slice(0, 3);
  const logs = Object.fromEntries(hard.map((x) => [x.id, { status: 'done', km: x.km, rpe: 4 }]));
  assert.equal(paceCheck(plan, logs).change, 1);
  assert.equal(paceCheck(plan, logs, hard[2].id), null, 'not asked twice');
  logs[hard[0].id].rpe = 9; logs[hard[1].id].rpe = 9;
  assert.equal(paceCheck(plan, logs).change, -1);
});

test('time trial result gives a sensible fitness score', () => {
  assert.ok(Math.abs(vdotFromResult(5, 22 * 60 + 30) - 43.4) < 0.2);
  assert.equal(vdotFromResult(1, 300), null);
});

test('sync matches runs to planned days and never imports twice', () => {
  const plan = buildPlan(dallas, '2026-11-09');
  const state = { plan, logs: {}, extras: [], sync: { imported: [] } };
  const firstRun = plan.weeks[0].workouts[0];
  const runs = [
    { extId: '1', date: firstRun.date, km: 6.2, sec: 2000 },
    { extId: '2', date: '2026-11-09', km: 3, sec: 1100 }, // Monday: nothing planned
  ];
  assert.deepEqual(applyRuns(state, runs), { matched: 1, extra: 1, updated: 0 });
  assert.equal(state.logs[firstRun.id].km, 6.2);
  assert.deepEqual(applyRuns(state, runs), { matched: 0, extra: 0, updated: 2 });
  assert.equal(state.extras.length, 1, 'not added twice');
  assert.equal(weekStats(plan.weeks[0], state.logs, state.extras).done, 9.2);
  // A later sync brings in heart rate for a run already imported.
  applyRuns(state, [{ ...runs[0], hr: 151, maxHr: 172 }]);
  assert.equal(state.logs[firstRun.id].hr, 151);
  assert.equal(state.logs[firstRun.id].maxHr, 172);
  // Deleted runs stay deleted.
  state.extras = [];
  delete state.logs[firstRun.id];
  assert.deepEqual(applyRuns(state, runs), { matched: 0, extra: 0, updated: 0 });
  assert.equal(state.extras.length, 0);
});

import { ensureTraining, sessionsOn, hardDays, addSession, moveSession, removeSession, applyHardDays } from '../training.js';

test('gym template: hard days, one-off changes, moves', () => {
  const S = { profile: { otherDays: [] } };
  const T = ensureTraining(S);
  T.week[0].push('Leg day');        // Mon
  T.week[2].push('Chest & Biceps'); // Wed (not hard)
  T.week[3].push('Plyometrics');    // Thu
  assert.deepEqual(hardDays(T), [0, 3]);
  // 9 Nov 2026 is a Monday
  assert.deepEqual(sessionsOn(T, '2026-11-09'), ['Leg day']);
  moveSession(T, '2026-11-09', '2026-11-10', 'Leg day');
  assert.deepEqual(sessionsOn(T, '2026-11-09'), []);
  assert.deepEqual(sessionsOn(T, '2026-11-10'), ['Leg day']);
  assert.deepEqual(sessionsOn(T, '2026-11-16'), ['Leg day'], 'next Monday keeps the usual week');
  addSession(T, '2026-11-11', 'Plyometrics');
  assert.deepEqual(sessionsOn(T, '2026-11-11'), ['Chest & Biceps', 'Plyometrics']);
  removeSession(T, '2026-11-11', 'Chest & Biceps');
  assert.deepEqual(sessionsOn(T, '2026-11-11'), ['Plyometrics']);
  applyHardDays(T, [3, 5]);
  assert.deepEqual(hardDays(T), [3, 5]);
  assert.deepEqual(T.week[0], [], 'unticked day loses its hard session');
});

test('plan keeps hard runs off leg and plyo days', () => {
  const plan = buildPlan({ ...dallas, weeklyKm: 30, runDays: [1, 2, 3, 5, 6], longRunDay: 6, otherDays: [0, 4] }, '2026-11-09');
  for (const x of plan.weeks.flatMap((w) => w.workouts).filter((x) => HARD.has(x.type) && x.type !== 'race')) {
    const d = weekday(x.date);
    assert.ok(![0, 4].includes(d), `hard run on a hard training day ${x.date}`);
  }
});

test('starting mid-week drops the days already gone', () => {
  const plan = buildPlan(dallas, '2026-11-07'); // Saturday
  assert.equal(plan.weeks.length, 17);
  assert.equal(plan.weeks[0].start, '2026-11-02');
  assert.ok(plan.weeks[0].workouts.length > 0);
  assert.ok(plan.weeks[0].workouts.every((w) => w.date >= '2026-11-07'));
  assert.equal(plan.weeks[0].km, plan.weeks[0].workouts.reduce((s, w) => s + w.km, 0));
  assert.equal(volumeCheck(plan, {}, [{ date: '2026-11-06', km: 30 }], '2026-11-10'), null, 'no rebuild nag after a part week');
});

import { clashFor, swapOption } from '../training.js';
import { runList, filterRuns, records, averages, compare } from '../analysis.js';

test('football the day before a hard run: clash found and a safe easy run offered', () => {
  const plan = buildPlan({ ...dallas, weeklyKm: 30, runDays: [1, 3, 5, 6], longRunDay: 6, otherDays: [] }, '2026-11-09');
  const S = { profile: { otherDays: [] } };
  const T = ensureTraining(S);
  const wk = plan.weeks[1];
  const hard = wk.workouts.find((w) => HARD.has(w.type));
  addSession(T, addDays(hard.date, -1), 'Football');
  const c = clashFor(T, hard, HARD);
  assert.equal(c.when, 'after');
  const swap = swapOption(T, hard, wk, HARD, '2026-11-01');
  assert.ok(swap, 'an easy run to swap with');
  assert.equal(clashFor(T, { ...hard, date: swap.date }, HARD), null, 'swapped date is clear');
  // Long run is fine the day after, but not the same day.
  const long = wk.workouts.find((w) => w.type === 'long');
  addSession(T, addDays(long.date, -1), 'Football');
  assert.equal(clashFor(T, long, HARD), null);
  addSession(T, long.date, 'Padel');
  assert.equal(clashFor(T, long, HARD).when, 'same');
});

test('hill reps appear in the plan', () => {
  const plan = buildPlan(dallas, '2026-11-09');
  const hills = plan.weeks.flatMap((w) => w.workouts).filter((w) => w.type === 'hills');
  assert.ok(hills.length >= 2, `got ${hills.length}`);
  assert.ok(hills.every((w) => w.km > 3 && w.km < 12));
});

test('records, filters and averages', () => {
  const runs = [
    { date: '2026-10-01', type: 'extra', km: 5.0, sec: 1500, hr: 160 },
    { date: '2026-10-20', type: 'trial', km: 9, sec: 2900, resultSec: 1380, hr: 170 },
    { date: '2026-11-01', type: 'extra', km: 10.2, sec: 3600, hr: 150, treadmill: true },
    { date: '2026-11-05', type: 'easy', km: 6, sec: 2160, hr: 145 },
  ];
  const r = records(runs);
  assert.equal(r.fiveK.sec, 1380);
  assert.equal(r.fiveK.est, false);
  assert.equal(r.tenK.sec, Math.round((3600 * 10) / 10.2));
  assert.equal(r.tenK.est, true);
  assert.equal(r.longest.km, 10.2);
  assert.equal(filterRuns(runs, { where: 'treadmill' }).length, 1);
  assert.equal(filterRuns(runs, { where: 'outdoor', kind: 'easy' }).length, 2);
  const a = averages([runs[0], runs[3]]);
  assert.equal(a.pace, (1500 + 2160) / 11);
  assert.equal(Math.round(a.hr), Math.round((160 * 1500 + 145 * 2160) / 3660));
  assert.equal(Math.round(a.beats), Math.round(((160 * 1500) / 60 + (145 * 2160) / 60) / 11));
  const c = compare(runs, '2026-11-07');
  assert.equal(c.recent.n, 3);
  assert.equal(c.before.n, 1);
});

import { normCad, runWalk, parseStreams } from '../sync.js';

test('cadence is always steps per minute', () => {
  assert.equal(normCad(84, false), 168, 'one leg on a run is doubled');
  assert.equal(normCad(168, false), 168);
  assert.equal(normCad(57, true), 114, 'one leg on a walk is doubled');
  assert.equal(normCad(112, true), 112);
  assert.equal(normCad(null, false), null);
});

test('run/walk split and max cadence from second-by-second data', () => {
  // 600 s: first 480 s running at 84 per leg (168 spm), then 120 s walking at 55 per leg (110 spm), one sample a second.
  const time = Array.from({ length: 601 }, (_, i) => i);
  const cadence = time.map((t) => (t < 480 ? 84 : 55));
  cadence[100] = 92; // a 184 spm stride
  const r = runWalk({ time, cadence });
  assert.equal(r.runSec, 480);
  assert.equal(r.walkSec, 120);
  assert.equal(r.maxCad, 184);
  // Both response shapes parse the same.
  const a = parseStreams([{ type: 'time', data: [0, 1] }, { type: 'cadence', data: [80, 81] }]);
  const b = parseStreams({ time: [0, 1], cadence: { data: [80, 81] } });
  assert.deepEqual(a, b);
});

test('walks are kept but never tick off a run or count as running', () => {
  const plan = buildPlan(dallas, '2026-11-09');
  const state = { plan, logs: {}, extras: [], sync: { imported: [] } };
  const day = plan.weeks[0].workouts[0].date;
  applyRuns(state, [{ extId: 'w1', date: day, km: 3, sec: 2000, walk: true, name: 'Walk' }]);
  assert.equal(Object.keys(state.logs).length, 0, 'planned run still open');
  assert.equal(state.extras[0].walk, true);
  assert.equal(weekStats(plan.weeks[0], state.logs, state.extras).done, 0);
  assert.equal(runList(plan, state.logs, state.extras).length, 0);
});

test('long runs reach the target: 18 km+ before a half from 15 km a week', () => {
  for (const weeklyKm of [12, 15, 20, 25, 30]) {
    const plan = buildPlan({ ...dallas, weeklyKm, longestKm: Math.min(10, weeklyKm / 2) }, '2026-11-07');
    // Recovery weeks are lighter than the normal week before them.
    plan.weeks.forEach((w, i) => { if (w.recovery && i) assert.ok(w.km < plan.weeks[i - 1].km, `recovery week ${w.n} at ${weeklyKm} km/wk`); });
    const longs = plan.weeks.map((w) => w.workouts.find((x) => x.type === 'long')?.km || 0);
    assert.ok(Math.max(...longs) >= 18, `${weeklyKm} km/wk peaks at ${Math.max(...longs)}`);
    const normal = plan.weeks.filter((w) => !w.recovery && w.phase !== 'taper').map((w) => w.workouts.find((x) => x.type === 'long')?.km || 0);
    for (let i = 1; i < normal.length; i++) assert.ok(normal[i] - Math.max(...normal.slice(0, i)) <= 2, `long run jump at ${weeklyKm} km/wk`);
  }
  const custom = buildPlan({ ...dallas, weeklyKm: 25, peakLong: 21 }, '2026-11-07');
  assert.equal(Math.max(...custom.weeks.flatMap((w) => w.workouts).filter((x) => x.type === 'long').map((x) => x.km)), 21);
});

test('race pace: goal time is fixed, fitness pace moves with VDOT', async () => {
  const { zonePaces } = await import('../plan.js');
  const goalPace = 6000 / 21.0975; // 1:40:00 half = 4:44 /km
  assert.ok(Math.abs(zonePaces(43.4, 'half', 6000).goal - goalPace) < 0.01);
  assert.ok(Math.abs(zonePaces(44.4, 'half', 6000).goal - goalPace) < 0.01, 'goal pace ignores fitness changes');
  const a = zonePaces(43.4, 'half', null).goal, b = zonePaces(44.4, 'half', null).goal;
  assert.ok(b < a - 2, `fitness pace gets faster: ${a.toFixed(1)} -> ${b.toFixed(1)} s/km`);
});

test('rebuild from today keeps past days and logged runs, replans the rest of this week', () => {
  const plan = buildPlan({ ...dallas, weeklyKm: 10, longestKm: 6 }, '2026-11-09');
  const wk = plan.weeks[0]; // Mon 9 Nov
  const done = wk.workouts[0]; // Tue 10 Nov
  const logs = { [done.id]: { status: 'done', km: done.km } };
  const today = '2026-11-12'; // Thursday
  const re = rebuild({ ...dallas, weeklyKm: 10, longestKm: 6, runDays: [1, 3, 5, 6] }, plan, logs, [], today, true);
  assert.equal(re.weeks[0].start, '2026-11-09');
  assert.ok(re.weeks[0].workouts.some((w) => w.id === done.id), 'logged Tuesday run kept');
  assert.ok(re.weeks[0].workouts.every((w) => w.date < today ? w === done || !logs[w.id] : true));
  assert.equal(new Set(re.weeks[0].workouts.map((w) => w.date)).size, re.weeks[0].workouts.length, 'one run per day');
  assert.deepEqual(re.weeks.map((w) => w.n), re.weeks.map((_, i) => i + 1));
  assert.equal(re.weeks.at(-1).workouts.at(-1).date, '2027-02-28');
  // From next Monday leaves this week alone.
  const mon = rebuild(dallas, plan, logs, [], today, false);
  assert.deepEqual(mon.weeks[0], plan.weeks[0]);
});

test('10 km a week, 4 runs: every run day used and 18 km+ before February', () => {
  const plan = buildPlan({ ...dallas, weeklyKm: 10, longestKm: 6, peakLong: 19 }, '2026-11-07');
  const normal = plan.weeks.filter((w) => !w.recovery && w.phase !== 'taper' && w.workouts.length && w.start > '2026-11-02');
  assert.ok(normal.every((w) => w.workouts.length === 4), 'four runs in every normal week');
  const byFeb = plan.weeks.filter((w) => w.start < '2027-02-01').flatMap((w) => w.workouts).filter((w) => w.type === 'long');
  assert.ok(Math.max(...byFeb.map((w) => w.km)) >= 18, 'an 18 km+ run before 1 Feb');
});

import { heartRates, runEstimate, autoFitness, hrRange } from '../fitness.js';

test('heart rates: set, age estimate, highest recorded, Garmin resting', () => {
  assert.equal(heartRates({ age: 20 }, [{ maxHr: 181 }]).max, 194, '208 - 0.7 x 20');
  assert.equal(heartRates({ age: 20 }, [{ maxHr: 199 }]).max, 199, 'recorded beats the estimate');
  assert.equal(heartRates({ age: 20, maxHr: 202 }, []).max, 202);
  assert.equal(heartRates({}, [{ maxHr: 181 }]).max, null, 'no guess without age or a set max');
  assert.equal(heartRates({}, [], 52).rest, 52);
  assert.equal(heartRates({ restHr: 48 }, [], 52).rest, 48);
});

test("Dallas's 9 Nov treadmill run gives a sensible fitness estimate", () => {
  const run = { type: 'strides', date: '2026-11-09', km: 3.63, sec: 1210, hr: 164, maxHr: 181, runSec: 1128, walkSec: 83, treadmill: true };
  const e = runEstimate(run, { max: 194, rest: 60 });
  // 3.63 km in 1210 s = 180 m/min, needs about 31.6 ml/kg/min. 164 bpm = 77.6% of reserve. 3.5 + 28.1 / 0.776 = 39.7
  assert.ok(Math.abs(e.est - 39.7) < 0.2, `got ${e.est}`);
  assert.equal(e.weight, 0.6, 'treadmill counts less');
  assert.equal(runEstimate({ ...run, type: 'intervals' }, { max: 194, rest: 60 }), null, 'intervals skipped');
  assert.equal(runEstimate({ ...run, sec: 600 }, { max: 194, rest: 60 }), null, 'too short');
  assert.equal(runEstimate({ ...run, hr: null, rpe: 3 }, { max: 194, rest: 60 }).by, 'effort');
});

test('auto fitness blends runs with the last result, plus your adjustment', () => {
  const hr = { max: 194, rest: 60 };
  const base = { vdot: 44.7, date: '2026-11-07', source: 'Setup' };
  // Four outdoor easy runs at 6:00 /km, 150 bpm: each about 40.
  const runs = ['2026-11-10', '2026-11-12', '2026-11-14', '2026-11-15'].map((date) => ({ type: 'easy', date, km: 6, sec: 2160, hr: 150 }));
  const one = runEstimate(runs[0], hr).est;
  const f = autoFitness({ base, offset: 0 }, runs, hr, '2026-11-16');
  assert.ok(f.trust > 0.6 && f.trust <= 0.75, `trust ${f.trust}`);
  assert.ok(f.used < 44.7 && f.used > one, `moves towards the runs: ${f.used}`);
  assert.equal(autoFitness({ base, offset: 1 }, runs, hr, '2026-11-16').used, Math.round((f.auto + 1) * 10) / 10);
  // A recent time trial keeps more say (runs capped at 40%).
  const tt = autoFitness({ base: { ...base, source: '5K time trial' }, offset: 0 }, runs, hr, '2026-11-16');
  assert.ok(tt.trust <= 0.4 && tt.used > f.used);
  // No usable runs: just the base.
  assert.equal(autoFitness({ base, offset: 0 }, [], hr, '2026-11-16').used, 44.7);
  // An odd run is ignored.
  const odd = autoFitness({ base, offset: 0 }, [...runs, { type: 'easy', date: '2026-11-15', km: 6, sec: 2160, hr: 100 }], hr, '2026-11-16');
  assert.equal(odd.used, f.used);
});

test('easy heart rate range', () => {
  assert.deepEqual(hrRange({ max: 194, rest: 60 }, 0.6, 0.7), [140, 154]);
  assert.equal(hrRange({ max: null, rest: 60 }, 0.6, 0.72), null);
});

import { garminTrend } from '../fitness.js';

test('Garmin VO2 max: only its change is used, capped at 10%', () => {
  const base = { vdot: 44, date: '2026-11-07', source: 'Setup' };
  // 56 when the base was set, 57 now: 44 x 57/56 = 44.79
  const g = garminTrend([{ date: '2026-11-01', v: 56 }, { date: '2026-11-20', v: 57 }], base, '2026-11-21');
  assert.ok(Math.abs(g.vdot - 44 * 57 / 56) < 0.001);
  assert.equal(g.weight, 0.2);
  // One reading, or no change in date: nothing to learn.
  assert.equal(garminTrend([{ date: '2026-11-20', v: 57 }], base, '2026-11-21'), null);
  // Stale (over 30 days old): ignored.
  assert.equal(garminTrend([{ date: '2026-09-01', v: 56 }, { date: '2026-10-01', v: 57 }], base, '2026-11-21'), null);
  // Big jump capped at +10%.
  assert.ok(Math.abs(garminTrend([{ date: '2026-11-01', v: 50 }, { date: '2026-11-20', v: 70 }], base, '2026-11-21').vdot - 48.4) < 0.001);
  // Blended into auto fitness at 20%, never using Garmin's level (57) directly.
  const f = autoFitness({ base, offset: 0 }, [], { max: 200, rest: 54 }, '2026-11-21', g);
  assert.equal(f.used, Math.round((44 * 0.8 + g.vdot * 0.2) * 10) / 10);
  assert.ok(f.used < 45);
});

import { zoneBpm, zoneTimes } from '../fitness.js';
import { hrHistogram } from '../sync.js';

test('heart rate zones: bpm ranges, totals, and fallback to average', () => {
  const hr = { max: 200, rest: 54 };
  const z = zoneBpm(hr);
  // Reserve 146: 60% = 141.6, 70% = 156.2, 80% = 170.8, 90% = 185.4
  assert.deepEqual(z.map((x) => [x.from, x.to]), [[54, 142], [142, 156], [156, 171], [171, 185], [185, null]]);
  // One sample a second: 600 s at 150, 601 at 178 (the last sample counts 1 s).
  const hist = hrHistogram({ time: Array.from({ length: 1201 }, (_, i) => i), heartrate: [...Array(600).fill(150), ...Array(601).fill(178)] });
  assert.deepEqual(hist, { 150: 600, 178: 601 });
  // A 5-minute pause between samples counts as 10 s, not 300.
  assert.deepEqual(hrHistogram({ time: [...Array.from({ length: 10 }, (_, i) => i), 310], heartrate: Array(11).fill(150) }), { 150: 20 });
  const t = zoneTimes([{ hrHist: hist }, { hr: 164, sec: 1210 }, { walk: false }], hr);
  assert.deepEqual(t.sec, [0, 600, 1210, 601, 0]);
  assert.equal(t.runs, 2);
  assert.equal(t.estimated, 1);
  assert.equal(zoneTimes([], { max: null, rest: 60 }), null);
});

test('zones leave out standing still, like moving time', () => {
  // 600 s running at 160 spm (80 per leg) at 150 bpm, then 300 s standing (cadence 0) at 110 bpm.
  const time = Array.from({ length: 900 }, (_, i) => i);
  const cadence = time.map((t) => (t < 600 ? 80 : 0));
  const heartrate = time.map((t) => (t < 600 ? 150 : 110));
  assert.deepEqual(hrHistogram({ time, heartrate, cadence }), { 150: 600 });
  // Without cadence data, every sample counts.
  assert.equal(Object.values(hrHistogram({ time, heartrate })).reduce((a, b) => a + b, 0), 900);
});

test('rebuild never drops the long run below the longest run set in Settings', () => {
  const prof = { ...dallas, weeklyKm: 10, longestKm: 9, runDays: [0, 2, 5, 6], longRunDay: 6, otherDays: [] };
  const plan = buildPlan(prof, '2026-11-02');
  const logs = {};
  for (const w of plan.weeks[1].workouts.filter((x) => x.date < '2026-11-12')) logs[w.id] = { status: 'done', km: 4.5 };
  const re = rebuild(prof, plan, logs, [], '2026-11-12', true);
  const long = re.weeks[1].workouts.find((w) => w.type === 'long');
  assert.equal(long.km, 9);
});

// ---------- routes ----------
import { haversine, routeKm, pickBest, makeLoop, fetchLoop, makeAtoB, makeHillRoute, measureHill, simplify, detourPoint, trackFromStreams, closestRoutes, toGpx } from '../routes.js';

// A fake OpenRouteService. Loops: a circle `factor` times the length asked for.
// Paths: straight lines between the points, reported 1.25x longer (like real paths), climbing 10 m per point.
function fakeOrs(factor = 1, calls = []) {
  return async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, opts, body });
    let coords, km;
    if (body.options?.round_trip) {
      const [lon, lat] = body.coordinates[0];
      km = (body.options.round_trip.length / 1000) * factor;
      const r = km / (2 * Math.PI);
      coords = Array.from({ length: 121 }, (_, i) => {
        const t = (i / 120) * 2 * Math.PI;
        return [lon + (r * Math.sin(t)) / (111.32 * Math.cos(lat * Math.PI / 180)), lat + (r * (1 - Math.cos(t))) / 111.32, 50 + (body.options.round_trip.seed % 7) * 10 * Math.sin(t)];
      });
    } else {
      coords = body.coordinates.map(([lon, lat], i) => [lon, lat, 20 + 10 * i]);
      km = routeKm(coords.map(([lon, lat]) => [lat, lon])) * 1.25;
    }
    return { ok: true, status: 200, json: async () => ({ features: [{ geometry: { coordinates: coords }, properties: { summary: { distance: km * 1000 }, ascent: body.options?.round_trip ? body.options.round_trip.seed % 97 : 10 * (coords.length - 1) } }] }) };
  };
}
const HOME = { lat: 51.4545, lon: -2.6205 };

test('route distance maths: one degree of latitude is about 111.2 km', () => {
  assert.ok(Math.abs(haversine([51.45, -2.62], [52.45, -2.62]) - 111.19) < 0.05);
  assert.ok(Math.abs(routeKm([[0, 0], [0, 1], [0, 2]]) - 222.39) < 0.1);
});

test('route choice: hills take the hilliest, hard runs the flattest, easy runs the closest distance', () => {
  const loops = [{ km: 5.2, climb: 20 }, { km: 4.9, climb: 90 }, { km: 5.05, climb: 50 }, { km: 7, climb: 300 }];
  assert.equal(pickBest(loops, 5, 'hills').climb, 90); // 7 km is more than 10% out, so it's ignored
  assert.equal(pickBest(loops, 5, 'tempo').climb, 20);
  assert.equal(pickBest(loops, 5, 'easy').km, 5.05);
  assert.equal(pickBest([{ km: 6, climb: 0 }, { km: 6.5, climb: 0 }], 5, 'easy').km, 6); // none close: the closest
});

test('loop: sends the right request and corrects a loop that comes back too long', async () => {
  const calls = [];
  const r = await makeLoop('KEY123', HOME, 8, 'long', fakeOrs(1.3, calls), () => 0.5);
  assert.equal(calls[0].url, 'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson');
  assert.equal(calls[0].opts.headers.Authorization, 'KEY123');
  assert.deepEqual(calls[0].body.coordinates, [[-2.6205, 51.4545]]); // OpenRouteService wants lon, lat
  assert.equal(calls[0].body.elevation, true);
  assert.equal(calls[0].body.options.round_trip.length, 8000);
  assert.equal(calls.length, 5); // 3 tries all 30% long, so 2 more with a shorter length
  assert.equal(calls[3].body.options.round_trip.length, Math.round(8 * (8 / 10.4) * 1000));
  assert.ok(Math.abs(r.km - 8) / 8 <= 0.1, `got ${r.km} km`);
  assert.equal(r.kind, 'loop');
  assert.deepEqual(r.start, HOME);
  assert.ok(Math.abs(r.coords[0][0] - r.coords.at(-1)[0]) < 1e-4 && Math.abs(r.coords[0][1] - r.coords.at(-1)[1]) < 1e-4, 'a loop ends where it starts');
});

test('loop: only 3 requests when a loop is already close', async () => {
  const calls = [];
  const r = await makeLoop('K', HOME, 5, 'easy', fakeOrs(1.04, calls));
  assert.equal(calls.length, 3);
  assert.equal(r.km, 5.2);
});

test('start to finish: goes straight there when that is long enough, through your via points in order', async () => {
  const end = { lat: 51.4545, lon: -2.5500 }; // about 4.9 km east, so about 6.1 km on paths
  const calls = [];
  const r = await makeAtoB('K', HOME, end, [], 6, 'easy', fakeOrs(1, calls));
  assert.equal(calls.length, 1);
  assert.equal(r.kind, 'ab');
  assert.deepEqual(r.end, end);
  const via = { lat: 51.47, lon: -2.58 };
  const calls2 = [];
  await makeAtoB('K', HOME, end, [via], 6, 'easy', fakeOrs(1, calls2));
  assert.deepEqual(calls2[0].body.coordinates, [[HOME.lon, HOME.lat], [via.lon, via.lat], [end.lon, end.lat]]);
});

test('start to finish: adds a detour when the direct way is too short for the run', async () => {
  const end = { lat: 51.4545, lon: -2.6060 }; // about 1 km away, about 1.25 km on paths
  const calls = [];
  const r = await makeAtoB('K', HOME, end, [], 6, 'easy', fakeOrs(1, calls));
  assert.ok(calls.length >= 2 && calls.length <= 5, `${calls.length} requests`);
  assert.ok(Math.abs(r.km - 6) / 6 <= 0.1, `got ${r.km} km`);
  assert.equal(r.via.length, 1);
  // The detour point sits off to the side, roughly halfway along.
  const p = detourPoint(HOME, end, 1, 1);
  assert.ok(Math.abs(p.lon - (HOME.lon + end.lon) / 2) < 1e-6 && Math.abs(haversine([p.lat, p.lon], [HOME.lat, (HOME.lon + end.lon) / 2]) - 1) < 0.01);
});

test('hill: measures length, rise and gradient between bottom and top', async () => {
  const bottom = { lat: 51.4545, lon: -2.6205 }, top = { lat: 51.4563, lon: -2.6205 }; // 200 m north, 250 m on the path
  const h = await measureHill('K', bottom, top, fakeOrs());
  assert.equal(h.m, 250);
  assert.equal(h.rise, 10);
  assert.equal(h.gradient, 4);
});

test('hill session: warm-up loop plus the way to the hill, the hill, then back', async () => {
  const hill = { bottom: { lat: 51.4560, lon: -2.6205 }, top: { lat: 51.4580, lon: -2.6205 } };
  const calls = [];
  const r = await makeHillRoute('K', HOME, hill, 2, 1.5, fakeOrs(1, calls));
  assert.deepEqual(r.parts.map((p) => p.label), ['Warm-up loop', 'Warm-up to the hill', 'Hill reps', 'Cool-down back', 'Cool-down loop']);
  assert.equal(r.coords.length, r.parts.reduce((s, p) => s + p.n, 0));
  const toHill = r.parts[1].km;
  assert.ok(Math.abs(r.warmKm - 2) < 0.15, `warm-up ${r.warmKm} km`); // the loop makes up the plan's 2 km
  assert.ok(Math.abs(r.coolKm - 1.5) < 0.15, `cool-down ${r.coolKm} km`); // a loop makes up the plan's 1.5 km too
  assert.equal(r.coolShort, 0);
  assert.equal(r.hill.repM, Math.round(r.parts[2].km * 1000));
  assert.equal(calls.length, 4);
});

test('hill session: no extra loop when the hill is already a warm-up away', async () => {
  const hill = { bottom: { lat: 51.4700, lon: -2.6205 }, top: { lat: 51.4720, lon: -2.6205 } }; // about 2.15 km on paths
  const r = await makeHillRoute('K', HOME, hill, 2, 1.5, fakeOrs());
  assert.equal(r.parts[0].label, 'Warm-up to the hill');
  assert.equal(r.coolShort, 0);
});

test('saving a run: GPS track from intervals.icu becomes a small route', () => {
  const n = 2000; // a 2000-point track along a straight road then a corner
  const lat = [], lon = [], alt = [];
  for (let i = 0; i < n; i++) { lat.push(51.45 + (i < 1000 ? i : 1000) * 0.00001); lon.push(-2.62 + (i < 1000 ? 0 : i - 1000) * 0.00001); alt.push(30 + i / 100); }
  const t = trackFromStreams({ type: 'latlng', data: lat, data2: lon }, alt);
  assert.ok(t.coords.length < 20, `${t.coords.length} points kept`);
  assert.ok(Math.abs(t.km - (haversine([51.45, -2.62], [51.46, -2.62]) + haversine([51.46, -2.62], [51.46, -2.61]))) < 0.01);
  assert.ok(t.climb >= 18 && t.climb <= 20, `climb ${t.climb}`); // rises 19.99 m; the last wobble under 2 m isn't counted
  assert.equal(trackFromStreams({ data: [0, 0], data2: [0, 0] }), null); // treadmill: no track
  assert.equal(trackFromStreams(null), null);
});

test('simplify keeps the shape of a loop', () => {
  const loop = Array.from({ length: 361 }, (_, i) => { const t = i * Math.PI / 180; return [51.45 + 0.01 * Math.sin(t), -2.62 + 0.016 * (1 - Math.cos(t)), null]; });
  const s = simplify(loop);
  assert.ok(s.length > 20 && s.length < 361, `${s.length} points`);
  assert.ok(Math.abs(routeKm(s) - routeKm(loop)) / routeKm(loop) < 0.01);
});

test('your routes are offered closest to the run distance first', () => {
  const list = [{ name: 'Downs', km: 5.2 }, { name: 'Harbour', km: 9.8 }, { name: 'Bridge', km: 7.1 }];
  assert.deepEqual(closestRoutes(list, 8).map((x) => x.name), ['Bridge', 'Harbour', 'Downs']);
  assert.equal(list[0].name, 'Downs'); // the saved list itself is not reordered
});

test('route errors are explained plainly', async () => {
  const fail = (status, body) => async () => ({ ok: false, status, json: async () => body });
  await assert.rejects(fetchLoop('bad', HOME, 5, 1, fail(403, { error: 'Access to this API has been disallowed' })), /Check the key in Settings/);
  await assert.rejects(fetchLoop('k', HOME, 5, 1, fail(404, { error: { code: 2010, message: 'Could not find point' } })), /not near a path/);
  await assert.rejects(fetchLoop('k', HOME, 5, 1, fail(429, {})), /Wait a minute/);
});

test('GPX file has every point, heights, and a safe name', () => {
  const gpx = toGpx({ coords: [[51.1, -2.1, 40], [51.2, -2.2, null], [51.1, -2.1, 40]] }, 'Easy & <hills>');
  assert.equal((gpx.match(/<trkpt /g) || []).length, 3);
  assert.equal((gpx.match(/<ele>/g) || []).length, 2);
  assert.match(gpx, /<name>Easy &amp; &lt;hills&gt;<\/name>/);
  assert.match(gpx, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<gpx version="1.1"/);
});

// ---------- share for AI ----------
import { buildExport, pickRuns } from '../export.js';

const RUNS = [
  { id: 'a', date: '2026-11-09', type: 'strides', km: 3.02, sec: 1150, hr: 152, planned: { km: 3, steps: ['3 km at 5:39 to 6:13 /km (Easy)'] } },
  { id: 'b', date: '2026-11-11', type: 'fartlek', km: 5.35, sec: 1610, hr: 168, maxHr: 186, rpe: 7, note: 'Short cool down,\n40 s rests', planned: { km: 6, steps: ['Warm up 1.5 km', '6 x 1 min fast'] } },
  { id: 'x', date: '2026-11-14', type: 'extra', name: 'Treadmill Run', km: 4, sec: 1500, hr: 150, treadmill: true },
  { id: 'c', date: '2026-11-17', type: 'strides', km: 3.56, sec: 1330, hr: 159, maxHr: 178, cad: 165, maxCad: 184, elev: 9, cal: 277, load: 22, runSec: 1300, walkSec: 30, planned: { km: 3.5, steps: ['3.5 km easy', '6 x 20 s strides'] } },
  { id: 'd', date: '2026-11-22', type: 'long', km: 7.25, sec: 2700, hr: 155 },
  { id: 'future', date: '2026-12-30', type: 'long', km: 9 },
];
const CTX = {
  goal: 'Half marathon on Sun 28 Feb 2027', raceDate: '2027-02-28', planLine: '4 runs a week', vdot: 41.4,
  predictions: [{ name: '5K', time: '23:25' }], paces: [{ name: 'Easy', text: '5:39-6:13 /km' }],
  hr: { max: 200, rest: 56, maxSource: 'set by me', restSource: 'Garmin 14-day average' }, vo2: 56,
  zones: [{ name: 'Z1 Recovery', from: 56, to: 142 }, { name: 'Z2 Easy', from: 142, to: 157 }, { name: 'Z5 Hard', from: 186, to: null }],
  usualWeek: 'Wed Plyometrics', zonesFor: (r) => (r.id === 'c' ? { sec: [28, 336, 906, 67, 0], total: 1337, estimated: 0 } : null),
  zonesTotal: () => ({ sec: [10, 20, 60, 10, 0], total: 100 }), gymOn: (d) => (d === '2026-11-17' ? ['Leg day'] : []),
  typeName: (t) => ({ strides: 'Easy + strides', fartlek: 'Fartlek', long: 'Long run' }[t]),
  weeks: [{ n: 2, start: '2026-11-09', end: '2026-11-15', planned: 16, done: 12.4 }, { n: 4, start: '2026-11-23', end: '2026-11-29', planned: 20, done: 0 }],
  next: [{ date: '2026-11-29', type: 'long', km: 9 }],
};

test('share for AI: picks the right runs for each choice, never future ones', () => {
  const ids = (c) => pickRuns(RUNS, c, '2026-11-27').map((r) => r.id).join(',');
  assert.equal(ids('last'), 'd');
  assert.equal(ids('last5'), 'a,b,x,c,d');
  assert.equal(ids('weeks4'), 'a,b,x,c,d'); // 28 days back from 27 Nov is 30 Oct
  assert.equal(pickRuns(RUNS, 'weeks4', '2026-12-10').map((r) => r.id).join(','), 'x,c,d'); // from 13 Nov
  assert.equal(ids('all'), 'a,b,x,c,d');
  assert.equal(ids('id:b'), 'b');
});

test('share for AI: file has context, newest run first, and every number for a run', () => {
  const { text, count, file } = buildExport(RUNS, 'last5', '2026-11-27', CTX);
  assert.equal(count, 5);
  assert.equal(file, 'Runplan-last-5-runs-2026-11-27.txt');
  assert.match(text, /Exported Fri 27 Nov 2026\. Last 5 runs: 5 runs, Mon 9 Nov 2026 to Sun 22 Nov 2026\./);
  assert.match(text, /- Goal: Half marathon on Sun 28 Feb 2027/);
  assert.match(text, /- Heart rate: max 200 \(set by me\), resting 56 \(Garmin 14-day average\)\. Garmin VO2 max 56/);
  assert.match(text, /- Zones: Z1 Recovery 56-142, Z2 Easy 142-157, Z3 Hard 186\+/);
  assert.ok(text.indexOf('Sun 22 Nov 2026 · Long run') < text.indexOf('Tue 17 Nov 2026 · Easy + strides'), 'newest first');
  // The 17 Nov run, every field.
  const c = text.slice(text.indexOf('### Tue 17 Nov'), text.indexOf('### Wed 11 Nov') > 0 ? text.indexOf('### Sat 14 Nov') : undefined);
  assert.match(c, /- Planned: 3\.5 km\. 3\.5 km easy; 6 x 20 s strides/);
  assert.match(c, /- Done: 3\.56 km · time 22:10 · pace 6:14 \/km · 9\.6 km\/h · outdoor/);
  assert.match(c, /- Heart rate: average 159 bpm · max 178 bpm · 990 heartbeats per km/);
  assert.match(c, /- Time in zones: Z1 0:28 \(2%\), Z2 5:36 \(25%\), Z3 15:06 \(68%\), Z4 1:07 \(5%\), Z5 0:00 \(0%\)/);
  assert.match(c, /- Cadence: average 165 spm · max 184 spm/);
  assert.match(c, /- Running 21:40 \(98%\), walking 0:30/);
  assert.match(c, /- Other: climb 9 m · 277 calories · training load 22/);
  assert.match(c, /- Same day: Leg day/);
  assert.match(text, /### Sat 14 Nov 2026 · Treadmill Run\n- Planned: nothing, an extra run\n- Done: 4 km · time 25:00 · pace 6:15 \/km · 9\.6 km\/h · treadmill/);
  assert.match(text, /- How it felt: effort 7\/10 · notes: "Short cool down, 40 s rests"/);
  assert.match(text, /## Summary\n- 5 runs, 23\.2 km, 2:18:10 running, average pace 5:58 \/km, average heart rate 157 bpm/);
  assert.match(text, /\| 2 \| Mon 9 Nov \| 16 \| 12\.4 \|/);
  assert.match(text, /## Coming up\n- Sun 29 Nov 2026: Long run, 9 km/);
  assert.match(text, /Race day is Sun 28 Feb 2027, 93 days from the export\./);
});

// The plan for 9 to 27 Nov: a, b, c done; 13 Nov skipped; 19 Nov missed; d (22 Nov) done; 27 Nov is today.
const PLANNED = [
  { id: 'old', date: '2026-11-05', type: 'easy', km: 3, steps: ['3 km easy'], status: null, note: '' },
  { id: 'a', date: '2026-11-09', type: 'strides', km: 3, steps: ['3 km at 5:39 to 6:13 /km (Easy)'], status: 'done', note: '' },
  { id: 'b', date: '2026-11-11', type: 'fartlek', km: 6, steps: ['Warm up 1.5 km', '6 x 1 min fast'], status: 'done', note: '' },
  { id: 's', date: '2026-11-13', type: 'easy', km: 4, steps: ['4 km easy'], status: 'skipped', note: 'Not feeling 100%' },
  { id: 'c', date: '2026-11-17', type: 'strides', km: 3.5, steps: ['3.5 km easy', '6 x 20 s strides'], status: 'done', note: '' },
  { id: 'm', date: '2026-11-19', type: 'fartlek', km: 6, steps: ['Warm up 1.5 km', '6 x 1 min fast'], status: null, note: '' },
  { id: 'd', date: '2026-11-22', type: 'long', km: 7, steps: ['7 km easy'], status: 'done', note: '' },
  { id: 'today', date: '2026-11-27', type: 'easy', km: 4, steps: ['4 km easy'], status: null, note: '' },
];
const DAILY = [
  { date: '2026-11-07', rhr: 60 }, { date: '2026-11-10', rhr: 55, sleepHr: 58 }, { date: '2026-11-16', rhr: 54 },
  { date: '2026-11-17', rhr: 57, sleepHr: 61 }, { date: '2026-11-26', rhr: 53 }, { date: '2026-11-28', rhr: 99 },
];
const CTX2 = { ...CTX, planned: PLANNED, daily: DAILY, typeName: (t) => ({ strides: 'Easy + strides', fartlek: 'Fartlek', long: 'Long run', easy: 'Easy run' }[t]) };

test('share: every planned run next to what was done, missed and skipped ones too', () => {
  const { text } = buildExport(RUNS, 'last5', '2026-11-27', CTX2);
  assert.match(text, /- Planned runs in this time: 7\. Done 4, skipped 1, not done 1, 1 still to do today\. Extra runs: 1\n/);
  const body = text.slice(text.indexOf('## Planned vs done'));
  const order = ['Fri 27 Nov', 'Sun 22 Nov', 'Thu 19 Nov', 'Tue 17 Nov', 'Sat 14 Nov', 'Fri 13 Nov', 'Wed 11 Nov', 'Mon 9 Nov'].map((d) => body.indexOf(`### ${d} 2026`));
  assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), `newest first: ${order}`);
  assert.doesNotMatch(body, /Thu 5 Nov/); // before the first of the 5 runs
  assert.match(body, /### Thu 19 Nov 2026 · Fartlek\n- Planned: 6 km\. Warm up 1\.5 km; 6 x 1 min fast\n- Done: not done, nothing recorded\n/);
  assert.match(body, /### Fri 13 Nov 2026 · Easy run\n- Planned: 4 km\. 4 km easy\n- Done: skipped \("Not feeling 100%"\)\n/);
  assert.match(body, /### Fri 27 Nov 2026 · Easy run\n- Planned: 4 km\. 4 km easy\n- Done: not yet, it is today\n/);
  assert.equal((body.match(/### Tue 17 Nov/g) || []).length, 1, 'a done run appears once, with its plan');
  // Resting HR on the run's day, and the daily table for the same stretch (9 to 27 Nov), newest first.
  assert.match(body, /- Heart rate: average 159 bpm · max 178 bpm · 990 heartbeats per km · resting 57 bpm that day/);
  const daily = text.slice(text.indexOf('## Daily heart rate'));
  assert.match(daily, /^## Daily heart rate \(from Garmin\)\n- Average: resting 55 bpm over 4 days · asleep 60 bpm over 2 days\n\n\| Date \| Resting HR \| Asleep HR \|\n\|---\|---\|---\|\n\| Thu 26 Nov 2026 \| 53 \| - \|\n/);
  assert.doesNotMatch(daily, /Sat 7 Nov|Sat 28 Nov/);
  // (55 + 54 + 57 + 53) / 4 = 54.75 -> 55; (58 + 61) / 2 = 59.5 -> 60
});

test('share: one run gets the 7 days of resting heart rate up to it; no Garmin data, no section', () => {
  const one = buildExport(RUNS, 'id:c', '2026-11-27', CTX2).text;
  assert.match(one, /## Daily heart rate \(from Garmin\), the 7 days up to this one\n- Average: resting 56 bpm over 2 days · asleep 61 bpm over 1 day\n/); // 11 to 17 Nov: (54 + 57) / 2 = 55.5
  assert.match(one, /\| Tue 17 Nov 2026 \| 57 \| 61 \|\n\| Mon 16 Nov 2026 \| 54 \| - \|\n/);
  assert.doesNotMatch(one, /Tue 10 Nov/);
  assert.doesNotMatch(one, /Planned vs done|Not done/);
  assert.doesNotMatch(buildExport(RUNS, 'last5', '2026-11-27', CTX).text, /Daily heart rate|resting \d+ bpm that day/);
  const onlyRest = buildExport(RUNS, 'id:c', '2026-11-27', { ...CTX2, daily: [{ date: '2026-11-17', rhr: 57 }] }).text;
  assert.match(onlyRest, /- Average: resting 57 bpm over 1 day\n\n\| Date \| Resting HR \|\n\|---\|---\|\n\| Tue 17 Nov 2026 \| 57 \|\n/);
});

test('share for AI: one run has no summary; no runs says so', () => {
  const one = buildExport(RUNS, 'id:c', '2026-11-27', CTX);
  assert.equal(one.count, 1);
  assert.equal(one.file, 'Runplan-run-2026-11-17.txt');
  assert.doesNotMatch(one.text, /## Summary/);
  const none = buildExport([], 'last', '2026-11-27', CTX);
  assert.equal(none.count, 0);
  assert.match(none.text, /No runs yet\./);
});

// ---------- other training (rowing, cardio, HIIT) ----------
import { crossFrom, applyCross, hr5, fromHr5, hardEfforts, fourByFour } from '../cross.js';
import { fetchActivities } from '../sync.js';

// A Norwegian 4x4 on a rower, 1 reading a second: 10 min warm-up at 125, then 4 x (4 min: heart rate climbs
// from 140 to 178 over 90 s, holds 178) with 3 min recovery falling to 140, then 5 min easy at 125.
function fourByFourTrace() {
  const time = [], heartrate = [];
  let t = 0;
  const push = (sec, f) => { for (let i = 0; i < sec; i++) { time.push(t); heartrate.push(Math.round(f(i))); t++; } };
  push(600, () => 125);
  for (let rep = 0; rep < 4; rep++) {
    push(240, (i) => (i < 90 ? 140 + (38 * i) / 90 : 178));
    push(180, (i) => 178 - (38 * Math.min(i, 60)) / 60);
  }
  push(300, () => 125);
  return { time, heartrate };
}

test('other training: Garmin cardio and HIIT come in, strength and runs do not', () => {
  const base = { start_date_local: '2026-11-29T10:00:00', moving_time: 2400, average_heartrate: 152, max_heartrate: 181 };
  assert.equal(crossFrom({ ...base, id: 1, type: 'Workout', name: 'Cardio' }).kind, 'Cardio');
  assert.equal(crossFrom({ ...base, id: 2, type: 'HighIntensityIntervalTraining', name: 'HIIT' }).kind, 'HIIT');
  assert.equal(crossFrom({ ...base, id: 3, type: 'VirtualRow' }).kind, 'Indoor rowing');
  assert.equal(crossFrom({ ...base, id: 4, type: 'WeightTraining' }), null);
  assert.equal(crossFrom({ ...base, id: 5, type: 'Run' }), null);
  assert.equal(crossFrom({ ...base, id: 6, type: 'Workout', moving_time: 60 }), null); // a mis-start
  const c = crossFrom({ ...base, id: 7, type: 'HighIntensityIntervalTraining', name: 'Norwegian 4x4', calories: 410, icu_training_load: 88 });
  assert.deepEqual([c.id, c.extId, c.date, c.sec, c.hr, c.maxHr, c.cal, c.load, c.km], ['c7', '7', '2026-11-29', 2400, 152, 181, 410, 88, null]);
});

test('other training: sync gets runs and other training from one request', async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: true, status: 200, json: async () => [
    { id: 10, type: 'Run', start_date_local: '2026-11-28T09:00:00', distance: 5000, moving_time: 1800 },
    { id: 11, type: 'HighIntensityIntervalTraining', name: 'HIIT', start_date_local: '2026-11-29T10:00:00', moving_time: 2280 },
    { id: 12, type: 'WeightTraining', name: 'Strength', start_date_local: '2026-11-29T11:00:00', moving_time: 3000 },
  ] }; };
  try {
    const { runs, cross } = await fetchActivities({ athleteId: '0', apiKey: 'k' }, '2026-11-20', '2026-11-29');
    assert.equal(calls, 1);
    assert.deepEqual(runs.map((r) => r.extId), ['10']);
    assert.deepEqual(cross.map((c) => c.extId), ['11']);
  } finally { globalThis.fetch = real; }
});

test('other training: added once, refreshed on later syncs, never back after you remove it, runs untouched', () => {
  const state = { sync: { imported: ['999'] }, logs: { w1: { status: 'done', km: 5 } }, extras: [{ id: 'x1', km: 3 }] };
  const s1 = { id: 'c1', extId: '1', date: '2026-11-29', kind: 'HIIT', name: 'HIIT', sec: 2000, hr: 150 };
  assert.equal(applyCross(state, [s1]), 1);
  assert.equal(applyCross(state, [{ ...s1, hr: 155 }]), 0);
  assert.equal(state.cross.length, 1);
  assert.equal(state.cross[0].hr, 155);
  state.cross = []; // removed in the app
  assert.equal(applyCross(state, [s1]), 0);
  assert.equal(state.cross.length, 0);
  assert.deepEqual(state.logs, { w1: { status: 'done', km: 5 } });
  assert.deepEqual(state.extras, [{ id: 'x1', km: 3 }]);
});

test('other training: heart rate kept every 5 seconds', () => {
  const h = hr5({ time: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 30, 31], heartrate: [100, 102, 104, 106, 108, 120, 120, 120, 120, 120, 150, 150] });
  assert.deepEqual(h.slice(0, 2), [104, 120]);
  assert.deepEqual([h[2], h[3]], [120, 120]); // the reading at 9 s fills 9 to 18 s
  assert.deepEqual([h[4], h[5]], [null, null]); // then the rest of the gap is left empty
  assert.equal(h[6], 150);
  assert.equal(hr5({ time: [0, 1], heartrate: [100, 100] }), null);
});

test('Norwegian 4x4: finds the 4 efforts and how long each was above 85% of max', () => {
  const trace = fourByFourTrace();
  const max = 200, at = 170; // 85% of 200
  const raw = hardEfforts(trace, at);
  assert.equal(raw.length, 4);
  // Each effort: heart rate passes 170 at 71 s into the 4 minutes, holds until the 240 s mark,
  // then falls below 170 about 13 s into the recovery: about 182 s above, so about 3 minutes.
  for (const e of raw) assert.ok(e.sec >= 175 && e.sec <= 190, `${e.sec} s`);
  assert.equal(raw[0].maxHr, 178);
  assert.ok(Math.abs(raw[0].start - 671) <= 2, `starts at ${raw[0].start} s`); // 600 s warm-up + 71 s
  // Same answer from the 5-second trace the app keeps.
  const kept = hardEfforts(fromHr5(hr5(trace)), at);
  assert.equal(kept.length, 4);
  kept.forEach((e, i) => assert.ok(Math.abs(e.sec - raw[i].sec) <= 10, `${e.sec} vs ${raw[i].sec}`));
  const f = fourByFour(kept, max);
  assert.deepEqual([f.count, f.threshold, f.top], [4, 170, 190]);
  assert.ok(f.efforts.every((e) => e.verdict === 'good' && e.pctMax === 89));
  assert.equal(fourByFour([], max), null);
  // Easy cardio: no hard efforts.
  assert.equal(hardEfforts({ time: [...Array(1200).keys()], heartrate: Array(1200).fill(140) }, at).length, 0);
});

test('Share: other training in the file, alone or alongside runs, never with a single run', () => {
  const ses = { id: 'c1', date: '2026-11-21', name: 'Norwegian 4x4', kind: 'HIIT', sec: 2280, hr: 156, maxHr: 179, cal: 410, load: 88, hrHist: {} };
  const ctx = { ...CTX, cross: [ses], zonesFor: () => ({ sec: [300, 600, 600, 700, 80], total: 2280 }),
    effortsFor: () => fourByFour([{ start: 671, sec: 182, avgHr: 175, maxHr: 178 }, { start: 1091, sec: 180, avgHr: 175, maxHr: 179 }], 200) };
  const one = buildExport(RUNS, 'cross:c1', '2026-11-27', ctx);
  assert.equal(one.file, 'Runplan-session-2026-11-21.txt');
  assert.equal(one.count, 1);
  assert.doesNotMatch(one.text, /## Runs/);
  assert.match(one.text, /### Sat 21 Nov 2026 · Norwegian 4x4 \(HIIT, from Garmin\)\n- Done: time 38:00\n- Heart rate: average 156 bpm \(78% of max\) · max 179 bpm \(90% of max\)/);
  assert.match(one.text, /- Hard efforts above 170 bpm \(85% of max\): 2\. #1 at 11:11: 3:02 above, average 175, peak 178 \(89% of max\); #2 at 18:11: 3:00 above/);
  assert.match(one.text, /- Other: 410 calories · training load 88/);
  const five = buildExport(RUNS, 'last5', '2026-11-27', ctx);
  assert.match(five.text, /5 runs, Mon 9 Nov 2026 to Sun 22 Nov 2026, plus 1 session of other training\./);
  assert.ok(five.text.indexOf('## Other training') > five.text.indexOf('## Runs'));
  assert.doesNotMatch(buildExport(RUNS, 'id:c', '2026-11-27', ctx).text, /Other training/);
  assert.doesNotMatch(buildExport(RUNS, 'last', '2026-11-27', ctx).text, /Norwegian/); // last run is 22 Nov, session was 21 Nov
});

// ---------- version 25: 4x4 and half marathon tempo, Wednesday rotation, extra runs ----------
import { DEFAULT_ROTATION, X4_PACE, zonePaces } from '../plan.js';

const V25 = { goal: 'half', raceDate: '2027-02-28', vdot: 41.4, goalTime: 5700, weeklyKm: 10, longestKm: 9, runDays: [0, 2, 5, 6], longRunDay: 5, timeTrials: true, peakLong: 19 };
const ROT = { day: 2, from: '2026-12-02', kinds: DEFAULT_ROTATION };
const dow = (d) => (new Date(d).getDay() + 6) % 7;

test('rotation off: the plan is exactly what it was before version 25', async () => {
  const { buildPlan: oldBuild } = await import('../../check/plan.before-v25.js').catch(() => ({}));
  if (!oldBuild) return; // the old copy is only kept on the build machine
  for (const p of [V25, { ...V25, otherDays: [6] }, { ...V25, timeTrials: false }, { ...V25, runDays: [1, 3, 6], longRunDay: 6 }])
    assert.deepEqual(buildPlan(p, '2026-11-12', 1), oldBuild(p, '2026-11-12', 1));
});

test('rotation: Wednesdays follow the calendar, nothing else changes, no week gets shorter', () => {
  for (const other of [[], [6]]) for (const timeTrials of [true, false]) {
    const p = { ...V25, otherDays: other, timeTrials };
    const a = buildPlan(p, '2026-11-12', 1), b = buildPlan({ ...p, rotation: ROT }, '2026-11-12', 1);
    a.weeks.forEach((w, i) => {
      const nb = b.weeks[i];
      assert.ok(nb.km >= w.km, `week ${w.n}: ${w.km} -> ${nb.km}`);
      // Every run off the rotation day is unchanged, unless it swapped days with the quality session.
      const offDay = (wk) => wk.workouts.filter((x) => dow(x.date) !== 2).map((x) => `${x.type} ${x.km}`).sort();
      const wedOld = w.workouts.find((x) => dow(x.date) === 2);
      if (!wedOld || HARD.has(wedOld.type)) assert.deepEqual(offDay(nb), offDay(w), `week ${w.n}`);
      assert.deepEqual(nb.workouts.filter((x) => x.type === 'long').map((x) => x.km), w.workouts.filter((x) => x.type === 'long').map((x) => x.km));
      const wed = nb.workouts.find((x) => dow(x.date) === 2);
      if (wed?.rotated) {
        const k = Math.floor(daysBetween('2026-11-30', w.start) / 7) % 3;
        assert.equal(wed.type, DEFAULT_ROTATION[k] === 'hmtempo' ? 'hmtempo' : DEFAULT_ROTATION[k], `week ${w.n}`);
      }
      if (w.phase === 'taper' || w.race) assert.deepEqual(nb, w); // taper and race weeks untouched
    });
    // 5K time trials stay.
    assert.equal(b.weeks.flatMap((w) => w.workouts).filter((x) => x.type === 'trial').length, a.weeks.flatMap((w) => w.workouts).filter((x) => x.type === 'trial').length);
  }
});

test('rotation: starts on Wed 2 Dec with a 4x4 when that week is not a time trial', () => {
  const b = buildPlan({ ...V25, timeTrials: false, rotation: ROT }, '2026-11-12', 1);
  const wed = (d) => b.weeks.flatMap((w) => w.workouts).find((x) => x.date === d);
  assert.deepEqual(['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23'].map((d) => wed(d)?.type), ['fourx4', 'hmtempo', 'fartlek', 'fourx4']);
  // Nothing before the start date changes.
  const a = buildPlan({ ...V25, timeTrials: false }, '2026-11-12', 1);
  assert.deepEqual(b.weeks.filter((w) => w.start < '2026-11-30'), a.weeks.filter((w) => w.start < '2026-11-30'));
});

test('Norwegian 4x4: 6 min warm-up, 4 x 4 min with 3 min jogs, 4 min cool-down: 35 min, about 6 km', () => {
  const b = buildPlan({ ...V25, rotation: ROT }, '2026-11-12', 1);
  const x = b.weeks.flatMap((w) => w.workouts).find((w) => w.type === 'fourx4');
  const [w, r, c] = x.steps;
  assert.deepEqual([w.kind, w.min, r.n, r.work.min, r.work.zone, r.rest.min, c.kind, c.min], ['warm', 6, 4, 4, 'x4', 3, 'cool', 4]);
  assert.equal(w.min + r.n * r.work.min + (r.n - 1) * r.rest.min + c.min, 35);
  assert.equal(x.km, 6);
  assert.ok(HARD.has('fourx4') && HARD.has('hmtempo'));
});

test('half marathon pace: starts at the current predicted pace, can be set, and tempo sessions use it', () => {
  const z = zonePaces(41.4, 'half', 5700);
  assert.equal(Math.round(z.hmp), Math.round(predict(41.4, 21097.5) / 21.0975));
  assert.equal(fmtPace(z.hmp), '5:06'); // at fitness 41.4; it follows the fitness score until you set it
  assert.equal(zonePaces(41.4, 'half', 5700, { hmPace: 285 }).hmp, 285);
  assert.deepEqual([z.x4Fast, z.x4Slow], X4_PACE);
  const b = buildPlan({ ...V25, rotation: ROT }, '2026-11-12', 1);
  const h = b.weeks.flatMap((w) => w.workouts).find((w) => w.type === 'hmtempo');
  const zones = h.steps.flatMap((s) => (s.kind === 'reps' ? [s.work.zone] : [s.zone]));
  assert.ok(zones.includes('hmp') && !zones.includes('threshold'));
});

test('extra easy runs you add stay after a rebuild; the rotation carries on by date', () => {
  const p = { ...V25, rotation: ROT };
  const plan = buildPlan(p, '2026-11-12', 1);
  const wk = plan.weeks.find((w) => w.start === '2026-12-07');
  const extra = { id: `w${wk.n}-3-x`, date: '2026-12-10', type: 'easy', steps: [{ kind: 'run', km: 5, zone: 'easy' }], km: 5, added: true };
  wk.workouts.push(extra);
  const re = rebuild(p, plan, {}, [], '2026-12-01', true);
  const after = re.weeks.find((w) => w.start === '2026-12-07');
  assert.ok(after.workouts.some((w) => w.id === extra.id && w.added), 'extra run kept');
  assert.equal(after.workouts.length, 5);
  assert.equal(after.km, Math.round(after.workouts.reduce((s, w) => s + w.km, 0) * 2) / 2);
  assert.equal(re.weeks.flatMap((w) => w.workouts).find((w) => w.date === '2026-12-09')?.type, plan.weeks.flatMap((w) => w.workouts).find((w) => w.date === '2026-12-09')?.type);
});

test('the rowing 4x4 from version 24 is renamed everywhere it was used', () => {
  const S = { training: { library: [{ name: 'Norwegian 4x4', hard: true }], week: [[], [], [], [], [], [], ['Norwegian 4x4']], overrides: { '2026-11-29': ['Norwegian 4x4'] }, done: { '2026-11-29|Norwegian 4x4': true }, has4x4: true } };
  const T = ensureTraining(S);
  assert.deepEqual(T.library.map((x) => x.name), ['Norwegian 4x4 (rowing)']);
  assert.deepEqual(T.week[6], ['Norwegian 4x4 (rowing)']);
  assert.deepEqual(T.overrides['2026-11-29'], ['Norwegian 4x4 (rowing)']);
  assert.deepEqual(T.done, { '2026-11-29|Norwegian 4x4 (rowing)': true });
  ensureTraining(S); // runs once only
  assert.deepEqual(T.library.map((x) => x.name), ['Norwegian 4x4 (rowing)']);
});

test('rotation on an existing plan: only coming Wednesdays change; off puts the plan back exactly', async () => {
  const { applyRotation } = await import('../plan.js');
  for (const p of [{ ...V25, otherDays: [6] }, { ...V25, timeTrials: false }]) {
    const plan = buildPlan(p, '2026-11-12', 1);
    const logs = { [plan.weeks[1].workouts[0].id]: { status: 'done', km: 3 } };
    const on = applyRotation(plan, { ...p, rotation: ROT }, logs, '2026-11-29');
    const flat = (pl) => pl.weeks.flatMap((w) => w.workouts);
    const swapped = new Set(flat(on).filter((x) => x.swap).map((x) => x.swap.id));
    for (const w of flat(on)) {
      const old = flat(plan).find((x) => x.id === w.id);
      if (w.date < '2026-11-30') assert.deepEqual(w, old); // past weeks untouched
      else if (!w.rotated && !swapped.has(w.id)) assert.deepEqual(w, old); // everything else identical
      else if (swapped.has(w.id)) { // the easy run that swapped days: same run, from Wednesday in the old plan
        const r = flat(on).find((x) => x.swap?.id === w.id);
        const o = flat(plan).find((x) => x.date === r.date);
        assert.deepEqual([w.type, w.km, w.steps], [o.type, o.km, o.steps]);
      }
    }
    // Same sessions as a fresh build with the rotation, for the coming weeks.
    const fresh = buildPlan({ ...p, rotation: ROT }, '2026-11-12', 1);
    const sig = (pl) => flat(pl).filter((x) => x.date >= '2026-11-30').map((x) => `${x.date} ${x.type} ${x.km}`);
    assert.deepEqual(sig(on), sig(fresh));
    // Change the order, then turn it off: back to the original plan exactly.
    const reorder = applyRotation(on, { ...p, rotation: { ...ROT, kinds: ['fartlek', 'fourx4'] } }, logs, '2026-11-29');
    assert.equal(flat(reorder).find((x) => x.date === '2026-12-09').type, 'fourx4');
    const off = applyRotation(reorder, { ...p, rotation: null }, logs, '2026-11-29');
    assert.deepEqual(off, plan);
  }
});

test('rotation leaves a session you have already logged alone', async () => {
  const { applyRotation } = await import('../plan.js');
  const p = { ...V25, timeTrials: false };
  const plan = buildPlan(p, '2026-11-12', 1);
  const wed = plan.weeks.flatMap((w) => w.workouts).find((x) => x.date === '2026-12-09');
  const on = applyRotation(plan, { ...p, rotation: ROT }, { [wed.id]: { status: 'done', km: 5 } }, '2026-12-10');
  assert.deepEqual(on.weeks.flatMap((w) => w.workouts).find((x) => x.id === wed.id), wed);
});

test('swap one session: your pick replaces that week only, survives a rebuild, and can go back', async () => {
  const { applyRotation } = await import('../plan.js');
  const p = { ...V25, timeTrials: false, rotation: ROT };
  const plan = buildPlan(p, '2026-11-12', 1);
  const at = (pl, d) => pl.weeks.flatMap((w) => w.workouts).find((x) => x.date === d);
  assert.equal(at(plan, '2026-12-09').type, 'hmtempo');
  const picked = { ...p, rotation: { ...ROT, picks: { '2026-12-09': 'fourx4' } } };
  const one = applyRotation(plan, picked, {}, '2026-11-29');
  assert.equal(at(one, '2026-12-09').type, 'fourx4');
  assert.equal(at(one, '2026-12-02').type, 'fourx4'); // other weeks as the rotation says
  assert.equal(at(one, '2026-12-16').type, 'fartlek');
  assert.equal(at(rebuild(picked, one, {}, [], '2026-12-01', true), '2026-12-09').type, 'fourx4'); // kept through a rebuild
  assert.deepEqual(applyRotation(one, p, {}, '2026-11-29'), plan); // pick cleared: back to the rotation exactly
});
