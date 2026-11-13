import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import { idOf } from './generatedTimetable.js';

export const EXTRA_PRICES = Object.freeze({ NEW: 800, REPEATED: 1000 });
// Approved hours count once activated by payment or deferral (Mariam #91/#92). isPaid is kept
// for records written before hoursActivated existed.
export const isActivated = (request) => request.hoursActivated === true || request.isPaid === true;
export const emptyExtraFunding = () => ({ approved: 0, unpaid: 0, paid: 0, byOffering: {} });
export async function readExtraFunding({ draft }, session = null) {
  const requests = await ExtraHoursRequest.find({ draft: draft._id, student: draft.student, academicTerm: draft.academicTerm, status: 'APPROVED' }).session(session).lean();
  const funding = emptyExtraFunding();
  for (const request of requests) {
    funding.approved += request.totalHours;
    if (!isActivated(request)) { funding.unpaid += request.totalHours; continue; }
    funding.paid += request.totalHours;
    for (const line of request.courses) funding.byOffering[idOf(line.offeringId)] = (funding.byOffering[idOf(line.offeringId)] ?? 0) + line.hours;
  }
  return funding;
}
