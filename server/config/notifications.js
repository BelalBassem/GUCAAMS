import Notification from '../models/notificationModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';

// Saves one in-app notification for one user (#117-121).
// Call it after the main action is saved. A failed notification only writes to the log:
// it never fails or undoes the action that triggered it. Returns the notification, or null.
export async function notifyUser({ recipient, type, title, message, link }) {
  try {
    return await Notification.create({ recipient, type, title, message, link });
  } catch (error) {
    console.error(`Notification "${type}" to user ${recipient} failed:`, error.message);
    return null;
  }
}

const COMPONENT_LABELS = { LECTURE: 'lecture', TUTORIAL: 'tutorial', LAB: 'lab' };

// #119 - Tells the student's assigned advisor that a slot-change request was submitted (#40)
// or withdrawn (#42). A student without an assigned advisor notifies nobody.
export async function notifyAdvisorOfSlotChange(action, student, request) {
  // Reassignment can happen after submission. Historical request ownership must not
  // decide who receives a notification about the student's current work.
  let advisor;
  try {
    const current = await User.findById(student._id).select('assignedAdvisor').lean();
    if (!current?.assignedAdvisor) return null;
    advisor = await User.findOne({ _id: current.assignedAdvisor, role: 'advisor', isActive: true }).select('_id').lean();
  } catch (error) {
    console.error('Advisor notification lookup failed:', error.message);
    return null;
  }
  if (!advisor) return null;
  const who = student.studentId ? `${student.fullName} (${student.studentId})` : student.fullName;
  const what = `the ${request.courseCode} ${COMPONENT_LABELS[request.componentType]}`;
  const submitted = action === 'SUBMITTED';
  return notifyUser({
    recipient: advisor._id,
    type: submitted ? 'SLOT_CHANGE_SUBMITTED' : 'SLOT_CHANGE_WITHDRAWN',
    title: submitted ? 'New slot-change request' : 'Slot-change request withdrawn',
    message: submitted ? `${who} requested a change to ${what}.` : `${who} withdrew the request to change ${what}.`,
    link: `/slot-change-requests/${request._id}`,
  });
}

// ---- #117: notifications to students about their own requests and schedule.
// Each helper is called after its action is saved, so a failed notification never undoes it.
// Links are the student's frontend pages (client/src/routes/routeConfig.js).

const withNote = (text, note) => (typeof note === 'string' && note.trim() ? `${text} Note: ${note.trim()}` : text);
const pair = ({ groupNumber, tutorialNumber }) => `group ${groupNumber}, tutorial ${tutorialNumber}`;
const capitalize = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

function notifyStudent(recipient, type, title, message, link) {
  if (!recipient) return null;
  return notifyUser({ recipient, type, title, message, link });
}

// #35 - Confirms to the requester that their swap request is open. Other students are not told.
export function notifySwapOpened(requesterId) {
  return notifyStudent(requesterId, 'SWAP_REQUEST_OPENED', 'Swap request opened',
    'Your schedule swap request is open. You will be notified when another student takes it.', '/swap');
}

// #37 - Both students of a completed swap learn their new group. Neither is told who the other is.
export async function notifySwapCompleted({ requesterId, completerId, requesterNewAssignment, completerNewAssignment }) {
  await notifyStudent(requesterId, 'SWAP_REQUEST_COMPLETED', 'Swap completed',
    `Another student took your swap request. You are now in ${pair(requesterNewAssignment)}.`, '/swap');
  await notifyStudent(completerId, 'SWAP_REQUEST_COMPLETED', 'Swap completed',
    `You completed a schedule swap. You are now in ${pair(completerNewAssignment)}.`, '/swap');
}

