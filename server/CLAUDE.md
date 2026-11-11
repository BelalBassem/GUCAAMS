# ACL Advising System - Agent Instructions

## Role of agent
The role of this agent is only BACKEND AND DATABASE ignore frontend commands

## No Git commands

**Do not use Git commands at all.** This includes read-only commands and commands that change files, history, branches, or remotes. Do not invoke Git indirectly through scripts, aliases, wrappers, or other tools.

If a task requires a Git command, alert the current developer, explain the required action, and leave that action for them to perform. Continue any independent work that does not require Git.

## Purpose and source of truth

These instructions apply to AI assistants helping the Advanced Computer Lab (ACL) university advising-system team. Respect the human owners below, identify dependencies early, and make blockers visible to the developer who needs to coordinate the work.

Source: `ACL Requirements - Functional Requirements.csv`, supplied on 2026-09-29. The CSV defines requirement IDs, assignments, sprints, declared dependencies, and mandatory advising rules. Explicit team updates or user instructions may change this snapshot; record confirmed changes and keep both `agents.md` and `claude.md` synchronized. Do not invent assignments, architecture, credentials, repository paths, or completion status. Do not change the file structure that is predefined such that no complications occur.

The CSV contains 128 requirements: 46 assigned Sprint 1 requirements and 82 unassigned Sprint 2 requirements. Current work is limited to the assigned Sprint 1 requirements. These instruction files do not record which requirements are done or not done. Determine readiness from the available implementation and relevant checks before each task; do not treat the original CSV's completion columns as current evidence.

Team members below are human feature owners. Application roles such as Advisor, Coordinator, and Administrator describe product permissions, not development-team ownership. The CSV does not specify separate frontend, backend, database. A feature owner is the coordination contact for that feature; do not assume they hold every credential it needs.

## Human ownership

Confirmed #63–80 advising builder contract (2026-11-11, user-approved plan; backend only): This activates the requested Sprint 2 scope and supersedes older selection-only handoffs. Keep #62 creation's identity-only write, unique student+term record, active-term selection and inclusive-start/exclusive-end creation window unchanged. Read absent DraftSchedule.status/revision/selectedMeetings as DRAFT/0/[]. Builder reads and writes require the student's currently assigned Advisor or a Coordinator; mandatory-removal submission remains Advisor-only and decisions Coordinator-only. Existing drafts can be edited/shared in non-archived terms without another advising-window cutoff. GET /api/advising-schedules?studentId= finds the active-term draft or returns { schedule: null }; GET /:draftId resumes selections and exact-term optional preferences. GET /:draftId/course-options returns mandatory, nonMandatory, elective and electiveRequirement. Required failed/untaken earlier-semester courses are mandatory; core non-mandatory candidates are current-semester only, with matching semester parity and published offerings for the exact term. Oldest-first is display priority. Valid prior attendance, not passing coursework or Advisor approval, satisfies prerequisites; F/FF/FX and passing original-attempt grades establish attendance, ABS/FA/FC or registration alone do not. Ambiguous history fails closed; instructor exemptions remain. Remove the blanket prerequisite/dependent selection ban. Elective obligations remain pooled quotas, with substitutions, permanent distinct passes including archived courses, existing choice blocks/term limits and exact-term published offerings; never force a particular failed elective identity.

GET /api/advising-schedules/:draftId/courses/:offeringId/slots returns individual published meetings and physical capacities. PUT the same path accepts only { slotIds, expectedRevision }; [] removes the course. Individual meetings can mix lecture/tutorial/lab and groups, including meetings within one component. Required counts are floor(componentHours/2) weekly plus componentHours%2 alternating; there are no topic/session identities. First meeting adds the course and all its credit hours once; last removal removes the selected course, not its outstanding obligation. Persist only verified source-cell references in selectedMeetings, with server-maintained offering lists. Legacy course-only selections stay incomplete and hold no seats. The legacy PUT /:draftId/mandatory-courses now requires { mandatoryOfferingIds, expectedRevision }, supports removals through the same service and rejects additions with SLOT_SELECTION_REQUIRED. Mutations return { schedule, creditHours, validation, unchanged }; GET /:draftId/validation returns { valid, issues, creditHours, revision }. Credit fields are selected, standard, allowed, extra and remaining. GPA >=3.70 uses ceil(base*0.75); base limits are 34 for semesters3–4,30 for5–6,28 for7,24 for8+, including13. Semesters1–2 are unconfigured. Extra is zero until an authoritative activated-extra-hours source is integrated; pending approval/payment does not increase it.

All slot mutations reserve/release seats under shared curriculum and term transaction locks. Derive occupancy from retained StudentSchedule assignments, normal elective declarations and all saved advising meeting references, deduplicated by student+meeting; no duplicate seat counters or expiry. Keep physical20/10/10 and normal16/8/8 limits. Normal assignments, whole-schedule swaps and elective additions also check the projected shared occupancy. Protect source templates from edits/deletion while referenced. Removals may repair stale invalid selections; failed replacements retain original seats. #69 approval records the decision and removes all matching meeting/course references atomically, releasing credit and seats; rejection leaves the obligation. Retain queue search/filter/pagination/notes and provide academic evidence; unenumerated restricted CS/Math/Physics pairs require Coordinator judgment.

POST /api/advising-schedules/:draftId/ready-for-review accepts { expectedRevision }, revalidates transactionally, and shares only a nonempty valid schedule. Draft construction may be unordered/incomplete; optional courses cannot displace fitting mandatory courses at sharing. Compute remaining mandatory space without optional hours. An omitted eligible mandatory course that fits blocks sharing until selected or approved removed; one exceeding that space is an outstanding warning. Apply the analogous check to overdue elective quotas. Validate missing/excess slots, prerequisites/concurrent requirements, publication, clashes/recurrence, seats, quotas and credit limits. Ready enables student read-only view through existing /api/schedule/view/:studentId and /api/schedule/my-courses; optional academicTermId selects a historical Ready term. Hidden Drafts stay inaccessible. Advisor edits keep Ready status/visibility and return current validation issues. Connect #40–42 to the real draft reader; currentSlots snapshots support mixed individual meetings while legacy currentGroup history remains unchanged. Existing student request deadlines remain. No frontend, processing/reopening, extra-hours approval/settlement, notifications beyond existing request behavior, live seeds/migrations or database population are authorized. The builder creates no enrollment records; existing normal registration behavior remains. Mazen owns63–70, Habiba75–78/shared seats, Belal71–74/79–80 and Karam the request adapter; ownership is unchanged. See ../MANDATORY_COURSE_HANDOFF.md for the backend/frontend handoff. These contracts are synchronized in AGENTS.md and CLAUDE.md, with no fixed completion list.

