# #30: normal-student group assignment

Owner: Mazen. Consumers: Azar's Coordinator form and Mariam's schedule reads (#31–34, #49).

## Endpoint

`POST /api/schedule-assignments` requires an active Coordinator token. The same endpoint assigns or reassigns one student:

```json
{ "studentId": "<User document ObjectId>", "templateId": "<StandardScheduleTemplate ObjectId>" }
```

`studentId` here is the User document `_id`, not the printed university student number. Unknown fields are rejected. Select a published template through `/api/schedule-templates?termId=...&status=published`. The current user routes expose only `/api/users/me`; Karam's staff student-directory endpoint is not yet available locally. For Postman, copy a matching User `_id` from Atlas. Azar's student selector needs Karam's directory API returning User IDs; this feature does not implement a competing student directory. The backend independently checks eligibility; frontend filtering is not authorization.

First assignment returns 201; reassignment or an identical repeated assignment returns 200. Response: `{ schedule, unchanged }`. `schedule` contains `_id`, `student`, `term`, `template`, `major`, `semester`, `studyGroupNumber`, `status: "processed"`, `courses: [{ offeringId, groupIds }]`, derived `offeringIds`, `assignedBy`, timestamps. Reassignment retains the schedule ID and changes its selections in place. No history/versioning feature is added.

The student must be active and `normal_student`; their current semester and resolved major must match the template. The term must exist and be non-archived. The template must be published and currently complete, with valid published offerings, eligibility, component teaching hours and no timetable clashes. Capacity is checked for every newly selected group. User.major stays a string: `CS` and `CSEN` resolve to `Computer Science and Engineering`; `DMET` resolves to `Digital Media Engineering and Technology`. Full names also work after whitespace/case normalization. Unrecognized or ambiguous names are rejected; duplicate full names across faculties must be corrected rather than guessed.

Confirmed rule (Mazen, 2026-10-04): Coordinator assignment/reassignment has no registration or student-swap deadline. This is a team decision because #30 does not specify one. It does not waive deadlines for student swap requests or advising actions.

## Capacity and references

One Schedule document exists per student/term. A processed schedule holds one place in each selected component group. Reassignment releases removed group places and reserves added group places; shared selections retain their counts. All changes and the Schedule save commit in one transaction under `withPublishedTemplateReferences`. Failed capacity/validation checks roll back every change. Identical requests do not reserve a second place. The per-term lock serializes cooperating writers, including simultaneous requests for the last seat and assignment versus template/offering unpublication.

`server.js` registers the actual Schedule and StandardScheduleTemplate models at startup. The direct reference checks now block unpublishing a template or offering used by active/processed Schedule records. No separate reference registry exists. Calling the reference helpers in a separate test/application requires the same startup registration.

## Handoff to Mariam

Use `models/scheduleModel.js` as the normal-student processed Schedule source; do not create a competing collection or copy the template as the student's current assignment. Query `{ student: loggedInUserId, term: selectedTermId, status: 'processed' }`. Resolve `courses[].offeringId` to CourseOffering, then `offering.course` to Course. Resolve `groupIds` against that offering's embedded groups for weekly meetings, room and instructor details. Use stored selections rather than current template selections to display the student's actual schedule. `studyGroupNumber` identifies the assigned standard group. This feature adds the writer, not Mariam's read/download/swap APIs.

The schema currently represents standard normal-student assignments and requires `template`. Advising schedule support is deferred; agree and extend this shared schema before implementing that separate workflow. Course credit-hours are still unavailable in the catalogue; #30 does not fabricate them for #32 totals.

Future capacity/reference writers must use the shared term transaction, supplied session and sequential database operations. Use `withPublishedTemplateReferences` for standard assignments and `withOfferingTermTransaction` for releasing/archive operations. Keep counts and selections consistent. Never send emails or emit side effects inside retryable transaction callbacks. User.scheduleStatus is unchanged; derive normal-student schedule state from the real Schedule record. Existing legacy records/counts must be reconciled before they are used. Belal/Karam writes do not share the term lock, so the guarantee concerns cooperating schedule/publication writers, not every possible catalogue or account edit.

## Manual Postman check

1. Restart the backend, log in as Coordinator and copy only the token value.
2. Create/publish a complete template using #28/#29. Copy its `_id` and an active matching normal student's User `_id`.
3. Make a POST request to `http://localhost:4000/api/schedule-assignments`. Authorization: Bearer Token. Body: raw → JSON, using the two IDs shown above.
4. Send: expect 201 and `status: "processed"`. In Atlas the `schedules` collection contains the assignment; each selected offering group count increases by one.
5. Send the identical request: expect 200 and `unchanged: true`; counts stay the same.
6. Change templateId to another complete published group for the same term/major/semester: expect 200, the same schedule ID and updated selections/counts. A full destination returns 409 and preserves the old assignment.

Automated checks use isolated temporary databases, never the shared project data. The new integration test covers real Schedule writes, last-seat concurrency, repeat requests, reassignment/shared groups, rollback, role/eligibility/major validation, archived terms, expired date windows, and assigned template/offering protection.
