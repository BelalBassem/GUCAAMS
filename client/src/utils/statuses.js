// Every status the UI shows, and the tone StatusBadge draws it in.
// Never type a status string inline; import the constant from here.

import { SESSION_TYPES, SESSION_TYPE_LABELS } from './timetable.js'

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

// ---- Sprint 2. Values shared between dictionaries (PENDING, DRAFT ...) keep
// one label, so they have one STATUS_META entry.

// The two answers to a request, as components/DecisionDialog.jsx gives them.
export const DECISIONS = { APPROVE: 'approve', REJECT: 'reject' }

// A normal student's whole-schedule swap request (35-39). Only OPEN can be withdrawn.
export const SWAP_REQUEST_STATUS = {
  OPEN: 'OPEN',
  COMPLETED: 'COMPLETED',
  WITHDRAWN: 'WITHDRAWN',
  EXPIRED: 'EXPIRED',
}

// An advising student's slot-change request (40-48). Only PENDING can be withdrawn.
export const SLOT_CHANGE_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN',
}

// The Coordinator's decision on an extra-hours request (83-87, 95-96).
// The Advisor can withdraw it only while it is PENDING.
export const EXTRA_HOURS_DECISION = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN',
}

// How an approved extra-hours charge was settled (88-102, 127).
// GUC Room Finder (Sprint 3): whether a room is free in the chosen slot, and the
// statuses a room booking can have (ACTIVE and CANCELLED reuse the entries above).
export const ROOM_AVAILABILITY = {
  FREE: 'FREE',
  BUSY: 'BUSY',
}

export const ROOM_BOOKING_STATUS = {
  ACTIVE: 'ACTIVE',
  CANCELLED: 'CANCELLED',
  // Shown for an ACTIVE booking whose slot is over (the server sends `ended`).
  ENDED: 'ENDED',
}

// Project Team Finder (Sprint 3): open/full teams and join/invite request states.
export const TEAM_STATUS = {
  OPEN: 'OPEN',
  FULL: 'FULL',
}

export const TEAM_REQUEST_STATUS = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN',
  CANCELLED: 'CANCELLED',
}

// Lost & Found Hub (Sprint 3): an item stays FOUND until a claim is accepted, then
// CLAIMED; there is no expired status (the server hides items after five years).
// Claim statuses reuse the PENDING, ACCEPTED and REJECTED entries.
export const LOST_ITEM_STATUS = {
  FOUND: 'FOUND',
  CLAIMED: 'CLAIMED',
}

export const LOST_ITEM_CLAIM_STATUS = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
}

export const SETTLEMENT_STATUS = {
  AWAITING_PAYMENT_CHOICE: 'AWAITING_PAYMENT_CHOICE',
  PAID: 'PAID',
  DEFERRED_TO_NEXT_INSTALLMENT: 'DEFERRED_TO_NEXT_INSTALLMENT',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  REFUNDED: 'REFUNDED',
}

// The student's choice for an approved charge, and how "Pay now" is paid.
export const SETTLEMENT_OPTIONS = [
  { value: 'PAY_NOW', label: 'Pay now' },
  { value: 'NEXT_INSTALLMENT', label: 'Next installment' },
]

export const PAYMENT_METHODS = [
  { value: 'WALLET', label: 'Wallet' },
  { value: 'GATEWAY', label: 'Card (sandbox gateway)' },
]

// A graduation plan (103-115). Drafts are private to the Advisor who made them.
export const GRADUATION_PLAN_STATUS = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
}

// An AI Advisor Assistant run (Omar, Sprint 3 extra feature). FAILED shares the settlement label.
export const ASSISTANT_RUN_STATUS = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
}

// An exit-exam request inside a graduation plan (108, 112, 115).
export const EXIT_EXAM_STATUS = {
  NOT_REQUESTED: 'NOT_REQUESTED',
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
}

// Why an exit exam is requested (108), from server/models/exitExamRequestModel.js.
export const EXIT_EXAM_REASON_TYPES = [
  { value: 'NOT_OFFERED', label: 'Not offered before graduation' },
  { value: 'NO_VALID_PLACEMENT', label: 'No valid place in the plan' },
  { value: 'OTHER', label: 'Other reason' },
]
export const exitExamReasonLabel = (value) => EXIT_EXAM_REASON_TYPES.find((type) => type.value === value)?.label ?? value

