# Week Board

A personal kanban board with three lanes (Backlog, This week, Today), categories and due dates.
It runs in the browser on phone and PC, can be installed like an app, works offline, and syncs through Supabase.

Plain HTML, CSS and JavaScript, so there's no build step. GitHub Pages serves the files as they are.

## How it works

- **Offline first.** All tasks live on the device (IndexedDB), so the app is fast and works without internet.
  Changes are queued and synced to Supabase when online: at startup, after every edit, when the app comes
  back to the front, when the connection returns, and every 30 seconds.
- **Sections**, switched with the menu at the bottom:
  - **Board** — tasks in three lanes: Backlog, This week, Today.
  - **Lists** — checklists for groceries, big shopping and travel, plus your own (*+ New list*). Tap an item to tick it; *Uncheck all* reuses a list (e.g. for the next trip), *Remove checked* clears what you bought.
    *Rename or delete list* is at the bottom of each list you added.
    Groceries are marked 🍎 food or 🧴 drugstore, guessed from the name; tap the icon to change it, and use the
    filters to see only one kind.
  - **Plants** — each plant has care activities (water, fertilise, mist, clean, rotate, repot or your own), each with
    its own interval. Care that falls due this week is added to the board automatically (category Plants, This week,
    moving to Today on the day). Ticking the task, or the activity on the Plants screen, records it and schedules the
    next one. The Plants button shows how many plants need care. Settings moved to the gear at the top.
  - **Training** — plan workouts on days, log them, keep measurements. Start it by importing a training file
    (or empty); until then nothing changes elsewhere. This week's workouts and a Sunday weigh-in appear on the board;
    marking them done opens the log, filled in from the plan and last time. A workout whose day has passed leaves
    the board instead of becoming overdue. You get a warning when leg workouts have fewer than two days off in between.
    *Progress* charts weight, lifts against the plan and its range, and any other measurement or exercise, one line each.
    Devices share the line; the details and editing are under *All results*.
    The exercises in each workout and the weekly goal are at the bottom of *Week*.
    *Coach* (optional, see below) looks at your training and suggests plan changes for you to accept.
  - **Weather** — next to Morning and Evening at the top: tap *Weather* and rate the day 1–10 yourself
    (your ratings are never based on a forecast). Forgot last night? Switch to *Yesterday* in the same window. Reports charts the average of the whole day;
    the *Morning* and *Evening* filters show just that part of the day.
    Below it, the *Weather comfort index* for Warsaw: 1 (hardest on weather-sensitive people) to 10 (best), estimated from pressure and
    temperature changes, gusts and heat. The data comes from [Open-Meteo](https://open-meteo.com/) when you open Reports;
    only Warsaw's coordinates and the dates are sent. It is a rule of thumb, not a medical index.
  - **Reports** — tasks completed in a date range (with a chart and a split by category), and how many
    tasks were open over time, including the Backlog lane (recorded daily from the moment this feature arrived).
  - **Culture** — simple lists of books, movies, exhibitions, sports and music to get to. ✓ marks one as done.
- **Conflicts.** If the same task was edited on two devices, the most recent edit wins.
- **Done.** The ✓ button hides a task. Completed and deleted tasks are kept (hidden) so reports can show history.
- **Automatic moves** by due date, at most once per task:
  - due today or overdue → **Today** (on the morning it becomes due)
  - due later this week (weeks start Monday) and still in Backlog → **This week** (when its week begins)
  - leftovers in Today and This week stay where they are.
  A task is only moved if it hasn't been touched since it became due, so a task you move out of Today
  stays where you put it.
- **Security.** You sign in with email and password. Database rules (row-level security) let each account
  read and write only its own rows. Your account is created in the Supabase dashboard and public sign-ups
  are switched off, so nobody else can register.

## One-time setup

### 1. Create the database tables
Supabase dashboard → **SQL Editor** → New query → paste the contents of [`supabase/schema.sql`](supabase/schema.sql) → **Run**.

### 2. Allow the app's address
Supabase → **Authentication → URL Configuration**:
- **Site URL**: the address of your GitHub Pages site, e.g. `https://modiertos.github.io/personal-tracking.github.io/`
- **Redirect URLs**: add the same address.

### 3. Create your account
Supabase → **Authentication → Users** → **Add user** → **Create new user**. Enter your email and a strong
password, tick **Auto Confirm User**, and click **Create user**.

### 4. Close sign-ups
Supabase → **Authentication → Sign In / Providers** → turn off **Allow new users to sign up** → Save.
Leave the **Email** provider itself enabled: that's what password sign-in uses.

**Forgot your password?** Tap *Forgot password?* on the sign-in screen. The email link opens the app in
your browser, where you choose a new one. This uses Supabase's standard email, so no template changes are needed.

### 5. Add the project key
In [`js/config.js`](js/config.js), set `SUPABASE_KEY` to your project's **anon** (or **publishable**) key from
Supabase → **Project Settings → API Keys**. This key is meant to be public; the database rules protect your data.
Never put the `service_role` / secret key here.

### 6. Publish
GitHub repository → **Settings → Pages** → Source: *Deploy from a branch*, branch `main`, folder `/ (root)`.

### 7. Install on your devices
- **iPhone (Safari):** Share → *Add to Home Screen*.
- **Android (Chrome):** menu → *Install app*.
- **PC (Chrome/Edge):** the install icon in the address bar.

## Coach (optional)

A chat in Training that uses the Claude API, which is paid separately from a Claude subscription. Without it the rest works as usual.

1. In the [Claude Console](https://platform.claude.com) buy a small amount of credit (e.g. $5) and leave **auto-reload off**:
   when the credit runs out, calls stop. Create an API key.
2. Supabase dashboard → **Edge Functions → Secrets** → add `ANTHROPIC_API_KEY` with that key. Never put it in this repository or in the app.
3. `.github/workflows/coach.yml` deploys the function on every change on `main` (or run it from the Actions tab).
   It uses the same `SUPABASE_ACCESS_TOKEN` as the database workflow.

- **Sent only when you press Send or Plan my week:** your message and the last few, workouts, measurements, the training plan and
  your own note for the coach. *See what is sent* shows it in full. Weather, food, tasks and private notes are not sent.
- **Changes are suggestions.** The app checks them with its own rules; nothing changes until you press Apply, at most twice a week.
- **Monthly limit** ($5 unless you change it), checked on the server before each call. A warning shows from 80%. The amount is
  worked out from list prices in `supabase/functions/coach/core.js`; the Console has the exact bill.

## Personal data

This repository is public. Training history, weights, goals and health notes are imported in the app
(Training → *Import file*) and stored only on your devices and in your own database rows. Don't put them in code or tests.
Importing a file again adds only what is missing; it never changes what is already there.

## Releasing changes

When you change any app file, bump `VERSION` in [`sw.js`](sw.js) (e.g. `v1` → `v2`).
Devices download the new version in the background and show "A new version is ready · Reload".

## Files

| Path | What it does |
|---|---|
| `index.html`, `css/app.css` | Page and styles |
| `js/app.js` | Board, editing, settings, sign-in |
| `js/store.js`, `js/db.js` | Data on the device (IndexedDB) |
| `js/sync.js` | Push/pull with Supabase |
| `js/groceries.js` | Food or drugstore: the words the guess is based on |
| `js/rules.js` | Daily automatic moves |
| `js/meteo.js` | Weather comfort index: the formula and the download |
| Culture section | `culture_items` table in `supabase/schema.sql`; UI in `js/app.js` |
| Checklists | `checklist_items` table in `supabase/schema.sql`; built-in lists defined in `LISTS` in `js/app.js`, your own stored in the same table under `@lists` |
| `js/training-rules.js` | Training rules and the import file format (plain functions) |
| `js/training.js`, `js/training-ui.js` | Workouts and the board; the Training section |
| `js/training-charts.js` | Progress charts |
| `js/coach.js`, `js/coach-ui.js` | Coach: what is sent, checking and applying suggestions; the chat |
| `supabase/functions/coach/` | Coach server function: sign-in, monthly limit, the call to Claude |
| `tests/` | Tests for the training rules: `node --test` (Node 22+, nothing to install) |
| `js/config.js` | Supabase address and public key |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and installable app |
| `vendor/supabase.js` | Supabase client 2.119.0, kept in the repo so it works offline |
| `supabase/schema.sql` | Tables, security rules and the sync function |

## Database updates (automatic)

`.github/workflows/database.yml` runs `supabase/schema.sql` against the Supabase project every time that
file changes on `main` (and on demand from the Actions tab). The script is safe to run repeatedly.
One-time setup: create a personal access token in Supabase (Account → Access Tokens) and save it in this
repository as the Actions secret `SUPABASE_ACCESS_TOKEN` (Settings → Secrets and variables → Actions).
Without the secret the workflow skips the update and shows a warning.
