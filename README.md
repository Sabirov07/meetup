# Meetup

A shared workspace for two people — an employee and their employer — that turns
conversations into clear, trackable ownership.

The product is built around one idea: **a model can read a conversation, but it
cannot decide who committed to what.** So AI output never becomes a commitment
on its own. It lands as a *proposal*, carrying the evidence behind it and an
honest statement of how sure it is, and a person approves, edits, or rejects it.

---

## What works right now

Against a real Postgres database, with no stubs:

| Area | State |
|---|---|
| Auth | Open sign-up with email + password, or **Continue with Google**. Server sessions (scrypt hashes, httpOnly cookie, opaque tokens). Sign in, sign out, route protection. |
| Tasks | Create, edit, delete, comment, depend-on, complete. Optimistic updates with rollback. |
| Documents | Every task has a Markdown document body: headings, checklists, quotes, code, dividers and images. Toolbar, `/` block menu, ⌘B/⌘I/⌘E/⌘K, list continuation on Enter, autosave, a full-width split view with live preview, and checklists that can be ticked straight from the read view. |
| Knowledge | A workspace library of pages: the same document editor, organised by label rather than by folder, with pinning, full-text search across bodies, and the command palette finding a page by a phrase written inside it. |
| Images | Pasted, dropped or picked into a document. Stored in Postgres and served from `/api/attachments/[id]`, which requires a session in the owning workspace — so a screenshot in a task is not readable by URL alone. |
| Boards | Dashboard owner panels + per-page kanban. Drag between statuses and between owners; a move reassigns, never copies. |
| Sections | A workspace splits into named areas — front end, design, back end — each with its own board, counts and colour in the sidebar. Work that belongs nowhere lives in *No section*, and deleting a section never deletes the work inside it. |
| Prioritisation | Smart priority engine with a visible, per-task explanation of *why* a task ranks where it does. |
| Sorting | 8 modes. Manual order is never silently re-sorted. |
| Filtering | 9 facets that combine correctly; filtered counts stay distinct from global counts. |
| Meetings | Create, track through a real lifecycle, attach a transcript, delete. |
| Transcripts | Stored per meeting, server-side; only sent to the browser when explicitly opened. |
| AI review | Summary, decisions, open questions and proposed tasks, each labelled Confirmed / Inferred / Suggested. Approve, edit, bulk-approve or reject. |
| Recommendations | Derived from live task state; every one cites the tasks it came from. |
| Activity | Full audit trail — status, owner, priority and deadline changes, with from → to. |
| Team | Invite by link, accept, roles, remove-with-handover, leave, and a per-member workload roster. Everyone joins as an administrator, so the whole team can run the place. One person can belong to several workspaces and switch between them. |
| Settings | Your own profile and avatar colour, workspace name, default ordering, and exactly which integration env vars are missing. |

Everything above was exercised end to end in a browser against the live
database, including a full task lifecycle (create → in progress → waiting →
complete) with the statistics and history verified at each step.

## What needs credentials

Both are **optional**. The product does not simulate either one — where a
credential is missing, the UI says so and the control is disabled.

- **Transcript analysis** needs `ANTHROPIC_API_KEY`. Without it, transcripts are
  stored but the *Analyse* button is disabled and says why.
- **Google sign-in** needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Without
  them the login page simply does not offer it and says which variables are
  missing; email and password keep working.
- **Google Meet** needs `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and
  `GOOGLE_REDIRECT_URI`. Without them, *Create a Google Meet* is disabled and
  you paste a link instead. The app never invents a `meet.google.com` URL.

### Signing in

Three ways in, all real:

- **Create an account** at `/signup` — name, email, password (8 characters or
  more). The account gets its own workspace and is its administrator.
- **Sign in** at `/login` with that email and password.
- **Continue with Google**, on either page.

Google sign-in and the Google *Meet* integration are deliberately separate
flows on the same OAuth client:

| | Sign-in | Meet |
|---|---|---|
| Scopes | `openid email profile` | `meetings.space.created`, `meetings.space.readonly` |
| Redirect URI | `/api/auth/google/callback` | `/api/google/callback` |
| Stores tokens | No — the ID token is read once and discarded | Yes, in `google_accounts` |

Signing in therefore never asks for Meet permissions, and connecting Meet stays
a separate, explicit step in **Settings**. Both redirect URIs have to be listed
on the OAuth client. The sign-in one defaults to `APP_URL` +
`/api/auth/google/callback`; override it with `GOOGLE_AUTH_REDIRECT_URI` when
the public URL differs from `APP_URL`.

A Google account whose verified email matches an existing account is **linked**
to it rather than duplicating the person. Matching is on Google's `sub` claim
first, which does not change when someone changes their Google email address.

### Google Meet transcripts, specifically

Worth knowing before you spend time on the setup:

- Meet only produces transcripts for a **Google Workspace** plan that includes
  transcription. A personal `@gmail.com` account can complete OAuth and call the
  API, but `conferenceRecords.transcripts` will always be empty.
- Transcription must have been **switched on during the call**. It is not
  retroactive.
- Transcripts are **not available the moment a call ends** — which is why
  *Awaiting transcript* is a normal state in the lifecycle, not an error.
- Scopes requested: `meetings.space.created`, `meetings.space.readonly`.
- Google deletes transcript entries **30 days** after the conference ends.

Setup: Google Cloud Console → enable the *Google Meet API* → create an OAuth
client (Web application) → add your redirect URI exactly as it appears in
Settings → put the id and secret in `.env.local`. Then connect your account from
the Settings page.

---

## Running it

```bash
npm install
cp .env.example .env.local   # then fill in DATABASE_URL, DIRECT_URL, AUTH_SECRET
npm run db:migrate
npm run db:seed
npm run dev -- -p 3100
```

Open `http://localhost:3100`. Either **create an account** at `/signup`, or sign
in with one of the seeded accounts — those emails are printed by the seed, and
the password is the `SEED_PASSWORD` value in `.env.local`.

