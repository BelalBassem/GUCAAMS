import mongoose from 'mongoose';
import OfferingTermLock from '../models/offeringTermLockModel.js';

// All publication and future schedule-reference writers must acquire this same
// term record before reading offerings. MongoDB retries conflicting transactions.
export async function withOfferingTermTransaction(termId, work) {
  await OfferingTermLock.init();
  try {
    await OfferingTermLock.updateOne({ _id: termId }, { $setOnInsert: { revision: 0 } }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error; // Another request created the same lock.
  }
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      await OfferingTermLock.updateOne({ _id: termId }, { $inc: { revision: 1 } }, { session });
      return work(session);
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } finally {
    await session.endSession();
  }
}
