# Electives implementation and rollout

CSEN and DMET each require two electives in semester 9 and two in semester 10. Any four distinct eligible passing courses (A+ through D) fulfill the pooled requirement. Archived passes count. Failed attempts remain in the transcript and GPA and can be replaced with other eligible options. Passing credit is allocated to the oldest required slots. After the original second-makeup deadlines, missing slots contribute to `FAILED_COURSES`; failed elective options are not individually mandatory retakes. Academic standing uses unrounded GPA: below 3.7 is Good Standing, at or above 3.7 is Probation, and an empty GPA is Good Standing. Advising roles never automatically revert.

## Configure offerings and blocks

1. Administrator: **Catalogue → Major elective requirements** sets the semester 9/10 quotas. Existing elective schedules protect their requirements.
2. Administrator: **Course Offerings → Add offering**, select the course and term, assign **Elective choice block**, and add its lecturers/tutorial instructors. Publish the offering. **Edit offering** also changes the block before publication and scheduling.
3. Coordinator: **Schedule Templates**, choose the active regular term, major and semester. Generate the core lecture and tutorial templates; semester 9+ can use empty templates if it has no core offerings.
4. In the **Electives** stage, generate overlays, use **View / edit** to set positions/resources and preview alternatives over the core timetable, then publish. An overlay may be added after core assignment if it fits. Every tutorial group receives two fixed lecture/tutorial blocks for the confirmed two-elective quota.
5. Assign normal students if they are not assigned yet. Normal students in semester 9+ use **Elective Declaration** to choose one option per block and preview the combined timetable.

A choice block is one elective place in a term's timetable. For example, AI and Data Science can be alternatives in Block 1, while ML and NLP are alternatives in Block 2. All alternatives in one block share lecture/tutorial positions, but use separate rooms and instructors. A student attends only their selected option. A block is part of a term offering, not a permanent catalogue attribute. The catalogue editor links to the offering form and explains this distinction.

When two choices remain available, both are required in semesters 9/10. One remaining course can be chosen from either block. Later semesters allow one or two outstanding electives per term. Passed courses and other active registrations reduce the allowance. Corequisites that can be declared together are shown as conditional options and checked together on submission. Adding/replacing closes 14 days after teaching starts. Ungraded drops close 28 days after term start.

Only declared alternatives appear in the student's timetable, My Courses, PDF and swap previews. Staff offering views show the configured alternative meetings and count students who actually declared that offering. Unassignment preserves declarations and academic history; reassignment must support the retained choices. Advising students retain read-only access to saved declarations, but advising registration is outside this implementation. New semester-8 generation, editing and assignment are rejected; historical schedules remain readable.

## Population and read-only verification

Run from `server`:

```sh
npm run seed:electives
npm run seed:electives -- --apply
npm run verify:electives
npm run seed:electives
```

The first command is preview-only. Only `--apply` writes, using the shared curriculum transaction. It inserts missing ELCT901–ELCT910 catalogue courses and missing 2+2 quotas; matching data produces no changes. Conflicting existing sample courses or quotas are reported for review instead of overwritten. Preview and verification disable collection/index creation and perform only reads. The user runs database application.

The samples are Artificial Intelligence, Machine Learning, Natural Language Processing, Data Science, Computer Vision, Data Mining, Cybersecurity, Cloud Computing, Distributed Systems and Recommender Systems. All are eligible for both majors, recommended semester 9, with no prerequisites/corequisites and 2 lecture + 2 tutorial + 0 lab hours. Each two-hour component occupies one weekly 90-minute timetable position. Samples do not create term offerings, staff, rooms, academic records or schedules.

Read-only checks on 10 October 2026 found **all ten courses**, both **2+2 quotas**, no reference issues, **zero elective schedules and declarations**, and a seed preview with **zero changes**. No live database changes were made during this implementation.

Standing reconciliation is separate. Preview it before applying:

```sh
npm run backfill:advising
# After reviewing the preview, the user may run:
npm run backfill:advising -- --apply
```

The implementation preview covered all **249 students**: **244 Good Standing**, **5 Probation**, **53 pending standing/GPA/evidence updates**, **0 role conversions**. This preview was not applied.

## Database and API contract

`ElectiveSchedule` uses the exact collection **ElectivesSchedules**. Its unique key is academic term, major, semester, lecture group and tutorial group. Blocks contain weekly lecture/tutorial positions and offered alternatives with separate room/instructor references. Publication freezes edits. Generation/edit/publication check all-term core and elective conflicts, room types, offering rosters, capacities and student audiences. Core templates exclude electives and reserve free positions during generation.

`ElectiveDeclaration` is unique by student and academic term, with a revision and selections linking blocks, offerings and academic records. Saves and drops are atomic under the existing curriculum, term and student locks. Identical submissions are idempotent; stale changed submissions return 409. Course/offering protection includes overlay and declaration references.

