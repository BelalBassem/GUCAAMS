# Student standing and advising history

Backend contract confirmed by the user on 9 October 2026. Grade/classification ownership is unspecified. Consumers remain Karam (#4/#6–9), Menna (#50–53), Habiba (#54–56/#61), Mazen (#30) and Belal (catalogue/calendar). No frontend changes.

## Classification

- PROBATION: unrounded course-hour-weighted GPA >3.7. Lecture+tutorial+lab hours are the weight. Completed German-scale grades count; F/FF/FA/FX/FC/ABS each equal 5. Missing/ungraded records do not contribute.
- SPRING_INTAKE: numeric ID prefix modulo 3 equals 2. Anchor: 70 = Winter 2026. Summer starts its regular curriculum sequence in the following Winter and has no intake-only trigger.
- FAILED_COURSES: three distinct unpassed courses after each original second-makeup deadline. Missing registrations, early drops, attendance failures and missed semesters contribute through their courses, without independent reasons or fabricated grades. Registered electives participate; unchosen elective options do not.
- PREREQUISITE_BLOCKED: one overdue unpassed prerequisite can independently cause advising if it blocks a required current-semester course without approval. Before that deadline, registration still requires a pass or approved exception.
- ADVANCED_COURSES: an enrollment precedes its recommended curriculum semester.

Earliest enrollment anchors age; absent records use the expected curriculum term. Later attempts never reset it. A passing result resolves backlog. Reasons coexist and are recalculated. TRANSFER/UNDECLARED_MAJOR remain manual. Resolved reasons disappear from current reasons, classification history remains, and advising never automatically returns to normal. Advisor links, requests, academicStanding and existing schedules are retained.

## Data and calendar

AcademicRecord retains student/course/enrollment-term uniqueness. `assessmentHistory` contains attemptNumber 0/1/2, assessment term, effective course grade and recordedAt. Top-level grade is the latest result. Makeups replace that grade once in GPA; full repeat enrollments retain the existing all-enrollment weighting. `courseworkGrade` and `gradeCorrections` hold component results and correction audit history.

Term POST/PATCH supports `makeupAttemptNumber` and `makeupForTerms` together. Origins must be earlier regular terms with one calendar per origin/attempt. Winter 2026 links to Summer Makeup 2027. Overdue means evaluation time is strictly after termEnd, not 365 days later. Missing configuration is reported rather than guessed.

Catalogue APIs support optional `corequisites`. Prerequisites require prior completion, corequisites concurrent registration, dual relationships prior completion or concurrent registration. PrerequisiteApproval stores student/course/prerequisite/term, basis, approver/time and revocation history; active rows have a partial unique index. Coursework exceptions require A+ through D and an assigned-advisor approval; instructor exemptions require the target offering Lecturer.

Users persist gpa, advisingReasons, advisingEvidence, standingConfigurationIssues and classificationHistory. Existing profile, student/advising directory/detail and academic-history responses expose current reasons/evidence. Read permissions remain unchanged.

## APIs

| Endpoint | Body / behavior | Permission |
| --- | --- | --- |
| POST /api/academic-records | `{ studentId, courseId, termId, grade, courseworkGrade? }`, or `{ studentId, courseId, termId, status: "in-progress", courseworkGrade? }` | Administrator |
| PATCH /api/academic-records/:recordId/grade | `{ grade, courseworkGrade? }`; completes and audits corrections | Administrator |
| POST /api/academic-records/:recordId/makeups | `{ attemptNumber, termId, grade }` | Administrator |
| POST /api/academic-records/enrollments | `{ studentId, termId, courseIds }`; atomic concurrent registrations | Administrator |
| DELETE /api/academic-records/:recordId | Drop an ungraded in-progress registration before the four-week deadline | Administrator |
| POST /api/prerequisite-approvals | `{ studentId, courseId, prerequisiteId, termId, basis }`; PASSING_COURSEWORK or INSTRUCTOR_EXEMPTION | Assigned advisor / offering Lecturer respectively |
| DELETE /api/prerequisite-approvals/:approvalId | Revoke while retaining history | Original approver or administrator |
| PATCH /api/users/students/:id/cohort | `{ studentId?, majorId?, currentSemester? }` | Administrator |

New enrollment requires matching major, dependencies and the two-week teaching add deadline. Historical completed imports remain supported. Makeup results must belong to an existing enrollment and its linked term, cannot be future/repeated/out-of-order, and are allowed only for F/FF/FA/FX. FC/ABS and passing results cannot enter makeup. Skipping first consumes it; direct second results require the first window to have closed.

Responses include record(s)/approval and student `{ id, gpa, role, advisingReasons, advisingEvidence, standingConfigurationIssues }`. Validation/not-found/access/conflict errors use 400/404/403/409 respectively.

All writers acquire curriculum then student write locks and recalculate in the same Mongo transaction. Assignment shares those locks, rejects incomplete standing configuration and skips newly classified advising students. Existing assignments are retained. Direct database edits and catalogue/calendar changes require backfill.

## Seeding and rollout

From `server`, preview then review before applying:

```sh
npm run seed:advising-records
npm run seed:advising-records -- --apply
npm run backfill:advising
npm run backfill:advising -- --apply
```

`backfill:gpa` is a compatibility alias for full standing recalculation. The seeder covers all advising students and adds eight Spring fixtures: CSEN/DMET for prefixes 59/62/65/68. New-account password is `Test@1234`; existing passwords are preserved. Normal histories, advisor links, requests, schedules and active Winter 2026 are untouched. Conflicting records/approvals abort. Matching reruns make no data updates.

Historical terms extend to the oldest advising cohort. Winters shift existing Winter 2026 windows; Springs use February 1–June 30. Demonstration first windows: February 1–15 for Winter (Spring Makeup), July 1–15 for Spring (Summer Round 1). Final windows: August 1–31 (Summer Makeup), ending at 23:59:59.999 UTC. These are seed defaults, not official examination dates. Existing windows remain; missing exam links are filled. Future calendars are allowed; completed future assessments are not.

Preview lists emails, IDs, scenarios, GPA and reasons. It covers failures/missing courses, probation, advanced registration, successful/failed makeup and prerequisite blocking. An approved-coursework example is added when an existing eligible assigned advisor is available; no advisor assignment or instructor permission is invented. Unsatisfiable catalogue dependencies abort with student/course details.

After calendar setup and initial backfill, set `STANDING_RECALC_ENABLED=true` to enable the daily UTC-midnight backend check. It is disabled by default. Configuration failures never commit a partial batch; inspect them with the preview command.

Handoff: “Student standing derives reasons/evidence from academic history. Consume the fields above and use the shared transaction/recalculation service for future writers. Frontend behavior is unchanged.”
