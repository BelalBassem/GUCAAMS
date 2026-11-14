import apiClient from './apiClient.js'

// Contract status for every function in this file: agreed with Karam, read
// from server/controllers/notificationController.js. Every function calls the
// server, and every endpoint answers for the signed-in user only. The server
// sends only notifications about the user's own role and requests (117-121).
//
//   notification: { id, type, title, message, link, createdAt, read, readAt }
//     type   NOTIFICATION_TYPES key (utils/statuses.js; notificationTypeMeta gives its
//            label, category, icon and whether it is a deadline reminder); 'GENERAL'
//            for older notifications
//     link   the in-app page it is about ('/slot-change-requests/<id>', '/schedule'), or
//            null. Pass it through appLinkFor(link, role) (routes/routeConfig.js)
//            before linking: pages that have not merged yet return null.

const toNotification = (notification) => ({
  id: notification.id,
  type: notification.type ?? 'GENERAL',
  title: notification.title,
  message: notification.message,
  link: notification.link ?? null,
  createdAt: notification.createdAt,
  read: notification.isRead,
  readAt: notification.readAt ?? null,
})

// GET /notifications
// The user's notifications, newest first (req 5).
// Server:   { unreadCount, notifications: [{ id, type, title, message, link, isRead, readAt, createdAt }] }
// Returns:  { items: [notification], unreadCount }
export async function getNotifications() {
  const { data } = await apiClient.get('/notifications')
  return { items: data.notifications.map(toNotification), unreadCount: data.unreadCount }
}

// PATCH /notifications/:id/read
// Marks one notification as read (req 5). Marking a read one again changes nothing.
// Server:   the notification
// Returns:  the notification
// Errors:   404 it doesn't exist or belongs to someone else
export async function markNotificationRead(id) {
  const { data } = await apiClient.patch(`/notifications/${id}/read`)
  return toNotification(data)
}

// PATCH /notifications/read-all
// Marks every unread notification as read (req 5).
// Server:   { markedAsRead, unreadCount: 0 }
// Returns:  { markedAsRead }
export async function markAllNotificationsRead() {
  const { data } = await apiClient.patch('/notifications/read-all')
  return { markedAsRead: data.markedAsRead }
}
