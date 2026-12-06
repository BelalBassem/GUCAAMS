# GUCAAMS (Academic Advising and Scheduling System)

GUCAAMS (German University in Cairo Academic Advising and Management System) is a web application for managing university academic advising and course schedules at the German University in Cairo. It brings students, Advisors, Coordinators, and Administrators into one system for course planning, timetable management, academic records, requests, and extra-hours payments.

The project was developed for the **Advanced Computer Lab CSEN704** course using the **MERN stack: MongoDB, Express, React, and Node.js**.

## Motivation

Academic advising involves more than choosing courses. Students and staff need to account for academic standing, prerequisites, mandatory courses, credit limits, timetable clashes, available seats, and registration deadlines. Handling these decisions through separate spreadsheets and messages makes progress difficult to track and can lead to inconsistent schedules.

GUCAAMS aims to make this process easier by providing a shared workspace where students can review their academic information and schedules, Advisors can build suitable study plans, and Coordinators can review requests and monitor pending work. Administrators maintain the academic data on which those decisions depend.

## Build Status

The application runs independently of GUC’s Summer registration and finance systems. Summer placements in graduation plans can remain provisional until offerings are confirmed. Card payments use a sandbox, and deferred charges and wallet refunds are tracked inside the application. Production use would require integration with those GUC systems.

## Code Style

The project uses **JavaScript with ES modules** (`import` / `export`) in both the client and server.

| Element                    | Convention                                                  | Example                                                          |
| -------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------- |
| Variables and functions    | `camelCase`                                               | `studentId`, `calculateStudentGpa()`                         |
| React components           | `PascalCase`, with `.jsx` files                         | `WeeklyTimetable.jsx`, `LoginPage.jsx`                       |
| Constants and status codes | `UPPER_SNAKE_CASE`                                        | `TEACHING_DAYS`, `READY_FOR_STUDENT_REVIEW`                  |
| Hooks                      | Names beginning with `use`                                | `useAuth`, `useMySchedule`                                   |
| Backend modules            | Descriptive `camelCase` filenames by responsibility       | `courseController.js`, `courseRoutes.js`, `courseModel.js` |
| Client API modules         | Feature names ending in `Service`                         | `authService.js`, `walletService.js`                         |
| Test files                 | `.test.js` for unit tests; `.spec.js` for browser tests | `courseCsvImport.test.js`, `advising.spec.js`                |

React pages call feature service modules, which share an Axios API client. Backend responsibilities are organized into routes, controllers/services, models, middleware, and configuration modules. Backend role values such as `advising_student` are mapped to UI constants such as `ADVISING_STUDENT`.

## Screenshots

### 1. Sign-in page

GUC email and password sign-in, with access to password recovery.

![Sign-in page — screenshot pending](/docs/screenshots/login.png)

### 2. Student directory

Student search, filters, academic standing, and scheduling progress as seen by authorized staff.

![Student directory — screenshot pending](/docs/screenshots/directory.png)

### 3. Weekly schedule

A student's lecture, tutorial, and lab meetings in the weekly timetable.

![Student weekly schedule — screenshot pending](/docs/screenshots/schedule.png)

### 4. Advising schedule builder

Course options, meeting selections, available seats, credit totals, and validation feedback.

![Advising schedule builder — screenshot pending](/docs/screenshots/builder.png)x

### 5. Student's Wallet View

A students wallet showcasing their transactions as well as wallet balance

![Wallet View](/docs/screenshots/wallet.png)

## Tech and Frameworks Used

Versions below are the declared dependency ranges in the package manifests. The lockfiles record the exact dependency versions used by `npm ci`.

