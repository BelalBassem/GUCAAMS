# Campus-experience ideas: handoff

Last updated 23 Nov 2026. **All 9 ideas, Simple view and the signpost navigation are built, committed and merged into `main` (Omar, 23 Nov).** Read this first if any of it needs changing.

Omar picked 9 of the 11 frontend ideas published on 16 Nov (overview: https://claude.ai/artifact/AuttV5AF39CuDCCg51qUrJ). They are built **one at a time**; after each one Omar reviews it and commits it himself. Dropped: 6 Room wayfinding, 10 Title font. The grading deadline was extended (new date not set): faster is better, but every page must keep working and look good.

All work is frontend-only, inside `client/`. Omar supervises Loay and Alaa and edits their pages after they finish; there is no need to tell them about changes to their pages.

The approved plan is `~/.claude/plans/there-is-no-reason-glittery-wilkinson-of-cdae930d-e9b3-4dfe-b4ad-79779cf30701.md`.

## Status

| Step | Idea | Status |
| --- | --- | --- |
| 1 | 3 Off-campus 404 | Done, merged |
| 2 | 11 Micro-interactions | Done, merged |
| 3 | 4 Page transitions | Done, merged |
| 4 | 1 Campus gate login | Done, merged |
| 5 | 8 Credit-hour gauge | Done, merged |
| 6 | 5 Tactile timetable | Done, merged |
| 7 | 7 Advising journey line | Done, merged |
| 8 | 9 Graduation staircase | Done, merged |
| 9 | 2 ID card profile | Done, merged |
| — | Simple view switch (added 23 Nov) | Done, merged |
| — | Campus signpost navigation (added 23 Nov) | Done, merged |

Before step 4 there was a merge of `origin/main` into `azar-edits` (commit `005259a`); the Notifications conflict was resolved by taking main's file and re-adding the `vt-tab-panel` wrapper.

### Check steps 4 and 5 are committed

Run `git status` in `client/`. If any of these show as changed, commit them:

```
git add package.json package-lock.json vite.config.js src/layouts/campus src/context/campusTransition.js \
  src/layouts/AuthLayout.jsx src/routes/router.jsx src/pages/auth/LoginPage.jsx
git commit -m "Campus gate sign-in: 3D GUC gate that reacts to the form and plays the walk in and out"
git add src/pages/builder/CreditGauge.jsx src/pages/builder/ScheduleBuilderTab.jsx
git commit -m "Schedule Builder: credit-hour gauge with allowance, extra and over-limit levels"
git push
```

### De-slop pass (23 Nov, after the merge)

The shared parts were checked against the 21 patterns of https://www.paralect.com/blog/signs-of-ai-slop-in-design. Changed: table rows no longer fade in one after another (`DataTable`), timetable cards no longer fade in on mount (`ScheduleSlotCard`), toasts slide in in 260 ms and only errors keep the coloured perforated edge (`ToastProvider`), nothing moves on its own any more (signpost signs no longer sway; picker alternatives sit on a still shadow; previews don't drift), the mono eyebrows went (hub greeting, "404 · path", "GUC · VISITOR PASS"), so did the "You are here" plaque, avatars use one neutral tint (the tutorial/lab tints mean session types), white replaces ember-100 text on ember (4.19:1 was below 4.5:1), and numbers are digits in the bachelor-project rules. Already clean before: no emoji, glass, gradients, purple, glow, italic accents, caps eyebrows or nested boxes; text contrast of 5:1 or more everywhere else. Left on purpose: initials instead of photos (the app has none) and white cards with a border on the grey canvas (the theme). Playwright no longer needs `force` for the signpost signs.

### Simple view (added 23 Nov, between steps 5 and 6)

Omar wants the site to stay professional for advisors, coordinators and administrators, so there is a **Simple view** switch for every role: an item of the user menu (top right, under the name; moved there from the top bar on 25 Nov) and a toggle chip in the corner of the sign-in pages. When on: no page or tab transitions and no animations (spinners and skeletons still move), a plain sign-in card instead of the gate, and a plain "Page not found" with buttons instead of the signpost. It is saved per device in `localStorage` (`guc-simple-view`), so the sign-in page follows it too, and other open tabs follow.

Files: new `src/context/simpleView.js` (store, `useSimpleView()`, `isSimpleView()`, sets `<html data-simple>`), new `src/components/SimpleViewToggle.jsx`; changed `src/main.jsx`, `src/styles/main.css` (`:root[data-simple]` rules at the end), `src/utils/viewTransition.js`, `src/layouts/campus/CampusStage.jsx`, `src/layouts/AuthLayout.jsx` (`PlainAuthLayout`), `src/layouts/TopBar.jsx`, `src/routes/NotFound.jsx`, `src/pages/builder/CreditGauge.jsx` (numbers only, nothing counts). Commit:

```
git add src/context/simpleView.js src/components/SimpleViewToggle.jsx src/main.jsx src/styles/main.css \
  src/utils/viewTransition.js src/layouts/campus/CampusStage.jsx src/layouts/AuthLayout.jsx src/layouts/TopBar.jsx src/routes/NotFound.jsx \
  src/pages/builder/CreditGauge.jsx
git commit -m "Simple view: one switch turns off animations and the campus extras"
git push
```

**Rule for steps 6–9:** every new effect must also switch off in Simple view, the same way it does for reduced motion: `useSimpleView()` in components, `isSimpleView()` in plain JS (e.g. before a Web Animations call), or `:root[data-simple]` in CSS. CSS transitions and keyframe animations are already cut to 1 ms by the global rule, but pointer tilt (inline transforms), Web Animations API calls and drawings that replace a plain view (staircase, ID card, journey line) need an explicit check. Where an idea replaces a plain view (staircase, ID card), Simple view shows the plain view.

### Campus signpost navigation (added 23 Nov, after Simple view)

The 404 signpost became the app's navigation (Omar's request):
- Signing in through the gate lands on the **hub** `/campus` (`SIGNPOST_PATH` in `routeConfig.js`, page `pages/campus/CampusSignpostPage.jsx`): "Where to, <first name>?" and one post with a sign for every page of the user's sidebar, alternating sides (all on the right on phones), dense spacing above 5 signs. Hover or focus turns a sign ember and faces it forward.
- The hub's background is the 3D campus seen from inside the gate, where the sign-in walk ends (24 Nov): `CampusStage` stays mounted on `/campus` at z-0 with view `'inside'` (still, no pointer drift; the flat `GateIllustration view="inside"` with reduced motion or no WebGL), `AppShell` is see-through there, the greeting sits in a white box, and the post stands in the middle of the street (`CampusSignpost onScene`: white signs, all as wide as the widest (`--sign-w`, measured) so they balance around a longer mid-grey post (`--post-extra`), and a shadow on the paving at its foot; at the bottom of the page, centred; on phones the group is centred, with a smaller turn and 66px spacing; CSS `.signpost-post[data-scene]`). Sign shadows are a plain offset shape, not a CSS filter, only the link inside a sign turns (the `li` stays put), and each sign has its own `perspective()` instead of a shared 3D scene (no `preserve-3d`), so nothing is depth-sorted and moving between signs doesn't flicker; the pointed-at sign gets `z-index: 1`. This applies to Not Found's signs too. Walking in onto the hub no longer fades the scene out.
- Choosing a sign opens the page and the signs **move into the sidebar** (View Transitions: hub and sidebar signs share `signTransitionName(path)` from `utils/viewTransition.js`). The sidebar (`layouts/SignpostSidebar.jsx`) is one post, every sign pointing right, the current page's sign ember. Its brand ("GUC Schedules · Campus signpost") links back to the hub.
- **404** = the same hub under "You've wandered off campus" (Omar chose this).
- Hub and 404 have no sidebar: their routes carry `handle: { signpost: true }` (`signpost: true` in `routeConfig.js`; the `*` route in `router.jsx`), and `AppShell` checks `useMatches()`. This also keeps each sign name on screen once.
- `PublicOnlyRoute.jsx` sends a signed-in user from `/login` to the hub (it, not `LoginPage`, wins the redirect after sign-in); `LoginPage.jsx` does the same.
- **Simple view**: no hub (sign-in and `/campus` go to the landing page), the original `Sidebar`, the plain 404.
- The shared post is `components/CampusSignpost.jsx`; CSS `.signpost-post`, `.signpost-sign` (`--i`, `--step`, `--turn`), `.signpost-arrow` (`--point`) in `styles/main.css`.
- Playwright: hub signs sway forever, so `hover`/`click` on them need `{ force: true }`.

