import mongoose from 'mongoose';

// What a notification is about, so the frontend can filter and show an icon (#117-121).
// Notifications saved before these codes existed read as GENERAL.
export const NOTIFICATION_TYPES = [
  'GENERAL',
  'ADVISING_STUDENT_ASSIGNED', // #119
  'SLOT_CHANGE_SUBMITTED', // #119 (sent by #40)
  'SLOT_CHANGE_WITHDRAWN', // #119 (sent by #42)
  // #117 - sent to students
  'SWAP_REQUEST_OPENED', // #35
  'SWAP_REQUEST_COMPLETED', // #37, to the requester and the student who took it
  'SCHEDULE_READY_FOR_REVIEW', // #80
  'SLOT_CHANGE_APPROVED', // #48
  'SLOT_CHANGE_REJECTED', // #48
  'SCHEDULE_PROCESSED', // #81
  'SCHEDULE_REOPENED', // #82
  'EXTRA_HOURS_APPROVED', // #87
  'EXTRA_HOURS_REJECTED', // #87
  'EXTRA_HOURS_CANCELLATION_APPROVED',
  'EXTRA_HOURS_CANCELLATION_REJECTED',
  'EXTRA_HOURS_PAID', // #91
  'EXTRA_HOURS_PAYMENT_DECLINED', // #91, a declined card payment
  'EXTRA_HOURS_DEFERRED', // #92
  'EXTRA_HOURS_REFUNDED', // #102, a paid charge refunded to the wallet
  'EXTRA_HOURS_DEFERRED_CANCELLED', // #102, an unpaid deferred charge cancelled
  'GRADUATION_PLAN_ACCEPTED', // #113
  'GRADUATION_PLAN_REJECTED', // #113
  'EXIT_EXAM_APPROVED', // #109
  'EXIT_EXAM_REJECTED', // #109
  // #120 - sent to every active coordinator when a request needs their action
  'GRADUATION_PLAN_SUBMITTED', // #107
  'EXIT_EXAM_REQUESTED', // #108
  'MANDATORY_REMOVAL_REQUESTED', // #64
  'EXTRA_HOURS_REQUESTED', // #83
  'EXTRA_HOURS_CANCELLATION_REQUESTED',
  'ADVISING_DEADLINE_REMINDER', // #121 - to advisors and coordinators, 3 days and 1 day before advisingEnd
  // Team Finder (Sprint 3) - sent to students
  'TEAM_JOIN_REQUESTED', // to the leader
  'TEAM_REQUEST_ACCEPTED', // join request accepted (to the student) or invite accepted (to the leader)
  'TEAM_REQUEST_REJECTED', // to the student whose join request was rejected
  'TEAM_INVITE_RECEIVED', // to the invited student
  'TEAM_INVITE_DECLINED', // to the leader
  'TEAM_FULL', // to every member when the team fills
];

const notificationSchema = new mongoose.Schema(
  {
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, default: 'GENERAL' },
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    // App page that opens when the user clicks the notification, e.g. /students/<id>
    link: { type: String, trim: true },
    isRead: { type: Boolean, default: false },
    readAt: { type: Date },
  },
  { timestamps: true }
);

// A user's notifications, newest first
notificationSchema.index({ recipient: 1, createdAt: -1 });

export default mongoose.model('Notification', notificationSchema);
