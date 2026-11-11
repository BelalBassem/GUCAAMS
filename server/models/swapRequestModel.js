import mongoose from 'mongoose';

// Whole-schedule swap requests (#35). Viewing, completion, history and
// withdrawal (#36-#39) build on these fields; #35 only creates and edits OPEN requests.
export const SWAP_REQUEST_STATUSES = Object.freeze(['OPEN', 'COMPLETED', 'WITHDRAWN', 'EXPIRED']);
export const SWAP_CLOSE_REASONS = Object.freeze(['ASSIGNMENT_CHANGED', 'SWAP_WINDOW_CLOSED', 'TUTORIAL_SELECTION_REQUIRED']);
export const SWAP_CLOSE_REASON_MESSAGES = Object.freeze({
  ASSIGNMENT_CHANGED: 'Your assigned schedule has changed, so this swap request is no longer valid.',
  SWAP_WINDOW_CLOSED: 'The swap request deadline has passed.',
  TUTORIAL_SELECTION_REQUIRED: 'This request was closed because every desired group must now include a tutorial. Please submit a new request with exact lecture and tutorial groups.',
});
const CLOSED_STATUSES = SWAP_REQUEST_STATUSES.filter((status) => status !== 'OPEN');
const LIFECYCLE_PATHS = ['status', 'preferences', 'lastEditedAt', 'closedAt', 'closeReason', 'completion'];

const positiveInteger = { type: Number, required: true, min: 1, validate: Number.isInteger };

// tutorialNumber is required for every new or edited preference (enforced in pre('validate')).
// A stored null is a legacy lecture-only preference. An OPEN request holding one is never shown (#36)
// or completable (#37); the #38 expiry pass closes it as EXPIRED with TUTORIAL_SELECTION_REQUIRED
// when it is encountered. The record is kept, so it stays readable in history (#38).
const preferenceSchema = new mongoose.Schema({
  groupNumber: positiveInteger,
  tutorialNumber: { type: Number, default: null, min: 1,
    validate: { validator: (value) => value === null || Number.isInteger(value), message: 'Tutorial number must be an integer' } },
}, { _id: false, strict: 'throw' });

const assignmentSchema = new mongoose.Schema({
  studentSchedule: { type: mongoose.Schema.Types.ObjectId, ref: 'StudentSchedule', required: true },
  groupNumber: positiveInteger,
  tutorialNumber: positiveInteger,
}, { _id: false, strict: 'throw' });

const groupTutorialSchema = new mongoose.Schema({
  groupNumber: positiveInteger,
  tutorialNumber: positiveInteger,
}, { _id: false, strict: 'throw' });

// Written only by the OPEN -> COMPLETED transition (#37) and read by #38. requesterNewAssignment is
// the completer's previous group/tutorial; the completer's new one is originalAssignment and the
// completion time is closedAt, so neither is repeated. completedBy is never shown to the requester.
const completionSchema = new mongoose.Schema({
  completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  requesterNewAssignment: { type: groupTutorialSchema, required: true },
}, { _id: false, strict: 'throw' });

// Removes exact duplicates, lets "any tutorial" override specific tutorials of the
// same group, and sorts the result so stored lists can be compared directly.
// The "any tutorial" step only affects legacy lecture-only records, which #38 still displays.
export function normalizePreferences(preferences = []) {
  const anyGroups = new Set();
  const specific = new Map();
  for (const { groupNumber, tutorialNumber = null } of preferences) {
    if (tutorialNumber === null) anyGroups.add(groupNumber);
    else specific.set(`${groupNumber}:${tutorialNumber}`, { groupNumber, tutorialNumber });
  }
  return [
    ...[...anyGroups].map((groupNumber) => ({ groupNumber, tutorialNumber: null })),
    ...[...specific.values()].filter((entry) => !anyGroups.has(entry.groupNumber)),
  ].sort((a, b) => a.groupNumber - b.groupNumber || (a.tutorialNumber ?? 0) - (b.tutorialNumber ?? 0));
}

export const samePreferences = (first, second) =>
  JSON.stringify(normalizePreferences(first)) === JSON.stringify(normalizePreferences(second));

const swapRequestSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  major: { type: mongoose.Schema.Types.ObjectId, ref: 'Major', required: true, immutable: true },
  semesterNumber: { ...positiveInteger, immutable: true },
  // Read from the student's StudentSchedule, never from the client.
  originalAssignment: { type: assignmentSchema, required: true, immutable: true },
  courseCodes: { type: [{ type: String, trim: true }], required: true, immutable: true, default: undefined,
    validate: { validator: (codes) => codes.length > 0
      && codes.every((code) => typeof code === 'string' && code.trim().length > 0)
      && new Set(codes.map((code) => code.trim())).size === codes.length,
    message: 'Course codes must be non-empty, non-blank and unique' } },
  preferences: { type: [preferenceSchema], required: true,
    validate: { validator: (entries) => entries.length > 0, message: 'Select at least one desired group' } },
  status: { type: String, enum: SWAP_REQUEST_STATUSES, default: 'OPEN', required: true },
  submittedAt: { type: Date, required: true, immutable: true },
  lastEditedAt: { type: Date, default: null },
  closedAt: { type: Date, default: null },
  closeReason: { type: String, enum: [...SWAP_CLOSE_REASONS, null], default: null },
  completion: { type: completionSchema, default: null },
}, { strict: 'throw', timestamps: true, optimisticConcurrency: true });

// One OPEN request per student per term; closed requests stay as history.
swapRequestSchema.index({ student: 1, academicTerm: 1 }, {
  name: 'one_open_swap_request_per_term', unique: true, partialFilterExpression: { status: 'OPEN' },
});
// Candidate lookup for #36 by the viewer's lecture group.
swapRequestSchema.index({ academicTerm: 1, major: 1, semesterNumber: 1, status: 1, 'preferences.groupNumber': 1 });

