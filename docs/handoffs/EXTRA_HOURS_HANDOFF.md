# Extra-hours requests — #83 and #87

Confirmed and implemented contract, 12 November 2026. This extension adds request submission, persistent staff history, Coordinator decisions and builder funding checks. Payment execution, installment deferral, withdrawal, financial charges/refunds, notifications, seeds and migrations remain separate work. The older proposed mock service is superseded for these implemented flows.

## Workflow

The request form lists only eligible courses not already selected in the saved draft. A first saved meeting hides its course; removing the last meeting restores it if still eligible. Legacy course-only selections are also hidden. The options endpoint applies this display filter without changing the quote pool used by submission or existing-request approval. Both form entry points show **“No unselected eligible courses available.”** and disable submission when empty.

Assigned Advisor opens Schedule Builder → Request extra hours → choose eligible courses and the extra portion of their hours → submit → Coordinator reviews the quote and approves or rejects with a response note → approved hours await payment.

The student profile's Extra Hours tab resumes the active-term draft, or the exact `draftId` supplied in a historical link. It shows persisted requests, quoted courses, totals, payment state and decisions. The Coordinator queue has server pagination and status filtering retained in its URL. Detail links open the matching draft and term. Staff cannot mark requests paid; student payment screens remain disabled.

For example, with 30 hours allowed, 28 selected and a new four-hour course, request **two** extra hours for that course, costing EGP 1,600. Request hours and full course hours are distinct. Approval selects no courses, reserves no seats and modifies no timetable.

## API

All paths below are under `/api`, authenticated with the existing Bearer token middleware.

| Method and path | Access | Result |
| --- | --- | --- |
| GET `/advising-schedules/:draftId/extra-hours/options` | Assigned Advisor / Coordinator | Eligible published courses, repeat/new rate, already-approved course funding, per-course maximum, standard allowance, aggregate increase limit, remaining requestable hours and any blocking reason |
| GET `/advising-schedules/:draftId/extra-hours-requests` | Assigned Advisor / Coordinator | `{requests}` for that authorized draft, student and term, newest first |
| POST `/advising-schedules/:draftId/extra-hours-requests` | Assigned Advisor only | `201 {request}` |
| GET `/extra-hours-requests?search=&status=&advisorId=&settlementOption=&settlementStatus=&page=1&limit=25` | Coordinator only | `{requests,total,page,limit}`, newest first; every filter optional and combinable, limit 1–100. `search` matches student IDs (#85, literal, partial, case-insensitive); `status` is the Coordinator decision; `advisorId` the requesting Advisor; settlement filters as described under "Queue search and filters" (#86) |
| GET `/extra-hours-requests/:id` | Assigned Advisor / Coordinator | `{request}`; pending details include current `canApprove` and `approvalIssue` |
| POST `/extra-hours-requests/:id/approve` | Coordinator only | `{request}` with recorded approval |
| POST `/extra-hours-requests/:id/reject` | Coordinator only | `{request}` with recorded rejection |

Submission accepts only:

```json
{ "courses": [{ "courseId": "<catalogue ID>", "hours": 2 }], "note": "Optional Advisor note" }
```

Decisions accept only `{ "note": "Required Coordinator response" }`, trimmed, nonempty, maximum 1,000 characters. Submission notes have the same maximum. Hours must be positive integers; courses must be distinct. Unknown fields, payment, prices, identity and graduation overrides are rejected with 400. Forbidden access returns 403, missing resources 404, policy/eligibility/state conflicts 409. A rejected request may be resubmitted; an existing pending request cannot.

## Rules and persistence

`ExtraHoursRequest` is the explicitly named collection. Requests retain immutable student, requesting Advisor, draft and term references, semester snapshot, per-course IDs and quoted names/hours/rates/subtotals, total hours/cost, submission note, decision/status, response note/decision maker/date and server-controlled payment fields. The default is `PENDING`, `isPaid:false`, `paymentReference:null`. A partial unique student/term index permits one pending request. Approved requests retain their original quote and consume the aggregate limit whether paid or unpaid.

Eligibility uses the builder's exact-term published pools, including valid previous attendance, prerequisite exemptions, parity, elective rules and term exemptions. Completed/unavailable/ineligible courses cannot be quoted or approved. A recorded enrollment in an earlier term makes a course repeated (EGP 1,000/hour); otherwise the rate is EGP 800/hour. A changed rate or course credit value requires rejection and resubmission, preserving the original quote.

No extra hours at GPA ≥ 3.70. Standard allowances remain 34 (semesters 3–4), 30 (5–6), 28 (7), and 24 (8 onward). Semesters 1–2 remain unconfigured. Aggregate approved increases are at most three hours unless `User.graduatingWithinOneYear === true`, and always at most 34 total hours. The new Boolean defaults to false, including absent legacy values. Future graduation-plan work must maintain it; this work does not infer it from the semester or expose a manual override. Cumulative course funding cannot exceed that course's full credit hours.

Submission and approval re-read academic eligibility, current standing, graduation flag, term state and approved funding inside curriculum/term transaction locks. Archived/noneditable drafts cannot receive new funding approvals. Rejection can close an obsolete request. Concurrent decisions use a pending-state compare-and-set; the losing decision receives `NOT_PENDING`. Failed transactions remain retryable.

## Queue search and filters (#85, #86)

Added 12 November 2026. Each request (list, detail and history) also carries `settlementOption` and `settlementStatus`, derived by `settlementOf()` from the fields above:
- not approved: both `null`;
- approved and unpaid: `AWAITING_PAYMENT_CHOICE`, with no option;
- approved and `isPaid`: `PAY_NOW` / `PAID`.

The filters accept `PAY_NOW`, `NEXT_INSTALLMENT` and `AWAITING_PAYMENT_CHOICE`, `PAID`, `DEFERRED_TO_NEXT_INSTALLMENT`, `FAILED`, `CANCELLED`, `REFUNDED`. Values with no stored representation yet match no request. When payment work adds deferral and refund fields, only `settlementOf()` and its filter mapping need to change. Tests: `server/test/req85_86.test.js`.

## Builder and future payment integration

Pending and approved-but-unpaid requests add **zero usable hours** and do not independently block an otherwise valid schedule from being shared. Builder responses add `creditHours.base`, `approvedExtra`, `unpaidExtra` and `fundedSelected`; `extra` counts only approved paid funding and `allowed` is capped at 34. Existing selected/standard/remaining fields remain server-derived.

For each selected course, its paid funding can cover only its own credit hours. The schedule must satisfy both `selected <= allowed` and `selected - fundedSelected <= base`. An unrelated course cannot consume unused funding from an absent named course. The latter violation returns `EXTRA_HOURS_COURSE_MISMATCH`. Mandatory-priority validation also uses only funding applicable to the selected or omitted mandatory courses. Cleanup/removal remains possible in invalid drafts without changing financial history.

There is deliberately no staff/public payment update endpoint or payment operation here. The future trusted payment backend must validate/idempotently record successful settlement under the shared locks, and write `isPaid`, `paidAt` and `paymentReference` consistently. Until that integration exists, approvals remain awaiting payment. Installment deferral requires its own future contract; do not simulate it with a UI toggle.

## Verification

All verification is database-disabled or uses intercepted browser responses; no seed, migration or live database operation accompanies this work.

```bash
cd server
node --import ./test/noDatabase.js --test test/extraHours.test.js test/advisingBuilder.test.js
cd ../client
npm test
npm run test:e2e -- extraHours.spec.js
npm run lint
npm run build
```