`db:seed` is optional. It exists so the app is not empty on a first look; a
brand-new account gets its own empty workspace instead. The seeded names
(*Alex Morgan*, *Maya Chen*) are placeholders — rename them, and the workspace,
from **Settings**.

### Scripts

```bash
npm run dev          # dev server
npm run build        # production build
npm run typecheck    # tsc --noEmit
npm run lint         # eslint
npm run db:migrate   # apply migrations
npm run db:seed      # reset + reseed demo content
npm run db:studio    # browse the database
```

---

## Working as a team

The whole model is one sentence: **a workspace is the unit of access, and a
membership is the only way in.** Everything — tasks, meetings, transcripts,
pages, images — is scoped to a workspace id that comes from the session, never
from the browser, so adding someone to a workspace is exactly what grants them
sight of its work and nothing else.

### Adding someone

1. **Team → Invite someone.** They join as an **administrator** unless you
   say otherwise:
   - **Administrator** (the default) — does the work, and also invites,
     removes, changes roles, manages sections and renames the workspace.
   - **Member** — does the work. Sees everything, can create and reassign,
     but cannot manage the workspace itself. For the rare team that wants
     that line drawn.
   Leave the email empty for a link anyone may use, or fill it in to pin the
   invite to one address. A job title here means they arrive already labelled.
2. **Copy the link and send it however you already talk.** No mail is sent
   from the product — a flow that silently needs SMTP configured is worse than
   one that hands you a link.
3. They open it and either sign in or create an account. Both paths, and
   **Continue with Google**, land in your workspace, because the token is held
   in a short-lived httpOnly cookie across the round trip.
4. A link **works once**, expires after **7 days**, and can be revoked from the
   Team page before anyone uses it.

Someone who signs up through an invite does *not* also get a personal
workspace — they join yours and that is the only one they see, which is the
point of inviting them.

### Running the team

- **Assigning work.** Every assignee picker — the task form, the row menu, the
  drawer, and dragging a card between owner columns — lists every member of the
  workspace. Reassignment is a move, never a copy, and lands in the activity
  trail as `owner changed, from → to`.
- **Seeing what people carry.** The Team page shows open / overdue / completed
  per person. `Team tasks` is everyone else's board; `?owner=<id>` — what the
  Team page links to — narrows it to one person.
- **Nobody's tasks.** Unassigned open work is counted on the Team page rather
  than left to rot in a pile no one checks.
- **Removing someone.** You are asked where their open tasks go: to a named
  colleague, or to the unassigned pile. Completed work and comments stay put.
  Tasks outlive people.
- **Leaving.** You can leave any workspace except your last one, and the last
  administrator cannot leave or be demoted while anyone else is still there —
  otherwise a workspace becomes unmanageable, or an account becomes unusable.

### Splitting the work into sections

One board for a whole company stops working the moment two disciplines share
it. **Sections** are the fix: named areas of the same workspace — *ФРОНТ*,
*Back End*, *Дизайн* — each with its own board.

- **Make one** from the `+` beside **Sections** in the sidebar. A name, an
  optional line about what belongs in it, and a colour from the same six the
  avatars use. Anyone in the workspace can make, rename and recolour them.
- **File work into one** from the section picker in the task form, or from
  *Section* in the open task. A task started from a section's own board
  arrives already filed under it.
- **Read them anywhere.** Each section is a row in the sidebar with its own
  open count, a dot on every task row, and a facet in the filter bar — so
  *All tasks* can still be narrowed to one area without leaving the page.
