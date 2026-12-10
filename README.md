# Week Board

A personal kanban board with three lanes (Backlog, This week, Today), categories and due dates.
It runs in the browser on phone and PC, can be installed like an app, works offline, and syncs through Supabase.

Plain HTML, CSS and JavaScript, so there's no build step. GitHub Pages serves the files as they are.

## How it works

- **Offline first.** All tasks live on the device (IndexedDB), so the app is fast and works without internet.
  Changes are queued and synced to Supabase when online: at startup, after every edit, when the app comes
  back to the front, when the connection returns, and every 30 seconds.
- **Conflicts.** If the same task was edited on two devices, the most recent edit wins.
- **Done.** The ✓ button hides a task. Completed and deleted tasks are removed for good after 30 days.
- **Automatic moves**, once per day on each device:
  - due today or overdue → **Today**
  - due later this week (weeks start Monday) and still in Backlog → **This week**
  - leftovers in Today and This week stay where they are.
  A task you move by hand stays put until the next day.
- **Security.** Sign-in uses a one-time code sent to your email. Database rules (row-level security) let each
  account read and write only its own rows. After you've created your account, switch off new sign-ups (step 4).

## One-time setup

### 1. Create the database tables
Supabase dashboard → **SQL Editor** → New query → paste the contents of [`supabase/schema.sql`](supabase/schema.sql) → **Run**.

### 2. Allow the app's address
Supabase → **Authentication → URL Configuration**:
- **Site URL**: the address of your GitHub Pages site, e.g. `https://modiertos.github.io/personal-tracking.github.io/`
- **Redirect URLs**: add the same address.

### 3. Put the sign-in code into the email
Supabase → **Authentication → Emails** (Email Templates) → **Magic Link**. Make sure the message contains
`{{ .Token }}`, for example:

```html
<h2>Your Week Board code</h2>
<p>Enter this code in the app: <strong>{{ .Token }}</strong></p>
<p>Or <a href="{{ .ConfirmationURL }}">sign in with this link</a> on this device.</p>
```

The code matters on phones: an app installed on the home screen doesn't share sign-in with the browser
that opens email links, so typing the code is the reliable way to sign in there.

### 4. Sign in once, then close sign-ups
Open the app, sign in with your email. Then in Supabase → **Authentication → Sign In / Providers**
turn off **Allow new users to sign up**. Your existing account keeps working; nobody else can create one.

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
| `js/config.js` | Supabase address and public key |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and installable app |
| `vendor/supabase.js` | Supabase client 2.119.0, kept in the repo so it works offline |
| `supabase/schema.sql` | Tables, security rules and the sync function |