// #80, #81, #82 - Changes to the advising student's schedule status.
const SCHEDULE_MESSAGES = {
  READY_FOR_STUDENT_REVIEW: ['SCHEDULE_READY_FOR_REVIEW', 'Your schedule is ready for review',
    'Your advisor shared your schedule. Review it and request any slot changes before the advising deadline.'],
  PROCESSED: ['SCHEDULE_PROCESSED', 'Your schedule is final',
    'Your schedule has been processed. You can now view and download your final schedule.'],
  REOPENED: ['SCHEDULE_REOPENED', 'Your schedule was reopened',
    'Your schedule was reopened for changes and is hidden until it is ready for review again.'],
};
export function notifyScheduleStatus(action, studentId, reason = null) {
  const [type, title, message] = SCHEDULE_MESSAGES[action];
  const text = action === 'REOPENED' && reason ? `${message} Reason: ${reason}` : message;
  return notifyStudent(studentId, type, title, text, '/schedule');
}

// #48 - The student's slot-change request was decided. `request` is the decision's response shape.
export function notifySlotChangeDecision(request) {
  const what = `the ${request.course.code} ${COMPONENT_LABELS[request.componentType]}`;
  if (request.status === 'APPROVED') {
    const slot = request.response?.replacementSlots?.[0];
    const where = slot ? ` Your new meeting is ${capitalize(slot.day)}, slot ${slot.slot}.` : '';
    return notifyStudent(request.student.id, 'SLOT_CHANGE_APPROVED', 'Slot change approved',
      withNote(`Your request to change ${what} was approved.${where}`, request.response?.note), '/requests');
  }
  return notifyStudent(request.student.id, 'SLOT_CHANGE_REJECTED', 'Slot change rejected',
    withNote(`Your request to change ${what} was rejected.`, request.response?.note), '/requests');
}

// #87 - A Coordinator decided the extra-hours request made for the student.
export function notifyExtraHoursDecision({ studentId, status, totalHours, note }) {
  const hours = `${totalHours} extra credit hour${totalHours === 1 ? '' : 's'}`;
  if (status === 'APPROVED') {
    return notifyStudent(studentId, 'EXTRA_HOURS_APPROVED', 'Extra hours approved',
      withNote(`Your request for ${hours} was approved. Choose how to pay on the Extra-hours Payment page.`, note), '/extra-hours');
  }
  return notifyStudent(studentId, 'EXTRA_HOURS_REJECTED', 'Extra hours rejected',
    withNote(`Your request for ${hours} was rejected.`, note), '/extra-hours');
}

// Coordinator decision on a student's extra-hours cancellation request (Mazen).
export function notifyExtraHoursCancellationDecision({ studentId, status, totalHours, note }) {
  const hours = `${totalHours} extra credit hour${totalHours === 1 ? '' : 's'}`;
  if (status === 'APPROVED') {
    return notifyStudent(studentId, 'EXTRA_HOURS_CANCELLATION_APPROVED', 'Extra-hours cancellation approved',
      withNote(`Your request to cancel ${hours} was approved and the allocated courses were removed from your schedule.`, note), '/extra-hours');
  }
  return notifyStudent(studentId, 'EXTRA_HOURS_CANCELLATION_REJECTED', 'Extra-hours cancellation rejected',
    withNote(`Your request to cancel ${hours} was rejected.`, note), '/extra-hours');
}

// #91 - Payment received. Called after the charge is saved as PAID: wallet payments now, and
// the Paymob return check once it reaches main. `charge` is the payment's charge view.
export function notifyExtraHoursPaid(studentId, charge, receiptId) {
  const receipt = receiptId ? ` Receipt: ${receiptId}.` : '';
  return notifyStudent(studentId, 'EXTRA_HOURS_PAID', 'Payment received',
    `We received your payment of EGP ${charge.totalAmount} for ${charge.totalHours} extra credit hours.${receipt}`, '/extra-hours');
}

// #91, #93 - The card payment was declined by the gateway; the student can retry or choose another option.
export function notifyExtraHoursPaymentDeclined(studentId, charge) {
  return notifyStudent(studentId, 'EXTRA_HOURS_PAYMENT_DECLINED', 'Payment declined',
    `Your card payment of EGP ${charge.totalAmount} for ${charge.totalHours} extra credit hours was declined. You can try again or choose another option.`, '/extra-hours');
}