| Area                          | Technologies                                                    | Purpose                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend                      | React `^19.2.8`, React DOM, Claude Artifacts                  | Component-based application interface.                                                                                                   |
| Routing and server data       | React Router DOM `^7.18.4`, TanStack React Query `^5.104.1` | Role-specific navigation, API data caching, and updates.                                                                                 |
| Styling and assets            | Tailwind CSS `^4.3.3`, CSS, Geist fonts                       | Layout, reusable controls, and typography.                                                                                               |
| Frontend tooling              | Vite `^8.3.0`, Oxlint `^1.81.0`                             | Development server, production bundling, and linting.                                                                                    |
| Backend                       | Node.js, Express `^5.2.1`, Codex GPT 6.2-Sol                  | REST API and application logic.                                                                                                          |
| Database                      | MongoDB, Mongoose `^9.10.3`                                   | Models, validation, persistence, and transactional writes.                                                                               |
| Authentication and validation | JSON Web Token, bcryptjs, Joi                                   | Session authentication, password hashing, and input validation.                                                                          |
| Supporting packages           | Axios, dotenv, CORS                                             | HTTP requests, environment configuration, and cross-origin API access.                                                                   |
| Email and documents           | Nodemailer, PDFKit                                              | Account/academic emails and downloadable PDF documents.                                                                                  |
| External integrations         | Google Calendar API, Paymob test gateway                        | Calendar synchronization and extra-hours checkout.                                                                                       |
| Testing                       | Node.js `node:test` and `assert`, Playwright                | Unit/controller checks and browser workflow tests. Jest is installed on the server, but the current test scripts use Node's test runner. |

## Features

| Feature area                 | Capabilities                                                                                                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts and access          | GUC email/password sign-in, email OTP password reset, logout, role-specific profiles, protected pages, and account activation/deactivation.                                |
| Student management           | Searchable/filterable directories, student details, academic standing, scheduling workflow status, and cohort information.                                                 |
| Advisor management           | Add/remove Advisors, assignment and reassignment of advising students, and assigned-Advisor details.                                                                       |
| Academic terms               | Create, update, view, and archive terms; manage registration and advising dates.                                                                                           |
| Course catalogue             | Create, view, update, and archive courses; validate and import course CSV files; maintain curriculum and elective requirements.                                            |
| Course offerings             | Manage term offerings, teaching staff, publication, and scheduling resources.                                                                                              |
| Standard schedules           | Generate and edit lecture/tutorial templates; assign and unassign normal-student cohorts while checking capacities and timetable conflicts.                                |
| Student schedules            | View weekly meetings, registered courses, and eligible swap groups; download eligible finalized schedules as PDFs.                                                         |
| Swaps and slot changes       | Submit, view, and withdraw eligible swap/slot-change requests; complete compatible swaps; review and decide advising slot-change requests.                                 |
| Academic records             | Academic history, transcripts and transcript PDFs, grade/makeup handling, GPA calculation, and derived academic standing.                                                  |
| Scheduling preferences       | Record student preferences and make them available to authorized staff.                                                                                                    |
| Advising builder             | Draft creation, mandatory/current-semester/elective options, meeting selection, seat and clash checks, prerequisite and credit validation, and bachelor-project selection. |
| Advising workflow            | Share valid schedules for student review, process them, and reopen them with a recorded reason.                                                                            |
| Mandatory-course requests    | Request and decide term-specific removal from a schedule while preserving the academic completion obligation.                                                              |
| Extra hours                  | Eligible-course quotes, Advisor submissions, Coordinator decisions, and activation of approved hours through settlement.                                                   |
| Wallet and payments          | Wallet balance/history, wallet settlement, Paymob test checkout, next-installment deferral, payment history, and receipt PDFs.                                             |
| Financial records            | Staff search, filters, detail views, and CSV export for extra-hours charges. Refund/cancellation execution remains pending.                                                |
| Graduation planning          | Graduation-plan drafts, submission/review, and exit-exam requests and decisions.                                                                                           |
| Notifications and monitoring | In-app notifications, advising deadline reminders, academic warning emails, pending-work views, and scheduling activity history.                                           |
| Calendar integration         | Connect/disconnect Google Calendar and synchronize eligible schedules when configured.                                                                                     |
| AI Advisor Assistant         | For an advising student's Advisor: an agent proposes three valid schedules (built by a rule-checked engine), ranks electives with reasons, and proposes a graduation plan; the Advisor applies a suggestion in one step. Runs on a local Ollama model or engine-only. |

## Code Examples

The following five function excerpts come from the project. They use helpers and constants defined or imported in their source files.

### 1. Sign in through the shared API client

Source: [client/src/services/authService.js](client/src/services/authService.js). `toUser` adapts the server's user object for the interface.