Confirmed #62 draft-creation contract (2026-11-11, user instruction; backend only, Belal): This explicitly activates the limited Sprint 2 creation scope below, superseding the older Sprint 1-only scope for this task. POST /api/advising-schedules accepts only { studentId }, where studentId is User._id. The student's currently assigned Advisor or a Coordinator may create the record. Require an active advising_student with a positive integer currentSemester (later semesters such as 13 are allowed) and an assigned active advisor account. Persist only advisor/student User references, a semesterNumber snapshot, the active non-archived academicTerm reference, MongoDB _id and timestamps in the explicitly named DraftSchedule collection. A unique student+academicTerm index permits one record per student/term. Return 201 { schedule } on creation or 200 { schedule } with the existing unchanged record on retries, including duplicate races. Validate the advising window using trusted server receipt time with advisingStart inclusive and advisingEnd exclusive, even for retries. Client-supplied advisor, semester, term, courses and other fields are rejected. Select the active term and insert under the existing curriculum transaction used by term activation. No preferences, course/slot data, credit calculations, registration, student workflow/status writes, notifications, activity history, frontend integration or live database population are part of this contract. Missing setup/unsuitable students return 409, missing students 404, forbidden access/window 403 and malformed input 400. Omar is the downstream frontend consumer; its proposed full-builder response remains unintegrated and must not be treated as compatible with this minimal record. Existing identities and unrelated scheduling APIs remain unchanged.

Confirmed academic standing contract (2026-10-10, user instruction; frontend, backend and database): User.academicStanding stores only "Good Standing" or "Probation", derived from unrounded German GPA. GPA below 3.7 is Good Standing; GPA at or above 3.7 is Probation; students without graded courses are Good Standing while GPA stays empty. This supersedes the former strict >3.7 probation boundary. Grade/standing writers persist GPA, academicStanding and advising classification under existing transaction locks. At exactly 3.7, PROBATION is included and normal students become advising students; advising roles never automatically revert. Both student directories filter by academicStanding using display labels or GOOD_STANDING/PROBATION codes; invalid values return 400. Advising filter-options includes academicStandings [{ value, label }]. Both directories, details, profiles and the directory CSV display the same labels. backfill:advising remains preview-only unless --apply is passed, includes inactive students, and reconciles stored standing/classification; the user explicitly authorized applying this rollout. Existing read permissions, schedules and other advising rules remain. Karam owns #4/#6-9, Menna owns #50-53, Alaa owns directory/detail pages, Loay owns profiles, Omar owns shared frontend services/statuses; grade/classification ownership remains unspecified.

Confirmed student standing contract (2026-10-09, user instruction; backend only, supersedes GPA-only classification): User.gpa stores the unrounded completed-enrollment course-hour-weighted German GPA; F/FF/FA/FX/FC/ABS are 5.0. Reasons are PROBATION (>=3.7, updated 2026-10-10), SPRING_INTAKE (ID prefix modulo 3 = 2), FAILED_COURSES (three distinct unpassed courses after their original second-makeup cycle), PREREQUISITE_BLOCKED (one overdue prerequisite blocking a required current course without approval), and ADVANCED_COURSES. Missing registration, early drops and missed semesters contribute through courses to FAILED_COURSES, without independent reasons or fabricated grades. Winter 2026 matures at Summer Makeup 2027; original enrollment or expected curriculum term anchors age, and later attempts never reset it. Current reasons recalculate, TRANSFER/UNDECLARED_MAJOR are manual, classification history remains, and role never automatically returns to normal. Coursework exceptions require A+ through D plus assigned-advisor approval; instructor exemptions require the offering Lecturer. AcademicRecord keeps original/first/second assessment history and an effective grade; makeup replaces grade once in GPA, while full repeats retain existing enrollment weighting. Administrators alone write grades/makeups/enrollment/drop/cohort corrections; authenticated authorized approvers grant/revoke prerequisite approvals. All writers and normal assignment share curriculum/student transaction locks. GPA/reasons/evidence are exposed in existing student/advising/profile/history APIs; existing read permissions and schedules remain. seed:advising-records and backfill:advising preview by default, --apply writes; backfill:gpa delegates to standing. Daily UTC checks are disabled until STANDING_RECALC_ENABLED=true after calendar/backfill setup. No frontend changes or database apply are performed. Grade/classification ownership remains unspecified; consumers are Karam #4/#6-9, Menna #50-53, Habiba #54-56/#61, Mazen #30 and Belal catalogue/calendar. The current academic standing contract is recorded above.

Confirmed student assignment workflow (2026-10-08, user instruction; backend only): Karam's GET /api/users/me, GET /api/users/students and GET /api/users/students/:id and Menna's advising-student list/detail derive workflow from retained StudentSchedule assignments, not legacy Schedule or stored User.scheduleStatus. Both student roles return workflowStatus SCHEDULE_ASSIGNED with workflowStatusLabel "Schedule Assigned" when an assignment exists, otherwise NO_SCHEDULE_YET with label "No Schedule Yet"; blockingStep remains null. The latest retained assignment across terms supplies the directory/detail state, preserving the existing latest-record lookup rule. Removing the last assignment changes the returned workflow immediately; generating or publishing templates alone does not assign a student. Directory workflowStatus filters accept codes, display labels and the existing "none" alias for NO_SCHEDULE_YET. Details expose the generated groupNumber/tutorialNumber and term, retaining studyGroupNumber as an alias. Stored advising-stage scheduleStatus remains a separate field. No User status writes, frontend edits or database runs are included. Karam owns #4 and #6-9, Menna owns #50-53, Mazen supplies #30 assignment records, and Azar/Mariam consume the status/label contract in MARIAM_SCHEDULING_HANDOFF.md.

Confirmed coordinator lookup access (2026-10-08, user instruction; backend only): GET /api/offerings?termId=... and GET /api/majors (optional facultyId query) accept active authenticated administrators and coordinators. Other roles remain forbidden. Offering list responses retain populated course code/name and linked instructor roster entries { userId, name, email, instructorType }; major responses retain { majors }. Offering detail and all offering writes remain administrator-only. This supports Mazen's generated-template editor (#28-29), Belal's catalogue integration and Azar's frontend lookup consumers; no frontend changes, database writes or response-shape changes are included.

