// Every status the UI shows, and the tone StatusBadge draws it in.
// Never type a status string inline; import the constant from here.

// Tones map to the badge styles in components/StatusBadge.jsx.
export const TONES = {
  NEUTRAL: 'neutral',
  WARNING: 'warning',
  REVIEW: 'review',
  READY: 'ready',
  DONE: 'done',
  SUCCESS: 'success',
  DANGER: 'danger',
  OUTLINE: 'outline',
}

// Advising-student workflow (calculated by the system, never editable).
// The frontend shows NOT_STARTED until this workflow is implemented.
export const ADVISING_STATUS = {
  NOT_STARTED: 'NOT_STARTED',
  DRAFT: 'DRAFT',
  READY_FOR_STUDENT_REVIEW: 'READY_FOR_STUDENT_REVIEW',
  CHANGE_REQUEST_PENDING: 'CHANGE_REQUEST_PENDING',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  AWAITING_PAYMENT_CHOICE: 'AWAITING_PAYMENT_CHOICE',
  DEFERRED_TO_NEXT_INSTALLMENT: 'DEFERRED_TO_NEXT_INSTALLMENT',
  READY_TO_PROCESS: 'READY_TO_PROCESS',
  PROCESSED: 'PROCESSED',
  REOPENED: 'REOPENED',
}

// Normal-student workflow. Only assignment states are currently implemented;
// swap states are retained for future workflows.
export const NORMAL_STATUS = {
  NO_SCHEDULE_YET: 'NO_SCHEDULE_YET',
  SCHEDULE_ASSIGNED: 'SCHEDULE_ASSIGNED',
  SWAP_REQUEST_OPEN: 'SWAP_REQUEST_OPEN',
  SWAP_COMPLETED: 'SWAP_COMPLETED',
  SWAP_WITHDRAWN: 'SWAP_WITHDRAWN',
  SWAP_EXPIRED: 'SWAP_EXPIRED',
}

export const ACCOUNT_STATUS = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
}

export const PUBLICATION_STATUS = {
  PUBLISHED: 'PUBLISHED',
  UNPUBLISHED: 'UNPUBLISHED',
}

// A standard schedule template for a study group.
export const TEMPLATE_STATUS = {
  DRAFT: 'DRAFT',
  PUBLISHED: 'PUBLISHED',
}

// Sprint 2 request decisions; listed now so the dictionary stays in one place.
export const REQUEST_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
}

export const TERM_STATUS = {
  UPCOMING: 'UPCOMING',
  ACTIVE_TERM: 'ACTIVE_TERM',
  // Inside its dates, but an administrator has not switched it on.
  NOT_ACTIVE: 'NOT_ACTIVE',
  CLOSED: 'CLOSED',
}

export const ACADEMIC_STANDING = {
  GOOD_STANDING: 'GOOD_STANDING',
  PROBATION: 'PROBATION',
}

const S = (label, tone) => ({ label, tone })