```js
export async function login({ email, password }) {
  const { data } = await apiClient.post('/auth/login', { email, password })
  return { token: data.token, user: toUser(data.user) }
}
```

### 2. Derive academic standing from the German GPA scale

Source: [server/config/studentGpa.js](server/config/studentGpa.js). A GPA of **3.7 or higher** means probation; a student with no GPA defaults to good standing.

```js
export function academicStandingForGpa(gpa) {
  if (gpa == null) return ACADEMIC_STANDINGS.GOOD_STANDING;
  if (!Number.isFinite(gpa) || gpa < 0.7 || gpa > 5) {
    throw Object.assign(new Error('GPA must be a number on the German scale or null'), { status: 409 });
  }
  return gpa >= 3.7 ? ACADEMIC_STANDINGS.PROBATION : ACADEMIC_STANDINGS.GOOD_STANDING;
}
```

### 3. Detect meeting clashes, including alternating weeks

Source: [server/config/teachingTimetable.js](server/config/teachingTimetable.js). Meetings clash only when they occur on the same day, in a shared teaching week, and at overlapping times.

```js
export function meetingsOverlap(a, b) {
  if (a.day !== b.day) return false;
  if (![1, 2].some((week) => occursInTeachingWeek(a, week) && occursInTeachingWeek(b, week))) return false;
  const first = meetingTimes(a); const second = meetingTimes(b);
  return Boolean(first.startTime && first.endTime && second.startTime && second.endTime &&
    first.startTime < second.endTime && second.startTime < first.endTime);
}
```

### 4. Calculate required weekly and alternating meetings

Source: [client/src/utils/advisingSchedule.js](client/src/utils/advisingSchedule.js). For example, a three-hour component requires one weekly meeting and one alternating-week meeting.

```js
export function requiredMeetings(hours) {
  return hours == null ? null : { weekly: Math.floor(hours / 2), alternating: hours % 2, total: Math.floor(hours / 2) + (hours % 2) }
}
```

## Installation

### Prerequisites

- **Node.js 22.12 or later** and npm. The installed Vite version accepts Node `^20.19.0 || >=22.12.0`; the instructions here use the latter range.
- **MongoDB with transaction support**, such as an Atlas cluster or a local replica set.
- A copy of this repository and the team's initial development academic data.
- A browser. The existing Playwright configuration specifically uses installed **Google Chrome** for browser tests.
- Optional provider credentials for email, Google Calendar, and Paymob test checkout.

## 1. Install dependencies

From the repository root:

```Shell
cd server
npm install
npm run dev
```

```Shell
cd client
npm install
npm run dev
```

## 2. Configure the server

Create `server/.env` with the following values, replacing the placeholders:

```dotenv
PORT=4000
MONGO_URL=mongodb://127.0.0.1:27017/solid_state?replicaSet=rs0
JWT_SECRET=replace-with-a-long-random-secret
JWT_EXPIRES_IN=1d
CLIENT_URL=http://localhost:5173

# Needed for password-reset and other email flows:
GMAIL_USER=your-service-account@gmail.com
GMAIL_APP_PASSWORD=your-gmail-app-password

# Optional Google Calendar integration:
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
GOOGLE_REDIRECT_URI=http://localhost:5173/calendar/callback
CALENDAR_TOKEN_KEY=replace-with-64-hexadecimal-characters

# Optional Paymob test integration:
PAYMOB_SECRET_KEY=your-paymob-test-secret-key
PAYMOB_PUBLIC_KEY=your-paymob-test-public-key
PAYMOB_API_KEY=your-paymob-test-api-key
PAYMOB_HMAC_SECRET=your-paymob-test-hmac-secret
PAYMOB_INTEGRATION_ID=your-paymob-test-integration-id

# Optional AI Advisor Assistant (see "5. Optional: AI Advisor Assistant"):
AI_PROVIDER=ollama
AI_BASE_URL=http://localhost:11434
AI_MODEL=qwen3:8b
```