Confirmed generated scheduling contract (2026-10-08, user instruction; backend only): LectureScheduleTemplates, TutorialScheduleTemplates and StudentSchedule are the collections. Coordinator APIs at /api/lecture-schedule-templates and /api/tutorial-schedule-templates support POST /generate, GET /, GET /:id and PATCH /:id. Generation/list requests use academicTermId, majorId and semesterNumber. Generation, edits and cohort deletion require the requested AcademicTerm to be active and non-archived; inactive-term list/detail history remains readable. Count active normal_student and advising_student users matching User.major/currentSemester. Keep hard capacities at 20 lecture / 10 tutorial / 10 lab, and plan groups at 80% of those capacities (16 lecture / 8 tutorial / 8 lab) so all eligible normal students can fit with advising seats reserved. Balance groups/subgroups and store plannedStudentCount as an immutable snapshot. Responses expose capacities and normalCapacities. First generate lecture templates, then one TutorialScheduleTemplates document per term/major/semester/groupNumber/tutorialNumber holding tutorial and lab meetings together. There is no template-level componentType; each meeting keeps its componentType. Six lowercase Saturday–Thursday day arrays each have five everyWeek/oddWeeks/evenWeeks cells. Tutorial generation/list items include combinedSchedule; detail/edit responses return combinedSchedule beside template. Lectures are stored once in their parent and merged into final responses. Select published offerings of non-archived courses matching Course.majors/recommendedSemesters. Hours follow floor(hours/2) weekly plus one alternating meeting for odd hours. Use matching Lecturer/TA Tutorial/TA Lab categories and room types; preserve instructor, room and lecture/subgroup conflict checks. All template writes use shared curriculum/term transaction locks. Duplicate generation remains 409. Templates default to publicationStatus draft. The first successful StudentSchedule assignment publishes all cohort templates; published cohorts reject edits with SCHEDULE_PUBLISHED and remain frozen after unassignment. Coordinator DELETE /api/lecture-schedule-templates/cohort atomically removes both template types, returns { deletedLectureTemplates, deletedTutorialTemplates }, and blocks while any StudentSchedule references the cohort. After all students are unassigned, deleting the cohort resets publication and permits fresh generation. Existing cohorts with insufficient 80% capacity must be regenerated; no automatic shared-data changes are made. Referenced offerings/curriculum remain protected. Existing split tutorial/lab records use the prepared npm run migrate:tutorial-templates command with the API stopped; consolidation preserves publication. No migration, seed or database run is performed by this implementation. Mazen owns templates and assignments, Belal owns course safeguards, and Mariam/Azar consume the contract. See MARIAM_SCHEDULING_HANDOFF.md.

Confirmed teaching-major contract (2026-10-08, user instruction; backend only): User.teachingMajor is a Major reference separate from student major, supported for staff, advisor and coordinator accounts. New values must reference the canonical Computer Science and Engineering or Digital Media Engineering and Technology records; legacy accounts may omit it until the users seed is run, but cannot be assigned as offering instructors without it. seed:users preflights both majors for missing/ambiguous matches and deterministically assigns teachingMajor to all existing accounts in those three roles, including inactive accounts. The 17 seed teaching accounts receive 13 CSEN and 4 DMET assignments; extra accounts follow in normalized-email order. Extra existing accounts retain passwords, active status and other profile fields. The command writes only users and creates no majors or advisor links. Student-ID allocation reserves every existing database ID (including IDs of accounts moving cohorts), preserves a seeded student’s current four-digit ID when its prefix matches the required cohort, and otherwise chooses a free suffix deterministically. Reruns preserve allocated IDs; unrelated owners are never modified. Final role/ID preflight remains mandatory, and exhausted cohort suffixes abort before writes. Generated instructor snapshots retain userId when available; resource matching prefers userId over name/email, with fallback for legacy snapshots. No database run, offering backfill or frontend edits are included. A separate `npm run seed:schedule-test-users` command creates 36 active normal students and 4 active advising students for CSEN in each odd semester 1, 3, 5, 7 and 9 (200 total). It reuses the existing semester-7 40 accounts, uses the established IDs 70/67/64/61/58 for semesters 1/3/5/7/9, leaves advisor links unset, and writes only the users collection. It reads the existing CSEN Major and preflights all test emails/IDs, preserves the IDs of its own accounts on reruns, avoids IDs owned by unrelated users, and leaves other accounts unchanged. See the command output for the accounts to use in test logins.

Confirmed CourseOffering override (2026-10-08, user instruction; backend only): CourseOffering stores only course, term, instructors and publicationStatus plus MongoDB _id; no eligibleGroups, groups, meetings, timestamps or version key. Instructor entries are { userId, name, email, instructorType }, with a required User reference and canonical account name/email snapshots. Instructor requests identify an active staff, advisor or coordinator by userId, email or unique case/whitespace-normalized name and explicitly supply instructorType (Lecturer, TA Tutorial or TA Lab). Every teaching role can hold every category; the category has no account-role restriction. The account must have an existing CSEN/DMET teachingMajor included in Course.majors. Duplicate user/category entries are rejected; the same user may hold different categories. Existing routes remain; listing is available to administrators and coordinators, while detail/create/instructor-update/delete/publication remain administrator-only; create uses { courseId, termId, instructors }, PATCH /api/offerings/:id updates only instructors, and PATCH /api/offerings/:id/publication uses PUBLISHED/UNPUBLISHED. Stored status remains draft/published, with draft as the default; course/term uniqueness remains. Publishing no longer validates teaching groups or meetings. Group/meeting endpoints are removed. Legacy /api/schedule-templates and deferred /api/schedule read operations return 501 with code GROUP_SCHEDULING_UNAVAILABLE after their existing authentication/role checks. /api/schedule-assignments uses generated templates and StudentSchedule under the #30 override above. Existing template/schedule records and their reference protection remain; no migration or deletion is authorized. This overrides the active group/meeting flows described in the earlier scheduling rules and handoffs until those features are implemented later. Mazen owns offerings/templates/assignments and Mariam owns schedule consumers; ownership is unchanged. Frontend files must not be edited for this change. The current backend contract is recorded at the top of MARIAM_SCHEDULING_HANDOFF.md.

