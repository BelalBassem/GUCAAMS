# Scheduling handoff to Mariam — 6 October 2026

Owner: Mazen (#22, #23, #25–30). Consumers: Mariam (#31–34, #49) and Azar (offering/template/assignment forms).

## Generated schedule templates — 8 October 2026

This contract supersedes the deferred legacy scheduling design below. The offering remains a course/term/staff/publication record. Schedule meetings now live in three explicitly named collections:

| Collection | Fields and identity |
| --- | --- |
| `LectureScheduleTemplates` | `academicTerm`, `major`, `semesterNumber`, `groupNumber`, `plannedStudentCount`, six day arrays. Unique term/major/semester/group. |
| `TutorialScheduleTemplates` | The same fields, plus `tutorialNumber` and `componentType` (`TUTORIAL` or `LAB`). Unique term/major/semester/group/tutorial/component. |
| `StudentSchedule` | `academicTerm`, `student`, `major`, `semesterNumber`, `groupNumber`, `tutorialNumber`. Unique student/term. Schema only: assignment and its APIs are deferred. |

Templates also have MongoDB `_id`, timestamps/version, and internally maintained `offeringIds` for reference protection. The latter retains every eligible offering at generation, including offerings with zero hours for the template's component. These support fields cannot be supplied in API payloads. `plannedStudentCount` is an immutable count snapshot, not a list of assigned students.

All new template endpoints require an active, authenticated **coordinator**:

| Endpoint | Request and result |
| --- | --- |
| `POST /api/lecture-schedule-templates/generate` | `{ academicTermId, majorId, semesterNumber }`; generates all lecture groups for the cohort. |
| `POST /api/tutorial-schedule-templates/generate` | Same body; requires existing lecture groups and creates tutorial/lab records for all their subgroups. |
| `GET /api/lecture-schedule-templates` | Query `academicTermId`, `majorId`, `semesterNumber`; returns `{ templates, capacities, slots }`. |
| `GET /api/tutorial-schedule-templates` | Same query/result; contains both component types. |
| `GET /api/lecture-schedule-templates/:id` | Returns `{ template, combinedSchedule, capacities, slots }`. |
| `GET /api/tutorial-schedule-templates/:id` | Same response; `combinedSchedule` merges parent lectures and this tutorial number's tutorial/lab records. |
| `PATCH /api/lecture-schedule-templates/:id` | One or more complete day arrays; returns `{ template }`. Identity/count fields are immutable. |
| `PATCH /api/tutorial-schedule-templates/:id` | Same edit contract, with the same resource and student-conflict validation. |

Generation returns HTTP 201 with `{ templates, studentCount, groupCount, subgroupCount, capacities, slots }`. `subgroupCount` counts distinct tutorial numbers, not tutorial/lab documents, and is zero during lecture generation. Other errors use `{ error, code? }`: invalid payloads return 400, missing records 404, and duplicates/conflicts/unavailable resources 409. No template publication step or assignment endpoint is added.

The lowercase day fields are `saturday`, `sunday`, `monday`, `tuesday`, `wednesday`, `thursday`, each with exactly five cells. Cell index 0 is slot 1. An empty cell is:

```json
{ "everyWeek": null, "oddWeeks": null, "evenWeeks": null }
```

Replace a cell value with a meeting shaped as follows; the enclosing key determines its week pattern:

```json
{
  "courseOffering": "<CourseOffering._id>",
  "componentType": "LECTURE",
  "instructor": { "userId": "<User._id>", "name": "Teacher name", "email": "teacher@guc.edu.eg", "instructorType": "Lecturer" },
  "room": "<Room._id>"
}
```

Email is optional. A weekly meeting excludes both alternating values in its cell. Odd/even meetings can share a cell. Rooms and offerings are ObjectId references. New generated meetings retain the linked instructor userId. Instructor matching compares userId when both snapshots have one, falling back to case/whitespace-normalized email or name for legacy snapshots; renamed account snapshots still represent the same instructor. The generator maps Lecturer → LECTURE, TA Tutorial → TUTORIAL and TA Lab → LAB. This overrides the earlier descriptive-only placement rule; roster persistence itself stays unchanged.

Active `normal_student` and `advising_student` users with matching `major` and `currentSemester` are counted (user override, 2026-10-08). The student count is not filtered by academic year or term; the requested academic term scopes templates and offering eligibility. This includes advising students in capacity planning only; student assignment remains deferred. Capacities are hardcoded at 200 lecture / 20 tutorial / 20 lab. Compute the minimum lecture-group count and balance student counts evenly, then compute and balance subgroups within each group. For 205 students, generate lecture group sizes 103/102 and six subgroups in each, for 12 tutorial numbers. If both tutorial and lab components exist, that produces 24 component records. No user or StudentSchedule record is written.

Generation selects only published offerings in the requested non-archived term whose non-archived course includes both the major link and matching recommended semester. The term need not be active. Each component schedules `floor(hours/2)` weekly meetings and `hours % 2` alternating meetings. Existing 90-minute periods and week conventions are reused. Tutorial/lab generation uses the saved lecture count snapshot, even if the student roster changes later.

Randomized, bounded backtracking assigns available roster staff and room types and checks every new timetable in the term. It prevents overlapping rooms, instructors, lecture cohorts and individual tutorial subgroups, including lecture/subgroup conflicts. Distinct subgroups may meet simultaneously when rooms/staff permit. `SCHEDULING_SEARCH_LIMIT` means the bounded search was exhausted; no partial templates are saved. Edit validation also preserves required meeting counts.

Duplicate generation returns `TEMPLATES_EXIST` without overwriting edits. All generation/edit writes use transactions and the existing OfferingTermLock collection, acquiring a shared curriculum sentinel before the term lock. Course update/archive/import use the same curriculum lock. Referenced offerings cannot be unpublished/deleted or have their roster replaced. Hours/major/semester/archive changes that affect generated cohorts are blocked; unchanged CSV curriculum values and non-scheduling course metadata remain permitted. Publish every course before generating its cohort, because adding a published course afterward would invalidate complete schedules.

Legacy collections/records and their reference protection are preserved. Legacy `/api/schedule-templates`, assignment and schedule routes remain deferred (501). There is no frontend implementation or migration in this change. Future #30 work must assign active normal students within the saved balanced capacities, and Mariam's consumers must read the new term/group/tutorial identity rather than legacy embedded offering groups.

Run the manually initiated unit checks from `server` with `npm run test:schedule-unit`. The command preloads a database-access guard and uses mocked models/transactions and in-memory fixtures only. It does not start the server, seed records or connect to any database. Actual MongoDB index enforcement and transaction behavior are not integration-tested by this command.

## Current backend contract — 8 October 2026

The user has deferred offering groups and meetings. The backend now stores only `course`, `term`, `instructors`, `publicationStatus` and MongoDB `_id` in CourseOffering. There are no timestamps or version key. One offering may exist for each course/term pair.

Each stored instructor has `{ userId, name, email, instructorType }`. `userId` references an active `staff`, `advisor` or `coordinator` account; name and email are copied from that account. Its `teachingMajor` must reference an existing CSEN or DMET Major included in the course's `majors`. Every teaching role may use every category: `Lecturer`, `TA Tutorial` or `TA Lab`. Generated timetable placement uses these categories for the matching component; account roles do not restrict categories.

For create/update, identify each instructor by `userId`, `email`, or a unique case/whitespace-normalized `name`, plus the required `instructorType`. ID takes precedence over email, and email over name when multiple identifiers are present. Unknown/inactive accounts, ambiguous names, missing or incompatible teaching majors, and duplicate user/category entries return 400. The same user may have multiple different categories. Example:

```json
{
  "courseId": "<Course._id>",
  "termId": "<AcademicTerm._id>",
  "instructors": [{ "userId": "<User._id>", "instructorType": "Lecturer" }]
}
```

`User.teachingMajor` is separate from the student `major` reference. New values on staff, advisor and coordinator accounts must point to “Computer Science and Engineering” or “Digital Media Engineering and Technology”; other account roles cannot set it. Legacy teaching accounts can omit it until the seed is run, but cannot be assigned to an offering while it is absent.

Run `npm run seed:users` from `server` to populate these references. The seed preflights both existing canonical Major records and writes only to `users`. It assigns a deterministic 3:1 CSEN/DMET cycle: 13 CSEN and 4 DMET among the 17 seeded teaching accounts, followed by other existing teaching accounts sorted by email (including inactive accounts). Those additional accounts retain their passwords, active status and other fields. The usual 58 seed accounts retain the established seed behavior. Student IDs already owned by any database account are reserved before allocation; existing seeded IDs are preserved when their cohort prefix is correct. New or migrated seed IDs use an available four-digit suffix without changing their required semester. Allocated IDs stay stable on reruns, and other student accounts keep their IDs. Missing/ambiguous majors abort before writes. No seed command or database access was performed during this implementation; tests use mocks only.

GET /api/offerings?termId=... accepts active authenticated administrators and coordinators, so the generated-template editor can resolve course code/name and instructor choices by linked userId. Offering detail and all offering writes below remain administrator-only. GET /api/majors also accepts administrators and coordinators, with the existing optional facultyId filter and { majors } response. Other roles remain forbidden. Response shapes and template edit validation are unchanged:

| Endpoint | Contract |
| --- | --- |
| `POST /api/offerings` | `{ courseId, termId, instructors }`; creates a draft; course and term must exist and be non-archived. |
| `GET /api/offerings?termId=…` | `{ offerings }` for the selected term. |
| `GET /api/offerings/:id` | `{ offering, warnings }`. |
| `PATCH /api/offerings/:id` | `{ instructors }`; only a draft can be edited. |
| `PATCH /api/offerings/:id/publication` | `{ status: "PUBLISHED" \| "UNPUBLISHED" }`; publication no longer requires groups or meetings. |
| `DELETE /api/offerings/:id` | Deletes an unreferenced draft; returns 204. |

Stored publication status is `draft` or `published`. Responses populate course/term details and retain the existing derived `season`, `academicYear` and `timezone` metadata. These derived values are not document fields. The six term season categories remain distinct.

Create/update payloads reject eligibility, group, meeting, timestamp, version and other unknown fields. Publication status is changed through its dedicated endpoint. Instructor identity inputs must be valid; at least one linked instructor with an explicit category is required.

The group/meeting endpoints no longer exist (404). Every existing HTTP operation under `/api/schedule-templates` and `/api/schedule-assignments`, plus `GET /api/schedule/my-courses`, `GET /api/schedule/swap-eligible-groups` and `GET /api/schedule/view/:studentId`, returns 501 with `code: "GROUP_SCHEDULING_UNAVAILABLE"` after its authentication/role checks. The handlers do not read or write scheduling records.

Existing template/schedule records are preserved. Unpublishing or deleting an offering remains blocked by non-archived templates and active/processed student schedules. Offering mutations continue to use the shared term transaction lock. No database migration or shared-data cleanup is included; the user reports that the offering collection is empty.

This implementation changes backend files only. The frontend is intentionally left for the user to adapt. Handoff to Mazen, Mariam and the offering UI owner: consume the simplified offering contract and treat the deferred scheduling endpoints as unavailable until the group/meeting implementation is agreed.

## Deferred scheduling design

The sections below preserve the previous design for later work. They do not describe currently available group, meeting, template, assignment or schedule HTTP operations.

## What is supplied

| Requirement | Implemented backend behavior |
| --- | --- |
| #22 | Create a course offering as a draft, including incomplete groups/meetings. Add groups and meetings afterward. |
| #23 | List a term's offerings or open one with catalogue details, eligibility, groups, meetings, instructors, capacities and validation issues. |
| #25 | Edit unassigned draft offerings/groups/meetings. Capacity-only edits also work on published/assigned groups. |
| #26 | Delete an unassigned draft offering/group/meeting. |
| #27 | Publish complete, valid offerings; prevent room/instructor conflicts and unsafe unpublishing. |
| #28 | Create incomplete standard templates by term, major, semester and study-group number. |
| #29 | Read/edit/publish templates. Editing a published template updates all its active/processed student schedules and capacities atomically. |
| #30 | Coordinator assigns/reassigns one normal student to a published template; saves a processed Schedule and updates seats atomically. Assignment overview supplies student assignment IDs, template counts and remaining capacities. |

Course offering, standard template and student Schedule are three different records. Publishing an offering creates no template; publishing a template assigns no student. Normal-student assignment creates a processed Schedule immediately. No normal-student review/draft processing step is added.

## Source of truth and IDs

Use the existing `models/scheduleModel.js`, `models/courseOfferingModel.js` and `models/standardScheduleTemplateModel.js`. Do not introduce a competing standard-schedule collection or a reference registry.

```text
Schedule
  student              -> User._id (not the printed university studentId)
  term                 -> AcademicTerm._id
  template             -> StandardScheduleTemplate._id
  major                -> Major._id
  semester, studyGroupNumber, status
  courses[]
    offeringId         -> CourseOffering._id
    groupIds[]         -> embedded groups._id in that offering
  offeringIds[]        -> derived from courses; used for reference protection
  assignedBy, createdAt, updatedAt

CourseOffering
  course               -> Course._id
  term                 -> AcademicTerm._id
  instructors[]        -> all assigned course staff, { name, email? }
  eligibleGroups[]     -> { major: Major._id, semester }
  publicationStatus    -> draft | published
  groups[]             -> component type, groupNumber, capacity, count,
                          actual group instructors and meetings

StandardScheduleTemplate
  term, major, semester, studyGroupNumber, status
  courses[]            -> { offeringId, groupIds[] }
  offeringIds[], createdBy, createdAt, updatedAt
```

One Schedule exists per student/term. Reassignment and template propagation retain its `_id`. Normal assignment uses status `processed`; the schema also has `active` and `archived`. Active/processed records reserve seats and protect references; archived records are historical and are excluded from propagation and assignment overview. New assignment/reassignment accepts an existing schedule only if it is processed.

Resolve the actual student's `Schedule.courses`, then resolve each offering's `course` and embedded group IDs. Do not display the student's timetable by reading only the current template: stored Schedule selections remain the student's actual assignment. After a published-template edit those live selections are synchronized in the same transaction. Archived selections remain unchanged. Embedded group/meeting IDs are database IDs; they are not numbered slot positions.

`studyGroupNumber` identifies a complete standard timetable. Each component group's `groupNumber` is independent: a student in standard study group 7 may use lecture L1, tutorial T7 and lab P3. Do not assume these numbers are equal.

## Meetings and teaching weeks

New meeting writes accept only this shape:

```json
{ "day": "Saturday", "slot": 1, "weekPattern": "ODD_WEEKS", "room": "H18" }
```

Days are full names Saturday–Thursday. Friday is invalid. Slot is an integer 1–5. Requests containing startTime/endTime are rejected; responses derive those times with `serializeMeeting`/`serializeGroup` from `config/teachingTimetable.js`. Raw new database meetings do not store clocks, so use those helpers (or `meetingTimes`) when constructing read/print responses.

| Slot | Derived start–end |
| --- | --- |
| 1 | 08:15–09:45 |
| 2 | 10:00–11:30 |
| 3 | 11:45–13:15 |
| 4 | 13:45–15:15 |
| 5 | 15:45–17:15 |

Each record is a 90-minute meeting. A two-period lab uses two records and preserves the intervening break. Multiple meetings can belong to one group.

| weekPattern | Occurrence |
| --- | --- |
| EVERY_WEEK (default) | Every teaching week |
| ODD_WEEKS | Teaching weeks 1, 3, 5… |
| EVEN_WEEKS | Teaching weeks 2, 4, 6… |

Curriculum lectureHours/tutorialHours/labHours are session units: floor(hours/2) weekly sessions plus hours%2 alternating sessions for each group. Thus 1 means one alternating session; 2 means one weekly; 3 means one weekly plus one alternating; 4 means two weekly. The agreed one-unit example uses ODD_WEEKS; EVEN_WEEKS is explicitly selectable. Never round odd hours to weekly sessions or create 45-minute meetings.

Filter meetings with `occursInTeachingWeek(meeting, teachingWeek)` before displaying a specific teaching week or calculating days off, free periods and contact time. `meetingsOverlap` checks actual occurring weeks: weekly overlaps with either phase, but odd/even meetings may share a period. Multiple sessions occupying one cell are not automatically a clash if their phases differ.

These are teaching weeks, not ISO/calendar week numbers. Use explicit odd/even views until the teaching-week anchor/parity rule is confirmed with Belal. Use university timezone Africa/Cairo. Term names strictly use Spring, Winter, Summer Round 1, Summer Round 2, Spring Makeup, or Summer Makeup followed by a four-digit year; all six season labels remain distinct; season/academicYear come from the shared `deriveTermDetails` helper. The term boundaries are `termStart`/`termEnd`. Required `teachingStart`/`teachingEnd`, `advisingStart`/`advisingEnd` and `scheduleSwapStart`/`scheduleSwapEnd` are independent date pairs within the inclusive term boundaries. Each start must be on or before its end; separate windows may overlap. `isActive` identifies the administrator-selected current term: at most one may be active, zero is allowed, and archiving clears active status. These fields do not introduce an automatic week-parity calculation or date-driven activation. All authenticated roles can use GET /api/terms and GET /api/terms/:id; term writes remain administrator-only.

## Instructors: roster versus actual teachers

Keep both lists. `offering.instructors` is the staff roster for that course in that term. Each group's `instructors` identifies who teaches all meetings in that particular group. Names are required, emails optional; these are staff descriptors, not User-ID references or a new authentication role.

Every published group needs teachers drawn from the offering roster. When both records have emails, compare normalized emails; otherwise compare full names ignoring case and repeated whitespace. Incomplete drafts may temporarily disagree and report teachingIssues; fix the roster/group selection before publication. Student lecture/tutorial/lab details must show the selected group's teachers, not all course staff. An overall course-information view may show the course roster separately.

If Azar initially copies all offering staff into a new group, the administrator must select who actually teaches that group. Instructor attribution is per group, not per individual meeting; every meeting in the group uses that group's teacher list. Room/instructor clashes use actual group teachers and recurrence.

## Publication, editing and capacity rules

Offerings require an active course, valid non-archived term, existing eligible majors belonging to the course, positive capacities, group staff in the roster, valid numbered meetings and complete session patterns for every group. Every nonzero taught component must have at least one group; zero-hour components must not have groups. Zero assigned students is valid. Drafts can be incomplete but supplied meetings must be valid and not double-book rooms/staff against published offerings. Offering course and term are fixed through the current API.

Structural offering/group/meeting edits and deletion require an unassigned draft. Published/assigned group capacity may be edited with a body containing only maximumCapacity, provided it stays positive, at least the assigned count, and the term is non-archived. Unpublishing is blocked by assigned students, non-archived templates (including drafts), or active/processed schedules.

Templates may be incomplete drafts. Published templates must have at least one selected course and exactly one group per taught component for each selected course, all published in the same term and eligible for the template's major/semester, with no student timetable clashes. This checks completeness of selected courses; it does not enforce an unstated full-semester curriculum list. Creating/publishing templates reserves no seats, even when selected groups are full. Term/major/semester/study-group identity remains fixed and unique across statuses; no delete/archive endpoint is supplied.

Coordinator PATCH `/api/schedule-templates/:id` replaces courses and group selections. For a draft, incomplete selections remain allowed and live Schedule references block edits. For a published template, the new selections must remain complete and valid. It stays published; no unpublish step is needed. All referencing active/processed schedules update in the same term transaction, including those held by deactivated accounts. Identity mismatches in existing schedules block the edit. Schedule IDs, student/template/term identity, assignedBy and statuses are retained; changed courses, derived offeringIds, updatedAt and version are saved. Archived schedules are excluded. Unchanged selections do not reserve seats twice or rewrite unchanged student schedules.

Capacity is checked for the net changes across the entire affected cohort and other students already occupying destination groups. Removed selections release seats, added selections reserve seats, retained selections keep their places. Insufficient seats, invalid selections, stale writes or inconsistent counts reject the whole edit; template, schedules and counts remain unchanged. Assignments/reassignments, template edits, capacity edits and publication writers use the same term transaction, preventing cooperating requests from splitting these changes. There is no automatic notification or schedule revision-history feature.

The update response retains `{ template, validationIssues, readyForPublication }` and adds `updatedScheduleCount` (0 for a draft or when no live schedules changed). Student schedules remain processed if they were processed; active schedules remain active. Refresh schedule/template/assignment caches after success. The existing Azar editor still treats published templates as read-only; he must enable validated direct edits and explain that they affect assigned students.

## API reference for Azar and Mariam

| Role | Method/path (all under /api) | Input / result |
| --- | --- | --- |
| Administrator | POST /offerings | courseId, termId, instructors, eligibleGroups; optional groups []. Returns 201 `{ offering, warnings, teachingIssues }`. |
| Administrator | GET /offerings?termId=… / GET /offerings/:id | Term list or complete offering details. |
| Administrator | POST /offerings/:id/groups | type lecture/tutorial/lab, groupNumber, maximumCapacity, optional instructors/meetings []. Returns 201 offering wrapper. |
| Administrator | POST /offerings/:id/groups/:groupId/meetings | day, slot, weekPattern, room. Returns 201 offering wrapper. |
| Administrator | PATCH /offerings/:id | instructors and/or eligibleGroups. |
| Administrator | PATCH /offerings/:id/groups/:groupId | groupNumber, maximumCapacity and/or instructors. Published/assigned capacity edit must contain only maximumCapacity. |
| Administrator | PATCH /offerings/:id/groups/:groupId/meetings/:meetingId | Any of day, slot, weekPattern, room. |
| Administrator | DELETE /offerings/:id or embedded /groups/:groupId or /meetings/:meetingId | Unassigned draft only. Whole offering returns 204; embedded deletion returns updated offering. |
| Administrator | PATCH /offerings/:id/publication | status PUBLISHED or UNPUBLISHED. |
| Coordinator | GET /schedule-templates/options | Terms with termStart, termEnd, teachingStart, teachingEnd, advisingStart, advisingEnd, scheduleSwapStart, scheduleSwapEnd, isActive and isArchived; majors; offerings []. Add termId + majorId + semester together to get eligible published offerings and groups. |
| Coordinator | POST /schedule-templates | termId, majorId, semester, studyGroupNumber, optional courses []. Returns 201 template/readiness wrapper. |
| Coordinator | GET /schedule-templates?termId=… / GET /schedule-templates/:id | List/details. List supports majorId, semester, studyGroupNumber, status; archived templates need explicit status filter. |
| Coordinator | PATCH /schedule-templates/:id | `{ courses: [{ offeringId, groupIds }] }`; published edits propagate live schedules. Returns 200 plus updatedScheduleCount. |
| Coordinator | PATCH /schedule-templates/:id/publication | status PUBLISHED or UNPUBLISHED. Referenced templates cannot be unpublished. |
| Coordinator | POST /schedule-assignments | `{ studentId: User._id, templateId }`. Creates processed Schedule (201) or reassigns (200). Identical assignment returns unchanged:true without duplicate seat reservations. |
| Coordinator | GET /schedule-assignments?termId=… | `{ templates, assignments }` overview described below. |

Assignment requires an active normal student whose Major ID and currentSemester match the template, a valid non-archived term, a valid published template and capacity for newly joined groups. Coordinator assignment/reassignment has no registration/student-swap deadline under Mazen's confirmed rule; other workflows retain their own deadlines. A multiple-student UI sends requests sequentially and reports each result; it is not an all-students bulk transaction.

Overview template entries contain templateId, majorId, semester, studyGroupNumber, status, assignedStudentCount, remainingCapacity and validationIssues. Assignment entries contain scheduleId, studentId (User._id), templateId, studyGroupNumber and status. Counts include live seats held by deactivated users; zero-count and historical archived templates are included. remainingCapacity is the minimum selected-group availability for a valid published template, otherwise null. Shared lecture groups make templates share availability. A reassignment can succeed at zero displayed availability if the student already holds the retained seats. Availability is never a reservation.

These Admin/Coordinator APIs are not student read APIs. Mariam must implement authenticated schedule reads/exports within her scope and enforce #31/#49 visibility. An active account and valid JWT are required; missing/expired token gives 401, wrong role 403, invalid fields 400, absent metadata 404 where checked, conflicting publication/capacity/reference/state checks 409. Show returned error/validationIssues/teachingIssues rather than marking a failed request as saved.

## Mariam's features and remaining constraints

| Feature | What to build / dependency |
| --- | --- |
| #31 weekly schedule | Query the authenticated normal student's own processed Schedule for a selected term; resolve actual selections and recurrence. The administrator-selected current term is exposed through isActive; handle zero active terms. Build explicit odd/even views, accurate free periods and days off. Automatic teaching-week/parity calculation awaits confirmation with Belal. |
| #32 courses/credit totals | Resolve courses from actual Schedule selections. Belal's catalogue currently has no academic creditHours field. Session units and elapsed minutes must not be presented as academic credit hours; agree that field/conversion before implementing accurate totals. |
| #33 lecture/tutorial/lab details | Show selected component group numbers, group instructors, meetings, slots, derived clocks, room, and recurrence. |
| #34 eligible swap destinations | Compare the exact registered course-code set of the student's processed Schedule with valid published same-term templates; display complete recurring timetables with no added/missing subjects. The swap-request/execution writer is deferred Sprint 2 work. |
| #49 download/print | Only processed schedules qualify. Use fresh actual selections, group staff and odd/even occurrence labels or separate week views; do not print alternating meetings as weekly. |
| #89 wallet | Unaffected by this change. |

The shared Schedule schema currently represents normal-student standard assignments and requires template. Advising draft/Ready for Student Review/final-processing support is not supplied here. Coordinate an extension of this existing shared model with the relevant owners before implementing advising schedule storage; do not make a second standard Schedule source. #31 requires advising students to see only completed review-ready drafts or processed schedules, while Advisors/Coordinators can see their drafts and Administrators have read-only access. This handoff does not grant blanket access to other normal students' schedules.

Karam's Coordinator-accessible student directory is still absent in the available checkout (`/api/users/me` is the only user route). The assignment overview does not replace it: Azar needs names/emails/student numbers/major/semester, including unassigned students, joined by User._id. This blocks his complete student-selection page, not Mariam's own-normal-student Schedule read.

Per Mazen's 6 October decision, no old-meeting migration or shared-record edits are included. The team will create fresh data through the slot/recurrence APIs and correct roster assignment. Old clock-only records may still be readable but are not valid test fixtures for new publication/assignment. No account, template, offering or student data is created in the shared database by this fix.

Future schedule writers must acquire `withOfferingTermTransaction`, read references under its supplied session and save selections, derived offeringIds and capacity counts together. Standard assignment additionally uses `withPublishedTemplateReferences`; cohort template edits use the same term lock. Use `applySelectionCapacityChanges` for net seat changes. Never send email or emit other external effects inside retryable transaction callbacks. Belal's catalogue/term changes and Karam's profile changes do not currently use this lock; the concurrency guarantee applies to cooperating scheduling writers. User.scheduleStatus is not maintained by these writers; derive normal-student state from the actual Schedule.

### Draft messages for the remaining owners (not sent)

- Belal: "Teaching dates and the administrator-selected isActive term are now exposed. Please confirm how teachingStart maps to teaching-week 1/parity, and the catalogue's academic credit-hours field for #31/#32. Mariam can continue using explicit odd/even views until that calculation is agreed."
- Azar: "Published template PATCH now updates assigned live schedules atomically and returns updatedScheduleCount. Please enable direct published-template edits, keep unpublish protection, refresh assignment/schedule data, and ensure group teachers belong to the offering roster."
- Karam: "Azar's #30 student selection needs a Coordinator-accessible normal-student directory including unassigned students, with User._id, name, email, student number, Major reference and semester. Please share the confirmed route/permissions."

Verification uses temporary, uniquely named databases; shared project data is not changed. The local template-update checks cover roster validation, all-student propagation, full retained groups, insufficient capacity, late-write rollback, unchanged requests, inactive accounts, archived/active schedules, added/removed course references and competing assignment/reassignment requests.