// #102 - Staff refunded a paid charge to the student's wallet.
export function notifyExtraHoursRefunded(studentId, charge) {
  return notifyStudent(studentId, 'EXTRA_HOURS_REFUNDED', 'Payment refunded',
    `Your payment of EGP ${charge.totalAmount} was refunded to your wallet.`, '/extra-hours');
}

// #102 - Staff cancelled an unpaid deferred charge.
export function notifyExtraHoursDeferredCancelled(studentId, charge) {
  return notifyStudent(studentId, 'EXTRA_HOURS_DEFERRED_CANCELLED', 'Deferred charge cancelled',
    `The EGP ${charge.totalAmount} added to your next installment was cancelled.`, '/extra-hours');
}

// #92 - The amount was added to the student's next installment.
export function notifyExtraHoursDeferred(studentId, charge) {
  const installment = charge.installment ? ` (${charge.installment})` : '';
  return notifyStudent(studentId, 'EXTRA_HOURS_DEFERRED', 'Added to your next installment',
    `EGP ${charge.totalAmount} for ${charge.totalHours} extra credit hours will be added to your next installment${installment}.`, '/extra-hours');
}

// #113 - A Coordinator accepted the student's graduation plan, or returned it to the advisor.
export function notifyGraduationPlanDecision({ studentId, decision, note }) {
  if (decision === 'ACCEPTED') {
    return notifyStudent(studentId, 'GRADUATION_PLAN_ACCEPTED', 'Graduation plan accepted',
      withNote('Your graduation plan was accepted.', note), '/graduation-plan');
  }
  return notifyStudent(studentId, 'GRADUATION_PLAN_REJECTED', 'Graduation plan returned',
    withNote('Your graduation plan was returned to your advisor for changes.', note), '/graduation-plan');
}

// #109 - A Coordinator decided the exit-exam request made for the student.
export function notifyExitExamDecision({ studentId, decision, courseCode, note }) {
  const subject = courseCode ? `Your exit-exam request for ${courseCode}` : 'Your exit-exam request';
  const approved = decision === 'APPROVED';
  return notifyStudent(studentId, approved ? 'EXIT_EXAM_APPROVED' : 'EXIT_EXAM_REJECTED',
    approved ? 'Exit exam approved' : 'Exit exam rejected',
    withNote(`${subject} was ${approved ? 'approved' : 'rejected'}.`, note), '/graduation-plan');
}

// ---- #120: notifications to coordinators when a request needs their action.
// Every active coordinator is told, because any coordinator can decide any of these requests.
// Links are the coordinator's frontend pages (client/src/routes/routeConfig.js); exit exams are reviewed
// from the graduation-plans pages.

const COORDINATOR_REQUESTS = {
  GRADUATION_PLAN_SUBMITTED: {
    title: 'Graduation plan submitted',
    message: ({ advisor, student }) => `${advisor} submitted a graduation plan for ${student}.`,
    link: (id) => `/graduation-plans/${id}`,
  },
  EXIT_EXAM_REQUESTED: {
    title: 'Exit-exam request',
    message: ({ advisor, student, course }) => `${advisor} requested an exit exam${course ? ` in ${course}` : ''} for ${student}.`,
    link: () => '/graduation-plans',
  },
  MANDATORY_REMOVAL_REQUESTED: {
    title: 'Mandatory-course removal request',
    message: ({ advisor, student, course }) => `${advisor} requested removing ${course ?? 'a mandatory course'} from ${student}'s schedule.`,
    link: (id) => `/mandatory-removal-requests/${id}`,
  },
  EXTRA_HOURS_REQUESTED: {
    title: 'Extra-hours request',
    message: ({ advisor, student, hours }) => `${advisor} requested ${hours} extra credit hour${hours === 1 ? '' : 's'} for ${student}.`,
    link: (id) => `/extra-hours-requests/${id}`,
  },
  EXTRA_HOURS_CANCELLATION_REQUESTED: {
    title: 'Extra-hours cancellation request',
    message: ({ student, hours }) => `${capitalize(student)} requested cancelling ${hours} extra credit hour${hours === 1 ? '' : 's'}.`,
    link: (id) => `/extra-hours-requests/${id}`,
  },
};

