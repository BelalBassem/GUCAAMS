# Advising builder and mandatory-course backend handoff

Confirmed 11 November 2026, requirements #62–80. This contract supersedes the earlier course-only builder proposal. Human ownership remains Mazen (#63–70), Habiba (#75–78 and shared seats), Belal (#62, #71–74, #79–80), and Karam (student slot-change requests). This handoff is for Omar and the student schedule/request consumers; no frontend changes or live database population accompany it.

## Start-to-review flow

Create the existing identity-only draft → read course options/preferences → choose individual meetings → save each edit → validate → mark Ready for Student Review. A new Draft is hidden from the student. Ready gives the student read-only timetable access and enables existing deadline-controlled slot-change requests. Advisor edits continue to save while Ready, keep its status/visibility and return current validation issues. Processing, reopening, extra-hours approvals/settlement and their history are separate work.

Creation still accepts only `{ studentId }` (User._id), derives the current assigned Advisor, semester snapshot and active non-archived term, and enforces `advisingStart <= server receipt time < advisingEnd`, including retries. It returns `201 { schedule }` or `200 { schedule }` unchanged on repeats. Creation does not read preferences/course services or reserve seats. Existing draft edits and sharing require a non-archived term but introduce no further deadline. Reads can resume retained terms.

## Builder API

All endpoints below use existing authentication and allow the currently assigned Advisor or a Coordinator. Route IDs are DraftSchedule._id and CourseOffering._id; courseIds returned in course options identify Course records separately. The term always comes from the draft.

| Method and path | Request / result |
| --- | --- |
| `GET /api/advising-schedules?studentId=…` | Find the active-term draft, returning the full builder response or `{ schedule: null }`. |
| `GET /api/advising-schedules/:draftId` | Resume the builder, including exact-term `preferences` (null when absent). |
| `GET /api/advising-schedules/:draftId/course-options` | `{ mandatory, nonMandatory, elective, electiveRequirement }`. Core candidates are offered/eligible, mandatory oldest first; elective choices fulfil pooled quotas. |
| `GET /api/advising-schedules/:draftId/courses/:offeringId/slots` | `{ offeringId, eligible, slots }`. Each individual meeting has `slotId`, source/template, component, day/slot/time/recurrence, room ID/location, instructor, group/tutorial, capacity, remainingCapacity, selected and clashes. |
| `PUT /api/advising-schedules/:draftId/courses/:offeringId/slots` | `{ slotIds, expectedRevision }`. Replace all selected meetings for this course atomically; an empty list removes the course. |
| `GET /api/advising-schedules/:draftId/validation` | `{ valid, issues, creditHours, revision }`. Issues contain code/severity/message and relevant course, offering or meeting identifiers. |
| `POST /api/advising-schedules/:draftId/ready-for-review` | `{ expectedRevision }`. Revalidate under the transaction; share only a nonempty valid schedule. |
| `GET /api/advising-schedules/:draftId/mandatory-courses` | Compatibility read returning `{ courses }` from the same eligibility engine. |
| `PUT /api/advising-schedules/:draftId/mandatory-courses` | Compatibility removal-only operation: `{ mandatoryOfferingIds, expectedRevision }`. Reject additions with `409 SLOT_SELECTION_REQUIRED`; add courses through meeting selection. |

Mutation responses are `{ schedule, creditHours, validation, unchanged }`. The schedule includes its original identity fields, `status`, `revision`, stored `selectedMeetings`, server-maintained offering lists and populated `courses` with chosen individual slots. `creditHours` contains `selected`, `standard`, `allowed`, `extra`, `remaining`; values are server-derived. `extra` is zero until an authoritative activated-extra-hours source exists. Semesters 1–2 return an unconfigured allowance rather than defaulting to 34.

Use the server's current revision for every edit and sharing action. A stale revision returns `409 SCHEDULE_CHANGED`; reload before retrying. Identical current-revision submissions are no-ops and preserve timestamps/revision. Malformed input is 400, forbidden access 403, missing resources 404, and scheduling/setup conflicts 409. Invalid sharing returns `SCHEDULE_INVALID` plus all issues. Client identity, status, term, instructor, room, credit values and arbitrary fields are not accepted in meeting edits.

`slotId` is a verified source-cell identifier, not a group ID. Treat it as opaque. Lecture, tutorial and lab choices can mix groups; multiple meetings within one component can also mix groups. The required quantity is `floor(componentHours/2)` weekly plus `componentHours%2` alternating meetings. No lecture-topic or numbered-session equivalence is inferred. The first chosen meeting counts the whole course credit once; missing components can be completed later. The last-meeting removal drops that course from the timetable, without waiving a mandatory obligation.

Legacy drafts with no status/revision/meetings read as DRAFT/0/empty meetings. Previously selected course IDs are retained as incomplete selections and count full credit; they hold no seats until meetings are chosen. No migration or fabricated meeting allocation is performed. Stored User.scheduleStatus and normal assignment-directory workflow remain unchanged by the builder.

## Eligibility and mandatory priority

