import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import User, { ROLES } from '../models/userModel.js';
import Notification from '../models/notificationModel.js';
import { standingCommand } from './backfillStudentStanding.js';

const seedId = (role) => new mongoose.Types.ObjectId(createHash('sha256').update(`sample-notification:v1:${role}`).digest('hex').slice(0, 24));
const fail = (message) => { throw new Error(message); };

export function buildNotificationSeedPlan(users, existing = []) {
  const selected = ROLES.map((role) => {
    const user = users.filter((row) => row.role === role && row.isActive === true)
      .sort((a, b) => a.email.localeCompare(b.email) || String(a._id).localeCompare(String(b._id)))[0];
    if (!user) fail(`No active ${role} user exists. No notifications will be written.`);
    const label = role.replaceAll('_', ' ');
    const notification = { _id: seedId(role), recipient: user._id, title: `Sample notification: ${label}`,
      message: `This is a sample notification for the ${label} role. You can mark it as read.`, isRead: false };
    const match = existing.find((row) => String(row._id) === String(notification._id));
    if (match && (String(match.recipient) !== String(user._id) || match.title !== notification.title || match.message !== notification.message)) {
      fail(`The ${role} sample notification conflicts with existing data. No notifications will be written.`);
    }
    return { user, notification, exists: Boolean(match) };
  });
  return { selected, newNotifications: selected.filter((row) => !row.exists).map((row) => row.notification) };
}

async function readPlan(session = null) {
  const usersQuery = User.find({ role: { $in: ROLES }, isActive: true })
    .select('_id email role isActive').session(session).lean();
  const notificationsQuery = Notification.find({ _id: { $in: ROLES.map(seedId) } }).session(session).lean();
  // MongoDB transactions do not support parallel operations on one session.
  // Keep preview reads concurrent, but serialize reads in the apply transaction.
  const [users, existing] = session
    ? [await usersQuery, await notificationsQuery]
    : await Promise.all([usersQuery, notificationsQuery]);
  return buildNotificationSeedPlan(users, existing);
}

export async function runNotificationSeed({ apply = false, log = console.log } = {}) {
  const plan = await readPlan();
  for (const notification of plan.newNotifications) await new Notification(notification).validate();
  for (const { user, exists } of plan.selected) log(`${user.role}: ${user.email} (${exists ? 'reuse' : 'create'})`);
  const result = { applied: apply, recipients: plan.selected.length, created: plan.newNotifications.length };
  if (!apply) { log(`Preview only: ${result.created} sample notifications. Pass --apply to write.`); return result; }
  if (!plan.newNotifications.length) { log('All six sample notifications already exist; no changes.'); return result; }
  await Notification.createCollection();
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const fresh = await readPlan(session);
      if (fresh.selected.some((row, index) => String(row.user._id) !== String(plan.selected[index].user._id))) fail('Recipients changed after preview; rerun the seed.');
      if (fresh.newNotifications.length) await Notification.insertMany(fresh.newNotifications, { session });
      result.created = fresh.newNotifications.length;
    });
  } finally { await session.endSession(); }
  log(`Created ${result.created} sample notifications. Existing read states were preserved.`);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  standingCommand(runNotificationSeed).catch((error) => {
    const reason = typeof error?.message === 'string' ? error.message
      .replace(/mongodb(?:\+srv)?:\/\/[^\s'"`]+/gi, '[database connection string redacted]')
      .slice(0, 500) : 'Unknown database error';
    console.error(`Notification seeding failed: ${reason}`);
    process.exitCode = 1;
  });
}