The local MongoDB example assumes an already initialized replica set named `rs0`; use your actual connection string if your setup differs. Generate the JWT secret and calendar key separately with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep real credentials in local environment files. `CLIENT_URL` must match the frontend origin used for payment returns, and the Google redirect URI must match the URI registered for your OAuth client. Omit optional provider settings until you configure those integrations.

## 3. Configure the client

From the repository root:

```bash
cp client/.env.example client/.env.local
```

The example contains:

```dotenv
VITE_API_URL=http://localhost:4000/api
VITE_USE_MOCKS=false
```

Keep `VITE_USE_MOCKS=false` when demonstrating real backend behavior. Setting it to `true` affects only services that support fixtures; it does not replace the complete backend or bypass server sign-in.

## 4. Prepare development data

Use a development database containing the required faculty/major and curriculum data. In particular, the user seed expects existing **CSEN** and **DMET** teaching majors. Once those prerequisites exist, you can seed demonstration users:

```bash
npm --prefix server run seed:users
```

This command writes to the configured database and can update existing seed accounts. Use it on your development dataset. The seed defines the demonstration password `Test@1234`; for example, it includes `ahmed.hosny@student.guc.edu.eg` and `mohamed.goudat@guc.edu.eg`. These accounts exist only after a successful seed run, and their credentials may subsequently be changed.

Other seed and backfill scripts are listed in [server/package.json](server/package.json). Read their prerequisites before using them; `seed:users` does not populate the full course catalogue, academic history, terms, or schedules.

## 5. Optional: AI Advisor Assistant

The **AI Assistant** tab of an advising student (Advisors only) suggests three schedules, ranks electives and proposes a graduation plan. A deterministic engine builds every schedule under the advising rules and checks it with the builder's own validation; the language model only chooses goals, picks among the engine's candidates and explains them. Nothing is saved until the Advisor applies a suggestion.

It works without any model: leave `AI_PROVIDER` unset (or `none`) and the engine produces the suggestions with preset goals. To run it with a local model, which keeps student data on the machine:

```bash
# Install Ollama from https://ollama.com, then:
ollama pull qwen3:8b          # about 5 GB; 16 GB of RAM is enough
npm --prefix server run seed:course-profiles             # preview elective descriptions and topics
npm --prefix server run seed:course-profiles -- --apply  # write them (used to explain elective rankings)
```

