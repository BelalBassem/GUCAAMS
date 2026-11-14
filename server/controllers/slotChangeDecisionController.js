import Joi from 'joi';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import SlotChangeRequest, { NOTE_MAX_LENGTH } from '../models/slotChangeRequestModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { idOf } from '../config/generatedTimetable.js';
import { lockStudentForAcademicRecords } from './academicRecordWriteService.js';
import { readBuilderContext, readBuilderState, validateBuilder, persistBuilderDraft,
  serializeSelectedMeeting, READY_FOR_STUDENT_REVIEW, advisingError } from './advisingScheduleService.js';
import { clearSlotChangePendingType, toSlotChangeResponse } from './slotChangeRequestController.js';
import { notifySlotChangeDecision } from '../config/notifications.js';

const note = Joi.string().trim().allow('').max(NOTE_MAX_LENGTH).default('');
const approveSchema = Joi.object({
  replacementSlotId: Joi.string().min(1).max(240).required(),
  expectedRevision: Joi.number().integer().min(0).max(Number.MAX_SAFE_INTEGER).required(),
  note,
}).unknown(false).required();
const rejectSchema = Joi.object({ note }).unknown(false).required();
const notFound = () => advisingError(404, 'NOT_FOUND', 'Slot-change request not found');

function authorize(request, student, actor) {
  if (!request || !student || (actor.role !== 'coordinator' && idOf(student.assignedAdvisor) !== idOf(actor))) throw notFound();
}

async function replaceMeeting(request, actor, value, session) {
  if (request.currentSlots?.length !== 1) {
    throw advisingError(409, 'REQUEST_SLOT_AMBIGUOUS', 'Reject and resubmit this request with one exact meeting.');
  }
  const matchingDraft = await DraftSchedule.findOne({ _id: request.advisingSchedule, student: request.student,
    academicTerm: request.academicTerm }).select('_id').session(session).lean();
  if (!matchingDraft) throw advisingError(409, 'REQUEST_SCHEDULE_MISMATCH', 'The request has no matching student and term schedule.');
  const context = await readBuilderContext(request.advisingSchedule, actor, session);
  const { draft } = context;
  if (draft.status !== READY_FOR_STUDENT_REVIEW) throw advisingError(409, 'NOT_IN_REVIEW', 'Only a review-ready schedule can receive a slot change.');
  if (draft.revision !== value.expectedRevision) throw advisingError(409, 'SCHEDULE_CHANGED', 'The schedule changed; reload before approving.');

  const original = request.currentSlots[0];
  const reference = draft.selectedMeetings.find((row) => row.slotId === original.slotId && idOf(row.offeringId) === idOf(original.offeringId));
  if (!reference) throw advisingError(409, 'CURRENT_SLOT_CHANGED', 'The requested meeting is no longer assigned.');
  const state = await readBuilderState(context, session);
  const offering = state.seats.offerings.find((row) => idOf(row) === idOf(original.offeringId));
  const replacement = state.seats.meetings.find((row) => row.slotId === value.replacementSlotId);
  if (!offering?.course || idOf(offering.course) !== idOf(request.course)
    || offering.publicationStatus !== 'published' || idOf(offering.term) !== idOf(request.academicTerm)
    || original.componentType !== request.componentType || !replacement
    || idOf(replacement.courseOffering) !== idOf(offering) || replacement.componentType !== request.componentType
    || replacement.publicationStatus !== 'published' || draft.selectedMeetings.some((row) => row.slotId === value.replacementSlotId)) {
    throw advisingError(409, 'INVALID_REPLACEMENT', 'Choose a different published meeting of the same offering and component.');
  }
  // Only this student's reference changes. Source templates, offerings and all other assignments are read-only.
  const after = { ...draft, selectedMeetings: draft.selectedMeetings.map((row) => row === reference
    ? { slotId: replacement.slotId, offeringId: reference.offeringId } : row) };
  const validation = validateBuilder({ ...context, draft: after }, state);
  if (!validation.valid) throw advisingError(409, 'SCHEDULE_INVALID', 'The replacement must leave the whole schedule valid.', { issues: validation.issues });
  await persistBuilderDraft(draft, after, session);
  return serializeSelectedMeeting(replacement);
}

export function decideSlotChangeRequest(status) {
  if (!['APPROVED', 'REJECTED'].includes(status)) throw new Error('Invalid slot-change decision');
  return async (req, res, next) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ error: 'Invalid slot-change request ID', code: 'INVALID_ID' });
    const { error, value } = (status === 'APPROVED' ? approveSchema : rejectSchema).validate(req.body);
    if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_REQUEST' });
    try {
      const initial = await SlotChangeRequest.findById(req.params.id).select('academicTerm').lean();
      if (!initial) throw notFound();
      const result = await withOfferingTermTransaction(initial.academicTerm, async (session) => {
        const request = await SlotChangeRequest.findById(req.params.id).session(session).lean();
        const visibleStudent = request ? await User.findById(request.student).session(session).lean() : null;
        authorize(request, visibleStudent, req.user);
        if (request.status !== 'PENDING') throw advisingError(409, 'NOT_PENDING', 'Only a pending request can be decided.');
        await lockStudentForAcademicRecords(request.student, session);
        const student = await User.findById(request.student).session(session).lean();
        authorize(request, student, req.user);
        const term = await AcademicTerm.findById(request.academicTerm).session(session).lean();
        if (!term) throw advisingError(409, 'INVALID_DRAFT_TERM', 'The request academic term is unavailable.');
        if (term.isArchived) throw advisingError(409, 'DRAFT_TERM_ARCHIVED', 'The request academic term is archived.');

        const replacement = status === 'APPROVED' ? await replaceMeeting(request, req.user, value, session) : null;
        const response = { note: value.note, decidedBy: req.user._id, decidedAt: new Date(), replacementGroup: null,
          ...(replacement ? { replacementSlots: [replacement] } : {}) };
        const decided = await SlotChangeRequest.findOneAndUpdate({ _id: request._id, status: 'PENDING' },
          { $set: { status, response } }, { new: true, runValidators: true, session }).lean();
        if (!decided) throw advisingError(409, 'NOT_PENDING', 'Only a pending request can be decided.');
        await clearSlotChangePendingType(student._id, session);
        const advisor = student.assignedAdvisor ? await User.findById(student.assignedAdvisor).select('fullName email').session(session).lean() : null;
        return { request: toSlotChangeResponse({ ...decided, response: { ...decided.response, decidedBy: req.user } }, student, advisor) };
      }, { lockCurriculum: true });
      // #117 - after the decision is committed, so a failed notification never undoes it.
      await notifySlotChangeDecision(result.request);
      return res.json(result);
    } catch (decisionError) {
      if (decisionError.status) return res.status(decisionError.status).json({ error: decisionError.message, code: decisionError.code,
        ...(decisionError.issues ? { issues: decisionError.issues } : {}) });
      if (['ValidationError', 'CastError', 'StrictModeError'].includes(decisionError.name)) return res.status(400).json({ error: decisionError.message, code: 'INVALID_REQUEST' });
      return next(decisionError);
    }
  };
}

export const approveSlotChangeRequest = decideSlotChangeRequest('APPROVED');
export const rejectSlotChangeRequest = decideSlotChangeRequest('REJECTED');
