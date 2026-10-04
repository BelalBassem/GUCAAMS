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

`courses` may be omitted/empty; each selected offering may have no groups yet. All saves create `draft` templates. Incomplete drafts return 201 with `validationIssues` and `readyForPublication: false`. Selected offerings must be published, same-term, eligible and backed by an active catalogue course; selected groups must belong to their offering. At most one group of each required component type may be selected per course. Selected meetings cannot overlap, even in different rooms. Adjacent meetings are allowed. Missing component selections are reported, not rejected. Publication, editing, reads and student assignments are outside #28; publication/editing follow in #29, assignment in #30.

Response: `{ template, validationIssues, readyForPublication }`. `template` includes term/major details, season/year, course details and selected groups with existing group/meeting IDs. Readiness means all components for the Coordinator's selected courses are present; it does not automatically choose the curriculum or verify an unstated mandatory course list. Save no student assignments and do not reserve capacity on creation. Publication in #29 must revalidate the current catalogue/offerings and timetable, not trust this creation-time readiness flag.

Duplicate term/major/semester/study-group-number combinations return 409, including concurrent requests. The identity is unique across statuses; future archiving does not free the key. Use #29 to update/version the same group. Invalid input/group selection/eligibility returns 400, timetable/unpublished-reference conflicts return 409, and missing selected metadata returns 404 when checked. No token returns 401; any role other than Coordinator returns 403. Clients cannot set status, createdBy, offeringIds, capacities or assigned counts through this endpoint.

## Stored contract and downstream handoff

`StandardScheduleTemplate` contains `term`, `major`, `semester`, `studyGroupNumber`, `status`, `courses: [{ offeringId, groupIds }]`, derived `offeringIds`, and `createdBy`. Preserve IDs rather than storing editable offering copies. `offeringIds` is derived during document validation and is written atomically with selections using `withPublishedOfferingReferences`; no separate registry is used. Future updates must also use that transaction helper and document validation. A template draft protects all selected offerings, even when it has not selected every component group yet.

#27 now queries this real template model. Mariam must still supply and register the actual Schedule model using `OFFERING_PUBLICATION_HANDOFF.md`. Until then, references to templates block unpublication with 409 and otherwise unpublication remains unavailable with 503. Fixture Schedule tests are not actual Mariam integration.

Azar needs a Coordinator form with term/major/semester/study-group selection, published-offering and component-group selectors, and display of incomplete-draft issues. The existing demo Administrator account cannot create templates; use a Coordinator account. Do not change User.major or Belal's models as part of this feature. Mapping student text majors to Major IDs remains #30 coordination with Karam.
