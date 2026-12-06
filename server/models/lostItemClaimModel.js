import mongoose from 'mongoose';
import { LOST_FOUND_BUILDINGS, LOST_ITEM_CLAIM_RESOLUTIONS, LOST_ITEM_CLAIM_STATUSES } from '../config/lostFound.js';

const { ObjectId } = mongoose.Schema.Types;
const DECISION_FIELDS = Object.freeze(['resolution', 'decidedBy', 'decidedAt']);

// Lost & Found Hub: a student's request to claim an item. requestedAt is createdAt. retainUntil is copied
// from the item when the claim is created and never changes, so the TTL index removes every claim at its
// item's deadline and no claim outlives its item.
const schema = new mongoose.Schema({
  item: { type: ObjectId, ref: 'LostItem', required: true, immutable: true },
  student: { type: ObjectId, ref: 'User', required: true, immutable: true },
  studentId: {
    type: String, required: true, trim: true, immutable: true,
    match: [/^\d{2}-\d{4,5}$/, 'Student ID must look like 61-2436 or 64-12345'],
  },
  building: { type: String, required: true, enum: LOST_FOUND_BUILDINGS, immutable: true },
  retainUntil: { type: Date, required: true, immutable: true },
  status: { type: String, required: true, enum: LOST_ITEM_CLAIM_STATUSES, default: 'PENDING' },
  resolution: { type: String, enum: LOST_ITEM_CLAIM_RESOLUTIONS, default: null },
  decisionNote: { type: String, trim: true, maxlength: 500, default: null },
  decidedBy: { type: ObjectId, ref: 'User', default: null },
  decidedAt: { type: Date, default: null },
}, { timestamps: true });

// One pending claim per student per item; resubmission after a rejection is allowed
schema.index({ item: 1, student: 1 }, { unique: true, partialFilterExpression: { status: 'PENDING' }, name: 'one_pending_claim_per_student_item' });
// TTL: removed at the same deadline as the item
schema.index({ retainUntil: 1 }, { expireAfterSeconds: 0 });
schema.index({ building: 1, status: 1, createdAt: -1 }); // staff queues
schema.index({ student: 1, createdAt: -1 }); // my claims
schema.index({ item: 1, status: 1 }); // item detail, pending counts, resolving other claims

// A decided claim records who decided, when and why; a pending claim records none of it.
// Only a staff decision can accept a claim.
schema.pre('validate', function () {
  const decided = this.status !== 'PENDING';
  for (const field of DECISION_FIELDS) {
    if (decided && this[field] == null) this.invalidate(field, `${field} is required once the claim is decided`);
    if (!decided && this[field] != null) this.invalidate(field, `${field} is only set once the claim is decided`);
  }
  if (!decided && this.decisionNote != null) this.invalidate('decisionNote', 'decisionNote is only set once the claim is decided');
  if (this.status === 'ACCEPTED' && this.resolution && this.resolution !== 'STAFF_DECISION') {
    this.invalidate('resolution', 'An accepted claim is always a staff decision');
  }
});

// The same rule for query updates: a claim leaves PENDING once, with its decision in the same update.
// The callers' { status: 'PENDING' } filters stop a decided claim from being decided again.
function guardDecision() {
  const update = this.getUpdate() ?? {};
  if (Array.isArray(update)) throw decisionError('Claim updates cannot use pipelines');
  const set = { ...Object.fromEntries(Object.entries(update).filter(([key]) => !key.startsWith('$'))), ...(update.$set ?? {}) };
  const unset = Object.keys(update.$unset ?? {});
  if ('status' in set && !['ACCEPTED', 'REJECTED'].includes(set.status)) throw decisionError('A claim can only change to ACCEPTED or REJECTED');
  if ('status' in set && DECISION_FIELDS.some((field) => set[field] == null)) throw decisionError('A decision must set resolution, decidedBy and decidedAt together');
  if (set.status === 'ACCEPTED' && set.resolution !== 'STAFF_DECISION') throw decisionError('An accepted claim is always a staff decision');
  if (!('status' in set) && [...DECISION_FIELDS, 'decisionNote'].some((field) => field in set)) throw decisionError('Decision fields change only with the decision');
  if (unset.some((field) => [...DECISION_FIELDS, 'decisionNote', 'status'].includes(field))) throw decisionError('Decision fields cannot be removed');
}
const decisionError = (message) => Object.assign(new Error(message), { name: 'LostItemClaimInvariantError', status: 500 });
schema.pre(['updateOne', 'updateMany', 'findOneAndUpdate'], guardDecision);

export default mongoose.model('LostItemClaim', schema);
