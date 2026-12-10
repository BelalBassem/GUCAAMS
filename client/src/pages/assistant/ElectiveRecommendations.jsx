import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Meter from '../../components/ui/Meter.jsx'
import useAssistantRun from '../../hooks/useAssistantRun.js'
import { ASSISTANT_KINDS } from '../../services/advisorAssistantService.js'
import AssistantRunPanel from './AssistantRunPanel.jsx'

const IMPACT_TONES = { positive: 'success', negative: 'danger', neutral: 'outline' }
const FACTOR_LABELS = { GRADES: 'Grades', INTERESTS: 'Interests', AVAILABILITY: 'Seats' }

// The engine-only reason is the positive factors joined into sentences.
const restatesFactors = (elective) => elective.reason.split(/\.\s*/).filter(Boolean)
  .every((sentence) => elective.factors.some((factor) => factor.detail.includes(sentence)))

// Section 2 of the AI Assistant tab: electives ranked by named factors (grades
// in related courses, stated interests, free seats), with the model's reason.
export default function ElectiveRecommendations({ student, interests }) {
  const state = useAssistantRun(student.id, ASSISTANT_KINDS.ELECTIVES)
  const result = state.run?.result
  const electives = result?.electives ?? []
  const noInterestMatch = Boolean(result?.interests && !result.interests.matchedCodes.length && electives.length)
  return (
    <AssistantRunPanel
      id="assistant-electives"
      title="Elective recommendations"
      description="Top 3 by related grades, interests and free seats."
      action={{ label: 'Rank electives', again: 'Rank again' }}
      onStart={() => state.start.mutate(interests)}
      state={state}
      emptyText="No ranking yet."
    >
      {result?.scope === 'FUTURE_TERMS' ? (
        <p className="text-small text-ink-muted">None offered this term; ranked for the graduation plan.</p>
      ) : electives.length > 0 ? (
        <p className="text-small text-ink-muted">
          {[result.allowedSelectionCount ? `Can take ${result.allowedSelectionCount} this term` : null,
            result.considered ? `best ${electives.length} of ${result.considered} not yet taken` : null].filter(Boolean).join(' · ')}
        </p>
      ) : null}
      {noInterestMatch ? (
        <Alert tone="warning" title={`No elective covers ${result.interests.terms.join(' ')}.`}>Ranked by grades instead.</Alert>
      ) : null}
      {electives.length ? (
        <ol className="flex flex-col divide-y divide-line">
          {electives.map((elective, index) => (
            <li key={elective.courseId} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-caption text-ink-muted">{index + 1}</span>
                <span className="font-mono text-body font-medium text-ink-strong">{elective.code}</span>
                <span className="text-body text-ink">{elective.name}</span>
                {elective.track ? <Badge tone="outline">{elective.track}</Badge> : null}
                <span className="ml-auto flex items-center gap-2">
                  <Meter value={Math.round(elective.score * 100)} max={100} tone="neutral" label={`Fit score for ${elective.code}`} className="w-24" />
                  <span className="w-10 text-right font-mono text-caption text-ink-strong">{Math.round(elective.score * 100)}%</span>
                </span>
              </div>
              {/* Engine-only reasons just restate the factors, so they show once, as the chips. */}
              {elective.reason && !restatesFactors(elective) ? (
                <p className="text-small text-ink">{elective.reason}</p>
              ) : null}
              {elective.factors.some((factor) => factor.impact === 'negative') ? <ul className="flex flex-wrap gap-1.5" aria-label={`Problems for ${elective.code}`}>
                {elective.factors.filter((factor) => factor.impact === 'negative').map((factor) => (
                  <li key={factor.factor} className="min-w-0 max-w-full">
                    <Badge tone={IMPACT_TONES[factor.impact]} className="h-auto! max-w-full py-0.5 whitespace-normal!">
                      <span className="sr-only">{FACTOR_LABELS[factor.factor] ?? factor.factor}: </span>{factor.detail}
                    </Badge>
                  </li>
                ))}
              </ul> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-small text-ink-muted">This student has no remaining electives to rank.</p>
      )}
    </AssistantRunPanel>
  )
}