Files: new `src/components/CampusSignpost.jsx`, `src/pages/campus/CampusSignpostPage.jsx`, `src/layouts/SignpostSidebar.jsx`; changed `src/routes/routeConfig.js`, `src/routes/router.jsx`, `src/routes/PublicOnlyRoute.jsx`, `src/routes/NotFound.jsx`, `src/layouts/AppShell.jsx`, `src/layouts/Sidebar.jsx`, `src/pages/auth/LoginPage.jsx`, `src/utils/viewTransition.js`, `src/styles/main.css`.

### Branches (23 Nov)

The credit gauge (`14e2e80`) is on `azar-edits` only: PR #198 merged `azar-edits` into `main` at the gate commit, before the gauge was pushed. Simple view was written while `main` was checked out and was moved to `azar-edits` with a stash. The next PR from `azar-edits` brings both to `main`. Before starting a step, check `git branch --show-current` says `azar-edits`.

## Remaining steps

Each step ends with the checks in "How to verify", then Omar gets the git commands for that step's files.

### Step 6: Tactile timetable (idea 5, about 1 day)

**Built 23 Nov.** What it does:
- Every timetable card lifts and tilts toward the mouse: CSS `.tactile-card` in `main.css` with `--tilt-x`/`--tilt-y` set by `ScheduleSlotCard`. Not on touch or in print.
- In `mode="select"` (the builder's picker) the alternatives still to choose float on a breathing shadow (`.tactile-float::after`). The card itself never moves, so it is never a moving target and Playwright clicks still work. Dashed `previewSessions` drift (`.tactile-bob`); only the component gallery uses them today.
- `useAdvisingBuilder` exposes `cue`: after a save the server accepted, the newly added meetings drop in (Web Animations, 280 ms), in the picker and in the main timetable. A 409 `TIMETABLE_CLASH` refusal (`details.issues[].slotId` / `conflictingSlotId`) nudges those two cards apart once, and the server's message stays in the "Change not saved" alert. Both `WeeklyTimetable`s in the builder take `cue={builder.cue}`.
- Everything is off with reduced motion and in Simple view. Checked with a throwaway spec that records `Element.animate` calls: no drop before the server answers, two opposite nudges on a clash, nothing in Simple view. The full suite passes (44).

Commit (from `client/`):
```
git add src/components/ScheduleSlotCard.jsx src/components/WeeklyTimetable.jsx src/hooks/useAdvisingBuilder.js \
  src/pages/builder/ScheduleBuilderTab.jsx src/pages/builder/SlotPicker.jsx src/styles/main.css
git commit -m "Tactile timetable: cards lift and tilt, alternatives float, picks drop in, clashes nudge apart"
git push
```

Original plan:

Demo: https://claude.ai/artifact/7AQXsnJz1MPKSveaZJtgAK

- `components/WeeklyTimetable.jsx` is used by every schedule view (My Schedule, student Schedule tab, swap compare, slot-change review, templates editor, builder, SlotPicker), so changes there reach all of them. Check each still looks right, especially `mode="compare"`, `mode="edit"`, `mode="options"` and `density="compact"`.
- Session cards lift slightly and tilt toward the pointer (CSS transform on hover; tilt from pointer position). No lift in `print` mode, and none with reduced motion or Simple view.
- Preview sessions (`previewSessions`, drawn dashed, used while picking in the builder) float gently. That is the "alternatives float" part; they must not jump.
- Builder hook-up: picks happen in `pages/builder/SlotPicker.jsx` (its own `WeeklyTimetable` at about line 113) and the main builder timetable is in `ScheduleBuilderTab.jsx` (about line 460). Pass the just-saved slot id so that card plays a short drop (Web Animations API) only **after the server accepts** the save. Saves and errors are in `hooks/useAdvisingBuilder.js`.
- A clash refusal: nudge the two cards apart once and keep the server's own message in text. Find how the builder reports clashes today before designing this.
- Keep `highlightIds` (ember ring) working.

### Step 7: Advising journey line (idea 7, about half a day)

**Built 23 Nov.** `components/JourneyLine.jsx` (`statuses`, `blocking`, `viewer: 'staff' | 'student'`):
- Six main stops with detours below their stop. Every current status is marked ember; the ring marker stands on the furthest current main stop (Reopened stands on Draft). The progress line and the marker move with a 280 ms transform transition, which only plays when the value changes on screen (on mount they just appear).
- "Who acts next": one sentence per blocking step. The server's `BLOCKING_STEPS` are CHANGE_REQUEST_PENDING (Advisor or Coordinator), PENDING_APPROVAL (Coordinator: term exemption or extra hours), AWAITING_PAYMENT_CHOICE (Student) and SCHEDULE_INVALID (Advisor). "Nothing is blocking." when empty. Students get "your" wording.
- Across when its container is at least 28rem (`@md`), down otherwise; the marker's track is clipped sideways (`overflow-x-clip`). Screen readers get one `sr-only` sentence; the drawing is `aria-hidden`. The marker carries `data-journey-marker` for tests.
- Placed in `StudentOverviewTab.jsx` ("Scheduling workflow" section, advising students; the original badges stay below it) and as a "Your schedule's journey" card on `MySchedulePage.jsx` (advising students with statuses). It is hidden in Simple view.

Commit (from `client/`):
```
git add src/components/JourneyLine.jsx src/pages/students/StudentOverviewTab.jsx src/pages/schedule/MySchedulePage.jsx
git commit -m "Advising journey line: where the schedule stands, its detours, and who acts next"
git push
```

Original plan:

Demo: https://claude.ai/artifact/57k6P4e42eaoxuJuvx3Ybs

- New `components/JourneyLine.jsx`. Main stops: Not Started, Draft, Ready for Student Review, Awaiting Payment Choice, Ready to Process, Processed. Detours below the stop they leave from: Change Request Pending and Pending Approval (from Ready for Student Review), Deferred to Next Installment (from Awaiting Payment Choice), Reopened (from Processed, back toward Draft). Values are `ADVISING_STATUS` in `utils/statuses.js`; labels come from `statusLabel`.
- **Important:** a student has `workflowStatuses` and `blockingSteps` as **arrays** (several at once, e.g. Ready for Student Review and Change Request Pending). The demo assumed one status. Mark every current stop and put "who acts next" from `blockingSteps` under the line (one sentence per blocking step; "Nothing is blocking" when empty).
- Read-only; no new data. Screen readers get one sentence (role="img" with an aria-label, or a visually hidden paragraph).
- Place it in `pages/students/StudentOverviewTab.jsx` near the status block (about lines 50 and 203), and on the advising student's own `pages/schedule/MySchedulePage.jsx`. Normal students use `NORMAL_STATUS` and should not get the line.
- The marker travels (CSS transition) only when the status changes on screen.

### Step 8: Graduation staircase (idea 9, about 1 day)

**Built 23 Nov.** `pages/graduation/GraduationStaircase.jsx` (one rising step per term, a mortarboard landing at the top) and `PlanViewSwitch.jsx` ("Staircase | List" toggle chips; Staircase by default, hidden in Simple view, where only the list shows).
- Editor (`GraduationPlanTab.jsx`): a "To place" tray (required courses left, electives with planned/required) under the staircase. Choose a course (tray or step), then a step: that calls the existing `moveCourse` (local edits; saving is still the Save draft button). "Take off the plan" moves a placed course back. Problems are the page's own `courseProblems` messages and its "Remove N credit hours" text, shown under the step with the tile in crimson; nothing new is invented. The list view is the original, term `Select`s included, and stays in sync.
- The cap tosses once (Web Animations, 650 ms) when the last course is placed on screen (`done` turns true), never on load; not with reduced motion or in Simple view.
- Read-only staircases (with the same switch) on `MyGraduationPlanPage.jsx` (accepted plan) and `GraduationPlanDetailPage.jsx` (with the extra-hours note per term). Terms without a `creditLimit` show only their hours.
- Phones: the steps stack, each indented a little more, ending at the cap.
- No e2e test covers graduation plans; a throwaway spec checked placing, the prerequisite message, a single toss, the list in sync, phones and Simple view.

Commit (from `client/`):
```
git add src/pages/graduation/GraduationStaircase.jsx src/pages/graduation/PlanViewSwitch.jsx src/pages/graduation/GraduationPlanTab.jsx \
  src/pages/graduation/MyGraduationPlanPage.jsx src/pages/graduation/GraduationPlanDetailPage.jsx
git commit -m "Graduation staircase: terms as rising steps, place courses from a tray, the cap tosses when all are placed"
git push
```

Original plan:

Demo: https://claude.ai/artifact/WD5vu2dLZ5MzFcFzqZkuU1

- `pages/graduation/GraduationPlanTab.jsx`: the plan's terms become rising steps ending in a mortarboard. The real plan has **4 terms** (the demo shows 3); `terms` is `plan ? plan.terms : options.terms` (about line 60).
- Place a course: choose it in the remaining tray, then a step. This calls the existing `moveCourse(courseId, termKey)` (about line 116), which runs the existing mutation. Show the server's or the page's existing refusal text; do not invent rules in the drawing.
- Keep the existing per-course term `Select` (about line 141) as the list view for keyboard and screen-reader users.
- The cap tosses once when nothing is left to place (honour reduced motion and Simple view; in Simple view show the existing list instead of the staircase).
- Read-only staircase for submitted/accepted plans in `MyGraduationPlanPage.jsx` (`plan.terms.map` about line 91) and `GraduationPlanDetailPage.jsx` (about line 115).

### Step 9: ID card profile (idea 2)

**Built 23 Nov** from Omar's photo of the real card (front only; the back is blank, so there is no flip). `components/IdCard.jsx`, white ID-1 card (85.6 × 54, `max-w-[26rem]`):
- Left: the app's `BrandMark` with "GUC", "German University in Cairo" and the Arabic name (the real logo is not redrawn); the name in bold; major; semester; student ID (mono); a real Code 39 barcode of the student ID along the bottom.
- Right, behind a divider: the photo slot (initials; the app has no photo) and "Student / Identity Card" in serif (`--font-serif`, added to the theme for this line only).
- Only data from `GET /users/me`: no date of birth or card number. It tilts toward the mouse (`.id-card`, not on touch or with reduced motion). It is a `<figure>` with real text, so screen readers read it.
- `ProfilePage.jsx`: students see it at the top of the left column and the header loses its avatar; staff and Simple view keep the original header.

Commit (from `client/`):
```
git add src/components/IdCard.jsx src/pages/account/ProfilePage.jsx src/styles/main.css
git commit -m "Profile: students see their GUC student ID card, with a barcode of their ID"
git push
```

Original plan:

Demo: https://claude.ai/artifact/XtPiriYhCxdxsk4wMZfLie

- Omar will send a photo of the real GUC student ID. Match its layout and colours (within the theme), not the demo's.
- **Students only**: `pages/account/ProfilePage.jsx` shows it when `isStudent(profile.role)` (variable `student`, about line 158). Staff keep today's `PageHeader` with the avatar.
- New `components/IdCard.jsx`: ID-1 proportions (85.6 × 54), tilts toward the pointer (not on touch, not with reduced motion, not in Simple view, where the profile keeps today's header), turns over on click, Enter or Space (it is a button with `aria-pressed`). Front: initials or photo, name, student ID, major, faculty, semester. Back: standing, schedule status, advisor. Only data the page already has from `GET /users/me`.

### Optional

- Idea 1 (gate): if Omar sends a photo of the real GUC gate, match its pillars, canopy and lettering in `layouts/campus/gateScene.js` and `GateIllustration.jsx`.

## What exists now (built in this work)

- **Lists** (before the ideas, same session): `components/FilterBar.jsx` shows at most 3 filters and puts the rest behind a Filters button; `components/DataTable.jsx` never scrolls sideways (wraps when too wide; `hideBelow` on columns), equalises row heights, self-pages long unpaged lists, and takes `copy`, `morph` and `ref` props; `hooks/useTablePageSize.js` fits the page size to the screen. The rules are in `client/CLAUDE.md` under Conventions, "Lists".
- **404**: `routes/NotFound.jsx` (signpost; signs from `sidebarFor` and `landingPathFor`); CSS `.signpost-*` in `styles/main.css`.
- **Micro-interactions**: keyframes in the `@theme` of `styles/main.css` (`animate-slip-in`, `animate-bell`, `animate-status-in`, `animate-row-in` and others); `components/CopyText.jsx` (its accessible name is the visible text; the "Copied" tip sits outside the button).
- **Page transitions**: `utils/viewTransition.js` (`markTransition`, `morphFrom`, `transitionTabs`); CSS at the end of `styles/main.css`; classes `vt-page` (AppShell main), `vt-page-title` and `vt-page-avatar` (PageHeader), and `vt-tab-panel` (one tab panel per page). Row navigations use `navigate(path, { viewTransition: true })` plus `morph` on the DataTable.
- **Campus gate**: `layouts/campus/` (`CampusRoot.jsx` is the router's root element; `CampusStage.jsx` detects sign-in and sign-out from auth state; `CampusGateScene.jsx` lazy-loads `gateScene.js`, which uses `three`; `GateIllustration.jsx` is the flat fallback; `campusTime.js` is Cairo time-of-day lighting); `context/campusTransition.js` holds the mood and phase; `LoginPage.jsx` only sets moods.
- **Credit gauge**: `pages/builder/CreditGauge.jsx`. Since 25 Nov (Omar) a static ring of selected out of allowed hours, with Selected, Allowed and Remaining beside it; the vessel and the extra-hour numbers (standard, activated extra, awaiting payment) were removed. Crimson when over the limit.

## How to verify (every step)

1. In `client/`: `npm run lint`, `npm run build` (no size warning), `npm test`.
2. Full Playwright suite. Chrome is not installed on Omar's Mac, so use a temporary config, then delete it:
   ```
   // client/playwright.tmp.config.js
   import base from './playwright.config.js'
   export default { ...base, use: { ...base.use, channel: undefined, launchOptions: {
     executablePath: '/Users/omarazar/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell',
     args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } } }
   ```
   `npx playwright test --config playwright.tmp.config.js`. Expect 44 passed.
3. For screenshots, write a throwaway `test/e2e/zz-*.spec.js` with intercepted API routes (copy the fixture pattern from an existing spec; for the builder, copy `advising.spec.js` and change its fixture), save images to the session scratchpad, look at them at 1440×900 and 1280×720 (and 390 wide for phones), then delete the spec. Check: no sideways scroll, reduced motion (`page.emulateMedia({ reducedMotion: 'reduce' })`), nothing moving while typing, sorting or paging.

## Pitfalls already hit

- **Never run git** (course rule), not even read-only. Give Omar the commands; his terminal is usually inside `client/`, so paths are relative to `client/`. For merge commits tell him `git commit --no-edit`.
- **Don't run `prettier`**: the repo has no Prettier config, so it rewrites files in the wrong style (double quotes, semicolons).
- **Lint**: `react/only-export-components` (one component per file; constants may be exported) and a rule against calling setState synchronously inside an effect. Derive during render, or set state from animation frames or events.
- **Sibling keys**: two siblings re-keyed with the same counter produced two bell icons. Use distinct keys (`bell-${n}`, `count-${n}`).
- **Accessible names**: an `aria-label` on a button inside a table cell replaces the cell's name and breaks `getByRole('cell', { name })` tests.
- **Playwright**: elements that animate forever (the 404 signs) never become "stable", so use `click({ force: true })`; the password field's label is "Password *", so select `input[autocomplete="current-password"]`; an open Filters panel covers table rows, so close it (Done) before clicking a row.
- Avoid standalone numbers inside SVG drawings in the builder summary: a test counts exact matches like "24".
