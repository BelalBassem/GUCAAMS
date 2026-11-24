# Extra-hours cancellation handoff (Mazen → Mariam #102)

Mariam, this handoff documents the **Cancel Extra-Hours Request** backend flow I implemented to resolve our open point in [EXTRA_HOURS_SETTLEMENT_HANDOFF.md](EXTRA_HOURS_SETTLEMENT_HANDOFF.md) (*"who can initiate cancellation after approval and when"*) and to give your **#102** refund / deferred-charge cancellation endpoints an authoritative **"eligible cancelled request"** check.

---

## 1. End-to-End Cancellation Flow (What Is Already Implemented)

1. **Advising Student submits a cancel request** on one of their own Coordinator-approved `ExtraHoursRequest` records (`AWAITING_PAYMENT_CHOICE`, `FAILED`, `PAID`, or `DEFERRED_TO_NEXT_INSTALLMENT`), providing a required `reason` (`1–1000` characters).
   - Blocked if the academic term is archived (`409 DRAFT_TERM_ARCHIVED`), if the schedule is already finalized (`409 SCHEDULE_PROCESSED` — staff must reopen via `#82` first), or if a Paymob checkout is currently open (`409 PAYMENT_IN_PROGRESS`).
   - While `cancellation.status === 'PENDING'`:
     - Schedule processing (`#81`) is blocked (`EXTRA_HOURS_CANCELLATION_PENDING`).
     - Active Coordinators receive an `EXTRA_HOURS_CANCELLATION_REQUESTED` notification.
2. **Coordinator (and ONLY Coordinator) approves or rejects** with a required `note` (`1–1000` characters):
   - **If Coordinator rejects (`REJECTED`)**:
     - `cancellation.status` becomes `'REJECTED'` and is appended to `cancellationHistory`.
     - **Nothing else changes** — courses, assigned slots, seats, `hoursActivated`, `isPaid`, and your `ExtraHoursCharge` stay untouched.
   - **If Coordinator approves (`APPROVED`)** (inside `withOfferingTermTransaction(..., { lockCurriculum: true })`):
     - Every subject allocated in `request.courses` (`mandatoryOfferingIds` and `nonMandatoryOfferingIds`) **and all of its assigned lecture, tutorial, and lab slots (`selectedMeetings`)** are atomically removed from `DraftSchedule` via `releaseRemovedCourse()`, incrementing `draft.revision` and releasing physical seats immediately.
     - `hoursActivated` is set to `false` and `cancellation.status` is set to `'APPROVED'` (and appended to `cancellationHistory`).
     - `isActivated()` and `readExtraFunding()` in `server/config/extraHours.js` immediately treat the request as inactive (`0` usable extra hours, even when `isPaid === true`), and `extraHoursOptions()` restores the student's `+3h` requestable allowance cap.
     - **Original `ExtraHoursRequest.status` stays `'APPROVED'`** so the Coordinator's initial quote decision remains visible and all of your existing `{ status: 'APPROVED' }` queries continue to work without modification.
     - **None of your payment/financial files were modified** (`extraHoursPaymentService.js`, `extraHoursPaymentController.js`, `extraHoursSettlement.js`, `extraHoursChargeModel.js`, `financialRecordController.js`) so you will have zero merge conflicts on your `#102` branch.
     - If the student had **never paid or deferred** (`AWAITING_PAYMENT_CHOICE` / `FAILED`), `extraHoursRequestController`'s `settlementOf()` reports `settlementStatus: 'CANCELLED'` — **no refund or financial reversal is needed**.
     - If the student **had paid (`PAID`)** or **had deferred (`DEFERRED_TO_NEXT_INSTALLMENT`)**, `Wallet` and `ExtraHoursCharge` are left untouched so your **#102** flow handles the financial reversal!

---

## 2. Schema & Helper Reference

On `ExtraHoursRequest` (`server/models/extraHoursRequestModel.js`):

```js
cancellation: {
  status: 'PENDING' | 'APPROVED' | 'REJECTED',
  reason: String,
  requestedBy: { user: ObjectId, fullName: String, email: String, role: String },
  requestedAt: Date,
  responseNote: String | null,
  decidedBy: { user: ObjectId, fullName: String, email: String, role: String } | null,
  decidedAt: Date | null,
} | null

cancellationHistory: [/* decided cancellation snapshots in chronological order */]
```

Helper exported from `server/config/extraHours.js`:

```js
import { isCancelledExtraHours } from '../config/extraHours.js';
// true when request?.cancellation?.status === 'APPROVED'
```

---

## 3. What Your #102 Endpoints Need to Do

In `server/controllers/financialRecordController.js` / `extraHoursPaymentService.js` (`recordId` is `ExtraHoursRequest._id`, matching your `#98–#101` convention):

