# One-time Winter 2026 scheduling repair

User-approved on 12 November 2026. One executable seed: `seeds/seedOddSemesterSchedules.js`.

```bash
cd server
npm run seed:odd-semester-schedules
npm run seed:odd-semester-schedules -- --apply
```

The first command is a read-only complete preview. The second applies the validated dataset once. The target must be the single active, non-archived regular **Winter 2026** term. Connection settings come from `server/.env`; credentials are never printed. No frontend or public API changes are involved.

The seed fills and publishes non-archived odd-semester offerings for CSEN and DMET; rebuilds core and elective templates for semesters 1, 3, 5, 7 and 9; and assigns active normal students. Advising students count toward group planning but receive no normal assignment. Retained inactive normal assignments continue holding seats. Existing offering IDs, applicable template IDs, valid assignment placements, elective choices and academic history are preserved. Historical terms are untouched. Protected advising meeting references or open swaps stop the repair.

All source-course hours, weekly/alternating counts, offering rosters, room categories, staff/resource/student clashes, shared days off, normal 16/8/8 limits and physical 20/10/10 capacities are checked with existing application algorithms/validators. Bootstrap placement spreads meetings to balance whole-term resources; it does not promise the most compact timetable or optimal days off. Scheduling is completed in memory before writes.

The initial inventory required **522 average weekly teaching meetings**, exceeding the existing 17 instructors’ theoretical 510. The user explicitly approved additional demo teaching accounts as needed. If the existing teaching pool is insufficient, the seed stages enough accounts to leave 20% planning headroom and assigns them teaching majors by workload. It preserves existing accounts. New accounts use random passwords hashed through the existing User save hook; no password is printed or shared, and the ordinary reset workflow can be used if access is needed. Staff creation is part of the same repair transaction.

Semester-9 normal students receive eligible choices up to their remaining term allowance. Passed electives, unmet dependencies, duplicate enrollments, duplicate blocks and full meetings are excluded. Existing selections and academic-record IDs remain. New selections link to ungraded in-progress AcademicRecords. The user approved a **seed-only exception** to Winter 2026’s 26 October add deadline; normal API deadlines and term dates are unchanged. No historical grades, makeups, roles or advising classifications are fabricated.

Apply acquires the existing curriculum and term locks, rechecks the entire input fingerprint, takes normal-student version locks and commits staff, offerings, templates, assignments, declarations, new registrations and a completion marker in one MongoDB transaction. A failed transaction commits none of that business data. Index/collection setup can occur before the transaction. The marker is `SeedRuns._id = odd-semester-schedules-winter-2026-v1`. Completed reruns exit unchanged before rebuilding or writing anything. Failed attempts remain retryable; no force/reset option is provided.

Keep `offeringtermlocks`: these are coordination records, not stuck busy flags. Incrementing the per-term and all-zero curriculum revisions establishes real write conflicts so competing MongoDB transactions retry consistently. Removing this mechanism would reintroduce publication, curriculum and seat-allocation races.

Focused verification: `npm run test:seed-odd-semester-schedules`. These checks disable database connections and cover both majors, complete meeting counts, full-term conflicts/capacity, retained records/choices/IDs, additional teachers, changed inputs, rollback and repeat-run refusal.

Applied and verified on 12 November 2026 in the configured `test` database: 45 relevant published offerings (34 new), 20 lecture templates, 35 tutorial/lab templates, 7 elective overlays, 211 normal-student assignments (130 new, 81 retained), 44 declarations with 88 registrations (86 new, 2 retained), and 5 new demo teaching accounts. Full-term timetable, recurrence and seat checks passed after commit. All 8 focused checks passed. A second apply returned unchanged through the completion marker.