// Document writes: creation and #35 preference edits.
swapRequestSchema.post('init', function () { this.$locals.storedStatus = this.status; });

swapRequestSchema.pre('validate', function () {
  if (this.isModified('preferences')) {
    this.preferences = normalizePreferences(this.preferences.map((entry) => entry.toObject?.() ?? entry));
  }
  // New and edited requests need an exact lecture group and tutorial for every preference.
  // Status changes use updateOne, which skips this hook, so legacy lecture-only requests can
  // still be closed (the #38 expiry pass).
  if ((this.isNew || this.isModified('preferences'))
    && this.preferences.some((entry) => entry.tutorialNumber == null)) {
    this.invalidate('preferences', 'Every desired group must include a tutorial');
  }
  const current = this.originalAssignment;
  if (current && this.preferences.some((entry) => entry.groupNumber === current.groupNumber && entry.tutorialNumber === current.tutorialNumber)) {
    this.invalidate('preferences', 'The current group and tutorial cannot be selected');
  }
  if (this.isNew && this.status !== 'OPEN') this.invalidate('status', 'A new swap request must be open');
  // Closed requests are final: no reopening, status changes or preference edits.
  const stored = this.$locals.storedStatus;
  if (stored && stored !== 'OPEN' && (this.isModified('status') || this.isModified('preferences') || this.isModified('completion'))) {
    this.invalidate('status', 'A closed swap request cannot be changed');
  }
  if (this.status !== 'COMPLETED' && this.completion) {
    this.invalidate('completion', 'Only completed swap requests have a completion record');
  }
  if (this.status === 'OPEN' && (this.closedAt || this.closeReason)) {
    this.invalidate('status', 'An open swap request cannot have closing details');
  }
  if (this.status !== 'OPEN' && !this.closedAt) this.invalidate('closedAt', 'A closed swap request requires a closing time');
  if (this.status === 'EXPIRED' && !this.closeReason) this.invalidate('closeReason', 'An expired swap request requires a reason');
  if (['COMPLETED', 'WITHDRAWN'].includes(this.status) && this.closeReason) {
    this.invalidate('closeReason', 'Only expired swap requests have a reason');
  }
});

// Query writes: only conditional OPEN -> COMPLETED/WITHDRAWN/EXPIRED transitions (#37-#39).
const lifecycleError = (message) => Object.assign(new Error(message), { code: 'SWAP_LIFECYCLE_VIOLATION' });

function updatedPaths(update) {
  const paths = new Map();
  for (const [key, value] of Object.entries(update)) {
    if (!key.startsWith('$')) paths.set(key.split('.')[0], { operator: '$set', value });
    else for (const [path, nested] of Object.entries(value ?? {})) paths.set(path.split('.')[0], { operator: key, value: nested });
  }
  return paths;
}

swapRequestSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate'], function () {
  const update = this.getUpdate() ?? {};
  if (Array.isArray(update)) throw lifecycleError('Pipeline updates are not allowed for swap requests');
  if (this.getOptions().upsert) throw lifecycleError('Swap requests can only be created with save()');
  const paths = updatedPaths(update);
  if (!LIFECYCLE_PATHS.some((path) => paths.has(path))) return;
  if (paths.has('preferences') || paths.has('lastEditedAt')) throw lifecycleError('Edit swap request preferences with save()');
  const filterStatus = this.getFilter().status;
  if (filterStatus !== 'OPEN' && filterStatus?.$eq !== 'OPEN') throw lifecycleError('Closing a swap request must filter on status OPEN');
  const status = paths.get('status');
  const closedAt = paths.get('closedAt');
  const reason = paths.get('closeReason');
  if (status?.operator !== '$set' || !CLOSED_STATUSES.includes(status.value)) {
    throw lifecycleError('Status can only change from OPEN to COMPLETED, WITHDRAWN or EXPIRED');
  }
  if (closedAt?.operator !== '$set' || !(closedAt.value instanceof Date)) throw lifecycleError('Closing a swap request requires closedAt');
  if (reason && reason.operator !== '$set') throw lifecycleError('closeReason must be set explicitly');
  const reasonValue = reason?.value ?? null;
  if (status.value === 'EXPIRED' ? !SWAP_CLOSE_REASONS.includes(reasonValue) : reasonValue !== null) {
    throw lifecycleError('Only expired swap requests have a close reason, and it must be valid');
  }
  const completion = paths.get('completion');
  if (completion && (status.value !== 'COMPLETED' || completion.operator !== '$set' || !completion.value)) {
    throw lifecycleError('Only completed swap requests have a completion record, and it must be set explicitly');
  }
  // The version bump makes a concurrent document save fail with VersionError.
  this.setUpdate({ ...update, $inc: { ...(update.$inc ?? {}), __v: 1 } });
  this.setOptions({ runValidators: true });
});

swapRequestSchema.pre(['replaceOne', 'findOneAndReplace'], function () {
  throw lifecycleError('Swap requests cannot be replaced');
});
swapRequestSchema.pre('bulkWrite', function () {
  throw lifecycleError('Swap requests cannot be changed with bulkWrite');
});

// Requests in every status are kept as history and are never deleted.
swapRequestSchema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete'], function () {
  throw lifecycleError('Swap requests are kept as history and cannot be deleted');
});
swapRequestSchema.pre('deleteOne', { document: true, query: false }, function () {
  throw lifecycleError('Swap requests are kept as history and cannot be deleted');
});

export default mongoose.model('SwapRequest', swapRequestSchema, 'SwapRequests');
