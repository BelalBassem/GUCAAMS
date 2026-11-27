# Slot-change decisions: requirement 48 backend handoff

User-approved backend extension, 13 November 2026. Existing human ownership is unchanged. This activates #48 and the narrowly required #40/#42/#47 changes below. No frontend implementation, migration, seed or live database writes accompany it.

## One student's assignment

Approval moves exactly one advising student's reference from an existing assigned meeting to another existing published meeting of the same offering and component in the same term. For example, move that student's lecture from Monday slot 3 to Tuesday slot 2. Published lecture/tutorial/lab templates, course offerings, other meetings in the student's schedule and other students' assignments stay unchanged. No meeting is created, edited or moved in a source timetable.

## Student submission (#40)

`POST /api/slot-change-requests` accepts only:

```json
{
  "courseId": "Course._id",
  "componentType": "LECTURE",
  "currentSlotId": "opaque existing assigned slotId",
  "note": "Optional preference"
}
```

`currentSlotId` identifies the original meeting, not the desired replacement. Obtain it from `GET /api/slot-change-requests/me/options` → `courses[].components[].slots[].slotId`. The backend infers it when that component has one meeting. Several meetings require explicit selection (`400 CURRENT_SLOT_REQUIRED`); a meeting outside that assigned course component returns `400 NO_CURRENT_SLOT`. The existing deadline, active-term rules and one-Pending-per-student/term/course/component index remain. Only one verified meeting is saved in immutable `currentSlots`; legacy stored snapshots are never rewritten.

Submission now takes the curriculum/term transaction locks and student write lock before rechecking the active term, review status, deadline and exact meeting. A term switch is refused rather than writing under the wrong term lock. Receipt time remains the trusted submission deadline time. Withdrawal retains its Pending-only conditional update and also takes the student write lock to serialize pending-type cleanup across different requests.

## Staff decisions (#48)

Both routes require existing authentication and an active Advisor or Coordinator. Authorization uses the student's current assigned Advisor, not the historical Advisor saved on the request. Another Advisor receives `404 NOT_FOUND`. Coordinators can decide any authorized request. Decisions are allowed after the submission deadline and in inactive terms, but both reject archived terms.

| Route | Body |
| --- | --- |
| `POST /api/slot-change-requests/:id/approve` | `{ "replacementSlotId": "opaque published slotId", "expectedRevision": 2, "note": "Optional" }` |
| `POST /api/slot-change-requests/:id/reject` | `{ "note": "Optional" }` |

Both return `200 { request }` in the existing request representation. Omitted/blank notes become `""`; both actions trim notes and limit them to 500 characters. Approval records one authoritative `response.replacementSlots` snapshot, `decidedBy`, `decidedAt` and the note. Rejection records the decision without replacement slots. Client-supplied times, rooms, identities, statuses and `replacementGroupId` are rejected as unknown fields. Repeating a decision, or deciding a withdrawn request, returns `409 NOT_PENDING` without changing the recorded decision.

Approval requires the matching active advising student's Ready draft, the current revision, the original meeting still selected and a different unselected published replacement of the same offering/component/term. Full builder validation must pass, including retained meetings, recurrence, required counts, academic eligibility, rooms, credit limits and shared physical seats. Failure leaves both schedule and request unchanged. Rejection does not depend on a valid or existing draft and can close stale requests.

The schedule update, Pending-only request decision and pending-request-type cleanup share one curriculum/term transaction with the student write lock. Approval increments the schedule revision once and preserves Ready status, offering lists and credits. Seat occupancy remains derived from authoritative references; no new seat counters exist. `SLOT_CHANGE` is removed only after the student's final Pending slot request across all terms is resolved; other pending types are retained and an empty result becomes `NONE`.

Important errors:

| HTTP | Code | Recovery |
| --- | --- | --- |
| 400 | `INVALID_ID`, `INVALID_REQUEST` | Correct the ID/body. |
| 404 | `NOT_FOUND` | Request is missing or outside current assignment scope. |
| 409 | `NOT_PENDING` | Refresh the recorded decision; do not retry blindly. |
| 409 | `SCHEDULE_CHANGED` | Reload staff detail and deliberately retry with its new revision. |
| 409 | `CURRENT_SLOT_CHANGED` | The original is no longer assigned; reject and resubmit if needed. |
| 409 | `INVALID_REPLACEMENT` | Choose another published meeting of the same offering and component. |
| 409 | `SCHEDULE_INVALID` | Inspect `issues` and resolve every blocking builder issue. |
| 409 | `NOT_IN_REVIEW`, `REQUEST_SCHEDULE_MISMATCH`, `INVALID_ADVISING_STUDENT` | Restore an eligible, matching Ready schedule or reject the stale request. |
| 409 | `DRAFT_TERM_ARCHIVED`, `INVALID_DRAFT_TERM` | Decisions require an available non-archived term. |
| 409 | `REQUEST_SLOT_AMBIGUOUS` | Legacy group-only/multi-meeting requests can be rejected, then resubmitted with one exact meeting. |

## Frontend integration still required

- Student submission must offer an original-meeting picker when a component has multiple meetings and send `currentSlotId`. Single-meeting submissions remain compatible without it.
- Staff detail (`GET /api/slot-change-requests/:id`) adds `comparison.revision`, defaulting to zero for a draft without a stored revision. For exact snapshots, `comparison.current` includes only the requested assigned meeting; alternative clashes include every retained meeting, including others of the same component. Legacy ambiguous comparisons remain readable but cannot support approval.
- Choose one existing alternative and send its `slotId` as `replacementSlotId` plus `comparison.revision` as `expectedRevision`. Replace the proposed mock/group-based service contract with these real decision calls. Both decision notes are optional.
- After approval, refresh request detail/list, student schedule and builder/validation caches. Refresh authoritative detail after revision or validation conflicts; previews do not reserve seats.

## Verification and exclusions

From `server`:

```sh
node --import ./test/noDatabase.js --test test/req40.test.js test/req41_42.test.js test/req43_47.test.js test/req48.test.js test/advisingBuilder.test.js test/req81_82.test.js
```

Coverage includes one-student-only changes, unchanged source timetables, all component types, authorization/reassignment, exact submission, full validation, rollback, flag cleanup, competing decisions/withdrawals/final-seat approvals and processing after resolution. Transactions and races are simulated with rollback-capable serialized fixtures; this is not a live MongoDB concurrency acceptance run. Notification #117, processing-history entries, frontend work and database population are excluded. Existing submission/withdrawal notifications are retained.
