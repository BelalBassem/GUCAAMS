# GUC Cairo Advising Rules and Regulations

Compiled: 8 October 2026.

## Confirmed project implementation rules — 9 October 2026

These user-confirmed backend rules take precedence for this project. They are not revisions to the published university policies quoted below.

- Probation advising begins when unrounded course-hour-weighted GPA exceeds 3.7. F/FF/FA/FX/FC/ABS each have value 5.0; F/FF/FA/FX allow makeup, FC/ABS do not.
- Three distinct required/registered courses unpassed after their original second-makeup cycle cause FAILED_COURSES advising. Winter 2026's cycle ends at Summer Makeup 2027. The published first-makeup trigger below is not the project's configured trigger.
- Missing registrations, early drops, attendance failures and missed semesters contribute through their courses to that same threshold, without separate reasons. Unregistered courses have no fabricated grade or AcademicRecord.
- One overdue unpassed prerequisite independently causes PREREQUISITE_BLOCKED when it blocks a required current-semester course without approval. Coursework A+ through D requires explicit assigned-advisor approval; instructor exemptions are recorded. Registration approvals remain required during the first year.
- Intake prefixes repeat Winter/Spring/Summer. Prefix modulo 3 equal to 2 causes SPRING_INTAKE; Winter/Summer alone does not. The current anchor is 70 = Winter 2026.
- Later-curriculum courses taken early cause ADVANCED_COURSES. Multiple reasons coexist. Corrections resolve calculated reasons while retaining history, and never automatically return a student to normal.

See [the backend standing handoff](server/STUDENT_STANDING_HANDOFF.md) for models, APIs, commands, demonstration calendar dates and rollout. Fees, load limits, exclusion, improvement and advising schedule construction remain outside this implementation.

This document collects the explicitly stated advising rules from the supplied research and the two additional cases confirmed by the user. Public GUC policies, faculty-specific practices, and user-confirmed cases retain their source and scope. It covers undergraduate advising at the German University in Cairo.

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

The numerical probation-entry condition is not treated as a confirmed rule here: the supplied research identifies conflicting wording about the direction of the GPA comparison. No replacement comparison is inferred.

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

## 11. Rules not established by the supplied material

The supplied research and user additions do not establish:

- A fixed minimum or maximum advising credit allowance, or a credit table based on failures or GPA.
- An exact numerical condition or automatic timeline for returning from advising to mainstream status.
- An unambiguous probation-entry GPA comparison.
- A mandatory timetable-conflict priority between repeated and mainstream courses.
- A complete schedule-generation algorithm, course-count limit, or universal adviser-to-student ratio.
- Whether Spring entry or taking later-semester courses early automatically changes status, or how long that status lasts.
- An advising-specific exemption from add/drop rules or a separate maximum duration for advising status.

These remain unspecified rather than being converted into additional regulations.