| Endpoint | Access | Expected Behavior |
| --- | --- | --- |
| `POST /api/financial-records/:recordId/refund` | Coordinator, Administrator | Refund a `PAID` charge to the student's wallet once (`creditWallet`), set `charge.settlementStatus = 'REFUNDED'`, and push `{ kind: 'REFUND', amount, note, by, at, walletTransactionId }` to `charge.reversals`. |
| `POST /api/financial-records/:recordId/cancel` | Coordinator, Administrator | Cancel an unpaid `DEFERRED_TO_NEXT_INSTALLMENT` charge without crediting the wallet, set `charge.settlementStatus = 'CANCELLED'`, and push `{ kind: 'CANCELLATION', amount, note, by, at, walletTransactionId: null }` to `charge.reversals`. |

### Eligibility & Safety Checklist Inside `withOfferingTermTransaction(request.academicTerm, ..., { lockCurriculum: true })`

1. **Check Coordinator-approved cancellation**:
   ```js
   if (request.status !== 'APPROVED' || request.cancellation?.status !== 'APPROVED') {
     throw paymentError(
       409,
       'CANCELLATION_NOT_APPROVED',
       'An extra-hours cancellation request must be approved by the Coordinator before refunding or cancelling this charge.',
     );
   }
   ```
2. **Guard against double reversals** (compare-and-set on `ExtraHoursCharge`):
   - For **Refund**:
     - If `charge.settlementStatus === 'REFUNDED'` → `409 ALREADY_REFUNDED`.
     - If `charge.settlementStatus !== 'PAID'` → `409 NOT_REFUNDABLE`.
     - Credit wallet once via `creditWallet(..., session)` and update `{ _id: charge._id, settlementStatus: 'PAID' }` → `settlementStatus: 'REFUNDED'` + `$push: { reversals: ... }`.
   - For **Cancel Deferred Charge**:
     - If `charge.settlementStatus === 'CANCELLED' && charge.settlementOption === 'NEXT_INSTALLMENT'` → `409 ALREADY_CANCELLED`.
     - If `charge.settlementStatus !== 'DEFERRED_TO_NEXT_INSTALLMENT'` → `409 NOT_CANCELLABLE`.
     - Do **not** touch the wallet; update `{ _id: charge._id, settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT' }` → `settlementStatus: 'CANCELLED'` + `$push: { reversals: ... }`.
3. **Schedule & Extra Hours**:
   - You do **not** need to remove courses/slots from `DraftSchedule` or recalculate builder allowances — Coordinator approval of the cancel request already removed the courses/slots and set `hoursActivated: false`. (Setting `$set: { hoursActivated: false }` on `ExtraHoursRequest` again if you want belt-and-suspenders idempotency is also completely safe.)
4. **Guard `settleUnderTermLock` in your `server/controllers/extraHoursPaymentService.js`**:
   - Since I left all of your files untouched to avoid merge conflicts, please add these 6 lines right after `if (!request) throw notFound();` inside `settleUnderTermLock` so a student cannot pay or defer an unsettled request whose cancellation is `PENDING` or `APPROVED`:
   ```js
   if (request.cancellation?.status === 'APPROVED') {
     throw paymentError(409, 'REQUEST_CANCELLED', 'This extra-hours request was cancelled and can no longer be settled.');
   }
   if (request.cancellation?.status === 'PENDING') {
     throw paymentError(409, 'CANCELLATION_PENDING', 'A cancellation request is pending for these extra hours.');
   }
   ```
   - *(Optional)* In `server/config/extraHoursSettlement.js` (or `toChargeView`), if `request.cancellation?.status === 'APPROVED'` and the student never paid or deferred, you can also display `settlementStatus: 'CANCELLED'` on `/api/extra-hours/me` so it no longer appears under "Awaiting your choice".

---

## 4. API Routes Added Under `/api/extra-hours-requests`

| Method & Path | Role | Request Body | Response |
| --- | --- | --- | --- |
| `GET /api/extra-hours-requests/me` | `advising_student` | — | `200 { requests }` (own requests with `cancellation`, `cancellationHistory`, decision & settlement) |
| `GET /api/extra-hours-requests/:id` | `advisor` (assigned), `coordinator`, `advising_student` (own) | — | `200 { request }` |
| `GET /api/extra-hours-requests?cancellationStatus=PENDING\|APPROVED\|REJECTED` | `coordinator` | — | `200 { requests, total, page, limit }` |
| `POST /api/extra-hours-requests/:id/cancel-request` | `advising_student` (own) | `{ "reason": "Required, 1–1000 chars" }` | `201 { request }` |
| `POST /api/extra-hours-requests/:id/cancel-request/approve` | `coordinator` **only** | `{ "note": "Required, 1–1000 chars" }` | `200 { request }` |
| `POST /api/extra-hours-requests/:id/cancel-request/reject` | `coordinator` **only** | `{ "note": "Required, 1–1000 chars" }` | `200 { request }` |

## 5. Verification

```bash
cd server
node --import ./test/noDatabase.js --test test/extraHours.test.js test/req85_86.test.js test/extraHoursCharge.test.js test/req88.test.js test/req98_101.test.js
```
