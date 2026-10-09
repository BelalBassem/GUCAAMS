import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import ErrorState from '../../components/ErrorState.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useToast } from '../../hooks/useToast.js'
import { deleteOffering, getInstructorAccounts, getOffering, getOfferingSchedule, setOfferingPublication, updateOffering } from '../../services/offeringService.js'
import { cn } from '../../utils/cn.js'
import { plural } from '../../utils/formatters.js'
import { INSTRUCTOR_TYPE_FOR, hoursSummary, instructorsOfType, rosterGaps, taughtTypes, weeklyHours } from '../../utils/offerings.js'
import { PUBLICATION_STATUS } from '../../utils/statuses.js'
import { SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, sessionsText } from '../../utils/timetable.js'
import OfferingEditDialog from './OfferingEditDialog.jsx'

const { PUBLISHED, UNPUBLISHED } = PUBLICATION_STATUS

const joinNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0])

// An offering's course, term and instructor roster, with edit, publish and
// delete (reqs 23, 25, 26, 27). Days, rooms and groups are not part of an
// offering: they are set when a coordinator generates the schedules.
export default function OfferingDetailPage() {
  const { offeringId } = useParams()
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // Which dialog is open: 'edit' | 'delete' | 'unpublish'
  const [dialog, setDialog] = useState(null)

  const queryKey = ['offerings', 'detail', offeringId]
  const { data: offering, isPending, error, refetch } = useQuery({ queryKey, queryFn: () => getOffering(offeringId), retry: false })
  const accounts = useQuery({ queryKey: ['instructor-accounts'], queryFn: getInstructorAccounts, enabled: dialog === 'edit' })
  const scheduleQuery = useQuery({ queryKey: ['offerings', 'schedule', offeringId], queryFn: () => getOfferingSchedule(offeringId), enabled: Boolean(offering), retry: false })
  const listPath = offering ? `/offerings?term=${offering.termId}` : '/offerings'

  // Every change returns the offering; the list is refreshed too.
  const change = useMutation({
    mutationFn: ({ run }) => run(),
    onSuccess: (data, { message, leave }) => {
      if (leave) {
        // The offering is gone: refresh the lists, but don't ask for it again.
        queryClient.invalidateQueries({ queryKey: ['offerings'], predicate: (query) => query.queryKey[1] !== 'detail' })
        navigate(listPath)
      } else {
        queryClient.invalidateQueries({ queryKey: ['offerings'] })
        if (data) queryClient.setQueryData(queryKey, data)
        setDialog(null)
      }
      toast.success(message)
    },
    onError: (failure, { quiet, failed }) => {
      // Dialogs show the server's reason themselves.
      if (!quiet) toast.error(failed, { description: failure.message })
    },
  })

  const closeDialog = () => {
    setDialog(null)
    change.reset()
  }
  const openDialog = (next) => {
    change.reset()
    setDialog(next)
  }

  const back = { label: 'Course Offerings', to: listPath }

  if (isPending) {
    return (
      <>
        <PageHeader back={back} title="Offering" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]" aria-busy="true" aria-label="Loading the offering">
          <Skeleton className="h-72 w-full rounded-lg" />
          <Skeleton className="h-48 w-full rounded-lg" />
        </div>
      </>
    )
  }

  if (error) {
    return (
      <>
        <PageHeader back={back} title="Offering" />
        <Card>
          <ErrorState title={error.status === 404 ? "This offering doesn't exist" : "Couldn't load the offering"} error={error} onRetry={error.status === 404 ? undefined : refetch} />
          {error.status === 404 ? (
            <div className="-mt-6 flex justify-center pb-10">
              <Button to="/offerings" icon="arrow-left">
                Back to Course Offerings
              </Button>
            </div>
          ) : null}
        </Card>
      </>
    )
  }

  const { code, name } = offering.course
  const published = offering.status === PUBLISHED
  // The server changes or deletes an offering only while it is unpublished.
  const locked = published ? 'Unpublish the offering first' : undefined
  const gaps = rosterGaps(offering.course, offering.instructors)

  return (
    <>
      <PageHeader
        back={back}
        title={
          <>
            <span className="font-mono">{code}</span> {name}
          </>
        }
        badge={<StatusBadge status={offering.status} />}
        meta={[offering.termName, hoursSummary(offering.course), plural(offering.instructors.length, 'instructor')]}
        actions={
          <>
            <Button variant="danger-quiet" icon="trash" disabledReason={locked} onClick={() => openDialog('delete')}>
              Delete offering
            </Button>
            {published ? (
              <Button onClick={() => openDialog('unpublish')}>Unpublish</Button>
            ) : (
              <Button
                variant="primary"
                loading={change.isPending && change.variables?.publish}
                onClick={() => change.mutate({ run: () => setOfferingPublication(offering.id, PUBLISHED), message: `${code} published`, failed: `Couldn't publish ${code}`, publish: true })}
              >
                Publish
              </Button>
            )}
          </>
        }
      />

      {published ? (
        <Alert tone="locked" title="This offering is published.">
          Unpublish it to change its instructors or delete it. That is refused once a generated schedule uses it.
        </Alert>
      ) : null}

      {offering.warnings.length ? (
        <Alert tone="warning" icon="alert" title="This offering needs attention.">
          {offering.warnings.join('. ')}.
        </Alert>
      ) : null}

      {gaps.length ? (
        <Alert tone="warning" icon="alert" title={`The roster has no ${joinNames(gaps)}.`}>
          Schedules can't be generated for this course until every part it is taught in has an instructor.{published ? '' : ' Add one with Edit.'}
        </Alert>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <Card.Header
            title="Instructors"
            description="One row per account and category. The same person can hold more than one category."
            actions={
              <Button size="sm" icon="edit" disabledReason={locked} onClick={() => openDialog('edit')}>
                Edit offering
              </Button>
            }
          />
          <Card.Body dense>
            <ul className="divide-y divide-line">
              {offering.instructors.map((instructor) => (
                <li key={`${instructor.userId}-${instructor.type}`} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <Avatar name={instructor.name} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body font-medium text-ink-strong">{instructor.name}</span>
                    {instructor.email ? <span className="truncate text-caption text-ink-muted">{instructor.email}</span> : null}
                  </span>
                  <Badge tone="outline" dot={false}>
                    {instructor.type}
                  </Badge>
                </li>
              ))}
            </ul>
          </Card.Body>
        </Card>

        <aside className="flex min-w-0 flex-col gap-5">
          <Card>
            <Card.Header title="Offering" />
            <Card.Body dense>
              <dl className="divide-y divide-line">
                {[
                  ['Academic term', offering.termName],
                  ['Publication', published ? 'Published' : 'Unpublished'],
                  ...(offering.course.type === 'ELECTIVE' ? [['Elective block', offering.electiveBlock ?? 'Not chosen']] : []),
                  ['Weekly hours', hoursSummary(offering.course) || 'None'],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
                    <dt className="text-small text-ink-muted">{label}</dt>
                    <dd className="text-right text-small font-medium text-ink-strong">{value}</dd>
                  </div>
                ))}
              </dl>
            </Card.Body>
          </Card>
          <Card>
            <Card.Header title="Who the schedule needs" />
            <Card.Body dense className="flex flex-col gap-3">
              {taughtTypes(offering.course).map((type) => {
                const category = INSTRUCTOR_TYPE_FOR[type]
                const count = instructorsOfType(offering.instructors, category).length
                return (
                  <div key={type} className="flex items-start gap-2.5">
                    <i aria-hidden="true" className={cn('mt-1 size-3 shrink-0 rounded-[3px] border', SESSION_TYPE_CLASSES[type])} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-small font-medium text-ink-strong">
                        {SESSION_TYPE_LABELS[type]} · {weeklyHours(offering.course, type)} h
                      </span>
                      <span className="text-caption text-ink-muted">{sessionsText(weeklyHours(offering.course, type))} for each group</span>
                    </span>
                    {count ? <Badge tone="success">{plural(count, category)}</Badge> : <Badge tone="warning">No {category}</Badge>}
                  </div>
                )
              })}
              <p className="text-caption text-ink-muted">Days, rooms and groups are set when the coordinator generates the schedules of the course's major and semester.</p>
            </Card.Body>
          </Card>
        </aside>
      </div>

      <Card>
        <Card.Header title="Available slots" description="Lecture, tutorial and lab options. Counts reflect assigned students; remaining seats use the full group capacity." actions={<Button size="sm" onClick={() => scheduleQuery.refetch()} loading={scheduleQuery.isFetching}>Refresh slots</Button>} />
        <Card.Body>
          {scheduleQuery.isPending ? <Skeleton className="h-80 w-full rounded-lg" /> : scheduleQuery.error ? (
            <ErrorState title="Couldn't load offering slots" error={scheduleQuery.error} onRetry={scheduleQuery.refetch} />
          ) : scheduleQuery.data.sessions.length ? (
            <WeeklyTimetable mode="options" sessions={scheduleQuery.data.sessions} slots={scheduleQuery.data.slots} label={`${code} available slots for ${offering.termName}`} />
          ) : <EmptyState icon="calendar" title="No generated slots yet" description="Slots appear after the coordinator generates schedules containing this offering." />}
        </Card.Body>
      </Card>

      {dialog === 'edit' ? (
        <OfferingEditDialog
          offering={offering}
          accounts={accounts.data ?? []}
          loadingAccounts={accounts.isPending}
          saving={change.isPending}
          error={change.error}
          onClose={closeDialog}
          onSave={(values) => change.mutate({ run: () => updateOffering(offering.id, values), message: `${code} offering saved`, quiet: true })}
        />
      ) : null}

      <ConfirmDialog
        open={dialog === 'delete'}
        title={`Delete ${code} ${name}?`}
        description={`The offering and its instructor roster will be removed from ${offering.termName || 'this term'}. The course stays in the catalogue. This can't be undone.`}
        confirmLabel="Delete offering"
        loading={change.isPending}
        error={change.error?.message}
        onCancel={closeDialog}
        onConfirm={() => change.mutate({ run: () => deleteOffering(offering.id), message: `${code} offering deleted`, quiet: true, leave: true })}
      />

      <ConfirmDialog
        open={dialog === 'unpublish'}
        icon="eye"
        title={`Unpublish ${code} ${name}?`}
        description="It will be left out when schedules are generated. Its instructors are kept, and you can publish it again."
        confirmLabel="Unpublish offering"
        loading={change.isPending}
        error={change.error?.message}
        onCancel={closeDialog}
        onConfirm={() => change.mutate({ run: () => setOfferingPublication(offering.id, UNPUBLISHED), message: `${code} unpublished`, quiet: true })}
      />
    </>
  )
}
