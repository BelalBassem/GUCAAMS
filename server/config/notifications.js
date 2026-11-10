import Notification from '../models/notificationModel.js';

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
  if (!request.advisor) return null;
  const who = student.studentId ? `${student.fullName} (${student.studentId})` : student.fullName;
  const what = `the ${request.courseCode} ${COMPONENT_LABELS[request.componentType]}`;
  const submitted = action === 'SUBMITTED';
  return notifyUser({
    recipient: request.advisor,
    type: submitted ? 'SLOT_CHANGE_SUBMITTED' : 'SLOT_CHANGE_WITHDRAWN',
    title: submitted ? 'New slot-change request' : 'Slot-change request withdrawn',
    message: submitted ? `${who} requested a change to ${what}.` : `${who} withdrew the request to change ${what}.`,
    link: `/slot-change-requests/${request._id}`,
  });
}
