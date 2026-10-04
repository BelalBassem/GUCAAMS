import mongoose from 'mongoose';
import CourseOffering from '../models/courseOfferingModel.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import { withOfferingTermTransaction } from './offeringTransactions.js';

let referenceModels = { templateModel: StandardScheduleTemplate };

function referenceError(status, message) {
  return Object.assign(new Error(message), { status });
}

// Call at startup only after both consumers implement the handoff contract.
// These are the real Schedule/Template models, never a duplicate registry.
export function registerOfferingReferenceModels({ scheduleModel, templateModel }) {
  for (const [model, statuses] of [[scheduleModel, ['active', 'processed']], [templateModel, ['draft', 'published']]]) {
    const offeringPath = model?.schema?.path('offeringIds');
    if (model?.schema?.path('term')?.instance !== 'ObjectId' || offeringPath?.instance !== 'Array' ||
        (offeringPath.embeddedSchemaType ?? offeringPath.$embeddedSchemaType ?? offeringPath.caster)?.instance !== 'ObjectId' ||
        !statuses.every((status) => model.schema.path('status')?.enumValues?.includes(status))) {
      throw new Error('Reference models must implement term, offeringIds and the agreed status enum');
    }
  }
  referenceModels = { scheduleModel, templateModel };
}

export async function offeringReferenceBlocker(offering, session) {
  const filter = { term: offering.term, offeringIds: offering._id };
  const template = await referenceModels.templateModel.exists({ ...filter, status: { $in: ['draft', 'published'] } }).session(session);
  if (template) return 'A non-archived schedule template references this offering';
  if (!referenceModels.scheduleModel) throw referenceError(503, 'Schedule reference checks are not connected; unpublishing is unavailable');
  const schedule = await referenceModels.scheduleModel.exists({ ...filter, status: { $in: ['active', 'processed'] } }).session(session);
  if (schedule) return 'An active or processed student schedule references this offering';
  return null;
}

// Consumer controllers use this for creating, changing or activating references.
// Save their own model in work(session); the reference fields remain source of truth.
export async function withPublishedOfferingReferences(termId, offeringIds, work) {
  const validId = (id) => /^[0-9a-f]{24}$/i.test(String(id));
  if (!validId(termId) || !Array.isArray(offeringIds) || offeringIds.some((id) => !validId(id))) {
    throw referenceError(400, 'Invalid term or offering IDs');
  }
  const ids = [...new Set(offeringIds.map((id) => String(id).toLowerCase()))];
  return withOfferingTermTransaction(termId, async (session) => {
    const count = await CourseOffering.countDocuments({
      _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) }, term: termId, publicationStatus: 'published',
    }).session(session);
    if (count !== ids.length) throw referenceError(409, 'All referenced offerings must exist and be published in the selected term');
    return work(session);
  });
}