// Never throws: a failed lookup or write is logged and returns [], so the request that triggered it is kept.
export async function notifyCoordinators(type, { requestId, studentId, advisor, courseId = null, hours = null }) {
  try {
    const kind = COORDINATOR_REQUESTS[type];
    const [coordinators, student, course] = await Promise.all([
      User.find({ role: 'coordinator', isActive: { $ne: false } }).select('_id').lean(),
      User.findById(studentId).select('fullName studentId').lean(),
      courseId ? Course.findById(courseId).select('code').lean() : null,
    ]);
    if (!coordinators.length) return [];
    const message = kind.message({
      advisor: advisor?.fullName ? `Advisor ${advisor.fullName}` : 'An advisor',
      student: student ? (student.studentId ? `${student.fullName} (${student.studentId})` : student.fullName) : 'a student',
      course: course?.code ?? null, hours,
    });
    return await Notification.insertMany(coordinators.map(({ _id }) => ({
      recipient: _id, type, title: kind.title, message, link: kind.link(requestId),
    })));
  } catch (error) {
    console.error(`Coordinator notification "${type}" failed:`, error.message);
    return [];
  }
}

// Team Finder (Sprint 3) - told after the team action commits; best-effort like the rest.
// `who` is the other student's display name, `courseCode` names the course board.
const TEAM_LINK = '/teams';
const studentLabel = (student) => (student?.studentId ? `${student.fullName} (${student.studentId})` : student?.fullName ?? 'A student');

export function notifyTeamJoinRequested(leaderId, student, courseCode) {
  return notifyUser({ recipient: leaderId, type: 'TEAM_JOIN_REQUESTED', title: 'New join request',
    message: `${studentLabel(student)} asked to join your ${courseCode} team.`, link: TEAM_LINK });
}

export function notifyTeamJoinAccepted(studentId, courseCode) {
  return notifyUser({ recipient: studentId, type: 'TEAM_REQUEST_ACCEPTED', title: 'Join request accepted',
    message: `You joined a ${courseCode} team.`, link: TEAM_LINK });
}

export function notifyTeamInviteAccepted(leaderId, student, courseCode) {
  return notifyUser({ recipient: leaderId, type: 'TEAM_REQUEST_ACCEPTED', title: 'Invite accepted',
    message: `${studentLabel(student)} accepted your invite and joined your ${courseCode} team.`, link: TEAM_LINK });
}

export function notifyTeamJoinRejected(studentId, courseCode) {
  return notifyUser({ recipient: studentId, type: 'TEAM_REQUEST_REJECTED', title: 'Join request not accepted',
    message: `Your request to join a ${courseCode} team was not accepted.`, link: TEAM_LINK });
}

export function notifyTeamInviteReceived(studentId, leader, courseCode) {
  return notifyUser({ recipient: studentId, type: 'TEAM_INVITE_RECEIVED', title: 'Team invite',
    message: `${studentLabel(leader)} invited you to their ${courseCode} team.`, link: TEAM_LINK });
}

export function notifyTeamInviteDeclined(leaderId, student, courseCode) {
  return notifyUser({ recipient: leaderId, type: 'TEAM_INVITE_DECLINED', title: 'Invite declined',
    message: `${studentLabel(student)} declined your invite to your ${courseCode} team.`, link: TEAM_LINK });
}

export async function notifyTeamFull(memberIds, courseCode) {
  const sent = [];
  for (const recipient of memberIds) {
    sent.push(await notifyUser({ recipient, type: 'TEAM_FULL', title: 'Team complete',
      message: `Your ${courseCode} team is now full.`, link: TEAM_LINK }));
  }
  return sent;
}