// Why an Advisor asks to remove a course from the mandatory list (64).
export const REMOVAL_REASONS = [
  { value: 'MAKEUP_ELIGIBILITY', label: 'Wrong designation (makeup eligibility)' },
  { value: 'OVER_157_HOURS', label: 'More than 157 credit hours' },
  { value: 'RESTRICTED_PAIR', label: 'Restricted CS, Math or Physics pair' },
]
export const removalReasonLabel = (value) => REMOVAL_REASONS.find((reason) => reason.value === value)?.label ?? value

// What the schedule builder's validation reports (79). Each issue is BLOCKING
// (Ready and Process stay disabled) or a WARNING.
export const VALIDATION_ISSUE_TYPES = {
  MISSING_MANDATORY_COURSE: 'MISSING_MANDATORY_COURSE',
  MISSING_SLOT: 'MISSING_SLOT',
  PREREQUISITE: 'PREREQUISITE',
  UNPUBLISHED_OFFERING: 'UNPUBLISHED_OFFERING',
  CLASH: 'CLASH',
  CAPACITY: 'CAPACITY',
  CREDIT_HOURS: 'CREDIT_HOURS',
}

export const VALIDATION_SEVERITY = {
  BLOCKING: 'BLOCKING',
  WARNING: 'WARNING',
}

// Why Process is refused (81): the 409 PROCESS_BLOCKED blockers.
export const PROCESS_BLOCKERS = {
  PENDING_SLOT_CHANGE: 'PENDING_SLOT_CHANGE',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  PAYMENT_CHOICE: 'PAYMENT_CHOICE',
}

// Kinds of request awaiting action, for the pending-work dashboard (122). The values
// are the server's item types (server/controllers/pendingWorkService.js).
export const PENDING_REQUEST_TYPES = [
  { value: 'SLOT_CHANGE', label: 'Slot change' },
  { value: 'MANDATORY_REMOVAL', label: 'Mandatory-course removal' },
  { value: 'EXTRA_HOURS', label: 'Extra hours' },
  { value: 'EXTRA_HOURS_PAYMENT', label: 'Extra-hours payment choice' },
  { value: 'EXIT_EXAM', label: 'Exit exam' },
  { value: 'GRADUATION_PLAN', label: 'Graduation plan' },
  { value: 'SWAP_REQUEST', label: 'Schedule swap' },
]
export const pendingRequestTypeLabel = (value) => PENDING_REQUEST_TYPES.find((type) => type.value === value)?.label ?? value

// Who has to act on a pending-work item (the server's actionBy).
export const PENDING_ACTION_BY = {
  ADVISOR_OR_COORDINATOR: 'Advisor or Coordinator',
  COORDINATOR: 'Coordinator',
  STUDENT: 'Student',
  OTHER_STUDENTS: 'Another eligible student',
}

