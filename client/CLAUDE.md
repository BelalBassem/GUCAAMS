# ACL Advising System - Frontend Agent Instructions

## Extra-hours extension — 12 November 2026

Form options clarification (user-approved): GET /api/advising-schedules/:draftId/extra-hours/options hides courses already selected in that draft, including incomplete first-meeting selections and legacy offering lists. Last-meeting removal restores an otherwise eligible course. This is a display-only options filter; retain full eligibility for submission and existing-request review/approval. Both frontend entry points show “No unselected eligible courses available.” and disable submission when empty. No API shape or database changes.

The user explicitly authorized full-stack #83/#87 request submission, history, Coordinator decisions and builder funding integration. Follow ../EXTRA_HOURS_HANDOFF.md. This supersedes the earlier exclusion of extra-hours UI and older proposed mock contracts for this scope. Keep payment execution/deferral, withdrawal, financial records/refunds, seeds, migrations and live database changes outside this task.

Use ExtraHoursRequest (explicit collection), draft/student/term/requesting-Advisor links and immutable server-priced per-course extra portions. Only the currently assigned Advisor submits; only a Coordinator decides; authorized draft history is assigned-Advisor/Coordinator scoped. Reject supplied identity/prices/payment/graduation fields. One pending request per student/term is enforced by a partial unique index and curriculum/term transactions. Revalidate eligibility, GPA, caps, graduation flag and quote at submission/approval. Both decisions require a trimmed nonempty note <=1000. Repeated courses cost EGP1000/hour based on recorded prior enrollments, new courses EGP800/hour. Aggregate approved paid+unpaid hours reserve the term/courses' limits: no probation increase (GPA>=3.70), max34 total, max+3 unless User.graduatingWithinOneYear===true. That Boolean defaults false, including absent legacy values; future graduation-plan integration maintains it. Do not infer it from semester, calculate it here or add a manual override. Semesters1–2 remain unconfigured.

Pending and approved-but-unpaid requests add zero usable hours. Approval selects no courses, holds no seats and does not change the draft. Only APPROVED+isPaid funding increases usable credits, only for its named courses; removing those courses cannot transfer funding. Builder validation requires selected-fundedSelected<=base as well as selected<=allowed; preserve cleanup, mandatory priority and Ready editing behavior. No staff/public operation sets isPaid/paidAt/paymentReference; those are reserved for future trusted payment integration. Use the real frontend service, Request extra hours action, Extra Hours history and Coordinator queue/detail. Keep payment routes disabled. Document contracts and use focused DB-disabled tests and intercepted browser checks, lint/build. Human ownership is unchanged.

## Mandatory-course clarification — 12 November 2026

The user explicitly approved this frontend and backend plan: each approved mandatory-removal request excludes its course from scheduling for the matching student/draft/term. Hide approved courses from every selectable builder pool and its slot picker, including stale options and saved-selection fallbacks; keep the request history and explain the term-only exclusion. Remove the mistaken optional-to-schedule behavior. The backend returns no slots and rejects selection, while retaining atomic meeting/credit/seat release on approval. The academic completion requirement remains mandatory, and later terms use their own approvals and normal eligibility. Pending/rejected requests do not exclude courses. Keep the Mandatory Courses tab read-only, requests in Schedule Builder, existing roles, request formats and API paths. Update existing tests and run only focused backend checks and one browser test for this correction, superseding the broader verification commands below for this task. Human ownership remains unchanged; see ../MANDATORY_COURSE_HANDOFF.md.

## Confirmed advising frontend integration — 12 November 2026

Belal explicitly authorized frontend/shared-component work for #62–80 and the small backend draft-scoped request-history read endpoint. This task supersedes the frontend-only and page-ownership editing restrictions for that authorized scope; human ownership remains unchanged. Keep other unfinished routes disabled. Schedule Builder is separate from Schedule and uses real APIs even with mocks enabled. Follow ../MANDATORY_COURSE_HANDOFF.md and the real builder/mandatory-removal service contracts, rather than the superseded group-based mock proposal below. No processing/reopening, bachelor-project selection, extra-hours UI, offering duplication, live migration or database population is included.

Use individual opaque slotIds with offeringId separate from courseId, full-course atomic replacement and expectedRevision. Every click autosaves; single-meeting components replace automatically, multi-meeting components have an explicit Change target. Server credits/validation are authoritative. Preserve exact-term preferences across mutation merges. Recover stale/uncertain saves by reading authoritative state before another deliberate change. Ready retains staff editing and student visibility. Do not introduce a blanket Pending-request sharing blocker. Removal submission is assigned-Advisor-only, decisions Coordinator-only, and both decision notes are required <=1,000 characters. Persistent status reads use the draft-scoped endpoint, never the Coordinator queue as an Advisor. Historical detail links must include draftId. Reuse Graphite & Ember primitives, compact rows/dividers, shared timetable selectable alternatives, viewport-sized dialogs and mobile meeting lists. Keep default decision-note limits unchanged for other workflows. Test with npm test / npm run test:e2e, lint and build. Playwright intercepts real API service paths and uses installed Chrome; it does not populate a database.

## Role of agent

The role of this agent is **FRONTEND ONLY**. Work inside `client/`.

- **Never create, edit, move or delete anything in `server/`.** It belongs to the backend team. Read it only to learn an API's real shape.
- If a task needs a backend change, stop that part, tell the current developer what is needed and from which backend owner, and draft the message for them to send.

## No Git commands

**Do not run Git commands at all**, including read-only ones, and do not invoke Git through scripts or other tools. The course rules forbid letting AI run Git on the team repository.

This covers GitHub too: do not use the `gh` CLI, the GitHub API or any GitHub tool. When Git is needed, tell the developer exactly what to run and why, and let them run it.

### One page, one branch

Each page in `PAGE_ASSIGNMENTS.txt` is built separately, on its own branch, and merged by its own Pull Request. The branch name for each page is listed in that file (`page/<page-name>`). Never mix two pages in one branch, and never commit straight to `main`.

When a developer starts, saves or finishes a page, give them these steps to run themselves, with their own branch name and file path filled in:

1. **Start the page.** `git checkout main`, `git pull origin main`, then `git checkout -b page/<page-name>`.
2. **Save work, often.** `git add <the page's file>`, `git commit -m "<Page>: <what changed>"`, `git push -u origin page/<page-name>`. Add only the files that belong to the page; do not use `git add .`.
3. **Before merging.** In `client/`, run `npm run lint` and `npm run build`. Then bring the branch up to date: `git checkout main`, `git pull origin main`, `git checkout page/<page-name>`, `git merge main`, `git push`.
4. **Merge.** Open a Pull Request on GitHub from the page branch into `main`. Merge only when GitHub reports no conflicts and lint and build passed. If there is a conflict or an error, do not merge: fix it when it is in the developer's own file, and send them to Omar when it is in a file they do not own.
5. **After the merge.** `git checkout main`, `git pull origin main`, then start the next page from step 1.

Other team Git practice:

- Commit often. Merge several days before a deadline.
- Never force push. Do not rebase.
- Every team member needs at least 3 meaningful commits per sprint.

## Project facts

University Schedule Management System for the GUC (course CSEN 704 / DMET 706). MERN stack is mandatory; extra libraries are allowed.

| Item | Date |
| --- | --- |
| Sprint 1 deadline | 10 Oct 2026, 23:59 |
| Sprint 2 deadline (includes UI/UX grading and README) | 21 Nov 2026, 23:59 |
| Sprint 3 (five extra features) | 10 Dec 2026, 23:59 |

- **Grading is all-or-nothing per requirement.** A requirement counts only when it works on the frontend, the backend and the database. A page running on mock data earns nothing.
- At most 5 requirements may be pushed from Sprint 1 to Sprint 2.
- Evaluation happens on one laptop, from the main branch, with no code or database edits allowed.
- AI chat logs must be submitted. Remind the developer to keep and export them.

## Team and ownership

Frontend developers and what each owns. Backend contact is the person who owns the same requirement in `server/CLAUDE.md`.

| Owner | Area | Sprint 1 requirement IDs | Sprint 2 requirement IDs | Sprint 2 backend contacts |
| --- | --- | --- | --- | --- |
| Omar | Foundation, shared code and scheduling core | 22, 23, 25-34, 49, 57, 58 | 24, 35-39, 47, 48, 60, 62, 63, 70-82, 116 | Belal, Mazen, Habiba, Karam, Menna |
| Loay | Accounts, admin data, money and notifications | 1-5, 10, 15-21, 89, 128 | 40-42, 83-88, 90-102, 117, 119-122, 127 | Karam, Mazen, Mariam, Belal |
| Alaa | Student records, advising, requests and graduation | 6-9, 11, 12, 14, 50-56, 61 | 43-46, 59, 64-69, 103-115, 123-126 | Karam, Mazen, Menna, Belal |

Requirements 13 and 118 are emails sent by the backend and have no screen.

`PAGE_ASSIGNMENTS.txt` (next to this file) lists every Sprint 2 page per owner with its route, file, branch, design artboard, requirement IDs, backend contact and a checklist. It is the source of truth for who may edit which file; Sprint 1 pages keep the owner shown in the page map below. The Sprint 2 page files exist, empty, under `src/pages/`.

### Edit boundaries (hard rule)

At the start of a session, find out which developer you are working with. If it is not clear, ask before editing anything.

- **Loay and Alaa may edit only the page files listed under their own name in `PAGE_ASSIGNMENTS.txt`.** Nothing else in `client/` may be created, edited, moved or deleted for them: not another developer's pages, and not routing, layouts, context, services, mocks, hooks, utils, `components/`, styles, config files, `package.json`, this file or `PAGE_ASSIGNMENTS.txt`.
- **Loay and Alaa may not change any file in `server/`**, like everyone on the frontend.
- If a request from Loay or Alaa needs a change outside their own page files, refuse that part, explain why, and draft a short message for them to send: to Omar for anything in `client/`, to the backend owner for anything in `server/`.
- **Omar owns everything shared**: routing, layouts, auth context, `apiClient`, services, mocks, the Tailwind theme, `components/ui`, and shared composites. If a shared piece is missing or needs a change, raise it with Omar. Do not build a private copy inside a page file.
- Omar may edit any file in `client/`, but should tell the owner before changing a page that belongs to Loay or Alaa.
- Work on one page at a time. Finish, merge and pull a page before starting the next (see "One page, one branch").
- Identify the requirement ID and its owner before starting. Do not overwrite another developer's uncommitted work.

## Stack and structure

React 19, Vite, JavaScript (JSX), axios, React Router (`react-router-dom`), TanStack Query (`@tanstack/react-query`), Tailwind CSS. Lint with `npm run lint` (oxlint). Do not add another UI library, state library or CSS framework without Omar's agreement.

The foundation is built (3 Oct 2026). Structure:

```
client/src/
  App.jsx            providers (query client, auth, toasts) + router
  routes/            routeConfig.js (every route), router.jsx, ProtectedRoute.jsx,
                     PublicOnlyRoute.jsx, studentTabs.js (detail-hub tabs), lazyPage.jsx
  layouts/           AppShell.jsx (sidebar + top bar), Sidebar.jsx, TopBar.jsx, AuthLayout.jsx
  context/           AuthProvider.jsx, authContext.js, toastContext.js
  hooks/             useAuth.js, useToast.js
  services/          apiClient.js, authService.js + one <feature>Service.js per feature
  mocks/             users.js, timetable.js (used by the dev pages only)
  utils/             roles.js, statuses.js, formatters.js, timetable.js, cn.js
  components/ui/     primitives
  components/        shared composites
  pages/<area>/      one folder per feature area; page files exist, most still empty
  pages/dev/         ComponentGalleryPage.jsx (mocks only)
  styles/            main.css (Tailwind import and the theme tokens)
```

### Running it

