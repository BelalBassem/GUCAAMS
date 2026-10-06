import { TEMPLATE_STATUS } from '../utils/statuses.js'

// Fixtures for services/templateService.js. The service fills in each
// template's slots from the published offerings; `missing` leaves that many out.

const { DRAFT, PUBLISHED } = TEMPLATE_STATUS

const template = (major, semester, group, status, assignedStudents, updatedAt, missing = 0) => ({
  id: `tpl-${major.toLowerCase()}-${semester}-${group.toLowerCase()}`,
  termId: 'term-w26',
  major,
  semester,
  group,
  status,
  assignedStudents,
  updatedAt,
  missing,
})

export const MOCK_TEMPLATES = [
  template('CS', 5, 'T7', DRAFT, 0, '2026-10-04T09:12:00', 2),
  template('CS', 5, 'T8', PUBLISHED, 27, '2026-10-01T14:20:00'),
  template('CS', 5, 'T9', PUBLISHED, 26, '2026-10-01T15:02:00'),
  template('CS', 5, 'T11', PUBLISHED, 0, '2026-10-02T11:40:00'),
  template('DMET', 5, 'T7', PUBLISHED, 24, '2026-09-30T10:05:00'),
  template('DMET', 5, 'T8', DRAFT, 0, '2026-10-03T16:30:00', 1),
]
