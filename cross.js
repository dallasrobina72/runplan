// Other training from Garmin (via intervals.icu): rowing, cardio, HIIT, bike and similar.
// Kept apart from runs, so it never changes run distances, paces, fitness score or records.
// For interval sessions such as a Norwegian 4x4 it finds each hard effort in the heart rate.
// Pure, so it can be tested in Node.

// intervals.icu activity type -> what the app calls it. Garmin Cardio comes through as "Workout".
// Strength training ("WeightTraining") is left out: gym sessions are ticked off in the app instead.
export const CROSS_TYPES = {
  Rowing: 'Rowing', VirtualRow: 'Indoor rowing', Workout: 'Cardio', HighIntensityIntervalTraining: 'HIIT',
  Crossfit: 'HIIT', Elliptical: 'Elliptical', StairStepper: 'Stair stepper', Ride: 'Ride', VirtualRide: 'Indoor bike',
  Swim: 'Swim',
};

export function crossFrom(a) {
  const label = CROSS_TYPES[a.type];
  if (!label) return null;
  const num = (v) => (Number.isFinite(v) && v > 0 ? v : null);
  const sec = a.moving_time || a.elapsed_time || 0;
  if (sec < 120) return null; // under 2 minutes: a mis-start
  return {
    id: 'c' + a.id, extId: String(a.id), date: String(a.start_date_local).slice(0, 10), kind: label, name: a.name || label,
    sec, hr: num(a.average_heartrate), maxHr: num(a.max_heartrate), cal: num(a.calories), load: num(a.icu_training_load),
    km: num(a.icu_distance || a.distance) ? Math.round((a.icu_distance || a.distance) / 10) / 100 : null, source: 'intervals',
  };
}

const DATA = ['sec', 'hr', 'maxHr', 'cal', 'load', 'km', 'kind'];

// Adds new sessions and refreshes ones already here. A session you removed is never added back.
export function applyCross(state, list) {
  state.cross ||= [];
  const imported = new Set(state.sync.imported);
  let added = 0;
  for (const c of list) {
    if (imported.has(c.extId)) {
      const rec = state.cross.find((x) => x.extId === c.extId);
      if (rec) for (const k of DATA) rec[k] = c[k] ?? null;
      continue;
    }
    imported.add(c.extId);
    state.cross.push(c);
    added++;
  }
  state.cross.sort((a, b) => a.date.localeCompare(b.date));
  state.sync.imported = [...imported];
  return added;
}

// Heart rate every 5 seconds (averaged), small enough to keep for every session. Gaps are filled
// with the last reading for up to 10 s, then left empty (null).
export function hr5({ time, heartrate }) {
  const n = Math.min(time.length, heartrate.length);
  if (n < 10) return null;
  const end = time[n - 1];
  const sum = new Array(Math.floor(end / 5) + 1).fill(0), cnt = new Array(sum.length).fill(0);
  for (let i = 0; i < n; i++) {
    const bpm = heartrate[i];
    if (!(bpm > 40 && bpm < 230)) continue;
    const span = Math.min(10, Math.max(1, (time[i + 1] ?? time[i] + 1) - time[i]));
    for (let t = time[i]; t < time[i] + span; t++) { const b = Math.floor(t / 5); if (b < sum.length) { sum[b] += bpm; cnt[b]++; } }
  }
  return sum.map((s, i) => (cnt[i] ? Math.round(s / cnt[i]) : null));
}

// Back to a time and heart rate stream (one point per 5 s) for the functions below.
export const fromHr5 = (h) => ({ time: h.map((_, i) => i * 5), heartrate: h.map((v) => v ?? 0) });

// Hard efforts in a heart rate stream: stretches at or above `threshold` bpm lasting at least minSec,
// allowing short dips under it (up to gapSec, like a stroke or two easier). Gaps in the data are capped at 10 s.
export function hardEfforts({ time, heartrate }, threshold, minSec = 90, gapSec = 20) {
  const n = Math.min(time.length, heartrate.length);
  const out = [];
  let cur = null, below = 0;
  const close = () => {
    if (cur && cur.sec >= minSec) out.push({ start: Math.round(cur.start), sec: Math.round(cur.sec), avgHr: Math.round(cur.beats / cur.sec), maxHr: cur.max });
    cur = null; below = 0;
  };
  for (let i = 0; i < n; i++) {
    const bpm = heartrate[i];
    const dt = Math.min(10, Math.max(0, (time[i + 1] ?? time[i] + 1) - time[i]));
    if (!(bpm > 40 && bpm < 230)) continue;
    if (bpm >= threshold) {
      if (!cur) cur = { start: time[i], sec: 0, beats: 0, max: 0 };
      cur.sec += dt + below; cur.beats += bpm * dt + threshold * below; below = 0;
      cur.max = Math.max(cur.max, Math.round(bpm));
    } else if (cur) {
      below += dt;
      if (below > gapSec) close();
    }
  }
  close();
  return out;
}

// What the session looks like as a Norwegian 4x4: 4 efforts of 4 minutes at 85 to 95% of max heart rate,
// 3 minutes easy between. Heart rate takes a minute or two to climb, so 2.5 to 3.5 minutes of each
// 4-minute effort above 85% is normal and good.
export function fourByFour(efforts, maxHr) {
  if (!maxHr || !efforts?.length) return null;
  const at = (s) => s >= 150 ? 'good' : s >= 90 ? 'short' : 'very short';
  return {
    count: efforts.length, threshold: Math.round(0.85 * maxHr), top: Math.round(0.95 * maxHr),
    efforts: efforts.map((e, i) => ({ ...e, n: i + 1, pctMax: Math.round((100 * e.maxHr) / maxHr), verdict: at(e.sec) })),
    totalSec: efforts.reduce((s, e) => s + e.sec, 0),
  };
}
