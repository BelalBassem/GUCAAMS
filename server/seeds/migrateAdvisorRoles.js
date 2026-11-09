import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { closedAdvisorHistory } from '../models/userModel.js';

// Advisors are now staff members who are currently added to the advising system (#11, #12):
// role 'advisor' while added, 'staff' otherwise. For data written under the old model, this converts
// every 'advisor' account whose advisingMembership says it is not in the advising system to 'staff'.
// Accounts without an advisingMembership value were created under the new model and are left alone.
// Any student still assigned to a converted account is unassigned, as #12 would do.
// Running it again changes nothing. Preview by default; pass --apply to write.
//
// The old advisingMembership values are left in place on purpose: branches that still use them keep
// working, and the new code ignores them. They can be removed once every branch uses the role.

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(SERVER_DIR, '.env'), quiet: true });

export async function runAdvisorRoleMigration(db, { apply = false } = {}) {
  const users = db.collection('users');
  const oldModelNonMember = { role: 'advisor', advisingMembership: { $exists: true }, 'advisingMembership.isMember': { $ne: true } };
  const toConvert = await users
    .find(oldModelNonMember, { projection: { email: 1 } })
    .sort({ email: 1 })
    .toArray();
  const staying = await users.countDocuments({ role: 'advisor' }) - toConvert.length;

  console.log(`Database: ${db.databaseName}`);
  console.log(`Advisors staying advisors: ${staying}`);
  console.log(`Advisors becoming staff (not in the advising system): ${toConvert.length}`);
  for (const user of toConvert) {
    const assigned = await users.countDocuments({ assignedAdvisor: user._id });
    console.log(`  ${user.email}: role advisor -> staff, students to unassign: ${assigned}`);
  }
  if (!apply) {
    console.log('Preview only. Pass --apply to write the changes.');
    return { converted: 0, applied: false };
  }

  const endedAt = new Date();
  for (const user of toConvert) {
    // Same condition as the preview, so an account added in the meantime is left alone
    const result = await users.updateOne(
      { _id: user._id, ...oldModelNonMember },
      { $set: { role: 'staff', updatedAt: endedAt } }
    );
    if (result.modifiedCount !== 1) continue;
    await users.updateMany({ assignedAdvisor: user._id }, [
      { $set: { advisorHistory: closedAdvisorHistory(endedAt, null, 'advisor_removed'), updatedAt: endedAt } },
      { $unset: 'assignedAdvisor' },
    ]);
  }
  console.log(`Converted ${toConvert.length} account(s) to staff.`);
  return { converted: toConvert.length, applied: true };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--apply')) throw new Error('Only the optional --apply argument is supported');
  const uri = process.env.MONGO_URL;
  if (!uri) throw new Error('MONGO_URL is not set');

  await mongoose.connect(uri, { autoIndex: false });
  try {
    await runAdvisorRoleMigration(mongoose.connection.db, { apply: args.includes('--apply') });
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
