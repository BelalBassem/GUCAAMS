import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import Field from '../../components/ui/Field.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { getAssistantStatus } from '../../services/advisorAssistantService.js'
import { ROLES, STUDENT_TYPES } from '../../utils/roles.js'
import ElectiveRecommendations from './ElectiveRecommendations.jsx'
import GraduationPlanProposal from './GraduationPlanProposal.jsx'
import ScheduleSuggestions from './ScheduleSuggestions.jsx'

const INTERESTS_LIMIT = 500

// AI Assistant tab of the student detail hub (Omar, Sprint 3 extra feature).
// The assigned Advisor asks for three schedule options, an elective ranking
// and a graduation-plan proposal. Every suggestion is built by the scheduling
// engine under the advising rules; the model chooses and explains. Nothing is
// saved until the Advisor applies it.
//
// student: { id, fullName, studentType, assignedAdvisor? }
export default function AdvisorAssistantTab({ student }) {
  const { user } = useAuth()
  const [interests, setInterests] = useState('')
  const permitted = user?.role === ROLES.ADVISOR && student?.studentType === STUDENT_TYPES.ADVISING
  const status = useQuery({ queryKey: ['assistant-status'], queryFn: getAssistantStatus, enabled: permitted, staleTime: 15000, retry: false })

  if (!permitted) {
    return <Card><EmptyState icon="lock" title="The AI Assistant is for the student's Advisor" description="Only Advisors can use the assistant, for advising students." /></Card>
  }
  const model = status.data
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-section font-semibold text-ink-strong">AI Assistant</h2>
          <p className="text-small text-ink-muted">Suggestions for {student.fullName}&apos;s schedule, electives and graduation plan. Review each one; nothing changes until you apply it.</p>
        </div>
        {model ? (
          <Badge tone={model.available ? 'outline' : 'warning'}>
            {model.available ? `${model.model} · ${model.local ? 'runs on this server' : 'hosted'}` : 'Scheduling engine only'}
          </Badge>
        ) : null}
      </div>
      {model && !model.available ? (
        <Alert tone="info" title="The language model is not available">
          {model.reason ?? 'The model server is not reachable.'} Suggestions still work: the scheduling engine builds them with preset goals and plain explanations.
        </Alert>
      ) : null}
      <Card className="flex flex-col gap-2">
        <Field label="Student interests" help="Optional. Used to rank electives and pick goals, e.g. machine learning, wants Thursdays free. The model never receives the student's name or ID.">
          {(props) => (
            <Textarea {...props} rows={2} maxLength={INTERESTS_LIMIT} value={interests}
              placeholder="What the student enjoys or is aiming for" onChange={(event) => setInterests(event.target.value)} />
          )}
        </Field>
      </Card>
      <ScheduleSuggestions student={student} interests={interests} />
      <ElectiveRecommendations student={student} interests={interests} />
      <GraduationPlanProposal student={student} interests={interests} />
    </div>
  )
}
