import mongoose from 'mongoose';

// What a notification is about, so the frontend can filter and show an icon (#117-121).
// Notifications saved before these codes existed read as GENERAL.
export const NOTIFICATION_TYPES = [
  'GENERAL',
  'ADVISING_STUDENT_ASSIGNED', // #119
  'SLOT_CHANGE_SUBMITTED', // #119 (sent by #40)
  'SLOT_CHANGE_WITHDRAWN', // #119 (sent by #42)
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