Confirmed term and catalogue contract (2026-10-06, user instruction): AcademicTerm uses name, termStart, termEnd, teachingStart, teachingEnd, advisingStart, advisingEnd, scheduleSwapStart, scheduleSwapEnd, isActive and isArchived. All eight dates are required. The term dates replace registrationStart/registrationEnd. Names strictly use Spring, Winter, Summer Round 1, Summer Round 2, Spring Makeup, or Summer Makeup followed by a four-digit year. All six labels remain distinct in season metadata. Winter uses the entered year as the start of its academic year; the other labels use the prior year. Each start must be on or before its corresponding end; teaching, advising and schedule-swap dates must lie within the inclusive term boundaries. Separate windows may overlap; field placement adds no chronological rule. isActive defaults to false; administrators toggle it through PATCH /api/terms/:id. Activation atomically deactivates other terms and a partial unique index permits at most one active term (zero is allowed). Archiving also deactivates the term; archive status remains controlled by the archive endpoint. GET /api/terms and GET /api/terms/:id accept every authenticated role; writes remain administrator-only. Course DELETE atomically soft-archives the course and removes its ID from all course prerequisite arrays. The user reports deleting term records; no migration or dangling-reference repair is requested. This change is backend only; frontend term contracts need their owners to align separately.

Confirmed scheduling rules (2026-10-06, Mazen): meetings use Saturday–Thursday numbered 90-minute slots and EVERY_WEEK/ODD_WEEKS/EVEN_WEEKS. Two curriculum session units mean one weekly meeting; odd units add an alternating meeting. The offering instructor list is the course staff roster; group instructors are the actual teachers of that group's meetings and must belong to the roster before publication. Coordinator edits to published template selections must keep the template complete and update all active/processed referencing schedules and aggregate group capacities atomically under the term transaction, preserving schedule IDs/statuses and excluding archived schedules. Incomplete draft edits remain allowed; referenced unpublishing remains blocked. No old-meeting migration is authorized; the team will create fresh data. Mariam's current contract and remaining date/credit-hour/advising/directory handoffs are in MARIAM_SCHEDULING_HANDOFF.md; older handoff files redirect there.

Confirmed #30 generated assignment override (2026-10-08, user instruction; backend only): Coordinator POST /api/schedule-assignments accepts { academicTermId, majorId, semesterNumber } and automatically assigns active normal_student users whose Major reference/currentSemester match the cohort. Advising students are ignored by assignment but remain included in capacity planning. Require complete lecture/tutorial templates and valid timetable resources. Sort students by studentId then User._id, allocate to the least occupied available lecture group then its least occupied tutorial number (numeric ties), and enforce 16 lecture / 8 subgroup assignments. Preserve existing same-cohort assignments; a same-term assignment in another cohort or insufficient capacity rejects the whole request. StudentSchedule is the assignment source of truth, retains its unique student+academicTerm index, and stores the term/major/semester/group/tutorial tuple; do not write legacy Schedule records or User.scheduleStatus. Save assignments and permanent cohort publication together under the shared curriculum/term transaction. POST returns assignments, studentCount, assignedCount, unchangedCount, totalAssignedCount, publicationStatus, capacities and normalCapacities; status is 201 for new assignments and 200 for a no-op. GET /api/schedule-assignments requires the same cohort query fields and returns populated student identity, group/tutorial references and counts; historical reads remain available. Coordinator DELETE /api/schedule-assignments/:studentId and DELETE /api/schedule-assignments/cohort require the same cohort query fields and return { deletedCount }; the path studentId is User._id. Unassignment deletes only those assignment records, keeps templates published, is idempotent, and includes seats held by inactive accounts until explicitly removed. Assignment/unassignment require a non-archived term, not an active term, and have no registration/swap deadline. Student swaps, advising assignment and legacy student read routes remain deferred. Existing User.major is a Major reference. Tests are mocked with database connections disabled. No frontend changes or database runs are included. Mazen owns #30; Mariam/Azar are downstream consumers.

Confirmed team clarification (2026-10-04, Mazen after discussion with Belal): course offering season is chosen through the offering's academic term. The supplied MET/DMET curriculum has no explicit course-season data. User instruction (2026-10-05) removes `offeringSeasons` from the Course model, API and catalogue seed; derive offering season/year from the agreed term name and do not add or accept a catalogue season field. This updates the earlier instruction to keep that field unchanged.

| Owner | Requirement IDs | Responsibility |
| --- | --- | --- |
| Karam | 1-10 | Login, password reset, logout, role-specific profiles, in-app notifications, the global student directory, search/filter/details, and account activation/deactivation. |
| Menna | 11-15, 50-53 | Advisor membership, membership emails, advisor/student assignment and reassignment, assigned-advisor details, and the advising-student list, search/filter/details. |
| Belal | 16-21, 128 | Academic terms and deadlines, course-catalogue creation/view/update/delete, and validated course CSV import. |
| Mazen | 22-23, 25-30 | Course offerings, lecture/tutorial/lab slots, offering publication, normal-student standard schedule templates, and student group assignment/reassignment. |
| Mariam | 31-34, 49, 89 | Weekly schedules, registered-course and slot details, eligible swap destination groups, processed-schedule download/print, and wallet balance/history. |
| Habiba | 54-58, 61 | Academic history, transcripts and transcript PDF download, student scheduling preferences, staff preference viewing, and failed/unattended mandatory-course candidates. |

## Sprint scope and deferred requirements

All other IDs are **UNASSIGNED and deferred to Sprint 2**: 24; 35-48; 59-60; 62-88; 90-127. Ignore these requirements during Sprint 1: do not implement them, assign owners, request ownership, or count their absence as incomplete Sprint 1 work. Do not let their unassigned status alone block an active Sprint 1 task. Their register entries are retained only as future reference.

When Sprint 2 begins, the team will update both project instruction documents to reflect all changes.

## Before implementing a task

1. Identify the requirement ID, its human owner, the requested scope, and any applicable repository instructions. Confirm that the requirement is in the active Sprint 1 scope; ignore deferred Sprint 2 items unless the team has activated them through the updated README or an explicit user instruction. If the request is outside the CSV, report that ownership is unspecified instead of inventing a requirement ID.
2. Inspect existing code and current work. Preserve other developers' changes. Do not claim a component is missing or complete without checking.
3. Look up each declared prerequisite relevant to the active task in the requirement register below. Resolve active prerequisites to their owners and verify their actual readiness. Follow prerequisites transitively only when they genuinely block the part you need. Ignore deferred Sprint 2 work; if verified Sprint 1 behavior truly requires a deferred capability, report a scope conflict for clarification instead of implementing Sprint 2 or requesting an owner for it.
4. Check additional dependencies revealed by the code and mandatory advising rules: authentication/roles, data models, migrations, API contracts, publication state, schedule visibility, deadlines, integrations, and service access. Label these as discovered dependencies rather than rewriting the CSV silently.
5. Establish what exact deliverable is needed: an endpoint and response shape, a migration or data field, a seed dataset, a shared interface, a merged branch/commit, an environment variable, or access to a service. An owner name alone does not prove readiness.