If the tab says the model failed with `llama-server process has terminated` (Ollama's log shows `Unable to reach MTLCompilerService`), quit Ollama from the menu bar and open it again. Its background server has lost the macOS GPU compiler; a fresh one works. On an Apple M-series Mac a suggestion run takes about 40–50 seconds.

Set `AI_PROVIDER=ollama`, `AI_BASE_URL` and `AI_MODEL` in `server/.env` as shown above. To use a hosted or GPU-served model instead, set `AI_PROVIDER=openai-compatible`, `AI_BASE_URL` (for example a vLLM server's `/v1` URL) and `AI_MODEL`, plus `AI_API_KEY` if the server needs one. `AI_MAX_CONCURRENT_RUNS` (default 2) and `AI_RUN_TIMEOUT_MS` (default 90000) limit the load on the model. Tests: `npm --prefix server run test:assistant`.

### Project structure

```text
SOLID-State/
├── client/
│   ├── src/
│   │   ├── components/    # Shared controls, tables, and timetable components
│   │   ├── pages/         # Authentication, schedules, advising, finance, etc.
│   │   ├── routes/        # Routing and role-based page access
│   │   ├── services/      # API calls and response adapters
│   │   ├── hooks/         # Reusable React hooks
│   │   ├── mocks/         # Optional in-memory fixtures
│   │   └── utils/         # Formatting, CSV, timetable, and domain helpers
│   └── test/              # Unit tests and Playwright browser tests
├── server/
│   ├── config/            # Database, integrations, and domain rules
│   ├── controllers/       # Request handlers and application services
│   ├── middleware/        # Authentication, authorization, and upload handling
│   ├── models/            # Mongoose schemas
│   ├── routes/            # Express API routes
│   ├── seeds/             # Seed, backfill, and migration scripts
│   ├── test/              # Backend tests and fixtures
│   └── server.js          # API startup
└── README.md
```

## How to Use

1. **Sign in** with an active GUC account. The application opens a page appropriate to your role.
2. **Administrators** maintain terms, the course catalogue, offerings, and user accounts.
3. **Coordinators** manage Advisor membership and assignments, generate/assign standard schedules, review requests, and inspect pending work and financial records.
4. **Normal students** inspect their timetable, registered courses, academic records, and available swap options.
5. **Advisors** open an assigned advising student's record, review history and preferences, create/resume a draft, select course meetings, and resolve validation issues.
6. **Advising students** review shared schedules, submit eligible slot-change requests, and settle approved extra-hours charges using the available payment or deferral options.
7. **Authorized staff** process a valid reviewed schedule when its blockers are resolved. Students can then download eligible finalized schedules and use calendar sync when configured.

Available actions also depend on deadlines, academic standing, publication state, and the student's current workflow.

## API Reference

**Development base URL:** `http://localhost:4000/api`.

Authenticated requests use `Authorization: Bearer <token>`. Request bodies use JSON unless otherwise stated. IDs refer to MongoDB document IDs unless the route specifies another identifier. In particular, the `studentId` supplied when creating an advising draft is the student's **User document ID**, rather than the displayed university student number.

| Method     | Route, relative to `/api`                                | Access                                              | Purpose / example body                                                                                            |
| ---------- | ---------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/auth/login`                                            | Public                                              | Sign in: `{ "email": "student@student.guc.edu.eg", "password": "your-password" }`. Returns `{ token, user }`. |
| `POST`   | `/auth/forgot-password`                                  | Public                                              | Request an email OTP: `{ "email": "student@student.guc.edu.eg" }`.                                              |
| `POST`   | `/auth/reset-password`                                   | Public                                              | Reset using `{ "email": "student@student.guc.edu.eg", "otp": "123456", "newPassword": "your-new-password" }`.   |
| `POST`   | `/auth/logout`                                           | Authenticated                                       | Invalidate the account's existing sessions.                                                                       |
| `GET`    | `/users/me`                                              | Authenticated                                       | Read the current user's role-specific profile.                                                                    |
| `GET`    | `/users/students`                                        | Coordinator, Administrator                          | Search/filter the student directory.                                                                              |
| `GET`    | `/terms`                                                 | Authenticated                                       | List academic terms.                                                                                              |
| `POST`   | `/terms`                                                 | Administrator                                       | Create a term and its dates.                                                                                      |
| `GET`    | `/courses`                                               | Administrator                                       | List catalogue courses.                                                                                           |
| `POST`   | `/courses`                                               | Administrator                                       | Create a catalogue course.                                                                                        |
| `PATCH`  | `/courses/:id`                                           | Administrator                                       | Update course fields.                                                                                             |
| `DELETE` | `/courses/:id`                                           | Administrator                                       | Archive a course.                                                                                                 |
| `POST`   | `/courses/import`                                        | Administrator                                       | Import a CSV using `multipart/form-data` with a `file` field.                                                 |
| `POST`   | `/advising-schedules`                                    | Assigned Advisor, Coordinator                       | Create/resume a draft: `{ "studentId": "<user-document-id>" }`.                                                 |
| `GET`    | `/advising-schedules/:draftId`                           | Assigned Advisor, Coordinator                       | Read the authorized builder state.                                                                                |
| `GET`    | `/advising-schedules/:draftId/course-options`            | Assigned Advisor, Coordinator                       | Read mandatory, current-semester, and elective options.                                                           |
| `PUT`    | `/advising-schedules/:draftId/courses/:offeringId/slots` | Assigned Advisor, Coordinator                       | Save `{ "slotIds": ["<server-slot-id>"], "expectedRevision": 0 }`. An empty array removes the course.           |
| `POST`   | `/advising-schedules/:draftId/ready-for-review`          | Assigned Advisor, Coordinator                       | Validate/share a draft: `{ "expectedRevision": 1 }`.                                                            |
| `POST`   | `/advising-schedules/:draftId/process`                   | Assigned Advisor, Coordinator                       | Finalize an eligible ready schedule: `{ "expectedRevision": 2 }`.                                               |
| `POST`   | `/advising-schedules/:draftId/reopen`                    | Assigned Advisor, Coordinator                       | Reopen with `{ "expectedRevision": 3, "reason": "Explain the change" }`.                                        |
| `GET`    | `/schedule/view/:studentId`                              | Authenticated; student/assignment permissions apply | View an authorized student's schedule.                                                                            |
| `GET`    | `/schedule/my-courses`                                   | Student                                             | Read the signed-in student's registered courses.                                                                  |
| `GET`    | `/schedule/download`                                     | Student; schedule must be exportable                | Download the schedule PDF.                                                                                        |
| `GET`    | `/extra-hours/me`                                        | Advising student                                    | List approved extra-hours charges.                                                                                |
| `POST`   | `/extra-hours/requests/:requestId/pay`                   | Advising student                                    | Pay an owned approved charge; wallet example: `{ "method": "WALLET" }`.                                         |
| `GET`    | `/advisor-assistant/status`                                 | Advisor                                             | AI Advisor Assistant: which model is configured and whether it is reachable (`available: false` means engine-only suggestions). |
| `POST`   | `/advisor-assistant/runs`                                   | Assigned Advisor                                    | Start a run: `{ "studentId": "<user id>", "kind": "SCHEDULE", "interests": "machine learning" }`; `kind` is `SCHEDULE`, `ELECTIVES` or `GRADUATION_PLAN`. Returns `202 { run }`. |
| `GET`    | `/advisor-assistant/runs/:runId`, `/advisor-assistant/runs?studentId=&kind=` | Assigned Advisor                     | Poll one run (status, agent steps, result, model and token usage) or list the latest runs.                       |
| `POST`   | `/advisor-assistant/runs/:runId/options/:optionId/apply`    | Assigned Advisor                                    | Apply a suggested schedule to the draft in one transaction: `{ "expectedRevision": 3 }`. The server revalidates it fully. |

Always use the latest returned `revision` for builder writes. Example revision values above illustrate the request format and should not be hardcoded. Course/term payload validation is defined in the corresponding controllers; the complete route collection is in [server/routes](server/routes).

Example sign-in request:

```bash
curl -X POST http://localhost:4000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"student@student.guc.edu.eg","password":"your-password"}'
```

Example authenticated profile request, after replacing `<token>`:

```bash
curl http://localhost:4000/api/users/me \
  -H 'Authorization: Bearer <token>'
```

Validation and workflow failures return error responses; use the route's controller for its exact response shape. Common statuses include `400` for invalid input, `401` for missing/invalid authentication, `403` for forbidden actions, `404` for missing/inaccessible records, and `409` for state or revision conflicts.

## Tests

## Contribute

Contributions are welcome, particularly fixes for known defects, clearer setup instructions, improved validation, and accessibility/usability improvements.

1. Read the relevant project instructions and handoff documents, and coordinate with the feature owner before changing a shared workflow or API contract.
2. Describe the bug or proposed improvement in an issue, including reproduction steps and expected behavior.
3. Make a focused change using the existing structure and naming conventions.
4. Add or update meaningful tests when behavior changes, and run the checks relevant to your change.
5. Submit a pull request describing the problem, implementation, verification results, and any remaining limitations. Include screenshots for interface changes.

## Credits

- **SOLID-State project team:**

  - Scrum Master
    - Belal Bassem
  - Backend Team
    - Mazen Yasser
    - Ahmed Karam
    - Mariam Ahmed
    - Habiba Mohamed
    - Menna Omar
  - Frontend Team
    - Omar Azar
    - Loay El Masry
    - Abdelrahman Alaa
- **Advanced Computer Lab course:** The project requirements and grading rubric guided the application and this documentation.
- **Open-source dependencies:** Thanks to the maintainers of the packages listed in [client/package.json](client/package.json) and [server/package.json](server/package.json), including React, Express, Mongoose, Vite, Tailwind CSS, TanStack Query, Playwright, PDFKit, and Nodemailer.

## License

This project is source-available under the **PolyForm Noncommercial License 1.0.0** .

The source code is publicly accessible for educational, research, personal, and other uses permitted by the license.

Contributions, bug reports, and pull requests are welcome.

Commercial use outside the license's permitted purposes requires separate authorization from the copyright holder.
