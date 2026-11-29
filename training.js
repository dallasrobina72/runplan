// Gym and other training: a weekly template of session names, plus one-off changes for single dates.
import { weekday, addDays, daysBetween } from './dates.js';

// "hard" = hard on the legs. Hard runs are kept off these days and the day after.
// info: how to do it, shown on the day. {85} and {95} become your heart rates at 85% and 95% of max.
const NORWEGIAN = { name: 'Norwegian 4x4 (rowing)', hard: true, info: '10 min easy warm-up, then 4 x 4 min at 85 to 95% of max heart rate ({85} to {95} bpm) with 3 min easy between, then 5 min easy.' };
export const DEFAULT_LIBRARY = [
  { name: 'Chest & Biceps', hard: false },
  { name: 'Back & Triceps', hard: false },
  { name: 'Leg day', hard: true },
  { name: 'Shoulders & Abs', hard: false },
  { name: 'Plyometrics', hard: true },
  { name: 'Football', hard: true },
  { name: 'Padel', hard: true },
  NORWEGIAN,
];

export function ensureTraining(S) {
  if (S.training) {
    // Version 25: the running Norwegian 4x4 is a run session now, so the gym one is called "(rowing)".
    if (!S.training.renamed4x4) {
      const T = S.training, from = 'Norwegian 4x4', to = NORWEGIAN.name;
      const swap = (list) => list.map((n) => (n === from ? to : n));
      for (const x of T.library) if (x.name === from) x.name = to;
      T.week = T.week.map(swap);
      for (const d of Object.keys(T.overrides)) T.overrides[d] = swap(T.overrides[d]);
      for (const k of Object.keys(T.done)) if (k.endsWith(`|${from}`)) { T.done[k.replace(`|${from}`, `|${to}`)] = T.done[k]; delete T.done[k]; }
      T.renamed4x4 = true;
    }
    // Added in version 24: offer the Norwegian 4x4 once, to people who set up before it existed.
    if (!S.training.has4x4) {
      if (!S.training.library.some((x) => x.name === NORWEGIAN.name)) S.training.library.push({ ...NORWEGIAN });
      S.training.has4x4 = true;
    }
    return S.training;
  }
  const library = DEFAULT_LIBRARY.map((x) => ({ ...x }));
  const week = [[], [], [], [], [], [], []];
  for (const d of S.profile?.otherDays || []) {
    if (!library.some((x) => x.name === 'Other hard training')) library.push({ name: 'Other hard training', hard: true });
    week[d].push('Other hard training');
  }
  S.training = { library, week, overrides: {}, done: {}, has4x4: true, renamed4x4: true };
  return S.training;
}

export const sessionsOn = (T, date) => T.overrides[date] ?? T.week[weekday(date)];
export const isHard = (T, name) => !!T.library.find((x) => x.name === name)?.hard;
export const hardDays = (T) => [0, 1, 2, 3, 4, 5, 6].filter((d) => T.week[d].some((n) => isHard(T, n)));

export function addSession(T, date, name) {
  T.overrides[date] = [...sessionsOn(T, date), name];
}

export function removeSession(T, date, name) {
  const list = [...sessionsOn(T, date)];
  const i = list.indexOf(name);
  if (i >= 0) list.splice(i, 1);
  T.overrides[date] = list;
}

export function moveSession(T, from, to, name) {
  if (from === to) return;
  removeSession(T, from, name);
  addSession(T, to, name);
}

// Ticked "other hard training days" from the setup screen, applied to the weekly template.
export function applyHardDays(T, ticked) {
  for (let d = 0; d < 7; d++) {
    const has = T.week[d].some((n) => isHard(T, n));
    if (ticked.includes(d) && !has) {
      if (!T.library.some((x) => x.name === 'Other hard training')) T.library.push({ name: 'Other hard training', hard: true });
      T.week[d].push('Other hard training');
    }
    if (!ticked.includes(d) && has) T.week[d] = T.week[d].filter((n) => !isHard(T, n));
  }
}

// A hard run on a hard-on-legs day or the day after one (long run: same day only).
export function clashFor(T, w, HARD) {
  if (w.type === 'race') return null;
  const same = sessionsOn(T, w.date).find((n) => isHard(T, n));
  if (same && (HARD.has(w.type) || w.type === 'long')) return { name: same, when: 'same' };
  const before = sessionsOn(T, addDays(w.date, -1)).find((n) => isHard(T, n));
  if (before && HARD.has(w.type)) return { name: before, when: 'after' };
  return null;
}

// An easy run this week to swap with, so the hard run lands somewhere safe.
export function swapOption(T, w, week, HARD, today) {
  const hardDates = week.workouts.filter((x) => x !== w && HARD.has(x.type)).map((x) => x.date);
  return week.workouts.find((x) => {
    if (!['easy', 'strides'].includes(x.type) || x.date < today) return false;
    if (clashFor(T, { ...w, date: x.date }, HARD)) return false;
    return hardDates.every((d) => Math.abs(daysBetween(d, x.date)) > 1);
  }) || null;
}
