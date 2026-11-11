# Mandatory course backend handoff

Mazen's backend work covers requirements #63–69 on `feature/advising-schedule-creation`. The flow starts with a draft created by Belal's #62. The advisor selects mandatory courses, can ask for a course to be removed, and receives the coordinator's decision. Belal owns #70–71 for non-mandatory courses.

## Draft contract for #70–71

- Both lists live on the same `DraftSchedule` document. They store `CourseOffering` IDs for the draft's `academicTerm`.
- #63 saves `mandatoryOfferingIds`. An absent field means the advisor has yet to save their mandatory selections. An explicit `[]` means the advisor saved zero mandatory courses and #71 can proceed.
- #71 writes `nonMandatoryOfferingIds`. Before adding an offering, check that the mandatory list is present, then validate duplicates, prerequisite pairs, and the combined hours across both lists and the proposed offering. Read each offering's hours from its linked `Course`. Use the same curriculum and term transaction locks as #63 and #69 when changing selections.
- The standard limits are 34 hours in semesters 3–4, 30 in 5–6, 28 in semester 7, and 24 in semester 8 onward. Probation gets 75% of the standard limit, rounded up. The advising flow assumes semester 3 or later. Extra hours require integration with approvals and settlement before they can increase the usable limit.
- Valid prior attendance can satisfy a prerequisite after a regular academic failure. Registration alone and `ABS` do not establish valid attendance. `FA` and `FC` remain ambiguous. #63 neither treats them as `ABS` nor uses them as proof of attendance. A prerequisite and its dependent cannot be selected together across either list, even if the dependent is eligible on its own.

## API contract

| Requirement | Endpoint | Behavior |
| --- | --- | --- |
| #63 list | `GET /api/advising-schedules/:draftId/mandatory-courses` | The assigned advisor or a coordinator gets `{ courses }`, sorted by original recommended semester. Each row contains `courseId`, `offeringId`, `code`, `name`, `creditHours`, and `recommendedSemester`. |
| #63 save | `PUT /api/advising-schedules/:draftId/mandatory-courses` | Accepts `{ mandatoryOfferingIds }` and replaces that list. Rechecks eligibility, duplicates, prerequisite pairs, and combined hours. Returns `{ schedule, selectedCreditHours, allowedCreditHours, remainingCreditHours }`. |
| #64 submit | `POST /api/advising-schedules/:draftId/mandatory-removal-requests` | The assigned advisor sends `{ courseId, reason }`. The reason is required and limited to 1,000 characters. Returns `201 { request }`. |
| #65–67 queue | `GET /api/mandatory-removal-requests` | A coordinator gets `{ requests, page, limit, total }`, newest first. |
| #68 details | `GET /api/mandatory-removal-requests/:id` | A coordinator gets `{ request }` with the submitted reason in `explanation` and any recorded `decision`. |
| #69 decision | `POST /api/mandatory-removal-requests/:id/approve` or `POST /api/mandatory-removal-requests/:id/reject` | A coordinator sends `{ note }`. The note is required and limited to 1,000 characters. Returns `{ request }` with the decision note, coordinator, and decision time. |

The #63 backlog follows #61's overdue curriculum scope and includes never-taken or `ABS` courses. The selectable list requires an eligible, published offering for the draft's exact term. An advisor may choose a subset. A skipped or unavailable course stays outstanding. An approved removal is excluded for that draft and term.

For #64, the course can be unselected or have no offering for that term. The request records the draft, student, term, course, requesting advisor, reason, status, and timestamps. It starts as `PENDING`. The database permits one pending request per student, term, and course. A duplicate returns `409 PENDING_REMOVAL_EXISTS`.

The queue supports combined filters. `search` matches part of the student ID, course code, or requesting advisor's name or email. `studentId` and `advisorId` are User IDs. `status` accepts `PENDING`, `APPROVED`, or `REJECTED`. `fromDate` and `toDate` use inclusive Cairo dates in `YYYY-MM-DD` format. `page` and `limit` default to 1 and 25, with a limit of 100 per page.

Approval applies to the draft, student, term, and course on the request. In one transaction, it records the decision and removes the matching offering from the unprocessed draft's current mandatory list if selected. The next load calculation reflects the freed hours. #63 excludes the approved course from listing and saving for that draft, and #64 rejects another request for it. Rejection records the decision and leaves the course mandatory. A second decision returns `409 NOT_PENDING`.

## Integration points

- Belal's #71 should use the saved draft lists to calculate the remaining allowance. The processed-schedule guard in #69 needs to use the authoritative workflow state when #81 is integrated.
- The frontend #64 service currently describes a different proposed submission shape. It needs to call the draft-scoped endpoint with `courseId` and `reason` when it switches to the backend.
- The TA notes leave open whether skipping an offered mandatory course because it exceeds the remaining allowance requires coordinator approval. Confirm that policy before enforcing it in schedule validation.