If the current developer's identity is unknown, report the recorded requirement owner. Do not assume the assistant or the person making the request owns the entire project.

## Verify readiness from the project

Before each new task and when resuming a blocked task, inspect the current available code, relevant interfaces, configuration and migrations, and run the relevant existing checks when possible. Check frontend and backend separately where applicable. Verify the specific functionality consumed by the task; a file, endpoint name, placeholder, mock, or teammate's completion claim alone does not prove that it works.

Describe each required component as **Verified ready**, **Partial**, **Missing from the available project**, or **Unverified**, and state the evidence or limitation. These are findings from the current inspection, not fixed requirement statuses stored in these instruction files. Recheck dependencies when their owner reports delivery or the available project changes.

If missing access or setup prevents verification, report that limitation and the required action. If a teammate's implementation is unavailable locally, ask the owner about its delivery before starting a competing implementation; local absence does not prove the teammate has not done the work. Verify readiness without using Git commands.

## Dependency, access, and waiting rules

**Alert as soon as a blocker is identified.** Tell the current developer which task is blocked, whose work or access is needed, exactly what is missing, and what action will unblock it. Identify both the blocked developer and the upstream owner. Include a ready-to-send message addressed to the upstream owner or confirmed access holder.

Do not silently implement or overwrite another person's feature to bypass a dependency. Coordinate changes with that owner, or follow an explicit user instruction authorizing the particular cross-owner work. Keep the existing long-term assignment unless the team explicitly changes it.

- **Missing implementation:** Mark the affected work `BLOCKED - dependency`. Request the required upstream deliverable and its readiness or expected handoff. Wait for the consumed part to be delivered and verified; the whole upstream feature need not be finished if an agreed, stable interface is sufficient.
- **Missing service/repository access:** Mark it `BLOCKED - access`. Identify the service/environment and minimum permission needed. Ask the confirmed access holder to grant access or perform the required action. If the access holder is unknown, ask the current developer to identify them. Do not infer that the feature owner owns the service account.
- **Deferred Sprint 2 prerequisite:** Ignore it during Sprint 1 and do not raise an ownership blocker merely because it is unassigned. If inspection shows that required Sprint 1 behavior genuinely cannot work without a deferred capability, alert the current developer about that scope conflict and request clarification of the active task. Keep the Sprint 2 requirement deferred while continuing unaffected Sprint 1 work.
- **Unclear dependency or rule:** Mark it `BLOCKED - clarification` for the affected integration, state the ambiguity, and ask the current developer to confirm the intended relationship with the relevant owners.
- **Work already in progress:** Avoid competing implementations and conflicting edits. Ask for the owner's branch/commit, interface, or handoff and wait on the overlapping part.

Pause only work that actually depends on the missing item. Continue independent work within the authorized scope. An agreed interface may support explicitly labelled temporary mocks or fixtures; never report integration as complete while it still depends on a mock, unavailable service, or unfinished prerequisite. Do not invent API shapes or database fields and present them as agreed contracts.

Waiting means an actual prerequisite remains pending. Do not assume completion because time has passed or because an owner has not replied. A handoff is ready when there is inspectable delivery evidence and the consumed interface or access works in the relevant environment. If owners are waiting on each other, flag the cycle and ask the current developer to coordinate a common contract or agreed order.

Alerts should appear in the current conversation/task update so the developer can act on them. Contact teammates through email, chat, issue mentions, or other tools only when the user has explicitly authorized that communication. Never say a teammate was notified unless the message was actually delivered. Without communication access, provide the message for the developer to send and leave the blocker visible.

### Blocker alert template

```text
BLOCKED: [dependency | access | clarification]
Task: #[ID] - [task], owned by [blocked developer]
Needs: #[prerequisite ID] / [service or shared component]
Upstream owner or confirmed access holder: [name, or unknown]
Missing: [specific deliverable, permission, or decision]
Impact: [the exact work that cannot proceed]
Action needed: [who should do what]
Safe work continuing: [independent work, or none]
Resume when: [inspectable handoff or verified access condition]
Message to send: "Hi [owner], [developer]'s #[ID] needs [item]
from your #[upstream ID / service]. Please [action] and share
[branch/commit, contract, or access confirmation] when ready."
Notification status: [draft only | actually delivered through authorized channel]
```

### Examples from this team's assignments

- **Mazen, #22:** Depends on Belal's #16 academic terms and #18 catalogue courses. If term/course models or APIs are not available, alert Mazen, provide a message for Belal requesting the exact contract or handoff, and pause the integration that needs them.
- **Mariam, #32-34 and #49:** Depend on Mazen's #30 group assignments. If assigned schedules are unavailable, alert Mariam and request the required schedule data/interface from Mazen. Independent display or export scaffolding may continue with clearly labelled agreed fixtures.
- **Habiba, #55 and #61:** Depend on Menna's #53 advising-student details. Alert Habiba if student selection/details are unavailable and request the needed handoff from Menna.
- **Menna, #11-12 and #50; Belal, #16 and #18-19; Mazen, #23; Mariam, #31 and #89; Habiba, #54:** Have declared dependencies on Karam's #1 login. Coordinate authentication and role access with Karam before claiming those integrations work.
- **Mariam, #89:** Wallet balance/history is active Sprint 1 work. Extra-hours payment integration (#91) is deferred Sprint 2 work; do not implement it or raise a missing-owner alert for it while working on #89.

## Declared dependencies that need care

The register preserves the CSV's `Depends on` values. A declared link is not proof that it is correct, complete, or already delivered. The following active Sprint 1 links may need confirmation when they affect the task. Ignore dependency inconsistencies belonging only to deferred Sprint 2 work until that sprint is activated.