// In-app notification types (5, 117, 119-121), from server/models/notificationModel.js.
// category groups them for the Notifications filter (120); reminder marks the
// advising-deadline reminders the page highlights (121).
export const NOTIFICATION_CATEGORIES = [
  { value: 'SCHEDULE', label: 'Schedule' },
  { value: 'SWAPS', label: 'Schedule swaps' },
  { value: 'SLOT_CHANGES', label: 'Slot changes' },
  { value: 'EXTRA_HOURS', label: 'Extra hours and payments' },
  { value: 'GRADUATION', label: 'Graduation' },
  { value: 'REQUESTS', label: 'Requests to review' },
  { value: 'ADVISING', label: 'Advising' },
  { value: 'TEAMS', label: 'Team Finder' },
  { value: 'REMINDERS', label: 'Deadline reminders' },
  { value: 'GENERAL', label: 'General' },
]
const N = (label, category, icon, extra = {}) => ({ label, category, icon, ...extra })
export const NOTIFICATION_TYPES = {
  GENERAL: N('General', 'GENERAL', 'bell'),
  ADVISING_STUDENT_ASSIGNED: N('Advising student assigned', 'ADVISING', 'users'),
  SLOT_CHANGE_SUBMITTED: N('Slot-change request submitted', 'SLOT_CHANGES', 'inbox'),
  SLOT_CHANGE_WITHDRAWN: N('Slot-change request withdrawn', 'SLOT_CHANGES', 'inbox'),
  SWAP_REQUEST_OPENED: N('Swap request opened', 'SWAPS', 'swap'),
  SWAP_REQUEST_COMPLETED: N('Swap completed', 'SWAPS', 'swap'),
  SCHEDULE_READY_FOR_REVIEW: N('Schedule ready for review', 'SCHEDULE', 'eye'),
  SCHEDULE_PROCESSED: N('Schedule processed', 'SCHEDULE', 'calendar'),
  SCHEDULE_REOPENED: N('Schedule reopened', 'SCHEDULE', 'calendar'),
  SLOT_CHANGE_APPROVED: N('Slot change approved', 'SLOT_CHANGES', 'check'),
  SLOT_CHANGE_REJECTED: N('Slot change rejected', 'SLOT_CHANGES', 'x'),
  EXTRA_HOURS_APPROVED: N('Extra hours approved', 'EXTRA_HOURS', 'clock'),
  EXTRA_HOURS_REJECTED: N('Extra hours rejected', 'EXTRA_HOURS', 'clock'),
  EXTRA_HOURS_PAID: N('Payment received', 'EXTRA_HOURS', 'card'),
  EXTRA_HOURS_DEFERRED: N('Added to next installment', 'EXTRA_HOURS', 'receipt'),
  GRADUATION_PLAN_ACCEPTED: N('Graduation plan accepted', 'GRADUATION', 'flag'),
  GRADUATION_PLAN_REJECTED: N('Graduation plan returned', 'GRADUATION', 'flag'),
  EXIT_EXAM_APPROVED: N('Exit exam approved', 'GRADUATION', 'cap'),
  EXIT_EXAM_REJECTED: N('Exit exam rejected', 'GRADUATION', 'cap'),
  GRADUATION_PLAN_SUBMITTED: N('Graduation plan submitted', 'REQUESTS', 'flag'),
  EXIT_EXAM_REQUESTED: N('Exit exam requested', 'REQUESTS', 'cap'),
  MANDATORY_REMOVAL_REQUESTED: N('Mandatory-course removal requested', 'REQUESTS', 'clipboard'),
  EXTRA_HOURS_REQUESTED: N('Extra hours requested', 'REQUESTS', 'clock'),
  ADVISING_DEADLINE_REMINDER: N('Advising deadline reminder', 'REMINDERS', 'alert', { reminder: true }),
  TEAM_JOIN_REQUESTED: N('Team join request', 'TEAMS', 'users'),
  TEAM_REQUEST_ACCEPTED: N('Team request accepted', 'TEAMS', 'check'),
  TEAM_REQUEST_REJECTED: N('Team request not accepted', 'TEAMS', 'x'),
  TEAM_INVITE_RECEIVED: N('Team invite', 'TEAMS', 'users'),
  TEAM_INVITE_DECLINED: N('Team invite declined', 'TEAMS', 'x'),
  TEAM_FULL: N('Team complete', 'TEAMS', 'check-circle'),
}
export const notificationTypeMeta = (type) => NOTIFICATION_TYPES[type] ?? NOTIFICATION_TYPES.GENERAL

// What an entry of the schedule activity history records (123-126): the server
// writes an entry only when a schedule is processed (81) or reopened (82).
export const SCHEDULE_ACTIONS = [
  { value: 'PROCESSED', label: 'Processed' },
  { value: 'REOPENED', label: 'Reopened' },
]
export const scheduleActionLabel = (value) => SCHEDULE_ACTIONS.find((action) => action.value === value)?.label ?? value

// A course's lecture, tutorial and lab, as options for a select or a filter.
export const COMPONENT_TYPES = Object.values(SESSION_TYPES).map((value) => ({ value, label: SESSION_TYPE_LABELS[value] }))

const S = (label, tone) => ({ label, tone })