export const STATUS_META = {
  [ADVISING_STATUS.NOT_STARTED]: S('Not Started', TONES.NEUTRAL),
  [ADVISING_STATUS.DRAFT]: S('Draft', TONES.WARNING),
  [ADVISING_STATUS.READY_FOR_STUDENT_REVIEW]: S('Ready for Student Review', TONES.REVIEW),
  [ADVISING_STATUS.CHANGE_REQUEST_PENDING]: S('Change Request Pending', TONES.WARNING),
  [ADVISING_STATUS.PENDING_APPROVAL]: S('Pending Approval', TONES.WARNING),
  [ADVISING_STATUS.AWAITING_PAYMENT_CHOICE]: S('Awaiting Payment Choice', TONES.WARNING),
  [ADVISING_STATUS.DEFERRED_TO_NEXT_INSTALLMENT]: S('Deferred to Next Installment', TONES.OUTLINE),
  [ADVISING_STATUS.READY_TO_PROCESS]: S('Ready to Process', TONES.READY),
  [ADVISING_STATUS.PROCESSED]: S('Processed', TONES.DONE),
  [ADVISING_STATUS.REOPENED]: S('Reopened', TONES.OUTLINE),

  [NORMAL_STATUS.NO_SCHEDULE_YET]: S('No Schedule Yet', TONES.NEUTRAL),
  [NORMAL_STATUS.SCHEDULE_ASSIGNED]: S('Schedule Assigned', TONES.SUCCESS),
  [NORMAL_STATUS.SWAP_REQUEST_OPEN]: S('Swap Request Open', TONES.WARNING),
  [NORMAL_STATUS.SWAP_COMPLETED]: S('Swap Completed', TONES.SUCCESS),
  [NORMAL_STATUS.SWAP_WITHDRAWN]: S('Swap Withdrawn', TONES.NEUTRAL),
  [NORMAL_STATUS.SWAP_EXPIRED]: S('Swap Expired', TONES.NEUTRAL),

  [ACCOUNT_STATUS.ACTIVE]: S('Active', TONES.SUCCESS),
  [ACCOUNT_STATUS.INACTIVE]: S('Inactive', TONES.NEUTRAL),

  [PUBLICATION_STATUS.PUBLISHED]: S('Published', TONES.SUCCESS),
  [PUBLICATION_STATUS.UNPUBLISHED]: S('Unpublished', TONES.NEUTRAL),

  [REQUEST_STATUS.PENDING]: S('Pending', TONES.WARNING),
  [REQUEST_STATUS.APPROVED]: S('Approved', TONES.SUCCESS),
  [REQUEST_STATUS.REJECTED]: S('Rejected', TONES.DANGER),

  [TERM_STATUS.UPCOMING]: S('Upcoming', TONES.NEUTRAL),
  [TERM_STATUS.ACTIVE_TERM]: S('Active', TONES.SUCCESS),
  [TERM_STATUS.NOT_ACTIVE]: S('Not active', TONES.WARNING),
  [TERM_STATUS.CLOSED]: S('Closed', TONES.OUTLINE),

  [ACADEMIC_STANDING.GOOD_STANDING]: S('Good Standing', TONES.SUCCESS),
  [ACADEMIC_STANDING.PROBATION]: S('Probation', TONES.WARNING),
}

export function statusMeta(status) {
  return STATUS_META[status] ?? S(status ? String(status) : 'Unknown', TONES.NEUTRAL)
}

export function statusLabel(status) {
  return statusMeta(status).label
}

// Options for a FilterBar filter built from one of the dictionaries above.
export function statusOptions(dictionary) {
  return Object.values(dictionary).map((value) => ({ value, label: statusLabel(value) }))
}

export const ADVISING_REASONS = [
  { value: 'PROBATION', label: 'Probation' },
  { value: 'FAILED_COURSES', label: 'Three or more overdue unpassed courses' },
  { value: 'SPRING_INTAKE', label: 'Spring intake' },
  { value: 'PREREQUISITE_BLOCKED', label: 'Overdue prerequisite blocks progression' },
  { value: 'ADVANCED_COURSES', label: 'Courses taken ahead of the curriculum' },
  { value: 'UNATTENDED_COURSES', label: 'Unattended courses' },
  { value: 'UNDECLARED_MAJOR', label: 'Undeclared CS or DMET major' },
  { value: 'TRANSFER', label: 'Transfer from another major or university' },
]

export const NO_ADVISING_REASON = 'NO_CURRENT_REASON'
export const advisingReasonLabel = (value) => ADVISING_REASONS.find((reason) => reason.value === value)?.label ?? value

export const MAJORS = [
  { value: 'CS', label: 'CS' },
  { value: 'DMET', label: 'DMET' },
]

export const COURSE_TYPES = [
  { value: 'CORE', label: 'Core' },
  { value: 'ELECTIVE', label: 'Elective' },
  { value: 'HUMA', label: 'Huma' },
]

// The seasons an academic term can have. Each is its own season: a makeup
// or a summer round is not the semester it follows. A term's name is the
// label and a year: "Summer Round 1 2027".
export const TERM_SEASONS = [
  { value: 'SPRING', label: 'Spring' },
  { value: 'WINTER', label: 'Winter' },
  { value: 'SUMMER_ROUND_1', label: 'Summer Round 1' },
  { value: 'SUMMER_ROUND_2', label: 'Summer Round 2' },
  { value: 'SUMMER_MAKEUP', label: 'Summer Makeup' },
  { value: 'SPRING_MAKEUP', label: 'Spring Makeup' },
]

export const SEASONS = [
  { value: 'WINTER', label: 'Winter' },
  { value: 'SPRING', label: 'Spring' },
  { value: 'SUMMER', label: 'Summer' },
]

// Semesters of the MET programmes.
export const SEMESTERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
