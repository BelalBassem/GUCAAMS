import mongoose from 'mongoose';
import { LOST_FOUND_BUILDINGS } from '../config/lostFound.js';

// Lost & Found Hub: one sequence per building for physical inventory references
// (A1, A2, ..., B1, ...). Counters are never deleted, decremented or reset, including when
// items are removed after their five-year retention, so a reference is never reused.
const schema = new mongoose.Schema({
  _id: { type: String, enum: LOST_FOUND_BUILDINGS },
  seq: { type: Number, required: true, min: 0, default: 0 },
}, { versionKey: false });

// The next reference for a building, inside the caller's registration transaction.
// Concurrent registrations for one building write the same counter document, so MongoDB
// serializes them (one transaction retries) and each receives a distinct number. An aborted
// transaction rolls the increment back together with its item.
schema.statics.nextInventoryReference = async function nextInventoryReference(building, session) {
  if (!LOST_FOUND_BUILDINGS.includes(building)) throw new TypeError('Unknown Lost & Found building');
  const counter = await this.findOneAndUpdate(
    { _id: building },
    { $inc: { seq: 1 } },
    // setDefaultsOnInsert would also set seq on first insert and conflict with $inc
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: false, session },
  );
  return `${building}${counter.seq}`;
};

// Creates the building's counter outside any transaction, before registration starts, the way
// withOfferingTermTransaction prepares its lock documents. Inside the transaction the counter then
// always exists, so concurrent first registrations conflict on one existing document (a write
// conflict MongoDB retries) instead of racing to insert it (a duplicate-key error it does not retry).
schema.statics.ensureCounter = async function ensureCounter(building) {
  if (!LOST_FOUND_BUILDINGS.includes(building)) throw new TypeError('Unknown Lost & Found building');
  try {
    await this.updateOne({ _id: building }, { $setOnInsert: { seq: 0 } }, { upsert: true, setDefaultsOnInsert: false });
  } catch (error) {
    if (error.code !== 11000) throw error; // Another request created it first
  }
};

export default mongoose.model('LostFoundCounter', schema);
