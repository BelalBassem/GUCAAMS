# SOLID-State

## Student GPA and grade entry

Student users store an unrounded numeric `gpa`, or `null` when no completed record has a recognized grade. GPA is the weighted average of **all completed graded attempts**, including failed attempts. Each attempt's weight is its course's lecture + tutorial + lab hours. In-progress, unattended, ungraded and unknown-grade records are excluded. Archived courses still count; missing course references or invalid hours must be repaired before recalculation.

The German scale is A+ = 0.7, A = 1.0, A− = 1.3, B+ = 1.7, B = 2.0, B− = 2.3, C+ = 2.7, C = 3.0, C− = 3.3, D+ = 3.7, D = 4.0, F = 5.0. API requests use ASCII `-` for minus grades. Lower numbers indicate better results.

Authenticated, active administrators can enter grades for either student role:

| Endpoint | Request body | Behavior |
| --- | --- | --- |
| `POST /api/academic-records` | `{ "studentId": "User._id", "courseId": "Course._id", "termId": "AcademicTerm._id", "grade": "A+" }` | Creates a completed record; returns 201. A duplicate student/course/term returns 409. |
| `PATCH /api/academic-records/:recordId/grade` | `{ "grade": "B+" }` | Assigns or corrects the grade and sets status to completed; returns 200. |

Grades are trimmed and uppercased. The student, course and term must exist; inactive/archived historical terms and courses can still receive grades. Responses contain `{ record: { id, studentId, courseId, termId, status, grade }, student: { id, gpa, role, advisingReasons } }`.

The record, GPA and any role conversion commit in one MongoDB transaction, with concurrent grade writes serialized per student. When a **normal** student's cumulative GPA is strictly greater than 3.7, the role changes to `advising_student` and `advisingReasons` becomes `["PROBATION"]`. Exactly 3.7 does not convert. Later grade corrections recalculate GPA without automatically returning the student to normal. Existing advising students keep their current advising reasons.

Stored GPA is returned by `/api/users/me`, student list/detail APIs, advising-student list/detail APIs, and the existing academic-history summary. Existing academic-history permissions remain in effect. No frontend changes are included.

### Populate or repair stored GPAs

Run from the `server` directory, using its `.env` `MONGO_URL`:

```sh
npm run backfill:gpa
npm run backfill:gpa -- --apply
```

The first command previews. `--apply` recalculates existing student GPAs and applies probation conversions atomically. No course records are created or modified by this command; reruns with unchanged history write nothing. MongoDB must support transactions, such as a replica set or Atlas.

The existing `npm run seed:records -- --apply` also stores normal students' GPA in the same transaction as the seeded records. It retains the A+ through D seed range and 3.7 term/cumulative ceilings.

Future academic-record writers must use the shared student lock and GPA recalculation service. Direct database edits and changes to catalogue course hours require running the GPA backfill afterward.

### Verification

```sh
cd server
node --import ./test/noDatabase.js --test test/studentGpa.test.js test/studentWorkflow.test.js test/req54.test.js
```

These tests use mocks and explicitly prohibit database connections.

## Advising academic records and standing

The backend now derives advising reasons from GPA, Spring intake, overdue courses, blocked prerequisites and advanced registration. Missing registrations/semesters contribute to FAILED_COURSES after their original second-makeup cycle; they do not create separate reasons or GPA grades.

From `server`, run `npm run seed:advising-records` to preview the advising histories and eight Spring accounts. Add `-- --apply` after reviewing the preview. Run `npm run backfill:advising` (also preview by default) to recalculate existing students; `backfill:gpa` uses the same service. Existing conflicting records are never overwritten.

After calendar setup and initial backfill, enable `STANDING_RECALC_ENABLED=true` for the daily UTC check. See [the student standing handoff](server/STUDENT_STANDING_HANDOFF.md) for APIs, permissions, grade definitions, demonstration calendar dates and rollout. No frontend changes.
