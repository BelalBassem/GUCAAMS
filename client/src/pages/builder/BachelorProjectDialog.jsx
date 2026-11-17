import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { getAdvisingSummary } from '../../services/advisingSummaryService.js'

// Requirement 60: the project is taken in a Winter or Spring term (the season of
// the draft's own term). In that term no regular course is required; up to four
// accompanying courses, at most two core and two humanities, are funded as extra hours.
const PROJECT_SEASONS = ['Winter', 'Spring']
const seasonOf = (termName) => PROJECT_SEASONS.find((season) => termName?.startsWith(`${season} `)) ?? null

// The reasons the server gives (409 BACHELOR_*), in the Advisor's terms.
function refusalMessage(error) {
  if (!error) return undefined
  const issues = error.details?.issues?.map((issue) => issue.message).filter(Boolean)
  if (error.code === 'SCHEDULE_CHANGED') return 'The schedule changed meanwhile. The latest version has been loaded; check it and try again.'
  return issues?.length ? issues.join(' ') : error.message
}

export default function BachelorProjectDialog({ student, builder, termName, onClose }) {
  const { user } = useAuth()
  const toast = useToast()
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  // The same system-calculated eligibility the Overview tab shows (59).
  const summary = useQuery({
    queryKey: ['student', student.id, 'advising-summary', user?.role],
    queryFn: () => getAdvisingSummary(student.id),
    retry: false,
  })
  const eligibility = summary.data?.bachelorEligibility ?? null
  const season = seasonOf(termName)

  const blockedReason = !termName ? 'Loading the academic term.'
    : !season ? `${termName} is not a Winter or Spring term. The bachelor project can only be added to a Winter or Spring draft.`
      : summary.isPending ? 'Checking eligibility.'
        : eligibility && !eligibility.eligible ? 'The student is not eligible for the bachelor project.'
          : undefined

  async function confirm() {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await builder.addBachelorProject()
      toast.success('Bachelor project added', { description: `${student.fullName} takes the project in ${termName}. Request extra hours for any accompanying courses.` })
      onClose()
    } catch (failure) {
      setError(failure)
    } finally {
      setSaving(false)
    }
  }

  return (
    <ConfirmDialog
      open
      tone="default"
      icon="cap"
      title={`Add the bachelor project to ${student.fullName}'s ${termName ?? ''} schedule?`}
      description="The project is taken in this term. This cannot be undone from the schedule builder."
      confirmLabel="Add bachelor project"
      confirmDisabledReason={blockedReason}
      loading={saving}
      error={refusalMessage(error)}
      onCancel={() => { if (!saving) onClose() }}
      onConfirm={confirm}
    >
      <div className="flex flex-col gap-4">
      <section aria-label="Bachelor-project eligibility" className="flex flex-col gap-2 rounded-md border border-line bg-surface-sunken px-4 py-3 text-small">
        <p className="font-medium text-ink-strong">Eligibility</p>
        {summary.isPending ? (
          <div aria-busy="true" aria-label="Checking eligibility"><Skeleton className="h-4 w-48" /></div>
        ) : summary.error ? (
          <p className="text-ink-muted">Eligibility couldn't be loaded ({summary.error.message}). The server checks it again when you confirm.</p>
        ) : eligibility?.eligible ? (
          <p>Eligible: every semester 1–6 course and all English courses including RPW are complete (one or two failed semester 1–6 courses are allowed).</p>
        ) : (
          <>
            <p>Not eligible yet:</p>
            <ul className="list-disc space-y-1 pl-5 text-ink-muted">
              {(eligibility?.missing ?? []).map((requirement) => <li key={requirement}>{requirement}</li>)}
            </ul>
          </>
        )}
      </section>
      <ul className="list-disc space-y-1 pl-5 text-small text-ink">
        <li>Term: <span className="font-medium">{termName ?? 'loading…'}</span>{season ? '' : ' (only Winter or Spring is allowed)'}.</li>
        <li>No regular course is required this term, and the regular allowance no longer applies.</li>
        <li>Up to four accompanying courses: at most two core courses and two humanities (German, Seminar, Introduction to Management, Project Management), 24 credit hours at most.</li>
        <li>Each accompanying course needs extra hours for its full credit value, approved by a Coordinator and paid or deferred by the student, before it counts.</li>
      </ul>
      </div>
    </ConfirmDialog>
  )
}
