import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import { useMySchedule } from '../../hooks/useMySchedule.js'
import { getEligibleSwapGroups } from '../../services/scheduleService.js'
import { cn } from '../../utils/cn.js'
import { weekSummary } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Schedule', to: '/schedule' }, { label: 'Schedule Swap' }]
const ELIGIBLE = 'eligible'
const pairLabel = (group) => `Group ${group.groupNumber} / Tutorial ${group.tutorialNumber}`

const BACK = (
  <Button to="/schedule" icon="calendar">
    Back to My Schedule
  </Button>
)

const daysOffText = (week) => (week.daysOff.length ? `${week.daysOff.length > 1 ? 'Days off' : 'Day off'} ${week.daysOff.join(', ')}` : 'No day off')

// How many of the group's sessions are not at the same time, in the same
// group, as one of mine.
function countDifferent(sessions, mine) {
  const signature = (s) => `${s.day}|${s.slot}|${s.courseId}|${s.type}|${s.groupNumber}|${s.tutorialNumber}|${s.room}|${s.weekPattern}`
  const own = new Set(mine.map(signature))
  return sessions.filter((session) => !own.has(signature(session))).length
}

function GroupOption({ group, mine, selected, onSelect }) {
  const week = weekSummary(group.sessions)
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-surface p-4 text-left shadow-xs transition-colors duration-150 ease-out',
        selected ? 'border-ember-600 bg-ember-50' : 'border-line hover:border-line-control',
      )}
      onClick={onSelect}
    >
      <span className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <span className="text-section font-semibold text-ink-strong">
            {pairLabel(group)}
          </span>
          <Badge tone="success" dot={false}>
            Same courses
          </Badge>
        </span>
        <span aria-hidden="true" className={cn('grid size-4 place-items-center rounded-full border bg-surface', selected ? 'border-ember-600' : 'border-line-control')}>
          {selected ? <span className="size-2 rounded-full bg-ember-600" /> : null}
        </span>
      </span>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
        <Detail label={week.daysOff.length > 1 ? 'Days off' : 'Day off'}>{week.daysOff.join(', ') || 'None'}</Detail>
        <Detail label="Earliest start" mono>
          {week.earliestStart}
        </Detail>
        <Detail label="Latest finish" mono>
          {week.latestFinish}
        </Detail>
        <Detail label="Sessions that differ" mono>
          {countDifferent(group.sessions, mine)} of {group.sessions.length}
        </Detail>
      </dl>
    </button>
  )
}

function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading eligible groups">
      <div className="grid gap-5 md:grid-cols-2">
        <Skeleton className="h-28 w-full rounded-lg" />
        <Skeleton className="h-28 w-full rounded-lg" />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Skeleton className="h-110 w-full rounded-lg" />
        <Skeleton className="h-110 w-full rounded-lg" />
      </div>
    </div>
  )
}

// Destination groups whose courses exactly match the student's, each compared
// with the student's own week (req 34). Viewing only: no swap request in Sprint 1.
export default function ScheduleSwapPage() {
  const mySchedule = useMySchedule()
  const eligible = useQuery({ queryKey: ['schedule', 'me', 'swap-groups'], queryFn: getEligibleSwapGroups })
  const [selectedPairId, setSelectedPairId] = useState(null)

  const schedule = mySchedule.data
  const groups = eligible.data?.groups ?? []
  const selected = groups.find((group) => group.id === selectedPairId) ?? groups[0]
  const term = schedule?.term?.name ?? ''
  const termText = term || 'this term'
  // The student's own group number, when the server's list lets it be told apart.
  const ownGroup = eligible.data?.ownGroup ?? (schedule?.groupNumber != null ? { groupNumber: schedule.groupNumber, tutorialNumber: schedule.tutorialNumber } : null)
  const isPending = mySchedule.isPending || eligible.isPending
  const error = mySchedule.error ?? eligible.error
  const retry = () => {
    if (mySchedule.error) mySchedule.refetch()
    if (eligible.error) eligible.refetch()
  }

  let content
  if (isPending) {
    content = <Loading />
  } else if (error) {
    content = (
      <Card>
        <ErrorState title="Couldn't load the eligible groups" error={error} onRetry={retry} />
      </Card>
    )
  } else if (!schedule.available) {
    content = (
      <Card>
        <EmptyState
          icon="swap"
          title="You aren't in a group yet"
          description={`Groups to swap into appear here once you have been assigned to a study group for ${termText}.`}
          action={BACK}
        />
      </Card>
    )
  } else if (!groups.length) {
    content = (
      <Card>
        <EmptyState
          icon="swap"
          title="No eligible groups this term"
          description={`No other group takes exactly your ${schedule.courses.length} courses in ${termText}, so there is nothing to compare.`}
          action={BACK}
        />
      </Card>
    )
  } else {
    const myWeek = weekSummary(schedule.sessions)
    const theirWeek = weekSummary(selected.sessions)
    content = (
      <>
        <Alert tone="info" title="A group is eligible when it takes exactly your courses this term:">
          <span className="font-mono">{schedule.courses.map((course) => course.code).join(', ')}</span>. You can compare the groups here; swap requests are not open yet.
        </Alert>

        <div role="radiogroup" aria-label="Group to compare with your schedule" className="grid gap-5 md:grid-cols-2">
          {groups.map((group) => (
            <GroupOption key={group.id} group={group} mine={schedule.sessions} selected={group.id === selected.id} onSelect={() => setSelectedPairId(group.id)} />
          ))}
        </div>

        <section aria-live="polite" className="flex flex-col gap-3">
          <h2 className="text-section font-semibold text-ink-strong">
            {pairLabel(selected)} compared with your schedule
          </h2>
          <div className="grid items-start gap-5 xl:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-body font-semibold text-ink-strong">
                  {ownGroup ? (
                    <span>
                      {pairLabel(ownGroup)}
                    </span>
                  ) : null}
                  <Badge dot={false}>Your schedule</Badge>
                </span>
                <span className="text-small text-ink-muted">{daysOffText(myWeek)}</span>
              </div>
              <WeeklyTimetable mode="compare" density="compact" sessions={schedule.sessions} slots={schedule.slots} compareWith={selected.sessions} showLegend={false} label={ownGroup ? `Your schedule, ${pairLabel(ownGroup)}` : 'Your schedule'} />
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-body font-semibold text-ink-strong">
                  <span>
                    {pairLabel(selected)}
                  </span>
                  <Badge tone="review" dot={false}>
                    Eligible group
                  </Badge>
                </span>
                <span className="text-small text-ink-muted">{daysOffText(theirWeek)}</span>
              </div>
              <WeeklyTimetable mode="compare" density="compact" sessions={selected.sessions} slots={schedule.slots} compareWith={schedule.sessions} label={`Schedule of ${pairLabel(selected)}`} />
            </div>
          </div>
        </section>
      </>
    )
  }

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Schedule Swap"
        meta={[
          ownGroup ? (
            <>
              You are in {pairLabel(ownGroup)}
            </>
          ) : null,
          term,
        ]}
        actions={BACK}
      />
      <Tabs label="Schedule Swap" tabs={[{ key: ELIGIBLE, label: 'Eligible groups', count: isPending || error ? undefined : groups.length }]} value={ELIGIBLE} />
      {content}
    </>
  )
}