- **Work that belongs nowhere** collects under **No section**, which only
  appears while something is actually in it.
- **Deleting a section deletes the section.** The tasks inside it move to
  *No section* and the confirmation says so before you click, because the
  only question anyone has at that point is whether their work is about to
  disappear with the folder.

A section is a container, not a second kind of access: everyone in the
workspace sees every section. Access is still the workspace, and only the
workspace — see the sentence that opens this part of the README.

### Process tasks: one task, the whole flow

A process — the paywall, refunds, onboarding a supplier — used to be spread
over three places: its flow in a flowchart, what was learned in the library,
the argument in a task. A **process task** puts it on one page.

Any task can be one, in whichever section it already lives. Switch
**Process** on in the task's properties and it is the same task — same
section, same status, same board column — with four more blocks, and nothing
is duplicated to get them:

- **Goal** — two or three lines: what this solves, and why.
- **Flow** — an ordinary flowchart, drawn inside the task and folded until it
  is wanted. Draw it from the steps in one click, pick one you already have,
  or open it on the canvas for the branches a straight line cannot say. Click
  a box and its step opens.
- **Steps with screenshots** — the task's own steps, each with who performs
  it (client, supplier, admin, system), the box it is drawn as, and an ordered
  strip of screenshots with captions. A screenshot is a **mock** of the screen
  before the build or the **real** thing after it, and says which.
- **Review** — three sign-offs, who gave each and when.

A section can also be marked a **process section** in its settings: that is a
shortcut that makes every task filed there a process without switching each
one on. It is never the only thing holding a process together: a task moved
out of such a section — or left behind when the section is deleted or its
switch turned off — keeps its goal, flow, screenshots and review.

A process **uses the statuses the workspace already has**. Review sits beside
the status instead of in it — three sign-offs, given in order, each by one
named person:

```
Flow agreed (PM)  →  Build reviewed (PM)  →  Final approval (CEO)
```

- Nothing is "sent" for review. A sign-off waits on its holder from the
  moment the task has what it needs, and until then the Review block says
  what is missing: a goal, a flow and steps for the first; a **real
  screenshot on every step** for the other two.
