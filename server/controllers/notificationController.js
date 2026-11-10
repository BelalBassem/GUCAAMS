import mongoose from 'mongoose';
import Notification from '../models/notificationModel.js';

function toResponse(notification) {
  return {
    id: notification._id,
    type: notification.type ?? 'GENERAL',
    title: notification.title,
    message: notification.message,
    link: notification.link ?? null,
    isRead: notification.isRead,
    readAt: notification.readAt ?? null,
    createdAt: notification.createdAt,
  };
}

// #5 - View my in-app notifications, newest first, with the unread count
export async function listMyNotifications(req, res) {
  const recipient = req.user._id;
  const [notifications, unreadCount] = await Promise.all([
    Notification.find({ recipient }).sort({ createdAt: -1 }),
    Notification.countDocuments({ recipient, isRead: false }),
  ]);

  res.json({ unreadCount, notifications: notifications.map(toResponse) });
}

// #5 - Mark one of my notifications as read
export async function markAsRead(req, res) {
  const { id } = req.params;
  // Someone else's notification is treated as not found
  const notification = mongoose.isValidObjectId(id)
    ? await Notification.findOne({ _id: id, recipient: req.user._id })
    : null;
  if (!notification) {
    return res.status(404).json({ error: 'Notification not found' });
  }

  if (!notification.isRead) {
    notification.isRead = true;
    notification.readAt = new Date();
    await notification.save();
  }

  res.json(toResponse(notification));
}

// #5 - Mark all of my notifications as read
export async function markAllAsRead(req, res) {
  const result = await Notification.updateMany(
    { recipient: req.user._id, isRead: false },
    { $set: { isRead: true, readAt: new Date() } }
  );

  res.json({ markedAsRead: result.modifiedCount, unreadCount: 0 });
}
