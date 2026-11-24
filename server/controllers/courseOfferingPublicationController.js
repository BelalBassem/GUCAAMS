import Joi from 'joi';
import { isElective } from '../config/electiveProgress.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { offeringReferenceBlocker } from '../config/offeringReferences.js';
import { handleOfferingError, offeringDetails, offeringMetadata } from './courseOfferingController.js';
import { generatedCohortBlocker } from '../config/generatedScheduleReferences.js';

const objectId = Joi.string().hex().length(24).required();
const publicationSchema = Joi.object({
  status: Joi.string().valid('PUBLISHED', 'UNPUBLISHED').required(),
}).unknown(false).required();
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export async function setOfferingPublication(req, res, next) {
  if (objectId.validate(req.params.id).error) return res.status(400).json({ error: 'Invalid offering ID' });
  const { error, value } = publicationSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const initial = await CourseOffering.findById(req.params.id).select('term');
    if (!initial) fail(404, 'Offering not found');
    const result = await withOfferingTermTransaction(initial.term, async (session) => {
      const offering = await CourseOffering.findById(req.params.id).session(session);
      if (!offering) fail(404, 'Offering not found');
      const target = value.status === 'PUBLISHED' ? 'published' : 'draft';
      if (target === 'published' && offering.duplicationBatch) fail(409, 'Review and publish this offering from the Duplication section');
      const info = await offeringMetadata(offering, session, {
        requireAvailable: target === 'published' && offering.publicationStatus !== 'published',
      });
      if (target !== offering.publicationStatus) {
        if (target === 'published') {
          if (isElective(info.course) && (!Number.isInteger(offering.electiveBlock) || offering.electiveBlock < 1
            || info.course.lectureHours !== 2 || info.course.tutorialHours !== 2 || info.course.labHours !== 0)) {
            fail(409, 'Elective publication requires a choice block, 2 lecture hours, 2 tutorial hours and no lab');
          }
          const blocker = await generatedCohortBlocker(offering, info.course, session);
          if (blocker) fail(409, blocker);
        }
        if (target === 'draft') {
          const blocker = await offeringReferenceBlocker(offering, session);
          if (blocker) fail(409, blocker);
        }
        offering.publicationStatus = target;
        await offering.save({ session });
      }
      return offeringDetails(offering, info);
    }, { lockCurriculum: true });
    return res.json(result);
  } catch (error) { return handleOfferingError(error, res, next); }
}