| Endpoint | Access and behavior |
|---|---|
| `PATCH /api/majors/:id/elective-requirements` | Administrator; body `requiredElectivesBySemester: [{semester:9,count:2},{semester:10,count:2}]`; unique semesters, whole counts 0–10, dependency checks and transactional standing recalculation |
| `POST /api/elective-schedules/generate` | Coordinator; cohort body `academicTermId`, `majorId`, `semesterNumber` |
| `GET /api/elective-schedules` | Coordinator; same cohort as query parameters |
| `GET /api/elective-schedules/:id` | Coordinator; schedule, core/option sessions, rooms, rosters and slot clocks |
| `PATCH /api/elective-schedules/:id` | Coordinator; `revision` (current `__v`) and full `blocks` array; draft only |
| `POST /api/elective-schedules/publish` | Coordinator; complete cohort overlays, validation and freezing |
| `DELETE /api/elective-schedules/cohort` | Coordinator; cohort query; assigned declarations protect deletion |
| `GET /api/elective-declarations/me` | Normal/advising student; progress, assignment, eligible options, saved selections, slots, deadlines and page state |
| `PUT /api/elective-declarations/me` | Active normal semester 9+; `revision`, `selections: [{blockNumber,offeringId}]`; creates/changes in-progress records |
| `DELETE /api/elective-declarations/me/:blockNumber?revision=...` | Active normal semester 9+; permitted ungraded drop |

Shared progress includes the total requirement, current-semester target, cumulative due requirement, distinct passing course IDs, active registrations, remaining passes/registrations and overdue slots. Academic history and mandatory candidates return it separately from individual core course candidates.

## Handoff and validation

Existing owners remain unchanged: Belal (catalogue/major requirements), Mazen (offerings/generated schedules), Habiba (academic history), Karam (student profiles), and their frontend owners. The confirmed user contract is synchronized in server AGENTS.md/CLAUDE.md and client CLAUDE.md. No new ownership allocation or Git operation was introduced.

`npm run test:electives` uses the database-denying preload and Mongoose schemas with isolated transactional fixtures. Tests cover pooled/distinct/archived passes, failed substitution, major eligibility, overdue makeup slots, GPA/role consistency, sample seed preview/idempotence/rollback, shared positions and parallel conflicts, publication protection, semester 8 rejection, empty semester 11 cores, declarations/deadlines/replacement/drop, rollback, stale and duplicate/concurrent submissions, concurrent grades, corequisites, retained assignments, PDF/swap merging, authorization, quota updates and dropdown contract projections. Concurrency/rollback tests simulate transaction ordering; they do not certify MongoDB engine behavior under live load.

Frontend lint and production build are run, with headless Chrome checks against a temporary local server using real controllers/routes and in-memory records. The browser fixture forbids database connections. Live database verification is read-only; actual term configuration and real student registration remain operator actions.

Validation results: the main isolated regression run passed 369 tests, frontend lint and the production build passed, and 16 headless browser workflow checks completed with no runtime errors. Browser checks included both new/edit offering dropdowns with Block 1 and Block 2, and catalogue guidance linking to term offerings.

## Elective generation correction

Read-only inspection of the active CSEN semester-9 core schedules found a target of two days off but legacy tutorial policies listing all five days without core meetings. Four core positions on Tuesday left only one allowed position under that interpretation, while electives need four. Generation and validation now reserve only the requested target, preferring the lecture group's intended days. Other empty core days remain usable without moving core meetings. Existing templates need no database migration or regeneration for this correction. Newly generated/edited policies store only the reserved days.

Placement checks free weekly positions and parallel room/instructor requirements before searching. It matches instructors separately and assigns interchangeable free rooms without searching their permutations. The coordinator UI distinguishes days without core classes from reserved days off. This correction was reviewed against the source and read-only database inspection; no tests or builds were run after the user requested testing to stop.

## Cohort assignment response correction

The client previously stopped waiting after 15 seconds and reported a connection failure even when the assignment transaction completed. Read-only inspection on 10 October 2026 found all 40 active normal CSEN semester-9 students assigned in Winter 2026 after the reported error. The backend was reachable. No assignment or repair command was run during this diagnosis.

Assignment now acquires the existing student version locks in a batch, reads one shared academic-standing context, separates records and approvals by student, and inserts validated assignments in one ordered write inside the existing curriculum/term transaction. Grade serialization, classification recalculation, elective compatibility, capacities and atomic publication remain in place. Cohort requests wait up to 90 seconds. Timeouts have a distinct message/code; uncertain assignment outcomes refresh the assignment list and no longer claim nobody was assigned. Existing isolated fixtures were adapted to the batch calls; tests, lint, builds and live assignment requests were not run at the user's request.
