import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addBachelorProject,
  createAdvisingSchedule,
  getAdvisingSchedule,
  getAdvisingScheduleById,
  getCourseOptions,
  markScheduleReady,
  processSchedule,
  reopenSchedule,
  saveCourseSlots,
} from '../services/builderService.js'
import { getDraftRemovalRequests } from '../services/mandatoryRemovalService.js'
import { getTerm } from '../services/termService.js'
import { previewCourse } from '../utils/advisingSchedule.js'

export const builderKey = (studentId, draftId) => ['advising-builder', studentId, draftId || 'active']
const draftLocks = new Set()
const refreshOnReturn = { refetchOnWindowFocus: 'always', refetchOnMount: 'always' }
export default function useAdvisingBuilder(studentId, draftId, enabled = true) {
  const client = useQueryClient()
  const key = builderKey(studentId, draftId)
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null)
  const [saveError, setSaveError] = useState(null)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [feedback, setFeedback] = useState('')
  // A one-off motion for the timetables (WeeklyTimetable `cue`): the meetings a
  // save added drop in once the server accepted it; the two meetings of a
  // refused clash nudge apart. { kind: 'drop' | 'nudge', ids, key, at }.
  const [cue, setCue] = useState(null)
  const playCue = (kind, ids) => {
    if (ids.length) setCue((previous) => ({ kind, ids, key: (previous?.key ?? 0) + 1, at: Date.now() }))
  }
  const builder = useQuery({
    ...refreshOnReturn,
    queryKey: key,
    enabled,
    retry: false,
    queryFn: async () => {
      const schedule = draftId ? await getAdvisingScheduleById(draftId) : await getAdvisingSchedule(studentId)
      if (schedule && schedule.studentId !== studentId) throw new Error('This draft belongs to another student. Open the matching student profile.')
      return schedule
    },
  })
  const schedule = builder.data
  const options = useQuery({
    ...refreshOnReturn,
    queryKey: ['builder-options', schedule?.id],
    enabled: enabled && Boolean(schedule),
    queryFn: () => getCourseOptions(schedule.id),
  })
  const requests = useQuery({
    ...refreshOnReturn,
    queryKey: ['draft-removal-requests', schedule?.id],
    enabled: enabled && Boolean(schedule),
    queryFn: () => getDraftRemovalRequests(schedule.id),
  })
  const term = useQuery({
    queryKey: ['builder-term', schedule?.academicTermId],
    enabled: enabled && Boolean(schedule?.academicTermId),
    queryFn: () => getTerm(schedule.academicTermId),
  })

  async function refresh() {
    setNeedsRefresh(true)
    try {
      const result = await builder.refetch({ throwOnError: true })
      await Promise.all([
        client.invalidateQueries({ queryKey: ['builder-options'] }),
        client.invalidateQueries({ queryKey: ['builder-slots'] }),
        client.invalidateQueries({ queryKey: ['draft-removal-requests'] }),
      ])
      setNeedsRefresh(false)
      return result.data
    } catch (error) {
      setSaveError(error.message)
      throw error
    }
  }

  async function run(action, optimistic = null) {
    const lockId = schedule?.id ?? `create:${studentId}`
    if (lock.current || draftLocks.has(lockId) || needsRefresh) return false
    draftLocks.add(lockId)
    lock.current = true
    setBusy(true)
    setSaveError(null)
    setFeedback('Saving…')
    setPreview(optimistic)
    try {
      const result = await action()
      client.setQueryData(key, (previous) => ({ ...previous, ...result }))
      await Promise.all([
        client.invalidateQueries({ queryKey: ['builder-options'] }),
        client.invalidateQueries({ queryKey: ['builder-slots'] }),
        client.invalidateQueries({ queryKey: ['draft-removal-requests'] }),
        client.invalidateQueries({ queryKey: ['schedule'] }),
      ])
      setFeedback('Saved')
      return true
    } catch (error) {
      setPreview(null)
      if (error.code === 'TIMETABLE_CLASH') {
        const clash = (error.details?.issues ?? []).find((issue) => issue.code === 'TIMETABLE_CLASH')
        if (clash) playCue('nudge', [clash.slotId, clash.conflictingSlotId].filter(Boolean))
      }
      const uncertain = ['SCHEDULE_CHANGED', 'REQUEST_TIMEOUT', 'NETWORK_ERROR'].includes(error.code) || error.status >= 500
      let message = error.message
      if (uncertain) {
        try {
          await refresh()
          message +=
            error.code === 'SCHEDULE_CHANGED'
              ? ' The latest schedule has been loaded. Choose the meeting again.'
              : ' The latest saved schedule has been loaded. Check it before choosing again.'
        } catch {
          message += ' Refresh successfully before making another change.'
        }
      } else {
        await Promise.all([client.invalidateQueries({ queryKey: ['builder-slots'] }), builder.refetch()])
      }
      setSaveError(message)
      setFeedback('Change not saved')
      return false
    } finally {
      setPreview(null)
      draftLocks.delete(lockId)
      lock.current = false
      setBusy(false)
    }
  }

  // Process and reopen (81, 82) run from a dialog, so the error goes back to it
  // (with its blockers or issues) instead of the page's banner. Refusals that mean
  // the page is out of date reload the schedule first.
  async function changeStatus(action) {
    const lockId = schedule.id
    if (lock.current || draftLocks.has(lockId) || needsRefresh) throw new Error('Finish or refresh the current change first.')
    draftLocks.add(lockId)
    lock.current = true
    setBusy(true)
    setSaveError(null)
    setFeedback('Saving…')
    try {
      const result = await action()
      client.setQueryData(key, (previous) => ({ ...previous, ...result }))
      await Promise.all(
        ['builder-options', 'builder-slots', 'draft-removal-requests', 'schedule', 'student'].map((name) => client.invalidateQueries({ queryKey: [name] })),
      )
      setFeedback('Saved')
      return result
    } catch (error) {
      setFeedback('Change not saved')
      const stale = ['SCHEDULE_CHANGED', 'SCHEDULE_NOT_READY', 'SCHEDULE_NOT_PROCESSED', 'SCHEDULE_INVALID', 'PROCESSING_BLOCKED', 'REQUEST_TIMEOUT', 'NETWORK_ERROR'].includes(error.code) || error.status >= 500
      if (stale) await builder.refetch().catch(() => {})
      throw error
    } finally {
      draftLocks.delete(lockId)
      lock.current = false
      setBusy(false)
    }
  }

  return {
    ...builder,
    schedule: preview ?? schedule,
    confirmedSchedule: schedule,
    options,
    requests,
    term,
    busy,
    saveError,
    needsRefresh,
    feedback,
    refresh,
    create: () => run(() => createAdvisingSchedule(studentId)),
    cue,
    saveSlots: async (course, slots, slotIds) => {
      const before = new Set((schedule.courses.find((item) => item.offeringId === course.offeringId)?.slots ?? []).map((slot) => slot.slotId))
      const saved = await run(() => saveCourseSlots(schedule.id, course.offeringId, slotIds, schedule.revision), previewCourse(schedule, course, slots))
      if (saved) playCue('drop', slotIds.filter((id) => !before.has(id)))
      return saved
    },
    // Start over: clear every course's meetings, one save per course, each with
    // the revision the previous save returned. There is no endpoint that deletes
    // a draft, and a removal is always accepted, so the empty draft stays.
    clearAll: () =>
      run(
        async () => {
          let current = schedule
          for (const course of schedule.courses) {
            current = { ...current, ...(await saveCourseSlots(schedule.id, course.offeringId, [], current.revision)) }
          }
          return current
        },
        { ...schedule, courses: [], sessions: [] },
      ),
    share: () => run(() => markScheduleReady(schedule.id, schedule.revision)),
    // Read the revision when called, so a retry after a refresh sends the new one.
    process: () => changeStatus(() => processSchedule(schedule.id, schedule.revision)),
    reopen: (reason) => changeStatus(() => reopenSchedule(schedule.id, schedule.revision, reason)),
    // Req 60: like process and reopen, a refusal (ineligible, wrong season) goes back to its dialog.
    addBachelorProject: () => changeStatus(() => addBachelorProject(schedule.id, schedule.academicTermId, schedule.revision)),
  }
}
