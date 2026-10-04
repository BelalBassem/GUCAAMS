# #27 handoff: offering publication and schedule references

Owner: Mazen. Consumers: Mazen's #28–#30 templates/assignments and Mariam's schedule backend.

`PATCH /api/offerings/:id/publication` accepts `{ "status": "PUBLISHED" }` or `{ "status": "UNPUBLISHED" }` and requires Administrator login. Returns `{ offering, warnings, teachingIssues }`, matching the existing backend detail shape. Database `publicationStatus` remains `published`/`draft`. Azar's proposed frontend service uses the same request, but needs to map the existing backend response to its UI shape.

Publishing requires a valid active term/course, existing eligible majors, complete weekly component hours, valid groups/meetings and no room/instructor double bookings with published offerings in the same term. Catalogue offering seasons do not restrict publication. All listed instructors apply to all meetings; matching uses email when both records have it, otherwise normalized full names. Adjacent meetings are allowed. An identical requested status is a successful no-op.

## Direct source-of-truth model contract

No reference registry is used. #28 supplies the real StandardScheduleTemplate model; #30 now supplies the real normal-student Schedule model and registers both at server startup. Their reference contract is:

| Field | Schedule | Standard schedule template |
| --- | --- | --- |
| `term` | Required ObjectId reference to AcademicTerm | Same |
| `offeringIds` | Complete, unique ObjectId array of every offering referenced by this schedule's courses/groups | Same for template |
| `status` | `active`, `processed`, `archived` for normal-student schedules; advising drafts require a future agreed schema extension | Enum including `draft`, `published`, `archived` |

These are schedule/template lifecycle statuses, not the student's account/workflow status. Active/processed schedules and all draft/published templates block unpublishing. Archived records do not. Draft student schedules do not block it and must be revalidated before activation/processing. Maintain `offeringIds` in the same document and transaction as the actual course/group references, never through asynchronous backfilling. Keep each record's term immutable; moving across terms requires a separately designed operation that coordinates both terms.

#29 extends the Schedule contract with `template: ObjectId ref StandardScheduleTemplate`: required for normal-student assignments created from templates, null/absent for unrelated advising schedules. Active/processed schedules with this reference also block template unpublication. #30 uses `withPublishedTemplateReferences` for these writes; see `STANDARD_SCHEDULE_TEMPLATE_HANDOFF.md`. Until the actual Schedule model and template field are registered, template unpublication remains unavailable.

After implementing both consumer models and coordinated writes, import those real models at server startup and call:

```js
registerOfferingReferenceModels({ scheduleModel: Schedule, templateModel: StandardScheduleTemplate });
```

Import that function from `config/offeringReferences.js`. Actual model names may differ. The schema is checked on registration. Before registering, migrate any existing records so all have the correct term, complete offering IDs and lifecycle status; a schema declaration alone does not repair old records. Until registration is connected, attempted unpublication returns 503, rather than assuming missing models mean no references. Assigned students independently block unpublishing with 409.

## Concurrency contract for consumer controllers

Every create, update, archive, assignment or processing operation that changes references, activates a schedule, or changes assigned counts must share #27's term transaction. Use `withPublishedOfferingReferences(termId, offeringIds, work)` from `config/offeringReferences.js` when referencing offerings:

```js
await withPublishedOfferingReferences(termId, offeringIds, async (session) => {
  // Load existing records with .session(session), then derive and save the complete
  // group/course references and offeringIds together, including capacity changes.
  await schedule.save({ session });
});
```

All database reads/writes inside the callback must use the provided session and run sequentially. Do not open another transaction. Do not send emails, emit events or send the HTTP response inside the callback: MongoDB may retry it. Emit those only after it commits. For a removal/archive operation, `withOfferingTermTransaction(termId, work)` from `config/offeringTransactions.js` provides the same lock without requiring removed offerings to remain published. Do not write referenced offerings or assigned counts outside these helpers.

By Mazen's confirmed #30 decision, Mazen supplies `models/scheduleModel.js` and startup wiring; Mariam consumes it for her reads and schedule features. See `STANDARD_SCHEDULE_ASSIGNMENT_HANDOFF.md`. The backend now queries real Schedule/Template records for publication protection. Enabling these checks is not proof that every future consumer integration is complete; verify their actual write paths. Publication/reference races are safe only when every consumer follows this transaction contract.

## Verification and limitations

Earlier publication tests use contract fixtures. #30 additionally tests actual normal-student Schedule writes, capacity changes, real template/offering protection and assignment/unpublication races. The shared project database is not modified by these tests. Mariam's read/download features and future advising writers remain separate integrations.
