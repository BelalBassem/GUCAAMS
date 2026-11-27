# GUC Cairo Advising Rules and Regulations

## Extra-hours implementation clarification — 12 November 2026

The user-approved #83/#87 extension implements assigned-Advisor requests with named courses and partial extra hours, server-priced quotes, persistent history and Coordinator approval/rejection. Approval alone provides zero usable extra hours. Only approved-and-paid funding contributes to the builder, and only for its named courses. Removing a funded course does not transfer those hours to another course. Payment execution and installment deferral remain separate work; no staff payment toggle exists. See [EXTRA_HOURS_HANDOFF.md](EXTRA_HOURS_HANDOFF.md).

The three-hour exception reads `User.graduatingWithinOneYear`, default false. Future graduation-plan work maintains this flag. Its derivation remains unresolved: the current implementation neither calculates it from semester nor provides a manual override. Submission and approval enforce no probation increase, cumulative approved limits and a 34-hour total cap; repeated/new hours cost EGP 1,000/800 respectively using recorded prior enrollments. No seeds, migrations or live database changes accompany this extension.


Compiled: 8 October 2026.

Frontend integration contract confirmed 12 November 2026: the separate staff Schedule Builder uses individual meeting selection, autosave, exact-term preferences, backend validation and editable Ready schedules. User-approved correction on the same date: each approved mandatory-removal request hides its course from scheduling choices and blocks selection for the matching student/draft/term only. The course remains mandatory to complete and is required again in later terms under normal offering/eligibility rules. Requests originate in Schedule Builder; the Mandatory Courses tab is read-only. Reasons and both Coordinator decision notes are required (maximum 1,000 characters). Requests retain their history and decisions after approval removes selected meetings. Request-detail links resume the matching draft/term. See [the API and frontend handoff](MANDATORY_COURSE_HANDOFF.md) for the scoped contract and verification commands. This does not authorize processing, reopening, extra-hours UI or database population.

## Confirmed project rules — updated 11 November 2026

These user-confirmed rules take precedence for this project where they differ from earlier project wording or the published university-policy material below. The attendance, course-selection and review-workflow clarifications were reported by the user after discussion with the TA and confirmed on 11 November 2026. The numerical allowances come from requirement #59 in [ACL Requirements - Functional Requirements-3.csv](<ACL Requirements - Functional Requirements-3.csv>); related requirements are identified below. These are project requirements, not revisions to published university policy or claims that the application already implements them.

### Standing rules retained from earlier confirmations

- Probation advising begins when unrounded course-hour-weighted GPA is **3.70 or above**, consistent with requirement #59 and the later confirmed project contract. This supersedes the earlier strict `> 3.7` wording. F/FF/FA/FX/FC/ABS each have value 5.0; F/FF/FA/FX allow makeup, FC/ABS do not.
- Three distinct required/registered courses unpassed after their original second-makeup cycle cause FAILED_COURSES advising. Winter 2026's cycle ends at Summer Makeup 2027. The published first-makeup trigger below is not the project's configured trigger.
- Missing registrations, early drops, attendance failures and missed semesters contribute through their courses to that same threshold, without separate reasons. Unregistered courses have no fabricated grade or AcademicRecord.
- An overdue prerequisite independently causes PREREQUISITE_BLOCKED when it blocks a required current-semester course without an applicable exemption. Whether it blocks must follow the valid-prior-attendance rule below; an unpassed grade alone does not establish a prerequisite block. Instructor exemptions remain recorded. Registration approvals remain required during the first year.
- Intake prefixes repeat Winter/Spring/Summer. Prefix modulo 3 equal to 2 causes SPRING_INTAKE; Winter/Summer alone does not. The current anchor is 70 = Winter 2026.
- Later-curriculum courses taken early cause ADVANCED_COURSES. Multiple reasons coexist. Corrections resolve calculated reasons while retaining history, and never automatically return a student to normal.

The earlier backend standing implementation did not implement advising schedule construction or load limits. Documenting the required behavior here does not implement it. See [the backend standing handoff](server/STUDENT_STANDING_HANDOFF.md) for its models, APIs, commands, demonstration calendar dates and rollout. Fees, exclusion and improvement remain outside that earlier implementation.

### Mandatory courses and prerequisite eligibility

Requirements #61 and #63 and the TA clarification establish the following:

