import mongoose from 'mongoose';
import OfferingTermLock from '../models/offeringTermLockModel.js';

// All publication and future schedule-reference writers must acquire this same
// term record before reading offerings. MongoDB retries conflicting transactions.
// Shares the existing lock collection; this sentinel serializes curriculum edits
// with generators reading catalogue hours/major/semester eligibility.
export const CURRICULUM_LOCK_ID = '000000000000000000000000';

export async function withOfferingTermTransaction(termId, work, { lockCurriculum = false, additionalTermIds = [] } = {}) {
  await OfferingTermLock.init();
  const ids = [...new Set([...(lockCurriculum ? [CURRICULUM_LOCK_ID] : []), String(termId), ...additionalTermIds.map(String)])].sort();
  for (const id of ids) {
    try {
      await OfferingTermLock.updateOne({ _id: id }, { $setOnInsert: { revision: 0 } }, { upsert: true });
    } catch (error) {
      if (error.code !== 11000) throw error; // Another request created the same lock.
    }
  }
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      for (const id of ids) await OfferingTermLock.updateOne({ _id: id }, { $inc: { revision: 1 } }, { session });
      return work(session);
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } finally {
    await session.endSession();
  }
}

export const withCurriculumTransaction = (work) => withOfferingTermTransaction(CURRICULUM_LOCK_ID, work);