- `npm install`, then `npm run dev`. Copy `.env.example` to `.env.local` first.
- **Signing in is real** (integration started 5 Oct 2026). The backend must be running on `VITE_API_URL`. Until the Login page exists, `/login` shows a developer sign-in form that takes a real account's email and password.
- `VITE_USE_MOCKS=true` in `.env.local` now only decides what answers for endpoints the backend has not delivered: fixtures when on, the real (failing) request when off. An integrated service function has no mock branch and always calls the server. `/dev/components` exists only while mocks are on.
- Integrated so far: auth (`authService.js`), the three Course Offerings pages (`offeringService.js`), Academic Terms (`termService.js`, with `getTerms` in `offeringService.js`), the Course Catalogue list, course form and CSV import (`courseService.js`), the Schedule Templates pages (`templateService.js`) and notifications (`notificationService.js`); none of these has mock code left. Terms and the CSV import follow Belal's contract of 6 Oct 2026 (term and teaching dates, `isActive`, `POST /courses/import`). A course's credit hours are its lecture, tutorial and lab hours added together, and its offering season comes from the terms it is offered in (`hooks/useOfferingSeasons.js`). Group Assignments (`groupAssignmentService.js`) is integrated too: it reads `GET /users/students`, the term's templates and `/schedule-assignments`, and sends one assignment request per student. A meeting is a day, a 90-minute slot (1-5) and a week pattern (every week, odd weeks, even weeks). Services turn the server's shape into the page's shape in one adapter per service (`toOffering`, `toTerm`, `toUser`); pages never read `_id` or lower-case statuses. Integrated on 7 Oct 2026: the Students list and detail hub, Advisors, Academic History and Wallet; the schedule pages and the Schedule tab (`scheduleService.js`, from Mariam's `/schedule/view/:id`, `/schedule/my-courses` and `/schedule/swap-eligible-groups`; the server sends no group numbers, instructors or update time, so those are `null` and the pages leave them out); preferences (`preferencesService.js`); the transcript and its PDF (in `academicHistoryService.js`); Advising Students (`getAdvisingStudents` in `studentService.js`); one student's details (`getStudent`; advisors read `GET /advising-students/:id` instead, because `GET /users/students/:id` refuses them); and account activation for students (`setAccountStatus`). Integrated on 8 Oct 2026: the User Accounts page (`getUsers` in `studentService.js`, from `GET /users`), the Mandatory Courses tab (`getMandatoryCourses` in `academicHistoryService.js`; the server sends no credit hours), and the hub for advisors, which now reads `GET /advising-students/:id` (`getAdvisingStudent`). No Sprint 1 page is on mocks. Open backend points are in `BACKEND_QUESTIONS.txt`. Changed on 8 Oct 2026 to Belal's handoff, which replaces what is said above about offerings, templates and group assignments: an offering is a course, a term and an instructor roster of accounts (`userId` and a category: Lecturer, TA Tutorial, TA Lab), with no groups, meetings or eligible groups; schedules are generated per term, major and semester (`templateService.js`: `POST /lecture-schedule-templates/generate`, then `/tutorial-schedule-templates/generate`, list, detail and `PATCH`), and the editor only moves a session or changes its room or instructor. Generated schedules can't be published or assigned yet, and `/schedule-templates`, `/schedule-assignments` and `/schedule/*` answer 501, so Group Assignments and the student schedule pages show the server's message (`BACKEND_QUESTIONS.txt` section 9). Also on 8 Oct 2026: `GET /users/me` sends the calculated `workflowStatus` and `blockingStep` in place of `scheduleStatus` (Karam), which `authService.js` reads as the profile's schedule status; and an advisor is a staff account whose role is `advisor` while it is in the advising system (Menna), so `advisorService.js` takes membership from the role and deactivating an advisor's account also removes them from advising. Later on 8 Oct 2026, Belal's second handoff for generated schedules: a tutorial template holds the tutorials and labs of one tutorial group together (`componentType` is on each meeting), and its `combinedSchedule` adds the group's lectures, so the list shows one final schedule per tutorial group; generating, editing and deleting are for the active term only (409 with `code: 'ACTIVE_TERM_REQUIRED'`; `ApiError` now carries the server's `code`); `PATCH` sends only the days that changed; `DELETE /lecture-schedule-templates/cohort` removes a cohort's schedules so they can be generated again; coordinators may read `GET /offerings?termId=` and `GET /majors`; capacities are 20 per lecture group and 10 per tutorial group, read from the response; slot times come from the response's `slots`. Also that evening, at Omar's direction: Group Assignments is no longer a page or a sidebar entry; it is section 3 of Schedule Templates (`groupAssignmentService.js`: `POST /schedule-assignments` with a cohort assigns every active normal student automatically and publishes the cohort's schedules, `GET` lists them, `DELETE /schedule-assignments/cohort` and `/:studentId` unassign). The page works on the active term only and has no term picker. Lectures are read-only once the cohort's tutorials exist (a rule of the page: the server would still accept the change until publication), and nothing can be changed once published (409 `SCHEDULE_PUBLISHED`); the way back is to unassign everyone, delete the cohort's schedules and generate again.
- A page file that is still empty renders a "not built yet" placeholder naming its owner and requirements. The placeholder goes away as soon as the file has a default export.
- The default Tailwind palette is switched off in `styles/main.css`: only theme colours exist as utilities (`bg-canvas`, `text-ink-muted`, `border-line`, `bg-ember-600` ...). `bg-blue-500` and the like produce nothing.

Page areas: `auth`, `account`, `students`, `advisors`, `terms`, `catalogue`, `offerings`, `templates`, `schedule`, `academics`, `preferences`, `wallet`, and for Sprint 2 `builder` (Omar), `requests` (shared folder: each file has one owner), `extraHours`, `finance`, `dashboard` (Loay), `graduation`, `activity` (Alaa).

## Conventions

- **Routes**: `routes/routeConfig.js` is the single source for path, page file, allowed roles, sidebar label and group, and an `enabled` flag. Every Sprint 1 page already has its entry. The sidebar and route guards are generated from it. Add a page by adding an entry, never by hardcoding a link.
- **API calls**: pages never import axios. They call functions in `services/<feature>Service.js`, wrapped in TanStack Query hooks. Service files and fixtures are shared code: Loay and Alaa ask Omar for the function they need, giving the method, path, request and response agreed with the backend owner. After a successful mutation, invalidate the affected queries so lists refresh.
- **Contracts**: each service function has a comment with its method, path, request and response, and a status of `proposed` or `agreed with <backend owner>`. Do not present a proposed shape as agreed.
- **Mocks**: `VITE_USE_MOCKS=true` makes services return fixtures from `mocks/`. Fixtures must match the contract. A requirement is not done while it still depends on a mock.
- **Styling**: design tokens live once in the Tailwind theme in `styles/main.css`. Pages compose `components/ui` primitives. Do not restyle buttons, inputs or tables locally, and do not use one-off colour or spacing values.
- **Lists (23 Nov 2026, Omar)**: every list uses `FilterBar` + `DataTable`. At most three filters show in the bar; `FilterBar` moves the rest behind its Filters button (three-line icon), so list the most used filters first and put extra controls (an Advisor picker, a date range) in `more`, not in a `<details>`. The search box and the Filters button sit in the same place on every page. Tables never scroll sideways: they wrap when too wide, and very wide tables mark secondary columns `hideBelow`. Every row has the height of the tallest row. Paged lists take their page size from `useTablePageSize()` (pass its ref to `DataTable`) so the pager is on screen without scrolling; there is no rows-per-page picker. Unpaged tables over `TABLE_PAGE_SIZE` rows page themselves.
- **Forms**: shared `Field` components, validation on blur and on submit, errors shown inline next to the field, submit disabled while saving.
- **Roles and statuses**: use the constants in `utils/roles.js` and `utils/statuses.js`. Never type a role or status string inline.
- **Naming**: components and pages in `PascalCase.jsx`, one component per file, default export. Hooks `useThing.js`. Services `thingService.js`.

## Roles and navigation

Roles: `NORMAL_STUDENT`, `ADVISING_STUDENT`, `ADVISOR`, `COORDINATOR`, `ADMINISTRATOR`. There is no sign-up.

Every signed-in page uses `AppShell`: sidebar by role, top bar with the notification bell and a user menu (Profile, Log out).

| Role | Sidebar (Sprint 1) | Landing page |
| --- | --- | --- |
| Normal Student | My Schedule, My Courses, Schedule Swap | `/schedule` |
| Advising Student | My Schedule, My Courses, Academic History, Transcript, Preferences, Wallet | `/schedule` |
| Advisor | Advising Students | `/advising-students` |
| Coordinator | Students, Advisors, Schedule Templates | `/students` |
| Administrator | Students, User Accounts, Academic Terms, Course Catalogue, Course Offerings | `/students` |

A user who opens a route their role cannot access is redirected to their landing page. A signed-out user is redirected to `/login`.

## Page map (Sprint 1)

| Route | Page | Roles | Req IDs | Owner |
| --- | --- | --- | --- | --- |
| `/login` | Login | public | 1 | Loay |
| `/forgot-password` | Reset password: email, one-time code, new password | public | 2 | Loay |
| top bar | User menu with Log out; notification bell | all | 3, 5 | Loay |
| `/profile` | Profile by role, with "My advisor" card for advising students | all | 4, 15 | Loay |
| `/notifications` | Notification list, mark as read | all | 5 | Loay |
| `/schedule` | My weekly schedule, download and print | students | 31, 49 | Omar |
| `/courses` | Registered courses, total hours, course slot details | students | 32, 33 | Omar |
| `/swap` | Schedule Swap, "Eligible groups" tab | Normal Student | 34 | Omar |
| `/preferences` | Ranked scheduling preferences | Advising Student | 57 | Omar |
| `/academic-history` | Completed / Current / Remaining | Advising Student | 54 | Alaa |
| `/transcript` | Year selector, transcript, PDF download | Advising Student | 55, 56 | Alaa |
| `/wallet` | Balance and transaction history | Advising Student | 89 | Loay |
| `/students` | All students: list, search, filters | Coordinator, Administrator | 6, 7, 8 | Alaa |
| `/advising-students` | Advising students: list, search, filters | Advisor | 50, 51, 52 | Alaa |
| `/students/:studentId/:tab` | Student detail hub (see below) | staff | 9, 53 | Alaa |
| `/advisors` | Advisor list, add by email, remove | Coordinator | 11, 12 | Alaa |
| `/schedule-templates`, `/schedule-templates/:kind/:id` (`lectures` or `tutorials`) | Generate schedules for a term, major and semester; schedule editor | Coordinator | 28, 29 | Omar |
| `/group-assignments` | Assign normal students to groups | Coordinator | 30 | Omar |
| `/terms` | Academic terms: list, create, edit | Administrator | 16, 17 | Loay |
| `/catalogue`, `/catalogue/new`, `/catalogue/:id`, `/catalogue/import` | Course catalogue and CSV import | Administrator | 18-21, 128 | Loay |
| `/offerings`, `/offerings/new`, `/offerings/:id` | Course offerings, instructor roster, publish | Administrator | 22, 23, 25-27 | Omar |
| `/users` | Staff account activation (see open points) | Administrator | 10 | Loay |

### Student detail hub

One page for all staff. Tabs come from a config array filtered by the viewer's role and the student's type. Each tab is a component in its owner's folder. The Back link returns to the list the user came from (`/students` or `/advising-students`).

| Tab | Content | Viewers | Student type | Req IDs | Owner |
| --- | --- | --- | --- | --- | --- |
| Overview | Identity, type, major, semester, standing, advisor, workflow status, blocking step, account status. Actions: Assign/Reassign advisor (Coordinator), Activate/Deactivate (Administrator) | all staff | both | 9, 53, 14, 10 | Alaa (10: Loay) |
| Schedule | Weekly timetable | all staff, Administrator read-only | both | 31 | Omar |
| Academic History | Same view as `/academic-history` | Advisor, Coordinator | advising | 54 | Alaa |
| Transcript | Same view as `/transcript` | Advisor, Coordinator | advising | 55, 56 | Alaa |
| Preferences | Latest preferences, priority order, last update | Advisor, Coordinator | advising | 58 | Omar |
| Mandatory Courses | Failed and unattended courses | Advisor, Coordinator | advising | 61 | Alaa |

## Requirement rules the UI must follow (Sprint 1)

Confirmed academic standing contract (2026-10-10, user instruction; frontend, backend and database): User.academicStanding stores only "Good Standing" or "Probation", derived from unrounded German GPA. GPA below 3.7 is Good Standing; GPA at or above 3.7 is Probation; students without graded courses are Good Standing while GPA stays empty. This supersedes the former strict >3.7 probation boundary. Grade/standing writers persist GPA, academicStanding and advising classification under existing transaction locks. At exactly 3.7, PROBATION is included and normal students become advising students; advising roles never automatically revert. Both student directories filter by academicStanding using display labels or GOOD_STANDING/PROBATION codes; invalid values return 400. Advising filter-options includes academicStandings [{ value, label }]. Both directories, details, profiles and the directory CSV display the same labels. backfill:advising remains preview-only unless --apply is passed, includes inactive students, and reconciles stored standing/classification; the user explicitly authorized applying this rollout. Existing read permissions, schedules and other advising rules remain. Karam owns #4/#6-9, Menna owns #50-53, Alaa owns directory/detail pages, Loay owns profiles, Omar owns shared frontend services/statuses; grade/classification ownership remains unspecified.

| ID | Rule |
| --- | --- |
| 1 | GUC email and password. Staff emails end in `@guc.edu.eg`, student emails in `@student.guc.edu.eg`. No sign-up link. Inactive accounts cannot log in; show a clear message. |
| 2 | Three steps: email, one-time code sent to that email, new password. Each step can go back; a link returns to Login. |
| 3 | Log out clears auth state and cached data, then goes to `/login`. |
| 4 | Everyone sees full name, GUC email and role. Students also see student ID, student type, major, current semester, academic standing, assigned Advisor when applicable, and schedule status. Own profile only. |
| 5 | List notifications with read and unread states; mark as read. The bell shows the unread count. |
| 6 | Columns: full name, GUC email, student ID, student type, major, current semester, assigned Advisor when applicable, workflow status, blocking step, last update time. Workflow status is calculated by the system and is never editable. |
| 7 | One search box matching student ID, full name or GUC email. |
| 8 | Filters: student type, assigned Advisor, major, current semester, academic standing, workflow status, blocking step, account status. Combinable, with clear all. |
| 9 | Clicking a result opens the student detail hub. |
| 10 | Administrator only. Confirm first. Deactivation blocks login and keeps all history; say so in the dialog. |
| 11 | Coordinator enters the advisor's GUC email; when valid, show the advisor's full name before confirming. |
| 12 | Remove by GUC email, with confirmation. The advisor's past actions stay in history. |
| 14 | Coordinator, advising students only. Show the current advisor when reassigning. Reassignment keeps the student's schedule, requests, plans and advisor history. |
| 15 | Advising Student sees the assigned advisor's name and GUC email. |
| 16, 17 | Fields: academic year and season, term start and end, teaching start and end, advising deadline, normal-student whole-schedule-swap deadline. Validate date order. |
| 18-20 | Fields: code, name, credit hours, course type (core, elective, huma), faculty/major, recommended semester, offering season, prerequisites. Electives use the same catalogue. |
| 21 | Delete with confirmation; show the server's reason if deletion is refused. |
| 128 | Upload a CSV with the catalogue columns. Show row-level errors. If any row is invalid, nothing is imported. On success, report created and updated counts; existing codes are updated, never duplicated. |
| 22, 23 | An offering is a catalogue course in one term: academic year and term, instructor(s), eligible major/semester groups, publication status, and its lecture, tutorial and lab groups. Each group shows type, group number, day, start and end time, room, maximum capacity, assigned-student count and remaining capacity. Remaining capacity is system-calculated and read-only. |
| 25 | An update must not create a timetable conflict or set capacity below the assigned-student count. Show the server's rejection next to the field. |
| 26 | An offering or slot with assigned students cannot be deleted. Show the reason. |
| 27 | Publish or unpublish offerings for a term. Unpublishing is refused when it would invalidate an active or processed schedule; show the reason. |
| 28, 29 | Template identified by major, semester and study group, built from published offerings' slots on the weekly timetable. Highlight clashes. |
| 30 | Assign or reassign normal students to a standard schedule group. The student's processed schedule comes from that group's published template. |
| 31 | Weekly calendar showing course code, course name, lecture, tutorial and lab times and locations, with days off visible. A Normal Student sees only their own processed schedule. An Advising Student sees their own schedule once it is Ready for Student Review or processed; incomplete drafts stay hidden, so show a "not available yet" state. Advisors and Coordinators see an advising student's draft, review-ready or processed schedule. Administrators are read-only. |
| 32 | Registered courses, credit hours per course, total registered credit hours. |
| 33 | Selecting a course shows its assigned lecture, tutorial and lab details. |
| 34 | Normal Student only. Show destination groups in the same term whose course-code set exactly matches the student's. For each, show the group number and its complete weekly schedule. No submit action in Sprint 1. |
| 49 | Download or print the student's own processed schedule. Not offered until the schedule is processed. |
| 50 | Advisors see all advising students, including other advisors'. Show assigned Advisor, workflow status, blocking step and last update time. |
| 51 | Search by student ID, full name or GUC email across all advising students. |
| 52 | Filters: Advisor, major, advising reason, schedule status, pending-request type. Combinable and clearable. Choosing oneself in the Advisor filter gives "My assigned students". |
| 53 | Any Advisor can open any advising student from the results. |
| 54 | Header: Advisor, major, GPA, completed hours, current semester. Sections: completed courses with grades, current courses, remaining courses. Each remaining course shows credit hours, prerequisites and offering season. An Advising Student sees only their own. |
| 55 | Choose an attended academic year. Show Winter, Spring, Summer, first-makeup and second-makeup results where applicable. |
| 56 | Download the displayed transcript as a PDF. |
| 57 | Preferred or avoided days, preferred or avoided time ranges, preferred groups, desired days off, optional note, ranked by priority. Editable until the advising deadline, then read-only with the reason shown. State that preferences are not guaranteed. |
| 58 | Show the latest submitted preferences, their priority order and last update time. Show an empty state when none were submitted. |
| 61 | List failed and unattended courses as mandatory-course candidates. Read-only in Sprint 1. |
| 89 | Wallet balance, and a history of refund credits and payment debits with amount, date, related request or payment, and resulting balance. |

Reference values:

- **Normal-student workflow statuses**: Schedule Assigned, Swap Request Open, Swap Completed, Swap Withdrawn, Swap Expired.
- **Advising-student workflow statuses**: Not Started, Draft, Ready for Student Review, Change Request Pending, Pending Approval, Awaiting Payment Choice, Deferred to Next Installment, Ready to Process, Processed, Reopened.
- **Advising reasons**: probation; more than two failed courses in a season; unattended courses; undeclared CS or DMET major; transfer from another major or university.
- **Majors**: CS, DMET (faculty MET). **Course types**: core, elective, huma. **Seasons**: Winter, Spring, Summer.
- When an action is past its deadline, keep the control visible but disabled, with the reason.

## Visual theme: "Graphite & Ember" (mandatory)

Every page, by every developer, follows the theme on the design canvas: https://claude.ai/artifact/KBDELadDbeKJJfrxxmLbdq. Before building or changing a page, check its artboard (named per page in `PAGE_ASSIGNMENTS.txt`) and match its layout, components and wording style. If the artboard and a requirement disagree, the requirement wins; tell Omar so the design is corrected.

- **Look**: graphite sidebar, cool grey page background, white cards, and one accent, ember orange, used only for the primary action, focus ring, active menu item and active tab. No blue, no purple, no gradients, no emoji.
- **Colours**: `canvas` #F3F4F6, `surface` #FFFFFF, `surface-sunken` #F8F9FA, `surface-muted` #EAECEF, `line` #E2E4E8, `line-control` #868A93, `ink-strong` #18191B, `ink` #383A3F, `ink-muted` #5F636B, `graphite-900` #18191B, `ember-600` #C2410C, `ember-700` #9C3409, `ember-50` #FDF3EC, `moss-600` #2D7A4C (success), `ochre-600` #A87400 (warning), `crimson-600` #B42318 (error, destructive, clash). Timetable: lecture ember tint, tutorial sage tint, lab sand tint.
- **Type**: Geist; Geist Mono for IDs, course codes, times, rooms and money. Title 24px semibold, card title 15px semibold, body 14px. Sentence case for buttons and labels.
- **Shape**: 4px spacing grid, card padding 20px, controls 36px (30px small), radius 6px controls, 10px cards, 14px modals.
- **Buttons**: one primary per page or dialog; order Cancel, secondary, primary; destructive actions use the red button through `ConfirmDialog`; a disabled button shows its reason.
- **Status**: always `StatusBadge` with its word, never colour alone.
- **Formats**: `64-12345`, `CSEN 501`, `Thu 15 Oct 2026`, `08:15-09:45`, `EGP 4,800.00`, `Winter 2026`.
- **Motion**: under 300ms, ease-out, transform and opacity only; nothing on typing, sorting or pagination.

Refuse to write page code that breaks the theme: a hex value or one-off spacing in a page, a locally restyled button, input or table, a blue or purple colour, a gradient, or a second UI library. Only Omar changes the theme itself, in `styles/main.css`.

## Shared components

Use these instead of building new ones. All are owned by Omar and all exist. Each file starts with a comment listing its props; read it before use, and see them working at `/dev/components` (mocks on).

| Component | File | Use for |
| --- | --- | --- |
| `PageHeader` | `components/PageHeader.jsx` | Every page: `breadcrumbs` or `back`, `title`, `badge`, `meta`, `actions` |
| `DataTable` | `components/DataTable.jsx` | Every list: `columns`, `rows`, `loading`, `error`/`onRetry`, `empty`, `sort`, pagination, `onRowClick` |
| `FilterBar` | `components/FilterBar.jsx` | `search` plus `filters`, `values`, `onChange`, `onClear`, above a `DataTable` |
| `WeeklyTimetable` | `components/WeeklyTimetable.jsx` | Every schedule view. `mode`: `read`, `compare`, `edit`; `density`; `print`; clash and day-off marking built in; `previewSessions` (dashed, counted in clashes) and `highlightIds` (ember ring) for the builder |
| `DecisionDialog` | `components/DecisionDialog.jsx` | Every Sprint 2 approve/reject: Approve/Reject choice, response note (required to reject, 10+ characters), server error, `children` for extras such as a replacement-slot picker |
| `ExportCsvButton` | `components/ExportCsvButton.jsx` | Export the filtered rows of a list as CSV (`filename`, `columns: [{ header, value(row) }]`, `rows`); helpers in `utils/csv.js` |
| `DateRangeFilter` | `components/DateRangeFilter.jsx` | From-to dates inside `FilterBar`'s `children` (pass `active` to FilterBar so Clear all shows); filter rows with `inDateRange` from `utils/dateRange.js` |
| `StatusBadge` | `components/StatusBadge.jsx` | Any status: `<StatusBadge status={...} />`, driven by `utils/statuses.js` |
| `EmptyState`, `ErrorState` | `components/` | No data; failed load with Try again |
| `LoadingSection` | `components/LoadingSection.jsx` | A part of a page that is still loading: a skeleton in its shape (`shape`: lines, card, list, timetable) and a `label` ("Loading request…"). Shows only after 300 ms, adds a slow-connection note after 3 s. Render the page's header and the parts that are ready; put this only where data is missing. Tables use `DataTable`'s own `loading` |
| `StudentTabPanel` | `components/StudentTabPanel.jsx` | Renders one tab of the student detail hub from `routes/studentTabs.js` |
| `Button` | `components/ui/Button.jsx` | `variant`: primary, dark, secondary, ghost, danger, danger-quiet; `size`; `icon`; `loading`; `disabledReason`; `to` for links |
| `Field` + `Input`, `Select`, `Textarea`, `Checkbox` | `components/ui/` | Forms: `<Field label error help>{(props) => <Input {...props} />}</Field>` |
| `Modal`, `ConfirmDialog` | `components/ui/` | Create/edit dialogs; confirmation before delete, remove, deactivate, unpublish |
| `Alert` | `components/ui/Alert.jsx` | Inline message: info, success, warning, danger, locked (deadline passed) |
| `Card`, `Tabs`, `Badge`, `Avatar`, `Icon`, `Spinner`, `Skeleton` | `components/ui/` | Layout, navigation and small pieces |
| toasts | `hooks/useToast.js` | `const toast = useToast()`; `toast.success('Term saved')`, `toast.error(title, { description })` |
| auth | `hooks/useAuth.js` | `const { user, login, logout } = useAuth()` |

Helpers: `utils/formatters.js` (`formatDate`, `formatDateTime`, `formatMoney`, `formatRelative`, `initials`, `plural`), `utils/roles.js` (`ROLES`, `ROLE_LABELS`, email checks), `utils/statuses.js` (status constants, `statusOptions` for filters, `MAJORS`, `COURSE_TYPES`, `SEASONS`, `ADVISING_REASONS`), `utils/timetable.js` (`DAYS`, `SLOTS`, `SESSION_TYPES`, `findClashes`).

Integration points for page owners:

- **Top bar**: `layouts/TopBar.jsx` loads `pages/account/UserMenu.jsx` and `pages/account/NotificationBell.jsx`. A plain fallback is used until those files export a component.
- **Student detail hub**: `pages/students/StudentDetailPage.jsx` gets its tab list from `studentTabsFor(role, studentType, studentId)` and renders the active one with `<StudentTabPanel tab={tab} student={student} />`. Every tab component receives the `student` prop.
- **Auth**: Login calls `login({ email, password })` from `useAuth()`, then navigates to `landingPathFor(user.role)`. The reset-password steps are in `services/authService.js`.

## UX rules (graded, 100 marks)

- **Reversible navigation.** Every page has an in-app way back: breadcrumbs and a Back link in `PageHeader`; every form and dialog has Cancel. Never depend on the browser back button. One mark is lost per page that does.
- **Information architecture.** Fill the page purposefully: no large empty areas, no buttons without a function, no menu item that leads nowhere. Do not show navigation for pages that are not built.
- **Feedback.** Every request shows a loading state; every action ends in a visible success or error message. A loading state covers only the part that is waiting (`LoadingSection`, `DataTable loading`), never a bare "Loading…" line or a blank page. The top bar says "Still loading" or "Still saving" on its own when the server takes more than 2.5 s, and `index.html` has a splash for a slow first visit.
- **Design for errors.** Validate inline, explain what is wrong and how to fix it, confirm destructive actions, and show the server's reason when it refuses an action.
- **Consistency.** Same table, button, spacing and form layout on every page, using the shared components.
- **Visibility.** Show a user only the actions their role may perform.

## Sprint 2 (started 7 Nov 2026)

Sprint 2 is being built now. Order: `docs/sprint2-assignments`, then Omar's `page/sprint2-foundation` (routes, hub tabs, statuses, `DecisionDialog`, `ExportCsvButton`, `DateRangeFilter`, `WeeklyTimetable` preview props) and `page/sprint2-services` (every Sprint 2 service with `proposed` contracts and fixtures). Loay and Alaa start their pages only after both are merged. Sprint 2 routes and hub tabs stay `enabled: false` until their page merges, so the sidebar and the hub never link to an unbuilt page. Routing is Omar's: when a page merges, its owner tells Omar, and Omar removes the flag. While building, a developer may remove the flag locally to open the page but must not commit that change; a disabled hub tab can be opened at `/dev/student-tab/<tab>/<studentId>` (mocks on) without touching anything.

Sprint 2 services (all contracts `proposed`): `builderService` (Belal, Mazen, Habiba), `swapRequestService` (Habiba), `duplicateOfferings` in `offeringService` (Habiba), `slotChangeService` (Karam), `calendarService` (Menna), `extraHoursService` (Mazen), `paymentService` and `financialService` (Mariam), `dashboardService` (Belal), `mandatoryRemovalService` and `advisingSummaryService` (Mazen), `graduationPlanService` (Menna), `activityService` (Belal). With mocks on, each answers from a fake endpoint in `mocks/<area>.js` that keeps its data in memory until the page reloads, enforces the same rules and refusals (409 codes) as the contract, and is linked to the others: approving extra hours creates a charge, approving a slot change moves the student's group, a pending request blocks Process, and every builder action appears in the activity history. Demo students (ids for `/dev/student-tab/<tab>/<id>`): `u-advising` Youssef (schedule in student review, a pending slot change, extra hours to pay), `stu-draft` Malak (draft with a clash), `stu-none` Nour (no schedule, probation, semester 8), `stu-farah` Farah. The `/me` endpoints answer as Youssef, or as the normal student in group 5, tutorial 7. To integrate a function, replace its `mockOr(() => fake..., () => apiClient...)` with the plain `apiClient` call and mark the contract agreed.

The backend for Sprint 2 had not started on 7 Nov 2026 (`SPRINT2_BACKEND_DISTRIBUTION.md` at the repo root has the owners). Every Sprint 2 page is first built on a fixture behind `VITE_USE_MOCKS` and merged, then integrated on an `integrate/<name>` branch when its endpoint ships. Nothing counts until it is integrated.

### Page map (Sprint 2)

| Route / place | Page | Roles | Req IDs | Owner |
| --- | --- | --- | --- | --- |
| `/offerings` (dialog) | Duplicate offerings from a previous term | Administrator | 24 | Omar |
| `/swap` (tabs) | New request, Open requests, My requests | Normal Student | 35-39 | Omar |
| `/requests` | My slot-change requests | Advising Student | 40-42 | Loay |
| `/slot-change-requests` | Slot-change queue | Advisor, Coordinator | 43-46 | Alaa |
| `/slot-change-requests/:requestId` | Compare and decide | Advisor, Coordinator | 47, 48 | Omar |
| `/mandatory-removal-requests`, `/:requestId` | Removal queue and detail | Coordinator | 65-69 | Alaa |
| `/extra-hours-requests`, `/:requestId` | Extra-hours queue and detail | Coordinator | 84-87 | Loay |
| `/extra-hours`, `/extra-hours/receipts/:id` | Payment choice, payment, history, receipt | Advising Student | 88, 90-94, 97 | Loay |
| `/financial-records`, `/:recordId` | Financial records, refund/cancel, export | Coordinator, Administrator | 98-102, 127 | Loay |
| `/graduation-plans`, `/:planId` | Submitted plans, accept/reject, exit-exam decisions | Advisor, Coordinator | 109-113 | Alaa |
| `/graduation-plan` | My accepted plan and exit-exam status | Advising Student | 114, 115 | Alaa |
| `/dashboard` | Pending work (Coordinator landing page) | Coordinator | 122 | Loay |
| `/activity-history` | Schedule activity history, filters, search, export | Coordinator, Administrator | 123-126 | Alaa |
| `/notifications`, bell | Sprint 2 notification types, links, filters, reminders | all | 117, 119-121 | Loay |
| `/schedule` card, `/calendar/callback` | Google Calendar OAuth and sync | students | 116 | Omar |

New and changed hub tabs:

| Tab | Content | Viewers | Student type | Req IDs | Owner |
| --- | --- | --- | --- | --- | --- |
| Overview (changed) | Advising summary card | all staff | advising | 59 | Alaa |
| Schedule builder (`builder`) | Draft, courses, slots, validation, ready/process/reopen, bachelor project | Advisor, Coordinator | advising | 60, 62, 63, 70-82 | Omar |
| Mandatory Courses | Read-only academic obligations; term-exemption requests originate in Schedule Builder | Advisor, Coordinator | advising | 61, 64 | Alaa |
| Extra Hours (`extra-hours`) | Request, history, withdraw | Advisor, Coordinator | advising | 83, 95, 96 | Loay |
| Graduation Plan (`graduation-plan`) | Plan editor, exit-exam request | Advisor | advising | 103-108 | Alaa |
| Activity (`activity`) | That student's processing and reopening history | Coordinator, Administrator | advising | 123 | Alaa |
| AI Assistant (`assistant`) | Sprint 3 extra feature: three engine-built schedule options chosen and explained by the agent, elective ranking, graduation-plan proposal; Apply writes through the server. `pages/assistant/`, `services/advisorAssistantService.js`, `hooks/useAssistantRun.js`; backend contract in `server/CLAUDE.md` | Advisor | advising | — | Omar |

### Requirement rules the UI must follow (Sprint 2)

| ID | Rule |
| --- | --- |
| 24 | Choose source year and season and an existing target term. Copies are unpublished drafts; existing offerings are skipped, never overwritten; room or instructor conflicts are flagged. No students, counts, requests or history are copied. |
| 35-39 | Current group and schedule are filled in and read-only; pick one or more eligible desired groups; one active request; blocked after the swap deadline. Open requests are anonymous and visible only to students in a desired group with the same course set. Completion is atomic; only the first valid completion succeeds. Statuses: Open, Completed, Withdrawn, Expired; only Open can be withdrawn. |
| 40-42 | Only while the schedule is Ready for Student Review and before the advising deadline. Course, component, current slot, optional note. Statuses: Pending, Approved, Rejected, Withdrawn; only Pending can be withdrawn. |
| 43-48 | Advisor sees assigned students' requests, Coordinator all. Compare current slot with alternatives, seats and clashes. Approval picks the exact replacement; the server revalidates. The schedule stays Ready for Student Review. |
| 59 | Allowance: 34 h semesters 3-4, 30 h 5-6, 28 h 7, 24 h from 8. Probation: 25% less, rounded up, no increase. Bachelor eligibility: all semester 1-6 courses and all English including RPW; one or two failed semester 1-6 courses still eligible. Status is system-derived. |
| 60 | Winter or Spring; with the project at most 2 core and 2 humanities (German, Seminar, Introduction to Management, Project Management), treated as extra hours. |
| 62-63, 70-74 | Preferences shown but optional. Mandatory courses first and consume hours; when they use all hours nothing else is added without approved extra hours. Eligible courses exclude completed, unmet prerequisites and courses not offered this season. Meter: selected, allowed, extra, remaining. Incomplete drafts can be saved. |
| 64-69 | Term-exemption reasons: wrong designation (makeup eligibility), more than 157 hours, restricted CS/Math/Physics pair. Approval excludes the course from scheduling choices and slot selection for the requested term, exempts its mandatory-coverage check and releases selected meetings from its unprocessed draft. Request history remains visible. The course remains mandatory to complete; later terms require it normally. |
| 75-78 | Slots show remaining capacity; no overlapping slots; capacity updates atomically, so show the server's refusal and refetch. |
| 79-82 | Validation: missing mandatory courses, missing slots, prerequisites, unpublished offerings, clashes, capacity, hours. Ready only when complete with no blocking issue. Process blocked by a Pending slot change or an unresolved approval or payment choice. Reopen needs a reason and returns the schedule to Draft, hidden from the student. |
| 83-97 | Probation: no extra hours. At most 34 total; +3 above the allowance unless graduating within a year. Repeated hour EGP 1,000, new hour EGP 800. Approval does not activate hours. Pay now (wallet with enough balance, or sandbox gateway; no card data stored) or defer to the next installment (activates immediately, never also charged). Statuses: Awaiting Payment Choice, Paid, Deferred to Next Installment, Failed, Cancelled, Refunded. Withdraw only before approval. |
| 98-102, 127 | A paid amount is refunded to the wallet once; an unpaid deferred charge is cancelled without a wallet credit; reversal history is kept; export the filtered list. |
| 103-115 | Plan covers the next Winter, Spring and Summer; every remaining course placed respecting season, prerequisites and credit limits; drafts are private to their Advisor; submitted plans are read-only; an approved exit exam may replace the single failed course; rejected plans return as drafts; students see only accepted plans. |
| 116 | OAuth only, no calendar password; recurring events for the teaching period in the university timezone with code, name, type, time, room and instructor. |
| 117-121 | Only events relevant to the user's role and own requests. |
| 122-126 | Statuses are system-derived. History entries: student ID, action, version, staff name, email and role, date and time, reopening reason. |

The Sprint 2 list pages reuse `DataTable` + `FilterBar` + a detail page. The five approve/reject actions share `components/DecisionDialog.jsx`.

## Working with the backend

- Before building a page, agree the endpoint contract with the backend owner and record it in the service file.
- If an endpoint is not delivered, build against a fixture that matches the agreed contract, and tell the developer the requirement is blocked on integration. State whose work is needed and what exactly is missing.
- **Definition of done**: the requirement works with `VITE_USE_MOCKS` off against the running server, data persists after a refresh, the page passes the UX rules above, and `npm run lint` and `npm run build` pass.
- Do not report a requirement as complete while it depends on a mock.

## Open points

Unconfirmed. Do not assume an answer; ask the developer.

| Topic | Question | Ask |
| --- | --- | --- |
| Requirement 10 | Does "a user account" cover students only (toggle in the detail hub) or all users (needs a list endpoint for `/users`)? | Karam, Product Manager |
| Student ID format | The sheet says `XX-XXXX` but its example is `64-12345`. | Karam, Menna |
| Requirement 56 | Is the PDF generated by the backend, or by the browser? (49 is settled: the browser prints it, Mariam, 7 Oct 2026.) | Habiba |
| UI/UX grading | Course document says Sprint 2, the requirements sheet says Sprint 3. | Product Manager |


## Confirmed elective extension (10 October 2026)

The user authorized the full-stack elective implementation. Normal students in semester 9+ see Elective Declaration (/electives); it uses the real /api/elective-declarations/me contract for progress, choice blocks, combined previews, revisions and ungraded drops. Advising registration remains deferred. Four distinct eligible passes are pooled across semesters 9/10; failures can be substituted and remain in GPA. Coordinator Schedule Templates includes an Electives stage and /elective-schedules/:scheduleId editor. Administrator offering forms include choice blocks, and the catalogue includes sem9/10 major quota editing. New semester-8 actions are disabled; cohort inputs allow later semesters. Academic history and mandatory candidates show elective slot progress separately. Catalogue population is user-run, documented in ../ELECTIVES_HANDOFF.md. Existing frontend ownership remains unchanged.