- Mandatory obligations include required curriculum courses the student failed or did not take. An approved request exempts scheduling coverage for its matching term only; the completion obligation remains.
- Display the mandatory-course candidates without automatically enrolling the student in the entire backlog. The candidate list and the courses selected for this term are distinct.
- A prerequisite is satisfied through **valid attendance during a previous attempt**; passing the course is not required for this attendance-based eligibility pathway.
- Registration alone does not establish attendance. A never-attended course or an attempt disqualified or dropped because of attendance does not satisfy the prerequisite. Selecting the prerequisite for the first time in the current term does not count as previous attendance.
- A particular coursework grade or separate Advisor approval is not required for the normal valid-attendance pathway. This supersedes the earlier project rule requiring passing coursework plus explicit assigned-Advisor approval to proceed despite a failed prerequisite.
- Attendance-based eligibility does not convert a failed course into a pass, remove its outstanding completion obligation, or change its recorded grade or GPA treatment. Existing makeup and elective rules otherwise remain unchanged.

**Example:** Math 1 is a prerequisite for Math 2. A student previously attended Math 1 with valid attendance but failed it. They may repeat Math 1 and take Math 2 in the same term, subject to the other scheduling constraints. If they never attended Math 1, selecting both courses for the first time does not satisfy the prerequisite.

### Selecting courses for the current term

The Advisor builds the schedule manually using the following sequence, consistent with requirements #62–63 and #70–78:

1. Establish which mandatory candidates are offered in the target term and academically eligible under the attendance-based prerequisite rule.
2. Display eligible mandatory courses oldest first, using their original curriculum semester rather than the date of a later repeat attempt.
3. Let the Advisor choose the actual mandatory courses within the permitted load.
4. Consider eligible non-mandatory courses from the student's **current curriculum semester** using the remaining hours. Earlier unfinished required courses belong in the mandatory pool, and future-semester courses are excluded from this builder. Core courses must match the student's odd/even semester parity: a semester-6 student cannot take an overdue semester-5 course. Every candidate needs a published offering in the draft's exact term (#70).
5. Choose individual lecture, tutorial and lab meetings, respecting capacity and timetable constraints. Choices may mix groups independently, including meetings within one component. Two component hours require one weekly meeting; an odd remaining hour requires one alternating meeting. Validate meeting counts and recurrence, not inferred lecture topics.

Oldest-first is a **recommended priority**, not an enforced prohibition against choosing a newer eligible course. Draft edits may occur in any order. Mandatory priority is enforced when sharing: calculate the remaining allowance after selected mandatory courses, before optional hours. An omitted offered, academically eligible mandatory course that fits that space blocks sharing; optional courses cannot displace it. If the omitted course exceeds that space, report an outstanding obligation without blocking sharing. A fitting course that cannot be scheduled because of clashes or missing seats requires approved mandatory removal before sharing. If selected mandatory courses consume all permitted hours, another course requires usable activated extra hours.

Unavailable courses remain outstanding. A course excluded by academic eligibility, season or publication is not required for this term's mandatory-coverage check. Academic eligibility and slot availability are separate: an otherwise eligible mandatory course with no usable slots remains visible. A term exemption follows Coordinator approval (#64–69), which removes its selected meetings and releases seats and credit atomically. The approved course is hidden from scheduling choices and cannot be selected in that term; its omission causes no missing-mandatory error. Its academic completion obligation remains mandatory and returns in later terms under normal eligibility rules. Pending or rejected requests do not exclude courses or exempt coverage.

Elective obligations remain pooled quotas with substitute choices, including permanent distinct passes in archived courses. Do not turn a failed elective identity into a mandatory retake. Keep semester-9-onward eligibility, existing per-term/choice-block limits and exact-term published elective offerings. Apply mandatory priority to offered choices that can fill overdue elective quotas; course-removal approval does not invent a waiver of the pooled quota.

