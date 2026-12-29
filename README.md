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
  - **Lists** — checklists for groceries, big shopping and travel. Tap an item to tick it; *Uncheck all* reuses a list (e.g. for the next trip), *Remove checked* clears what you bought.
  - **Plants** — each plant has care activities (water, fertilise, mist, clean, rotate, repot or your own), each with
    its own interval. Care that falls due this week is added to the board automatically (category Plants, This week,
    moving to Today on the day). Ticking the task, or the activity on the Plants screen, records it and schedules the
    next one. The Plants button shows how many plants need care. Settings moved to the gear at the top.
  - **Cooking** — a menu for the week: breakfast, lunch and dinner for each day. *Plan my menu* invents it from the
    built-in vegetarian recipes (2 portions each), *New ideas* changes it, and *Swap* changes a single meal. Tap a meal for the
    recipe, or write your own. *Add to groceries* adds up the ingredients and puts them on the Groceries checklist.
    A `#menu=` link (format in `js/meals.js`) adds a ready-made menu and its groceries after you confirm.
  - **Weather** — next to Morning and Evening at the top: tap *Weather* and rate the day 1–10 yourself
    (nothing is fetched from the internet). Reports shows the averages and a chart.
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
| `js/rules.js` | Daily automatic moves |
| Culture section | `culture_items` table in `supabase/schema.sql`; UI in `js/app.js` |
| Checklists | `checklist_items` table in `supabase/schema.sql`; lists defined in `LISTS` in `js/app.js` |
| `js/meals.js`, `js/recipes.js` | Weekly menu (`meals` table) and its recipe ideas |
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
