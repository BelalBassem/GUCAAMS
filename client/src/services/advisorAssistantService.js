import apiClient from './apiClient.js'
import { toBuilderCourse, toBuilderResponse } from '../utils/advisingSchedule.js'

// AI Advisor Assistant (Omar, Sprint 3 extra feature). Contract: agreed with Omar
// (backend owner of this feature), server/controllers/advisorAssistantService.js.
// Advisors only, for their assigned advising students. Runs are polled: the
// server works in the background and records each agent step as it happens.

export const ASSISTANT_KINDS = { SCHEDULE: 'SCHEDULE', ELECTIVES: 'ELECTIVES', GRADUATION_PLAN: 'GRADUATION_PLAN' }

// Turns a schedule option's courses into the builder's course shape, so
// WeeklyTimetable can draw it like any other schedule.
function toRun(raw) {
  if (!raw) return null
  if (raw.kind !== ASSISTANT_KINDS.SCHEDULE || !raw.result?.options) return raw
  return {
    ...raw,
    result: {
      ...raw.result,
      options: raw.result.options.map((option) => {
        const courses = option.courses.map(toBuilderCourse)
        return { ...option, courses, sessions: courses.flatMap((course) => course.slots) }
      }),
    },
  }
}

// GET /advisor-assistant/status -> { provider, model, local, available, reason }
export async function getAssistantStatus() {
  const { data } = await apiClient.get('/advisor-assistant/status')
  return data
}

// POST /advisor-assistant/runs { studentId, kind, interests? } -> 202 { run }
// Errors: 409 RUN_IN_PROGRESS, NO_ACTIVE_DRAFT, SCHEDULE_NOT_EDITABLE; 403 NOT_ASSIGNED_ADVISOR
export async function startAssistantRun({ studentId, kind, interests = '' }) {
  const { data } = await apiClient.post('/advisor-assistant/runs', { studentId, kind, interests })
  return toRun(data.run)
}

// GET /advisor-assistant/runs/:runId -> { run } (status QUEUED | RUNNING | SUCCEEDED | FAILED, steps[], result)
export async function getAssistantRun(runId) {
  const { data } = await apiClient.get(`/advisor-assistant/runs/${runId}`)
  return toRun(data.run)
}

// GET /advisor-assistant/runs?studentId=&kind= -> { runs } newest first (at most 10)
export async function getLatestAssistantRun(studentId, kind) {
  const { data } = await apiClient.get('/advisor-assistant/runs', { params: { studentId, kind } })
  return toRun(data.runs[0] ?? null)
}

// POST /advisor-assistant/runs/:runId/options/:optionId/apply { expectedRevision }
// -> builder mutation { schedule, creditHours, validation, unchanged }
// Errors: 409 SCHEDULE_CHANGED (reload), a validation code with issues, 404 OPTION_NOT_FOUND
export async function applyAssistantOption(runId, optionId, expectedRevision) {
  const { data } = await apiClient.post(`/advisor-assistant/runs/${runId}/options/${optionId}/apply`, { expectedRevision })
  return toBuilderResponse(data)
}