export const STATUS_META = {
  SCHEDULE_INVALID: S('Schedule needs validation fixes', TONES.WARNING),
  [ASSISTANT_RUN_STATUS.QUEUED]: S('Waiting for the model', TONES.OUTLINE),
  [ASSISTANT_RUN_STATUS.RUNNING]: S('Working', TONES.REVIEW),
  [ASSISTANT_RUN_STATUS.SUCCEEDED]: S('Done', TONES.SUCCESS),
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

  // Sprint 2. PENDING, APPROVED, REJECTED, DRAFT, AWAITING_PAYMENT_CHOICE and
  // DEFERRED_TO_NEXT_INSTALLMENT already have their entry above.
  [SWAP_REQUEST_STATUS.OPEN]: S('Open', TONES.WARNING),
  [SWAP_REQUEST_STATUS.COMPLETED]: S('Completed', TONES.SUCCESS),
  [SWAP_REQUEST_STATUS.WITHDRAWN]: S('Withdrawn', TONES.NEUTRAL),
  [SWAP_REQUEST_STATUS.EXPIRED]: S('Expired', TONES.OUTLINE),

  [SETTLEMENT_STATUS.PAID]: S('Paid', TONES.SUCCESS),
  [SETTLEMENT_STATUS.FAILED]: S('Failed', TONES.DANGER),
  [SETTLEMENT_STATUS.CANCELLED]: S('Cancelled', TONES.NEUTRAL),
  [SETTLEMENT_STATUS.REFUNDED]: S('Refunded', TONES.OUTLINE),

  [GRADUATION_PLAN_STATUS.SUBMITTED]: S('Submitted', TONES.REVIEW),
  [GRADUATION_PLAN_STATUS.ACCEPTED]: S('Accepted', TONES.SUCCESS),

  [EXIT_EXAM_STATUS.NOT_REQUESTED]: S('Not requested', TONES.NEUTRAL),

  [VALIDATION_ISSUE_TYPES.MISSING_MANDATORY_COURSE]: S('Missing mandatory course', TONES.DANGER),
  [VALIDATION_ISSUE_TYPES.MISSING_SLOT]: S('Missing slot', TONES.WARNING),
  [VALIDATION_ISSUE_TYPES.PREREQUISITE]: S('Prerequisite not met', TONES.DANGER),
  [VALIDATION_ISSUE_TYPES.UNPUBLISHED_OFFERING]: S('Unpublished offering', TONES.DANGER),
  [VALIDATION_ISSUE_TYPES.CLASH]: S('Time clash', TONES.DANGER),
  [VALIDATION_ISSUE_TYPES.CAPACITY]: S('No seats left', TONES.DANGER),
  [VALIDATION_ISSUE_TYPES.CREDIT_HOURS]: S('Credit hours', TONES.WARNING),

  [VALIDATION_SEVERITY.BLOCKING]: S('Blocking', TONES.DANGER),
  [VALIDATION_SEVERITY.WARNING]: S('Warning', TONES.WARNING),

  [ROOM_AVAILABILITY.FREE]: S('Free', TONES.SUCCESS),
  [ROOM_AVAILABILITY.BUSY]: S('Busy', TONES.NEUTRAL),
  [ROOM_BOOKING_STATUS.ENDED]: S('Ended', TONES.OUTLINE),

  [TEAM_STATUS.FULL]: S('Full', TONES.DONE),

  [LOST_ITEM_STATUS.FOUND]: S('Found', TONES.READY),
  [LOST_ITEM_STATUS.CLAIMED]: S('Claimed', TONES.DONE),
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

// Grouped so the filter and the list read as three kinds of reason, not eight
// long sentences. shortLabel is used where space is tight (table cells, pills).
export const ADVISING_REASON_GROUPS = {
  PERFORMANCE: 'Academic performance',
  PLAN: 'Study plan',
  ADMISSION: 'Major and admission',
}
export const ADVISING_REASONS = [
  { value: 'PROBATION', label: 'Probation', shortLabel: 'Probation', group: ADVISING_REASON_GROUPS.PERFORMANCE },
  { value: 'FAILED_COURSES', label: 'Three or more overdue unpassed courses', shortLabel: 'Overdue courses', group: ADVISING_REASON_GROUPS.PERFORMANCE },
  { value: 'PREREQUISITE_BLOCKED', label: 'Overdue prerequisite blocks progression', shortLabel: 'Blocked prerequisite', group: ADVISING_REASON_GROUPS.PERFORMANCE },
  { value: 'UNATTENDED_COURSES', label: 'Unattended courses', shortLabel: 'Unattended courses', group: ADVISING_REASON_GROUPS.PERFORMANCE },
  { value: 'ADVANCED_COURSES', label: 'Courses taken ahead of the curriculum', shortLabel: 'Ahead of curriculum', group: ADVISING_REASON_GROUPS.PLAN },
  { value: 'SPRING_INTAKE', label: 'Spring intake', shortLabel: 'Spring intake', group: ADVISING_REASON_GROUPS.PLAN },
  { value: 'UNDECLARED_MAJOR', label: 'Undeclared CS or DMET major', shortLabel: 'Undeclared major', group: ADVISING_REASON_GROUPS.ADMISSION },
  { value: 'TRANSFER', label: 'Transfer from another major or university', shortLabel: 'Transfer', group: ADVISING_REASON_GROUPS.ADMISSION },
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
