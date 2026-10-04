import { DAY_CHOICES, EMPTY_PREFERENCES, RANGE_KINDS } from '../utils/preferences.js'

// Fixtures for services/preferencesService.js, keyed by the mock user's id.

const ADVISING_DEADLINE = '2026-10-22T23:59:00'
const AVAILABLE_GROUPS = ['T9', 'T11', 'T12', 'T14']

export const MOCK_PREFERENCES = {
  'u-advising': {
    editable: true,
    advisingDeadline: ADVISING_DEADLINE,
    updatedAt: '2026-09-29T18:05:00',
    availableGroups: AVAILABLE_GROUPS,
    preferences: {
      days: { SAT: DAY_CHOICES.PREFER, SUN: DAY_CHOICES.PREFER, TUE: DAY_CHOICES.DAY_OFF, THU: DAY_CHOICES.AVOID },
      timeRanges: [
        { id: 't1', kind: RANGE_KINDS.PREFER, from: '08:15', to: '13:15' },
        { id: 't2', kind: RANGE_KINDS.AVOID, from: '15:45', to: '17:15' },
      ],
      groups: ['T12', 'T14'],
      note: 'I commute from 6th of October, so an early finish matters more than a late start.',
      priority: ['day:TUE', 'time:t2', 'groups', 'time:t1', 'day:THU', 'day:SAT', 'day:SUN'],
    },
  },
}

// A student who has not submitted anything yet.
export const NO_PREFERENCES = {
  editable: true,
  advisingDeadline: ADVISING_DEADLINE,
  updatedAt: null,
  availableGroups: AVAILABLE_GROUPS,
  preferences: EMPTY_PREFERENCES,
}