| Requirement(s) | CSV link | Why clarification may be needed |
| --- | --- | --- |
| 1 | `?` | Login's upstream dependency is unspecified. Check existing account data and infrastructure; do not interpret `?` as no prerequisites. |
| 51-52; 53 | `49`; `49, 50, 51` | Advising-student search/filter/details point to processed-schedule download/print (#49). Confirm the intended relationships with Menna and Mariam. |
| 58 | `52, 56` | Staff preference viewing points to advising filtering and transcript download, while student preferences are #57. Confirm the required data/interface with Habiba and Menna. |

These are potential mismatches, not approved corrections. Preserve the recorded IDs, surface the issue, and avoid integrating against an assumed correction. Continue unaffected work while awaiting the relevant decision.

## Shared interfaces and handoffs

Before another owner consumes a feature, agree on the relevant contract: request/response fields, identifiers, roles and authorization, validation and errors, state transitions, database/migration needs, and environment setup. Record the agreement in an existing issue, PR, or project documentation. Do not choose a new framework, database, service provider, or folder ownership scheme merely because this file does not specify one.

When delivering a prerequisite, report its requirement ID and owner, changed files or branch/commit, usable interface, required migration/setup, verification performed, and remaining limitations. Identify downstream owners who can now proceed. Draft their handoff message unless direct communication is authorized.

When changing a shared interface, name the affected owners before the change and coordinate compatibility. Do not overwrite another developer's uncommitted work or treat access to their files as permission to redesign their feature.

## Reporting and completion

Report observed readiness and actual progress based on the current inspection and verification. Keep frontend and backend findings separate where applicable. Do not maintain a fixed done/not-done list in these instruction files or copy the original CSV's completion values into reports as current facts. Change the CSV or task board only when that write is part of the authorized task. Exclude deferred Sprint 2 requirements from Sprint 1 completion claims and missing-work reports.

Implementation must follow all applicable CSV advising rules, including role/student visibility, deadlines, capacity and timetable validation, schedule publication and processing rules, financial settlement/reversal behavior, and audit/history preservation. The register below is an ownership/dependency index; it does not replace the CSV's detailed mandatory rules. If a required rule or referenced curriculum sheet is unavailable, report exactly what is missing.

Verify the behavior relevant to the change with the project's existing checks and inspect the integration actually used. Do not invent successful test results or add tests that simply mirror a trivial implementation. Report a task as complete only when its active requested scope works, required integration is verified, and remaining blockers are clearly excluded from any completion claim.

Every progress/final update should state the requirement and owner, completed work, relevant verification, outstanding blockers and who can resolve them, and the next handoff when one is needed. Do not hide an access request or dependency inside a generic "needs work" note.

## Complete requirement and dependency register

This table preserves all 128 requirement assignments, sprints, action descriptions, and declared direct dependencies from the supplied CSV. Resolve active dependency IDs to owners using this same table. Sprint 1 rows are the current scope. Every `UNASSIGNED` Sprint 2 row is ignored until the team activates Sprint 2 through the updated README or an explicit user instruction. Retained Sprint 2 rows are future reference only. The table intentionally contains no completion statuses; inspect the current project to verify readiness.

| ID | Sprint | Owner | Required action | Declared dependencies |
| --- | --- | --- | --- | --- |
| 1 | 1 | Karam | log in using my GUC email and password | — |
| 2 | 1 | Karam | reset my password using a one-time password sent to my GUC email | 1 |
| 3 | 1 | Karam | log out from the system | 1 |
| 4 | 1 | Karam | view my profile information applicable to my role | 1 |
| 5 | 1 | Karam | view my in-app notifications and mark them as read | 1 |
| 6 | 1 | Karam | view a list of all GUC students and their current scheduling workflow status | 1 |
| 7 | 1 | Karam | search for a GUC student using the student ID, full name or GUC email | 6 |
| 8 | 1 | Karam | filter GUC students by student type, assigned Advisor, major, current semester, academic standing, workflow status, blocking step and account status | 6 |
| 9 | 1 | Karam | view and select a GUC student from the displayed search or filter results to open the student's details | 6,7 |
| 10 | 1 | Karam | activate or deactivate a user account | 9 |
| 11 | 1 | Menna | add an advisor using the advisor's GUC email | 1 |
| 12 | 1 | Menna | remove an advisor from the advising system using the advisor's GUC email | 1 |
| 13 | 1 | Menna | receive an email when I am added to or removed from the advising system | 11, 12 |
| 14 | 1 | Menna | assign or reassign an advisor to an advising student | 11 |
| 15 | 1 | Menna | view the name and GUC email of my assigned advisor | 14 |
| 16 | 1 | Belal | create an academic term and define its registration and advising-season dates | 1 |
| 17 | 1 | Belal | update an academic term and its registration and advising-season dates | 16 |
| 18 | 1 | Belal | create a course in the course catalogue | 1 |
| 19 | 1 | Belal | view the course catalogue and the details of each course | 1 |
| 20 | 1 | Belal | update a course in the course catalogue | 19 |
| 21 | 1 | Belal | delete a course from the course catalogue | 19 |
| 22 | 1 | Mazen | create a course offering and its lecture, tutorial and lab slots | 16, 18 |
| 23 | 1 | Mazen | view course offerings for an academic term and select an offering to view all of its details and slots | 1 |
| 24 | 2 | UNASSIGNED | duplicate course offerings from a selected previous Winter, Spring or Summer term into a target academic term | 16, 23 |
| 25 | 1 | Mazen | update a course offering or one of its lecture, tutorial or lab slots | 23 |
| 26 | 1 | Mazen | delete a course offering or one of its lecture, tutorial or lab slots | 23 |
| 27 | 1 | Mazen | publish or unpublish course offerings for a term | 16,26 |
| 28 | 1 | Mazen | create a standard schedule template for normal students by major, semester and study group | 26 |
| 29 | 1 | Mazen | update a standard schedule template for normal students by major, semester and study group | 27 |
| 30 | 1 | Mazen | assign or reassign normal students to a standard schedule group | 27 |
| 31 | 1 | Mariam | view a student's current weekly schedule including course code, course name, lecture, tutorial and lab times and locations | 1 |
| 32 | 1 | Mariam | view my registered courses, the credit hours of each course and my total registered credit hours | 30 |
| 33 | 1 | Mariam | select a registered course and view its assigned lecture, tutorial and lab details | 30 |
| 34 | 1 | Mariam | view eligible destination group numbers and their complete weekly schedules for a whole-schedule swap | 30, 31 |
| 35 | 2 | UNASSIGNED | submit a whole-schedule swap request by selecting one or more desired group numbers before the deadline | 31,34 |
| 36 | 2 | UNASSIGNED | view open whole-schedule swap requests that I am eligible to complete | 30, 31 |
| 37 | 2 | UNASSIGNED | complete an eligible open whole-schedule swap request and move into the requester's current group | 35 |
| 38 | 2 | UNASSIGNED | view my submitted or completed whole-schedule swap requests, their group details and statuses | 34 |
| 39 | 2 | UNASSIGNED | withdraw my own open whole-schedule swap request | 16, 32, 79 |
| 40 | 2 | UNASSIGNED | request a change to one assigned lecture, tutorial or lab slot in my completed schedule before it is processed and include an optional preference note | 30, 32 |
| 41 | 2 | UNASSIGNED | view my slot-change requests, their statuses and the Advisor or Coordinator response | 39 |
| 42 | 2 | UNASSIGNED | withdraw my pending slot-change request | 39 |
| 43 | 2 | UNASSIGNED | view a list of advising-student slot-change requests | 39 |
| 44 | 2 | UNASSIGNED | search advising-student slot-change requests using a student ID, student name or course code | 42 |
| 45 | 2 | UNASSIGNED | filter advising-student slot-change requests by request status, Advisor, course and submission date | 42 |
| 46 | 2 | UNASSIGNED | view and select an advising-student slot-change request from the displayed search or filter results to open its details | 42, 43, 44 |
| 47 | 2 | UNASSIGNED | compare the student's current slot with available alternatives, remaining seats and timetable clashes | 45 |
| 48 | 2 | UNASSIGNED | approve or reject an advising-student slot-change request and provide an optional response note | 46 |
| 49 | 1 | Mariam | download or print my processed schedule | 30 |
| 50 | 1 | Menna | view a list of advising students | 1 |
| 51 | 1 | Menna | search for an advising student using the student ID, full name or GUC email | 49 |
| 52 | 1 | Menna | filter advising students by Advisor, major, advising reason, schedule status and pending-request type | 49 |
| 53 | 1 | Menna | view and select an advising student from the displayed search or filter results to open the student's advising details | 49, 50, 51 |
| 54 | 1 | Habiba | view a student's academic history organized into completed courses with grades, current courses and remaining courses | 1 |
| 55 | 1 | Habiba | select an attended academic year and view the corresponding transcript | 53 |
| 56 | 1 | Habiba | download the displayed transcript as a PDF | 54 |
| 57 | 1 | Habiba | submit or update my scheduling preferences before the advising deadline | 31 |
| 58 | 1 | Habiba | view an advising student's submitted scheduling preferences while creating or updating the draft schedule | 52, 56 |
| 59 | 2 | UNASSIGNED | view an advising student's advising reason, system-calculated credit-hour allowance, schedule status and bachelor-project eligibility | 58,61 |
| 60 | 2 | UNASSIGNED | add the bachelor project to an eligible student's schedule and select whether it will be taken in Winter or Spring | 58 |
| 61 | 1 | Habiba | view an advising student's failed and unattended courses as mandatory-course candidates | 53 |
| 62 | 2 | UNASSIGNED | create an open draft schedule for an advising student | 52, 58 |
| 63 | 2 | UNASSIGNED | select the mandatory courses to include in an advising student's schedule | 60, 61 |
| 64 | 2 | UNASSIGNED | request the removal of a mandatory course and provide the reason | 60 |
| 65 | 2 | UNASSIGNED | view a list of mandatory-course removal requests | 63 |
| 66 | 2 | UNASSIGNED | search mandatory-course removal requests using a student ID, course code or Advisor's name or GUC email | 64 |
| 67 | 2 | UNASSIGNED | filter mandatory-course removal requests by Advisor, request status and submission date | 64 |
| 68 | 2 | UNASSIGNED | view and select a mandatory-course removal request from the displayed search or filter results to open its details | 64, 65, 66 |
| 69 | 2 | UNASSIGNED | approve or reject a mandatory-course removal request and provide a response note | 70 |
| 70 | 2 | UNASSIGNED | view the other courses an advising student is eligible to take in the selected term | 61, 62 |
| 71 | 2 | UNASSIGNED | add an eligible non-mandatory course to an advising student's draft schedule | 69 |
| 72 | 2 | UNASSIGNED | remove a non-mandatory course from an advising student's draft schedule | 61 |
| 73 | 2 | UNASSIGNED | view the selected, allowed, extra and remaining credit hours while building an advising student's schedule | 62, 70 |
| 74 | 2 | UNASSIGNED | save an advising student's incomplete schedule as a draft and continue editing it later | 26,61 |
| 75 | 2 | UNASSIGNED | select a chosen course and view its available lecture, tutorial and lab slots with remaining capacities | 70 |
| 76 | 2 | UNASSIGNED | assign a student's lecture, tutorial and lab slots for a selected course | 75 |
| 77 | 2 | UNASSIGNED | change a student's assigned lecture, tutorial or lab slot | 75 |
| 78 | 2 | UNASSIGNED | remove a student's assigned lecture, tutorial or lab slot | 61 |
| 79 | 2 | UNASSIGNED | view all validation issues in a draft schedule before processing it | 62, 70, 75 |
| 80 | 2 | UNASSIGNED | mark a completed and valid advising schedule as Ready for Student Review | 78 |
| 81 | 2 | UNASSIGNED | process a valid advising schedule | 79 |
| 82 | 2 | UNASSIGNED | reopen a processed advising schedule and provide a reason | 80 |
| 83 | 2 | UNASSIGNED | request extra credit hours for an advising student and specify the courses and requested hours | 72 |
| 84 | 2 | UNASSIGNED | view all extra-hours requests and their details | 82 |
| 85 | 2 | UNASSIGNED | search extra-hours requests using a student ID | 83 |
| 86 | 2 | UNASSIGNED | filter extra-hours requests by requesting Advisor, Coordinator decision, settlement option and settlement status | 83 |
| 87 | 2 | UNASSIGNED | approve or reject an extra-hours request and provide a response note | 83 |
| 88 | 2 | UNASSIGNED | view a Coordinator-approved extra-hours request with its courses, credit hours, price per hour, subtotals and total cost | 86 |
| 89 | 1 | Mariam | view my wallet balance and wallet transaction history | 1 |
| 90 | 2 | UNASSIGNED | choose to pay an approved extra-hours request now or add its amount to my next university installment | 87 |
| 91 | 2 | UNASSIGNED | choose my wallet or a third-party payment gateway and pay the approved extra-hours amount now | 88, 89 |
| 92 | 2 | UNASSIGNED | confirm that the approved extra-hours amount will be added to my next university installment | 89 |
| 93 | 2 | UNASSIGNED | retry a failed or cancelled third-party gateway payment | 90 |
| 94 | 2 | UNASSIGNED | view and download a payment receipt or deferred-payment confirmation | 90, 91 |
| 95 | 2 | UNASSIGNED | view the status and decision history of an extra-hours request | 82 |
| 96 | 2 | UNASSIGNED | withdraw an extra-hours request before Coordinator approval | 90 |
| 97 | 2 | UNASSIGNED | view my extra-hours payment and deferred-charge history including each record's settlement option and status | 90 |
| 98 | 2 | UNASSIGNED | view a list of extra-hours financial records | 90, 91 |
| 99 | 2 | UNASSIGNED | search extra-hours financial records using a student ID, request ID, transaction reference or deferred-charge reference | 97 |
| 100 | 2 | UNASSIGNED | filter extra-hours financial records by date, settlement option and status | 97 |
| 101 | 2 | UNASSIGNED | view and select an extra-hours financial record from the displayed search or filter results to open its details | 100 |
| 102 | 2 | UNASSIGNED | refund a paid extra-hours charge or cancel an unpaid deferred charge for an eligible cancelled request | 100 |
| 103 | 2 | UNASSIGNED | create a graduation plan and assign every remaining course to the next Winter, Spring or Summer term | 53 |
| 104 | 2 | UNASSIGNED | update a graduation plan that I created while it is still a draft | 102 |
| 105 | 2 | UNASSIGNED | delete a graduation plan that I created while it is still a draft | 102 |
| 106 | 2 | UNASSIGNED | save an unfinished graduation plan as a private draft | 102 |
| 107 | 2 | UNASSIGNED | submit a finalized graduation plan | 102 |
| 108 | 2 | UNASSIGNED | request an exit exam for an advising student who has exactly one remaining failed course that cannot be repeated before graduation | 53 |
| 109 | 2 | UNASSIGNED | approve or reject an exit-exam request and provide a response note | 107 |
| 110 | 2 | UNASSIGNED | view submitted graduation plans and their statuses | 106 |
| 111 | 2 | UNASSIGNED | filter submitted graduation plans by status, Advisor and submission date | 109 |
| 112 | 2 | UNASSIGNED | search submitted graduation plans using a student ID or Advisor's name or GUC email | 109 |
| 113 | 2 | UNASSIGNED | accept or reject a submitted graduation plan and provide a response note | 109 |
| 114 | 2 | UNASSIGNED | view my accepted graduation plan | 112 |
| 115 | 2 | UNASSIGNED | view the status and Coordinator response for an exit-exam request submitted for me | 30 |
| 116 | 2 | UNASSIGNED | connect my account to a supported third-party calendar using OAuth and synchronize my processed schedule | 1 |
| 117 | 2 | UNASSIGNED | receive notifications about open or completed group-based schedule swaps, advising schedule review and slot-change decisions, schedule processing or reopening, extra-hours decisions, payments, deferred charges, refunds, graduation-plan decisions and exit-exam decisions | 5 |
| 118 | 2 | UNASSIGNED | receive a warning email after remaining on probation for two consecutive semesters | 53 |
| 119 | 2 | UNASSIGNED | receive notifications when I am assigned an advising student or when an assigned student submits or withdraws a slot-change request | 5 |
| 120 | 2 | UNASSIGNED | receive notifications when a graduation plan is submitted or when an exit-exam, mandatory-course removal, extra-hours or financial-reversal request requires action | 5 |
| 121 | 2 | UNASSIGNED | receive reminders before the advising deadline for assigned schedules that remain open | 6 |
| 122 | 2 | UNASSIGNED | view a pending-work dashboard showing every student's workflow status, blocking step and requests awaiting action, grouped by student type, request type and Advisor | 1 |
| 123 | 2 | UNASSIGNED | view the automatically recorded history of schedule processing and reopening actions | 1 |
| 124 | 2 | UNASSIGNED | filter the schedule activity history by action type and date range | 122 |
| 125 | 2 | UNASSIGNED | search the schedule activity history using a student ID or staff member's name or GUC email | 122 |
| 126 | 2 | UNASSIGNED | export the displayed schedule activity history | 122 |
| 127 | 2 | UNASSIGNED | export filtered extra-hours financial records | 99 |
| 128 | 1 | Belal | import multiple course records into the course catalogue from a CSV file | 18 |


## Confirmed elective contract (10 October 2026)

The user approved this implementation across existing ownership boundaries. Existing ownership remains unchanged; no new owner is assigned here. CSEN and DMET require two elective passes in semester 9 and two in semester 10, pooled as four distinct eligible courses. A+ through D passes count permanently, including archived courses; failed attempts remain in GPA and the transcript, and a failed option can be substituted. Passed electives cannot be registered again. Missing oldest quota slots become overdue after their original second-makeup deadline and contribute to FAILED_COURSES; failed elective identities are not mandatory retakes. Advising roles never automatically revert.

Normal active students in semester 9+ declare one published offering per choice block through /api/elective-declarations/me. Add closes teachingStart +14 days; ungraded drops close termStart +28 days. Declarations and academic records are written atomically under curriculum, term and student locks, with revisions and idempotent identical submissions. Advising students can read existing declarations but cannot register here. Semesters above 10 allow at most two outstanding electives per term.

Core templates exclude electives. ElectiveSchedule uses collection ElectivesSchedules, unique by term/major/semester/group/tutorial, with fixed weekly lecture and tutorial positions per block and parallel offered alternatives. /api/elective-schedules is coordinator-only. Published overlays freeze resources; all-term room, roster, instructor and student clashes are validated. Overlay generation can follow core assignment. Existing choices survive unassignment and constrain reassignment. Only declared alternatives merge into student courses, timetable, PDF and swap previews. Semester 8 new generation, editing and assignment are forbidden; historical reads remain supported. Semester 9+ may have empty core templates.

Administrators edit sem9/10 quotas through PATCH /api/majors/:id/elective-requirements; existing elective schedules protect their requirements. npm run seed:electives is read-only preview; -- --apply transactionally creates ten ELCT901–ELCT910 catalogue samples (both majors, sem9 recommendation, 2+2+0 hours, no prerequisites) and missing 2+2 quotas. Offerings, staff, rooms and published schedules are configured separately. npm run verify:electives is read-only and checks samples, quotas, references and seed idempotence. The user applies population themselves. Preview backfill:advising before any subsequent classification reconciliation. See ../ELECTIVES_HANDOFF.md.

Elective generation correction: generationPolicy.offDays reserves only targetDaysOff days; it does not freeze every empty core day. Legacy tutorial arrays are read through reservedCoreDaysOff, preferring the parent lecture policy and common unused core days. Other unused days can hold electives without moving core meetings. Parallel resource checks run before placement; interchangeable room permutations are not searched. Existing database policies need no migration. No further tests/builds are run at the user's request.

Cohort assignment response correction: student version locks are acquired in one updateMany, standing uses one shared context with each student's records/approvals isolated, and validated assignments use one ordered insertMany under the existing curriculum/term transaction. Existing classification, grade serialization, capacity and publication rules remain. Client cohort requests wait up to 90 seconds; timeouts are distinguished from connection failures and uncertain outcomes refresh assignments without claiming no changes. Diagnosis used read-only database queries; no live assignment requests, tests, lint or builds were run.