Student scheduling preferences concern days, time ranges, groups and notes, rather than selecting the required course list. Display them during preparation, but do not let them override academic, capacity or timetable constraints. Preferences are optional; their absence does not block draft creation (#62).

### Credit-hour allowances

Requirement #59 specifies the following project allowances, expressed in hours:

| Student semester | Standard allowance | Probation allowance |
| --- | ---: | ---: |
| 3–4 | 34 | 26 |
| 5–6 | 30 | 23 |
| 7 | 28 | 21 |
| 8 onward | 24 | 18 |

`Probation allowance = ceil(standard allowance × 0.75)`

For example, 75% of 34 is 25.5, which rounds up to 26. A semester-13 student falls under "8 onward": 24 standard hours or 18 on probation. Requirement #59 does not specify semesters 1–2; no allowance is inferred for them. The table does not establish an equivalence between these hours and the ECTS figures in the public-policy material below.

The related extra-hours rules remain applicable:

- Probation students cannot receive an increase or extra hours (#59, #83).
- Other students may not exceed 34 total hours. A student not graduating within one year may add at most three hours above the standard allowance. A student graduating within one year may add hours up to the same 34-hour maximum (#83). How the system determines graduation within one year remains unspecified.
- Coordinator approval alone does not activate extra hours or add the courses to the usable schedule (#87). Activation requires the applicable successful payment or confirmed deferral to the next installment. Deferral creates the outstanding charge and must not also charge the wallet or gateway (#90–92).
- Display selected, allowed, extra and remaining hours while building the schedule (#73). Distinguish approval from activation when determining the hours actually usable.
- This builder initially has zero activated extra hours until a trusted approval/settlement source is integrated. Pending requests alone do not increase the usable allowance and do not independently prevent sharing a schedule within it. Extra-hours processing/payment workflows remain separate work.

### Draft creation, sharing and editable student review

The preparation flow is:

`Create hidden Draft → select courses and slots → validate → share as Ready for Student Review`

- Create the working schedule for the advising student and target term. The initial Draft is hidden from the student and editable by authorized staff.
- Draft creation uses the active, non-archived term and requires `advisingStart <= server receipt time < advisingEnd`, including repeated Create requests. Editing and sharing an existing draft require a non-archived term without another advising-window cutoff. Existing student-request deadlines remain separate.
- Every successful meeting edit saves unfinished work for later resumption (#74). The first selected meeting adds the full course credit once; removing the last meeting removes the course from this timetable without waiving a mandatory obligation. Saved draft meetings reserve seats immediately, with no automatic expiry. Failed replacements keep original seats, and stale revisions are refused.
- Sharing requires a complete, valid schedule with its required courses and components assigned and no blocking validation issue (#79–80). Validation covers missing mandatory courses, missing required slots, prerequisites, unpublished offerings, clashes, capacity and permitted credit hours.
- Marking the schedule **Ready for Student Review** makes it visible to the student. The student has read-only access to the timetable and can provide feedback or submit the applicable requests; they do not directly edit courses or slots.
- **The Advisor retains editing access while the schedule is Ready for Student Review.** Ready for Student Review enables student visibility; it does not lock Advisor editing. Student feedback and Advisor edits do not automatically return it to Draft.
- Ready edits keep visibility even while components are being revised; return the current validation issues. Student access remains read-only. Slot-change requests preserve the actual individual meetings rather than inventing one shared group per component.

This explicitly supersedes the earlier interpretation that Ready for Student Review locks staff editing. Requirement #80's read-only access applies to the student. Workflow status is derived from the draft, requests, approvals, settlement decision and processing actions, rather than manually selected as an arbitrary status (#59).

### Requests, final confirmation, processing and reopening

The review and finalization flow is:

`Student feedback → Advisor handles changes and raises required Coordinator requests → decisions and settlement → updated schedule → student's final okay → processing`

1. The student reviews the shared schedule and gives feedback, including requests concerning slots, mandatory-course removal or extra hours. The Advisor handles ordinary permitted scheduling changes and raises formal Coordinator requests where required. A new slot-change request is subject to the review-state and advising-deadline conditions in #40.
2. Mandatory-removal and extra-hours requests follow their respective Coordinator decisions. Approved mandatory removal excludes the course from scheduling choices and the applicable unprocessed schedule for that term only; its academic completion obligation remains mandatory (#69). Pending/rejected requests do not exclude it. Approved extra hours still require settlement before activation (#87–92).
3. The Advisor incorporates approved changes, maintains valid component allocations and presents the updated final schedule. Slot approvals must recheck seats and clashes and update the schedule and capacities atomically; the schedule remains Ready for Student Review (#48).
4. **The student must give their final okay before processing**, as clarified by the user after the TA discussion. No additional approval-reset, locking or automatic-reconfirmation rule is specified for the unlikely case of Advisor edits after that final okay.
5. Authorized staff process only a valid schedule. Processing is blocked by a Pending slot-change request, an unresolved required approval or payment choice, or another blocking validation issue (#79, #81). The selected load must remain within the currently usable allowance and activated extra hours.
6. Processing finalizes the schedule. The student may view and download it but cannot submit a new pre-processing slot-change request (#81).
7. Record processing and reopening automatically in history, including student ID, action, schedule version, staff name, GUC email and role, date and time, and reopening reason when applicable (#123).
8. Reopening a processed schedule requires a reason, returns it to **Draft**, and hides it from the student until it is completed, validated and marked Ready for Student Review again (#82). It retains the activity history and follows the same preparation, review and confirmation cycle.

## Published university-policy material and earlier research

The sections below retain the public GUC sources, faculty-specific scope and earlier user-confirmed cases collected on 8 October 2026. They do not independently verify the newer project rules above. Where the project contract differs, use the confirmed project rules for this application while preserving the attribution of the public-policy material.

The university's [Policies and Regulations page](https://www.guc.edu.eg/en/policies_regulations.aspx) links the general study and make-up regulations cited below. The make-up document states that it became effective with the Winter 2015 make-up exams; the compilation date above is not a policy revision date.

## 1. Advising status and entry cases

All students are entitled to academic advising and counseling. Receiving advice does not itself establish formal advising-student status. The entitlement appears in the [General Study Regulations, Student Advising and Counseling section](https://www.guc.edu.eg/docs/content/policiesandregulations/general_study_regulations.pdf#page=3).

| Case | Explicitly stated outcome | Source |
| --- | --- | --- |
| Three or more courses still have a final grade of F after the first make-up attempt. | The student becomes an advising student, repeats those courses when next regularly offered, and receives a tailored schedule after academic advising. | [GUC Make-up Exams Regulations](https://www.guc.edu.eg/docs/content/policiesandregulations/make_up_exams_regulations.pdf). |
| The student joined during Spring instead of the regular Winter intake. | The student can be an advising student. | User-confirmed additional case. |
| The student has taken extra courses that the curriculum assigns to later semesters. | The student can be an advising student. | User-confirmed additional case. |

The last two cases were supplied by the user as university practice; they are not attributed to the public make-up regulations. Neither statement specifies that the status change is automatic or defines its duration.

## 2. Failed courses and make-up attempts

The [GUC Make-up Exams Regulations](https://www.guc.edu.eg/docs/content/policiesandregulations/make_up_exams_regulations.pdf) state these rules:

- Students must register for make-up exams.
- A failed course can be registered for a first attempt at its earliest regularly offered make-up period.
- Second-attempt eligibility requires at most two failed courses after considering first-attempt results. The document's example counts failures from different curriculum semesters together: two first-semester failures plus one third-semester failure are ineligible.
- One or two remaining F grades after the first attempt allow the student to join the mainstream and take the second attempt when next scheduled.
- Eligible first and second attempts must occur within one academic year.
- Voluntarily skipping registration and attendance at the first attempt makes the next attempt the second. With at most two failures, the student may join the mainstream and take it.
- In that missed-first-attempt pathway, failing the second attempt requires repeating the course when next regularly offered, with no further make-up attempts for it.

The published advising trigger specifically concerns the outcome after the first make-up attempt. It does not establish that any three failures, regardless of attempt or timing, automatically create advising status.

## 3. Individual schedules and permitted courses

An advising schedule depends on the courses the student must take, as stated in the [Make-up Exams Regulations](https://www.guc.edu.eg/docs/content/policiesandregulations/make_up_exams_regulations.pdf).

The [General Study Regulations, Requirements for Progression section](https://www.guc.edu.eg/docs/content/policiesandregulations/general_study_regulations.pdf#page=23) allow students in the failed-course advising pathway to repeat F courses while taking a restricted selection from the following semester after academic advising.

## 4. Progression, prerequisites, and co-requisites

The [General Study Regulations, Requirements for Progression and Prerequisites / Co-requisites sections](https://www.guc.edu.eg/docs/content/policiesandregulations/general_study_regulations.pdf#page=23) state:

- Year-to-year progression requires satisfactory completion of previous-year courses, except two.
- Partial completion permits later courses where prerequisites allow.
- Prerequisites normally precede registration; an instructor may grant an exemption.
- Co-requisites normally run concurrently.
- Academic advising may permit an advanced course despite a failed prerequisite when the prerequisite's coursework grade is at least D.

## 5. Academic load

The university's regular-load framework, reproduced on the [GUC Pharmacy and Biotechnology Policies and Regulations page](https://pbt.guc.edu.eg/en/policies_regulations.aspx), states:

- Average full-time undergraduate workload is approximately 30 ECTS credit points per semester.
- A full-time student must carry at least 60% of the regular study load.
- Below that percentage, the student is not considered full-time for GUC and Ministry of Higher Education registration, affecting military-deferment certification where applicable.
- Exceeding the normal load is permitted only in very special circumstances, on an academic-advising recommendation based on previous academic performance.

These statements do not specify an advising-only credit allowance. The calculation `60% × 30 = 18` is an illustration, not a universal 18-ECTS advising minimum. The regular curriculum load is the percentage's reference.

## 6. Adding and dropping courses

The [General Study Regulations, Drop / Add Courses section](https://www.guc.edu.eg/docs/content/policiesandregulations/general_study_regulations.pdf#page=15) specify:

| Item | Rule |
| --- | --- |
| Add deadline | First two weeks of classes. |
| Drop deadline | Four weeks after semester start. |
| Normal drop limit | Two courses. |
| Force-majeure drop limit | May extend to three. |
| Remaining load | At least 60% of regular load. |
| Consequences | Possible graduation delay; next-semester availability is not guaranteed. |

## 7. Maximum study duration

The [General Study Regulations, Maximum Study Duration section](https://www.guc.edu.eg/docs/content/policiesandregulations/general_study_regulations.pdf#page=12) limit exceptional extensions to an additional 65% of normal program duration, including probation and reduced-load circumstances.

## 8. Advising and probation

GUC lists advising and probation separately in its [Berlin Semester Exchange eligibility rules](https://www.guc.edu.eg/en/featured_items/berlin_semester_abroad_program/semester_exchange_program.aspx). They are distinct statuses.

Under the [General Study Regulations, Academic Probation section](https://www.guc.edu.eg/docs/content/policiesandregulations/general_study_regulations.pdf#page=24), probation registration requires a designated adviser's consultation and approval. Load reduction may be advised. Two subsequent probation semesters are allowed; insufficient improvement can lead to program change or exclusion, with a one-calendar-year readmission restriction after exclusion.

The public research identifies conflicting wording about the direction of the GPA comparison and does not resolve it. For this project, requirement #59 and the confirmed contract above explicitly use unrounded **GPA ≥ 3.70**; that project decision is not presented as a correction to the published university text.

## 9. Pharmacy and Biotechnology practices

The following statements are specific to the Faculty of Pharmacy and Biotechnology.

Its [Advising Committee page](https://pbt.guc.edu.eg/en/student_support_development/student_support/advising.aspx) states:

- Advisers provide academic consultancy throughout the year.
- Each adviser follows approximately four to five students.
- Academic history, performance, and individual circumstances inform each student's support program and schedule, using an online advising system.
- The program aims to support academic performance, timely graduation, and avoidance of probation.

Its [Mentoring Committee page](https://pbt.guc.edu.eg/en/student_support_development/student_support/mentoring.aspx) explicitly includes planning academic subjects and evaluating performance among mentors' functions.

Its [Probation Committee page](https://pbt.guc.edu.eg/en/student_support_development/student_support/probation.aspx) states that probation students' semester loads will be reduced, allows two subsequent probation terms, and describes transfer to another university if the required improvement is not achieved. This faculty wording retains its scope alongside the central rules above.

## 10. Berlin program eligibility

Advising students and students on probation are ineligible for the [GUC Berlin Semester Exchange Program](https://www.guc.edu.eg/en/featured_items/berlin_semester_abroad_program/semester_exchange_program.aspx). The [GUC Double Degree Program](https://guc.edu.eg/en/featured_items/berlin_semester_abroad_program/double_degree_program.aspx) also expressly excludes advising students and requires applicants to be free of probation.

## 11. Public-policy gaps and remaining project decisions

### Limits of the public research

The public research alone does not establish:

- A fixed advising-specific credit table or numerical probation-load reduction. Requirement #59 establishes the project's table and 75% formula separately above.
- An exact numerical condition or automatic timeline for returning from advising to mainstream status.
- An unambiguous probation-entry GPA comparison. The project separately fixes the boundary at GPA ≥ 3.70.
- A mandatory timetable-conflict priority between repeated and mainstream courses. The TA-confirmed oldest-first project recommendation is not a published universal priority or an enforced selection order.
- A complete schedule-generation algorithm, course-count limit, or universal adviser-to-student ratio.
- Whether Spring entry or taking later-semester courses early automatically changes status, or how long that status lasts. The project's confirmed classification rules remain separately attributed above.
- An advising-specific exemption from add/drop rules or a separate maximum duration for advising status.

### Remaining project decisions

The following remain unspecified and must not be filled in with assumptions:

- Deadlines and overrides for processing and reopening. Creation's advising window and existing-draft editing/sharing access are confirmed above; the existing #40 student-request deadline remains separate.
- The standard allowance for semesters 1–2.
- How to determine that a student is graduating within one year for the #83 exception.
- What evidence establishes valid prior attendance for ambiguous academic records; do not treat registration alone or an unverified grade-code mapping as proof.
- The exact restricted CS/Math/Physics pairs that support a mandatory-removal request are not enumerated. They require Coordinator judgment rather than an invented automatic pair catalogue. Mandatory coverage and over-allowance omissions otherwise follow the confirmed rule above.
- Behavior if the Advisor edits after the student's final okay. No new rule is introduced for this case.

These gaps remain explicit rather than being converted into additional regulations or implementation claims.