- The **PM reviewer** and the **CEO** are chosen once for the workspace, in
  Settings (an administrator's to set). A task may name its own PM reviewer.
- The task's **assignee** and the **PM reviewer** can change the goal, flow,
  steps and screenshots. Everyone else reads and comments — on any block, in
  the task's one discussion — and can still move the task between statuses.
- Whoever gave the latest sign-off can withdraw it, with a line of why that
  lands in the discussion.
- **Changing the flow clears the sign-offs**, wherever the chart was edited
  from, so it is agreed again. Moving a box does not count; a new box, a
  different arrow or a reworded label does.
- A reviewer sees what waits on them under the bell, until they act on it.

On the final approval a clean **read-only page** is saved to the library: the
goal, the flow as it stood, and each step with its real screenshots. Comments,
mocks and review history stay in the task. If the process is later changed and
approved again, the page is rewritten and the earlier version kept.

Turning the switch off hides the blocks; nothing is deleted, and turning it
back on brings them back.

### Who can manage the workspace

**Everyone, by default.** A membership is created as `ADMINISTRATOR`, and so
is an invite unless you change it. Joining a team and then having to ask the
person who sent you the link for permission to rename a section is friction
with nothing behind it.

`MEMBER` still exists and is still offered in the invite form, for the team
that genuinely wants a do-the-work-only role — and the last-administrator
guard needs a second role to be meaningful. Change someone from the Team page.

### More than one workspace

Click the workspace name in the sidebar: it lists every workspace you belong
to, switches between them and creates a new one. A separate company, a client,
a side project — same account, separate data.

## Trying the whole flow

1. **Meetings → Start meeting.** Pick *No link yet* (or paste a Meet link).
2. Open the meeting → **Add transcript**. Paste a conversation in
   `Name: what they said` form, one turn per line. Speaker labels are what the
   ownership detection reads.
3. **Analyse** (needs `ANTHROPIC_API_KEY`). The model returns a summary,
   decisions, open questions and proposed tasks.
4. **AI review.** Each proposal shows its owner, priority and deadline with an
   evidence level and a one-line rationale. Anything genuinely ambiguous is
   flagged *Needs a decision*.
5. **Approve.** A real task is created, linked back to the meeting and the
   quote it came from, and marked confirmed-by-human so re-analysis can never
   overwrite it.

Without an API key you can still do steps 1–2 and 4–5, because the workspace is
seeded with a labelled sample analysis.

---

## Architecture

The source tree is split by where the code runs. Each folder has its own
README with the detail.

```
prisma/schema.prisma      17 tables. Ownership is always a member reference,
                          never a "me"/"employer" enum.

src/backend/              Server only — never reaches the browser.
  actions/                Server Functions. Validation, authorisation, activity.
  data/                   Reads → view models (dates serialised for the client).
                          `knowledge.ts` derives each page's excerpt and counts
                          server-side, so a library of long pages is not shipped
                          whole to render a list of headlines.
  auth/                   Sessions, scrypt hashing, account provisioning,
                          the authorisation chokepoint.
  ai/                     Claude extraction behind a strict schema.
  google/                 Sign-in (identity.ts) + Meet REST v2 (oauth.ts, meet.ts).
  images/                 Pixel size read out of an image header.
  db.ts, app-url.ts       Prisma client; the app's public origin.

src/frontend/             Everything the browser gets.
  components/             ui/ primitives, then one folder per surface.
  lib/                    Formatting and class-name helpers.
  styles/globals.css      Design tokens. No component writes a raw colour.

src/shared/               Pure logic both sides run. No database, no DOM.
  domain/                 Priority scoring, filters, stats, labels, types.
  doc/                    The document format: a Markdown subset parsed to a
                          typed block tree, plus the editor's text transforms.

src/app/                  Routes, and nothing else. Next.js requires this
                          folder; pages and route handlers stay thin and call
                          into backend/ and frontend/.
```

**Why `shared/` rather than two folders flat.** Filing the domain logic under
either side would misstate who depends on it — the task list scores priorities
in the browser with the same function the server uses, and the document parser
runs in both. Keeping it apart is what lets `backend/` mean *server only* and
`frontend/` mean *shipped to the browser*, with no exceptions to remember.

**Components importing `backend/actions/` is the network boundary.** A Server
Function's body never ships to the browser; the import is a reference the
bundler turns into an RPC call. It is the one import that crosses layers, and
it crosses in the direction a client-server app expects.

A few decisions worth knowing:

**Authorisation is enforced in the server layer, not by RLS.** Prisma connects
as the Postgres owner role, which carries `BYPASSRLS`, so row-level policies do
not constrain application queries. Every read and write is scoped by a
`workspaceId` that came from `requireSession()`. RLS is still enabled on every
table with no permissive policies, which matters: it locks down the public
PostgREST endpoint Supabase exposes on every project by default.

**Documents render as React, never as HTML.** `lib/doc/markdown.ts` parses the
Markdown subset into a block tree and `components/doc/doc-content.tsx` renders
each node as an element, so there is no `dangerouslySetInnerHTML` on the path a
task body travels and markup pasted into a document stays text. Link and image
targets go through an allow-list; `javascript:` and `data:` URLs render as the
text that was typed.

**Embedded images live in Postgres.** Not in `public/`, which is readable by
anyone holding the URL, and not in a bucket, which would need its own
authorisation story. `task_attachments` rows carry the workspace id, and
`/api/attachments/[id]` fetches by id *and* the caller's workspace — so a
screenshot pasted into a task is behind the same check as the task. Uploads go
through a Route Handler rather than a Server Function because Server Functions
cap request bodies at 1 MB.

**A knowledge page and a task description are the same document.** One
Markdown format, one parser, one editor, one image pipeline — a page is just a
body without a task attached to it. That is also why `attachments` carries
`taskId` and `knowledgeDocId` with a CHECK that exactly one is set, rather than
two parallel tables that would drift apart.

**AI output is quarantined.** It is written to `meeting_analyses` and
`task_proposals`, never to `tasks`. `Task.confirmedByHuman` records the moment a
person took responsibility for a value, and re-analysis will not touch those
rows.

**Cache Components is on.** Every route is session-gated, so each page segment
declares `instant = false` and streams a skeleton from a `<Suspense>` boundary.
Clock reads happen after `connection()`, never during prerender.

**Two database URLs.** Runtime uses the transaction pooler (6543); migrations
use the session pooler (5432), because the transaction pooler rejects Prisma's
prepared statements.

---

## Not built

Stated plainly rather than stubbed:

- **Automatic transcript retrieval.** The Meet API client (`lib/google/meet.ts`)
  implements space creation, conference records, transcripts and entries, and
  `Transcript` carries `retryCount` / `nextRetryAt` for backoff — but no
  scheduled job calls it yet. Transcripts are attached manually today.
- **Invite email.** Invites are links you send yourself. Nothing in the product
  sends mail, so there is no "we have emailed them" to be untrue about.
- **Guest / read-only access.** A membership is full read-write by design;
  the only distinction is administrator or not. Per-task or per-project
  permissions are not modelled.
- **Password reset.** No email is sent anywhere in the product, so there is no
  recovery flow. An account that signed up with Google has no password at all,
  and the login form says so rather than claiming the password is wrong.
- **Google Meet embedded in-page.** Meet opens in a separate tab, which is both
  what Google supports and what keeps the task board usable during a call.
