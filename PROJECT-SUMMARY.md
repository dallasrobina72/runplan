# Runplan: project summary and handover

A free, Runna-style running app for iPhone. Live at https://dallasrobina72.github.io/runplan/ from the public GitHub repo dallasrobina72/runplan. Current version: **28** (sent 14 Dec 2026).

## Start here (for a new chat)
- **Get the code:** `git clone https://github.com/dallasrobina72/runplan.git`. The repo is public and holds every app file at the top level.
- **Tests:** in the `tests/` folder on GitHub (since the full v26 upload) and in this project as `claude/tests/plan.test.js`. Run `node --test tests/plan.test.js` (67 tests, all passing at version 28). Note: `node --test tests/` (the folder) fails on Node 22; name the file.
- **Releasing:** Dallas uploads files himself on the GitHub website (no push access from chats). Send only the changed files in one zip and name them.
- **Save every update to his laptop** in `C:\Dallas Files\Running App` (when the chat is linked to it): a folder `runplan-update-vNN` with just the changed files, plus a full copy `runplan-full-vNN` (all app files, tests, README, package.json and this summary). Version 28 is the latest there. Sending image files (icons) to the laptop changes them, so copy icons on the laptop from an older folder instead (they haven't changed since `archive\runplan-app-filesv5`; older versions now live in the `archive` folder), then compare checksums.
- **Every release:** bump `VERSION` in sw.js (now `runplan-v28`) and the label at the bottom of Settings in app.js (now `version 28`) together.

## How Dallas wants the work done
- **Check everything before sending an update:** rebuild his real plan on the old and new code and compare every week, check everything else that uses the changed code, run the tests (add one for the new behaviour), and test the update path in a phone-like browser.
- Be certain, not assumed: verify numbers before stating them.
- Concise and direct. No em dashes. As simple as possible but no simpler.
- Questions go in the reply text, not pop-ups.
- Keep all files visible (no hidden folders).

## Goals
- Goal time 1:35:00 for the half (about 4:30/km). Predicted pace on 29 Nov: 5:03/km.
- 29 Nov: compliance had been low (30.3 of 64.5 km planned over weeks 2 to 4). Happy to do 5 runs some weeks.
- Data behind version 25: easy runs at 5:33 and 6:14 /km sat in Z4 and Z3; a 7:22 /km long run was 85% Z2; 1-minute fartlek reps at 4:48 hit 186 bpm; rowing didn't work for a 4x4 (peak 164, arms and legs tired first); his AirPods Pro 3 read peak heart rate more reliably than his Garmin wrist.
- Half marathon on Sun 28 Feb 2027, a good 5K, and an 18 km+ long run before February.
- 4 runs a week (Mon, Wed, Sat, Sun). Started from about 8 to 10 km a week.

## Current settings and decisions
- Max HR 200 (set in Settings). Resting HR from Garmin (about 56). VO2 max 57, typed in manually.
- Longest run in Settings: 9 km. Long run day: Sunday (it was Saturday earlier).
- 12 Nov: chose to keep the steep start (about 21 to 24 km weeks straight away) rather than easing in.
- 21 Nov: dropping leg day (too sore to run for days). Using dynamic training and plyometrics instead, set up in Settings → Weekly gym and training, with no code change.
- His easy runs at easy pace land mostly in Zone 3 (for example 17 Nov: 6:14 /km, average 159 bpm). Advice given: run easy days by heart rate (under about 157), even if that means 6:40 to 7:00 /km.

## What was built
**Setup and hosting**
- Phone web app (PWA): added to the Home Screen, works offline.
- Hosted free on GitHub Pages. All files sit at the top of the repo, because uploading a `js/` folder failed and left a blank page.

**Training plan**
- Plan to race day in base, build, peak and taper phases, with an easier week every 4th week.
- Paces from a race time or time trial (Jack Daniels VDOT formulas).
- Session types: easy, easy + strides, long, tempo, intervals, fartlek, hills, race pace, 5K time trials, shakeout and race.
- The long run leads the build: up to 2 km a week, capped at half the week (55% in the peak phase), reaching 18 to 19 km about 3 weeks before the taper.
- Easy runs grow with the long run (about 35% of it, 3 to 8 km).
- Easier weeks keep all 4 runs and land at about 85% of the week before.
- Hard sessions are kept away from each other, the long run, and gym or football days.
- Rebuild from today or from next Monday. The last 5 plans are saved and can be restored.

**Gym and football**
- Usual week of sessions in Settings, plus one-off changes per date. Sessions marked "hard on legs" keep hard runs off that day and the day after.
- A clash warning with a swap button.

**Garmin sync (free)**
- Garmin → intervals.icu → Runplan, using his intervals.icu API key (the Strava API is paid; Strava stays for social).
- Pulls runs and walks: distance, time, pace, average and max HR, cadence, elevation, calories, treadmill or outdoor, run/walk time, second-by-second HR, and daily resting HR (14-day average shown) plus sleeping HR when Garmin sends it.
- intervals.icu does not receive VO2 max from Garmin, so there is a manual box.
- Deleted runs never come back.

**Paces that follow fitness**
- Each steady run estimates fitness from pace and heart rate reserve (blended with effort score if logged). Recent runs count more, odd runs are ignored, treadmill runs count less.
- Blended with the last time trial or race and the Garmin VO2 max trend, plus Faster/Slower adjustments.
- Sessions show pace, treadmill km/h (1% incline) and a heart rate guide.

**Routes (version 21)**
- Free OpenRouteService key (Settings → Routes): 2,000 routes a day, 40 a minute, foot paths from OpenStreetMap. Map: Leaflet 1.9.4 (kept in the app as leaflet.js and leaflet.css) with OpenStreetMap tiles.
- Every route starts from his live location (iPhone location permission). No home point.
- On each run: Quick loop from here, Plan on the map, Route to my hill (hill sessions), and his saved routes listed closest to the run's distance.
- Planner modes: Loop (3 tries, keeps the closest within 10%; hills pick the hilliest, other hard sessions the flattest), Start to finish (tap a finish, optional via points; if short, a detour point is added automatically), Draw (tap points, it follows paths between taps; Undo and Back to start).
- My hill: tap the bottom then the top once; it measures length, rise and gradient. Hill sessions route there, with warm-up and cool-down loops added to match the plan's 2 km and 1.5 km.
- Saved routes: "Save this route" on any outdoor Garmin run (GPS track from intervals.icu, stream latlng: data = lat, data2 = lon), or save any planned route. Tracks are simplified to a few dozen points.
- Save GPX for Garmin: share sheet on iPhone. Garmin Connect website → Training & Planning → Courses → Import, then Send to Device.
- 27 Nov: on his phone, measuring the hill failed with "could not connect" (map and location worked). Likely the key being refused (iPhone hides the reason as a failed connection). Asked him to open the key test URL in Safari; waiting for the result. Version 22 adds Settings → Routes → Test key (opens OpenRouteService's own answer in Safari) and a clearer error message. Tests use a fake OpenRouteService, which skips the browser's cross-site checks, so they cannot catch this kind of problem.

**Share (version 22, renamed in 23)**
- Dallas wants it called just "Share", with no mention of AI in the app. Progress → Share: Last run, Last 5 runs, Last 4 weeks or All runs, as a .txt file (share sheet on iPhone, straight into ChatGPT or Claude) or Copy text. Each finished run also has "Share this run".
- The file starts with context (goal, plan, VDOT and predictions, training paces, max and resting HR, zones, VO2 max, usual gym week), then a summary and weekly km table, then each run newest first (planned session, distance, time, pace, km/h, treadmill or outdoor, HR average and max, heartbeats per km, time in zones, cadence, run/walk, climb, calories, load, effort, notes, same-day gym), then the next 3 sessions and days to race day.

**Version 25: 4x4, half marathon tempo, Wednesday rotation, slower easy runs, 5th runs**
- Run sessions: Norwegian 4x4 (`fourx4`: 6 min easy, 4 x 4 min at 171 to 190 bpm with 3 min easy jog, 4 min easy; 35 min, about 6 km; pace guide 5:00 to 5:30 in Settings) and Half marathon pace tempo (`hmtempo`: same shape and distance as a tempo, at the HM tempo pace). Both count as hard.
- HM tempo pace: follows the current predicted half marathon pace until he sets one (Settings → Paces, with 5 s steps and current or goal pace buttons).
- Easy and long runs show 7:00 to 7:20 /km by default (Settings, or switch back to the fitness-based pace), capped at the top of Z2 (157). He does not want walk breaks (version 26 removed that wording). Display only: plan distances don't depend on it.
- Quality session rotation (Settings): one run day (Wed) rotates through a list he picks, default 4x4, HM tempo, fartlek from Wed 2 Dec. It follows the calendar (week of the start date = first item), so rebuilds keep it. If Wednesday is an easy run that week, it swaps days with the week's quality session (each keeps its distance). A fartlek or tempo shorter than the session it replaces gets a longer cool-down so the week keeps its km; the 4x4 stays 35 min. 5K time trials, taper and race weeks stay. Saving or turning it off changes the current plan in place (no rebuild): only coming, unlogged rotation-day sessions change; the original is kept on each one (`orig`), so off restores the plan exactly. Full rebuilds apply it too.
- Version 26: each coming rotation session has "Swap it, this week only" (any rotation kind, or back to the rotation). Stored as `rotation.picks[date]`, kept through rebuilds and rotation changes.
- 5th run: a rest day's sheet has "Add an easy run here" (the week's easy run length, 5 km if none). Added runs (`added: true`) are kept through rebuilds and can be removed.
- The rowing gym session from version 24 is now "Norwegian 4x4 (rowing)".
- Rebuild week numbers now continue from the last kept week.

**Version 27 (made in another chat): route server**
- Routes call `https://api.heigit.org/openrouteservice/...` instead of `api.openrouteservice.org` (routes.js BASE and the Test key link in routeui.js). Version 28 updated the route test to match.
- Reason: OpenRouteService retired the old address. Not yet confirmed working on his phone (14 Dec). Risk: in May 2026 OpenRouteService said browser access to the new address wasn't fully working. If Test key works but in-app routes say "No answer", build a small relay.

**Version 28: Share has planned vs done and daily heart rate**
- Several runs (Last 5 runs, Last 4 weeks, All runs): the runs section is now "Planned vs done", newest first. Every planned run in that stretch (from the first run in the choice, or 28 days for Last 4 weeks, or the whole plan for All) is listed with what was done: the run's numbers, "skipped" (with its note), "not done, nothing recorded", "ticked off, no run data", or "not yet, it is today". Extra runs say "Planned: nothing, an extra run". Summary adds: planned runs, done, skipped, not done, extra runs.
- Daily heart rate (from Garmin): a table of each day's resting heart rate (and average sleeping heart rate when Garmin sends `avgSleepingHR`) for the same stretch, with averages. A single run or session gets the 7 days up to it. Each run's heart rate line adds "resting N bpm that day".
- Garmin's all-day average heart rate is not available: intervals.icu wellness only has resting and sleeping heart rate. The 14-day average resting HR was already in the file's About me.
- Sync stores `sleepHr` in `S.sync.wellness` (still the last 120 days). Charts and fitness only read `rhr` and `vo2`, so they are unchanged.

**Other training (version 24)**
- Rowing, cardio, HIIT, bike, elliptical, stair stepper and swims sync from Garmin via intervals.icu (types Rowing, VirtualRow, Workout = Garmin Cardio, HighIntensityIntervalTraining, Crossfit, Elliptical, StairStepper, Ride, VirtualRide, Swim). Strength (WeightTraining) is left out. Stored in their own list (`cross`), so run km, paces, fitness score, records and zone totals for runs are untouched.
- His Forerunner 55 has no rowing mode, so he records the rower as Cardio or HIIT.
- Each session keeps heart rate every 5 s. The session screen shows time, HR (and % of max), calories, load, a tappable HR chart, zones, and Hard efforts: stretches of 90 s+ above 85% of max HR (dips under 20 s allowed), checked against a Norwegian 4x4 (4 x 4 min at 85 to 95%, 2.5 to 3.5 min above 85% per effort is right).
- "Norwegian 4x4" added to the session list (hard on legs) with how-to text using his own 170 to 190 bpm.
- Shown on Today, the day sheet, and Progress → Other training. In the Share file alongside runs, or alone via "Share this session". Remove keeps it gone after later syncs.

**Progress screen**
- PRs, predictions, per-run pace, HR and cadence charts, 28-day comparison.
- Time in each HR zone, filtered by treadmill or outdoor, counting moving time only.
- Every chart is tappable: tap or drag to pick a point, or use the ‹ › buttons to step through. The text under the chart shows the weekday, date and value (and the run type and distance on per-run charts, or the week's dates on weekly km). The fitness (VDOT) chart shows one point per day, where the score ended that day.
- Zones: 60/70/80/90% of heart rate reserve. With max 200 and resting 56: Z2 142 to 157, Z3 157 to 171, Z4 171 to 186, Z5 186+.

## Bugs fixed
- Blank page from the failed folder upload. Repo had to be public for free Pages.
- Weekly km jumping around, and long runs too short.
- Race pace switching back to goal time when pressing Faster.
- 0 km runs and a broken pace display.
- Zone totals counting standing time.
- Easy runs stuck at 3 km, and easier weeks dropping runs.
- Phone not picking up updates (it re-saved old copies). sw.js is now network-first and installs with `cache: 'reload'`.
- Rebuild cut the long run to the longest run of the last 3 weeks (9 km became 5.5 km). Recent runs can now only raise it above the Settings figure (adapt.js).
- Zones were 2% too high (Z2 to 72%). Now the standard split (fitness.js, plus the easy HR guide in app.js).

## Languages
- **HTML**: page structure (index.html).
- **CSS**: the look (styles.css).
- **JavaScript**: all the logic, as ES modules with no build step.
- **JSON**: manifest.webmanifest and package.json.
- **Markdown**: README.md and this summary.

## What each file does
| File | Job |
|---|---|
| index.html | Page shell, tab bar, pop-up sheet, messages. Loads app.js. |
| styles.css | All styling. |
| app.js | The Today, Plan, Progress and Settings screens, buttons, forms, rebuilds, sync and saving. |
| plan.js | Builds the plan week by week: phases, distances, sessions, safety caps, and the quality session rotation. |
| adapt.js | Rebuilds that keep finished runs, weekly stats, off-plan warnings, pace checks, time trial results. |
| fitness.js | Auto fitness, Garmin VO2 max trend, HR zones and zone totals. |
| vdot.js | Running maths: fitness score, predictions, paces, time formatting. |
| sync.js | intervals.icu: runs, walks, HR and cadence streams, GPS tracks, wellness, matching to the plan. |
| analysis.js | PRs, averages, filters, 28-day comparison. |
| charts.js | Bar, line and dot charts, all tappable with ‹ › stepping. |
| routes.js | Route logic: loops, start to finish with detours, hill sessions, measuring the hill, GPS tracks from runs, GPX files. |
| routeui.js | Route screens: the route section on each run, the planner, My hill, My routes in Settings. |
| leaflet.js, leaflet.css | The free map library (Leaflet 1.9.4). |
| export.js | Builds the Share text file: planned vs done for every run, daily resting heart rate, other training. |
| cross.js | Other training: which Garmin types count, syncing, 5-second heart rate, hard efforts and the 4x4 check. |
| training.js | Gym and football sessions, hard days, clashes, swaps. |
| store.js | Saving on the phone (localStorage key `runplan.v1`) and backup files. |
| dates.js | Date helpers. Weekday 0 = Monday. |
| sw.js | Offline use and updates. |
| manifest.webmanifest, icons | Home Screen app details. |
| package.json | Tells Node the files are modules, for the tests. |
| tests/plan.test.js | 67 automatic checks (on GitHub and in this project). One compares against `check/plan.before-v25.js` when that copy exists. |

## How to release an update
1. Upload the changed files to the top of the repo and press Commit changes.
2. Wait for the github-pages deployment to turn green.
3. Open the app once and check the version at the bottom of Settings.
4. If plan logic changed: Settings → Save and rebuild (from Today).

## Possible next updates
- Option for intervals.icu's 7 threshold-based zones (threshold 183).
- Send planned sessions to the Garmin watch through intervals.icu.
- Stop a quiet week shrinking weekly km on rebuild (like the long run fix).
- Fix the weekly cap label: the code says 10% but allows up to about 14%.
- A longer long run in time trial weeks (it drops to about half the week before).
- Fetch more HR streams per sync (currently 8 runs at a time).
- Automatic cloud backup (manual export only now).
