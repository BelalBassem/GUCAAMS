import mongoose from 'mongoose';

// One AI Advisor Assistant run: what was asked, every step the agent took, what it proposed,
// which model produced it and whether the advisor applied it. Runs are the audit trail and the
// unit the client polls, so the API stays stateless and a queue worker can take over execution later.
export const RUN_KINDS = ['SCHEDULE', 'ELECTIVES', 'GRADUATION_PLAN'];
export const RUN_STATUSES = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED'];
export const OPEN_RUN_STATUSES = ['QUEUED', 'RUNNING'];

const stepSchema = new mongoose.Schema({
  type: { type: String, enum: ['TOOL', 'MODEL', 'NOTE', 'FALLBACK'], required: true },
  label: { type: String, required: true, maxLength: 200 },
  tool: { type: String, default: null },
  summary: { type: String, default: '', maxLength: 1000 },
  ok: { type: Boolean, default: true },
  ms: { type: Number, default: 0 },
  at: { type: Date, default: Date.now },
}, { _id: false });

const schema = new mongoose.Schema({
  kind: { type: String, enum: RUN_KINDS, required: true, immutable: true },
  advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  draft: { type: mongoose.Schema.Types.ObjectId, ref: 'DraftSchedule', default: null, immutable: true },
  draftRevision: { type: Number, default: null, immutable: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', default: null, immutable: true },
  status: { type: String, enum: RUN_STATUSES, default: 'QUEUED' },
  input: { interests: { type: String, trim: true, maxLength: 500, default: '' } },
  steps: { type: [stepSchema], default: [] },
  // Kind-specific proposal: { options } for SCHEDULE, { electives } for ELECTIVES, { plan } for GRADUATION_PLAN.
  result: { type: mongoose.Schema.Types.Mixed, default: null },
  provider: {
    name: { type: String, default: 'none' },
    model: { type: String, default: null },
    fallback: { type: Boolean, default: false },
    fallbackReason: { type: String, default: null },
  },
  usage: {
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    modelCalls: { type: Number, default: 0 },
    ms: { type: Number, default: 0 },
  },
  applied: {
    optionId: { type: String, default: null },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    at: { type: Date, default: null },
    revision: { type: Number, default: null },
  },
  error: { code: { type: String, default: null }, message: { type: String, default: null } },
  startedAt: { type: Date, default: null },
  finishedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

schema.index({ student: 1, kind: 1, createdAt: -1 });
schema.index({ advisor: 1, createdAt: -1 });
schema.index({ status: 1, updatedAt: 1 });

export default mongoose.model('AdvisorAssistantRun', schema, 'AdvisorAssistantRuns');
