import { refuse } from './mockServer.js'

// Fake offering duplication (duplicateOfferings in services/offeringService.js, Habiba).
// Rules (24): copies are unpublished drafts; an offering the target term
// already has is skipped, never overwritten; room or instructor conflicts are
// flagged; no students, counts, requests or history are copied.

export function duplicate({ sourceAcademicYear, sourceSeason, targetTermId }) {
  if (!sourceAcademicYear || !sourceSeason) refuse(400, 'SOURCE_REQUIRED', 'Choose the year and season to copy from.', { fieldErrors: { sourceSeason: 'Choose a season.' } })
  if (!targetTermId) refuse(400, 'TARGET_REQUIRED', 'Choose the term to copy into.', { fieldErrors: { targetTermId: 'Choose a term.' } })
  if (String(sourceAcademicYear) === '2019') refuse(404, 'SOURCE_NOT_FOUND', `There is no ${sourceSeason.toLowerCase()} ${sourceAcademicYear} term to copy from.`)
  return {
    created: [
      { offeringId: 'dup-1', code: 'CSEN 501' },
      { offeringId: 'dup-2', code: 'CSEN 503' },
      { offeringId: 'dup-3', code: 'DMET 502' },
      { offeringId: 'dup-4', code: 'MATH 501' },
      { offeringId: 'dup-5', code: 'HUMA 501' },
    ],
    skipped: [
      { code: 'CSEN 301', reason: 'Already offered in the target term' },
      { code: 'MATH 301', reason: 'Already offered in the target term' },
    ],
    conflicts: [
      { offeringId: 'dup-3', code: 'DMET 502', kind: 'INSTRUCTOR', message: 'Dr. Rimon Elias is not active this term; pick another lecturer.' },
    ],
  }
}
