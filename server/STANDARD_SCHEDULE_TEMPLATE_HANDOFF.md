# #28: normal-student standard schedule templates

Owner: Mazen. Permission: Coordinator only. No students are assigned by template creation.

## APIs

`GET /api/schedule-templates/options` returns active terms, majors and an empty offerings array for dropdown setup. Supply all three query parameters `termId`, `majorId`, `semester` to receive only published offerings eligible for that exact major/semester in that term, including course component hours, instructors, group IDs, meetings and remaining capacities. This avoids granting Coordinators access to the Administrator-only catalogue/offering endpoints.

`POST /api/schedule-templates` accepts:

```json
{
  "termId": "<term ObjectId>",
  "majorId": "<Major ObjectId>",
  "semester": 1,
  "studyGroupNumber": 1,
  "courses": [
    { "offeringId": "<published offering ObjectId>", "groupIds": ["<group ObjectId>"] }
  ]
}
```

`courses` may be omitted/empty; each selected offering may have no groups yet. All saves create `draft` templates. Incomplete drafts return 201 with `validationIssues` and `readyForPublication: false`. Selected offerings must be published, same-term, eligible and backed by an active catalogue course; selected groups must belong to their offering. At most one group of each required component type may be selected per course. Selected meetings cannot overlap, even in different rooms. Adjacent meetings are allowed. Missing component selections are reported, not rejected. Publication, editing and reads are implemented by #29 below; student assignment follows in #30.

Response: `{ template, validationIssues, readyForPublication }`. `template` includes term/major details, season/year, course details and selected groups with existing group/meeting IDs. Readiness means all components for the Coordinator's selected courses are present; it does not automatically choose the curriculum or verify an unstated mandatory course list. Save no student assignments and do not reserve capacity on creation. Publication in #29 must revalidate the current catalogue/offerings and timetable, not trust this creation-time readiness flag.

Duplicate term/major/semester/study-group-number combinations return 409, including concurrent requests. The identity is unique across statuses; future archiving does not free the key. Use #29 to update/version the same group. Invalid input/group selection/eligibility returns 400, timetable/unpublished-reference conflicts return 409, and missing selected metadata returns 404 when checked. No token returns 401; any role other than Coordinator returns 403. Clients cannot set status, createdBy, offeringIds, capacities or assigned counts through this endpoint.

## Stored contract and downstream handoff

`StandardScheduleTemplate` contains `term`, `major`, `semester`, `studyGroupNumber`, `status`, `courses: [{ offeringId, groupIds }]`, derived `offeringIds`, and `createdBy`. Preserve IDs rather than storing editable offering copies. `offeringIds` is derived during document validation and is written atomically with selections using `withPublishedOfferingReferences`; no separate registry is used. Future updates must also use that transaction helper and document validation. A template draft protects all selected offerings, even when it has not selected every component group yet.

#27 queries this real template model. #30 now supplies the real normal-student Schedule and registers both models at server startup. Direct Schedule references protect template/offering unpublication. See `STANDARD_SCHEDULE_ASSIGNMENT_HANDOFF.md` for Mariam's consumption contract; her read/download endpoints remain separate work.

Azar needs a Coordinator form with term/major/semester/study-group selection, published-offering and component-group selectors, and display of incomplete-draft issues. The existing demo Administrator account cannot create templates; use a Coordinator account. `User.major` is an optional ObjectId reference to `Major`; normal-student assignment validates and compares that reference directly. Course offering season is derived from the academic term; the Course catalogue has no `offeringSeasons` field.

## #29: read, edit and publish templates

All endpoints require a Coordinator token:

- `GET /api/schedule-templates?termId=...`: lists drafts/published templates, optionally filtered by `majorId`, `semester`, `studyGroupNumber`, or `status`. Archived templates require the explicit `status=archived` filter. List responses contain IDs and selections; open details for current course/group information and readiness.
- `GET /api/schedule-templates/:id`: returns `{ template, validationIssues, readyForPublication }`. Missing/stale references are reported without hiding the template.
- `PATCH /api/schedule-templates/:id`: accepts only `{ courses: [{ offeringId, groupIds }] }`, replacing selections together. Empty arrays/incomplete drafts are allowed. Identity, status, creator and derived offeringIds cannot be changed here. Existing template/group/meeting IDs stay stable.
- `PATCH /api/schedule-templates/:id/publication`: accepts `{ status: "PUBLISHED" }` or `{ status: "UNPUBLISHED" }`. Publishing rechecks the current term, major, offerings, eligibility, component hours and timetable. Empty/incomplete templates return 409. Requesting the existing status is a successful no-op; damaged references are still reported in its response.

Only drafts may be edited. Published templates must first be unpublished, and archived templates cannot change. Active/processed Schedule records with `template: <this template ID>` block unpublishing and any attempted draft edit. Until a real Schedule model with this field is registered, unpublishing returns 503. Draft edits can proceed before integration because #30 must never assign students to drafts. Legacy assignments violating that invariant must be repaired before connecting their models.

Schedule's `template` field is an ObjectId reference to `StandardScheduleTemplate`, required for normal-student schedules created from a template and null/absent for unrelated advising schedules. #30 must use `withPublishedTemplateReferences(templateId, async (session, template) => { ... })` from `config/offeringReferences.js`, verify student eligibility/capacity and write the Schedule (including `template`/`offeringIds`) plus assigned counts using the supplied session. This locks the term and rechecks the template/offerings are published before committing, preventing assignment/unpublication races. Template term and identity stay immutable; no template versioning is implemented.