Failed and never-taken required courses from earlier curriculum semesters are outstanding mandatory obligations until passed or approved removed for this draft/term. Non-mandatory core courses come only from the current semester. Match odd/even semester parity, major membership, published offerings for this exact term and prerequisite eligibility. Unavailable courses remain outstanding. An eligible course does not disappear merely because it has no available meetings.

Valid original prior attendance, including F/FF/FX, may satisfy prerequisites. Passing grades in the original attempt also establish attendance. Never-attended, registration-only and ABS attempts do not; FA/FC are ambiguous and do not prove attendance. Missing/invalid academic evidence fails closed. Preserve instructor exemptions. A previously attended failed prerequisite may be repeated alongside its eligible dependent; first-time simultaneous enrollment is insufficient. Preserve concurrent-course requirements.

Draft editing is unordered. At sharing, subtract selected mandatory hours from the usable allowance before counting optional hours. Any omitted offered/eligible mandatory course that fits blocks sharing until selected or approved removed. An omission exceeding that remaining mandatory space is a warning, with the obligation retained. A fitting mandatory course that has no clash-free seats still needs approved removal. Optional selections cannot create an excuse to omit it. Apply the equivalent coverage check to overdue pooled elective quotas.

Base limits are 34 (semesters3–4),30 (5–6),28 (7),24 (8 onward, including13). Unrounded GPA >=3.70 uses the 75% ceiling, producing26/23/21/18. Extra approval alone cannot increase usable hours; pending requests do not independently prevent sharing within the allowance. Electives preserve distinct permanent passes, archived passes, substitution and per-term/block limits. They use the existing published exact-term elective pool; catalogue semester-9 recommendations are not turned into forced individual retakes in later terms.

## Mandatory-removal requests

| Requirement | Endpoint | Behavior |
| --- | --- | --- |
| #64 | `POST /api/advising-schedules/:draftId/mandatory-removal-requests` | Assigned Advisor sends `{ courseId, reason }`; required reason max1,000 characters. Returns `201 { request }`. A course can be unselected or unavailable in the term. |
| #65–67 | `GET /api/mandatory-removal-requests` | Coordinator queue, search/filter/pagination, newest first. |
| #68 | `GET /api/mandatory-removal-requests/:id` | Coordinator receives explanation, decision and available academicEvidence. |
| #69 | `POST /api/mandatory-removal-requests/:id/approve` or `/reject` | Coordinator sends required `{ note }`, max1,000 characters; returns `{ request }`. |

Requests retain draft, student, term, course, Advisor, status and timestamps. One pending request per student/term/course is enforced by the existing unique index; a duplicate returns `409 PENDING_REMOVAL_EXISTS`. Search matches student ID, course code or Advisor name/email literally. Filters: `studentId` and `advisorId` (User IDs), `status`, inclusive Cairo `fromDate`/`toDate` (YYYY-MM-DD), `page` and `limit` (defaults1/25, max100).

Approval records the decision and removes every selected reference to that course from the matching unprocessed draft in one transaction. Credit and seats are released together; the course leaves its mandatory pool. Rejection preserves it. A repeated decision returns `409 NOT_PENDING`. Evidence contains completed course hours, failed-course count and available assessments. First-makeup entitlement and the one/two-failure second-makeup count rule support human review; evidence does not automatically approve an exception. Restricted CS/Math/Physics pair identities are not supplied and remain Coordinator judgment. Course-removal approval does not invent a pooled elective quota waiver.

## Shared seats and student integration

Saved meeting references reserve seats immediately, including unfinished drafts. Occupancy combines retained normal assignments, their declared elective alternatives and all draft selections, deduplicated by student/meeting. Keep physical capacities20/10/10 and normal limits16/8/8. All seat-consuming writers share curriculum/term transactions; failed replacements, cohort assignments, swaps or declarations roll back. No independent counters or automatic seat expiry are introduced. Referenced templates cannot be edited or deleted. Offering timetable capacity reads also include advising seats.

Student `GET /api/schedule/view/:studentId` and `/api/schedule/my-courses` read the Ready draft; initial Drafts return404 and cannot be edited by students. For advising reads, optional `academicTermId` selects a historical Ready term; otherwise use the active term. Advisor/Coordinator builder reads remain available for incomplete drafts. Download/processing behavior is unchanged.

Karam's existing `/api/slot-change-requests` endpoints keep their request payload `{ courseId, componentType, note? }` and advising-end deadline. New request snapshots use `currentSlots` (the selected individual meetings for that component), and options return `components[].slots`. `currentGroup` remains for legacy history; no fake group is manufactured for mixed meetings. The response schema also permits `replacementSlots` for future decisions. Staff decision implementation (#43–48), processing, payments and confirmation are not added by this handoff. Frontend services proposing `courseIds`, `groupId` or `/ready` must be aligned with the API above when their owners integrate; no existing frontend integration is claimed.

## Verification

Run the database-disabled tests, including `test/advisingBuilder.test.js`, draft creation, #61, #40–42, generated templates/assignment, electives, swap completion and schedule-view regressions. Coverage includes final-seat competition, rollback, old draft compatibility, mixed meeting snapshots, mandatory priority, elective substitutions and review visibility. Tests use mocks and do not prove live MongoDB deployment; no live population, migration, seed, notification or payment run is performed.
