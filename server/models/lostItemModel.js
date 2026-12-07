import mongoose from 'mongoose';
import {
  LOST_FOUND_BUILDINGS, LOST_ITEM_CATEGORY_VALUES, LOST_ITEM_STATUSES, cairoDay, isDateOnly, retentionDeadline,
} from '../config/lostFound.js';

const { ObjectId } = mongoose.Schema.Types;
// Set together by the claim-acceptance transaction, and only then
export const CLAIM_FIELDS = Object.freeze(['claimedBy', 'claimedStudentId', 'collectedAt', 'handedOverBy', 'acceptedClaim']);

// Lost & Found Hub: one physically received item. dateReceived and retainUntil are set by the server once;
// the record is hidden at retainUntil and removed by the TTL index below.
const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  category: { type: String, required: true, enum: LOST_ITEM_CATEGORY_VALUES },
  description: { type: String, required: true, trim: true, maxlength: 1000 },
  foundBuilding: { type: String, enum: LOST_FOUND_BUILDINGS, default: null },
  roomBuilding: { type: String, required: true, enum: LOST_FOUND_BUILDINGS, immutable: true },
  locationDetails: { type: String, trim: true, maxlength: 300, default: null },
  dateFound: {
    type: String, default: null,
    validate: { validator: (value) => value == null || isDateOnly(value), message: 'dateFound must be a YYYY-MM-DD date' },
  },
  dateReceived: { type: Date, required: true, immutable: true, default: () => new Date() },
  retainUntil: { type: Date, required: true, immutable: true },
  status: { type: String, required: true, enum: LOST_ITEM_STATUSES, default: 'FOUND' },
  inventoryReference: { type: String, required: true, immutable: true, match: /^[A-D][1-9]\d*$/ },
  registeredBy: { type: ObjectId, ref: 'User', required: true, immutable: true },
  // Optional metadata: null when no term was active at registration
  academicTerm: { type: ObjectId, ref: 'AcademicTerm', default: null },
  termName: { type: String, default: null },
  academicYear: { type: String, default: null },
  claimedBy: { type: ObjectId, ref: 'User' },
  claimedStudentId: { type: String, trim: true, match: [/^\d{2}-\d{4,5}$/, 'Student ID must look like 61-2436 or 64-12345'] },
  collectedAt: Date,
  handedOverBy: { type: ObjectId, ref: 'User' },
  acceptedClaim: { type: ObjectId, ref: 'LostItemClaim' },
}, { timestamps: true });

schema.index({ inventoryReference: 1 }, { unique: true });
// TTL: MongoDB deletes the item once retainUntil passes, whether FOUND or CLAIMED
schema.index({ retainUntil: 1 }, { expireAfterSeconds: 0 });
schema.index({ status: 1, roomBuilding: 1, retainUntil: 1 }); // student listing
schema.index({ roomBuilding: 1, dateReceived: -1 }); // staff inventory and history

schema.pre('validate', function () {
  // The deadline always derives from the server-set dateReceived
  if (this.isNew && this.dateReceived) this.retainUntil = retentionDeadline(this.dateReceived);
  if (this.dateReceived && this.retainUntil
    && new Date(this.retainUntil).getTime() !== retentionDeadline(this.dateReceived).getTime()) {
    this.invalidate('retainUntil', 'retainUntil must be five years after dateReceived');
  }
  if (this.dateFound && this.dateReceived && this.dateFound > cairoDay(this.dateReceived)) {
    this.invalidate('dateFound', 'dateFound cannot be after the day the item was received');
  }
  if (this.inventoryReference && this.roomBuilding && this.inventoryReference[0] !== this.roomBuilding) {
    this.invalidate('inventoryReference', 'The inventory reference must belong to the item\'s Lost & Found room');
  }
  // Database invariant: a CLAIMED item always records its claimant; a FOUND item records none
  for (const field of CLAIM_FIELDS) {
    if (this.status === 'CLAIMED' && this[field] == null) this.invalidate(field, `${field} is required when the item is CLAIMED`);
    if (this.status !== 'CLAIMED' && this[field] != null) this.invalidate(field, `${field} is only set when the item is CLAIMED`);
  }
});

// The same invariant for query updates, which skip document validation
function guardClaimInvariant() {
  const update = this.getUpdate() ?? {};
  if (Array.isArray(update)) throw invariantError('Lost item updates cannot use pipelines');
  const set = { ...Object.fromEntries(Object.entries(update).filter(([key]) => !key.startsWith('$'))), ...(update.$set ?? {}) };
  const unset = Object.keys(update.$unset ?? {});
  if ('status' in set && set.status !== 'CLAIMED') throw invariantError('A lost item can only change status to CLAIMED');
  if (set.status === 'CLAIMED' && CLAIM_FIELDS.some((field) => set[field] == null)) {
    throw invariantError('Claiming an item must set every claimant field in the same update');
  }
  if (!('status' in set) && CLAIM_FIELDS.some((field) => field in set)) throw invariantError('Claimant fields change only when the item is claimed');
  if (unset.some((field) => CLAIM_FIELDS.includes(field) || field === 'status')) throw invariantError('Claimant fields cannot be removed');
}
const invariantError = (message) => Object.assign(new Error(message), { name: 'LostItemInvariantError', status: 500 });
schema.pre(['updateOne', 'updateMany', 'findOneAndUpdate'], guardClaimInvariant);

export default mongoose.model('LostItem', schema);
