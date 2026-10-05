import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Meter from '../../components/ui/Meter.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getMajors } from '../../services/courseService.js'
import { createSlot, deleteOffering, deleteSlot, getOffering, getTerms, setOfferingPublication, updateOffering, updateSlot } from '../../services/offeringService.js'
import { cn } from '../../utils/cn.js'
import { plural } from '../../utils/formatters.js'
import { hoursSummary, seatTotals, taughtTypes } from '../../utils/offerings.js'
import { PUBLICATION_STATUS } from '../../utils/statuses.js'
import { DAYS, SESSION_TYPES, SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, dayLabel, meetingWhen } from '../../utils/timetable.js'
import OfferingEditDialog from './OfferingEditDialog.jsx'
import SlotDialog from './SlotDialog.jsx'

const PAGE_SIZE = 10
const ALL = 'ALL'
const TYPE_ORDER = [SESSION_TYPES.LECTURE, SESSION_TYPES.TUTORIAL, SESSION_TYPES.LAB]
const DAY_ORDER = DAYS.map((day) => day.key)
const { PUBLISHED, UNPUBLISHED } = PUBLICATION_STATUS

// By type, then by when the group first meets in the week.
const firstMeeting = (slot) => [...slot.meetings].sort((a, b) => DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day) || (a.slot ?? 0) - (b.slot ?? 0))[0]
const bySchedule = (a, b) => {
  const [first, second] = [firstMeeting(a), firstMeeting(b)]
  return (
    TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) ||
    DAY_ORDER.indexOf(first?.day) - DAY_ORDER.indexOf(second?.day) ||
    (first?.slot ?? 0) - (second?.slot ?? 0) ||
    a.number - b.number
  )
}

// One line per weekly meeting of a group.
const perMeeting = (slot, render) => (
  <span className="flex flex-col gap-0.5 py-1.5">
    {slot.meetings.map((meeting) => (
      <span key={meeting.id}>{render(meeting)}</span>
    ))}
  </span>
)

const slotName = (slot) => `${SESSION_TYPE_LABELS[slot.type]} ${slot.group}`

// An offering's details and its lecture, tutorial and lab groups, with add,
// edit and delete (reqs 22, 23, 25, 26).
export default function OfferingDetailPage() {
  const { offeringId } = useParams()
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState(ALL)
  const [page, setPage] = useState(1)
  // Which dialog is open: { kind: 'slot' | 'edit' | 'delete-slot' | 'delete-offering' | 'unpublish', slot? }
  const [dialog, setDialog] = useState(null)

  const queryKey = ['offerings', 'detail', offeringId]
  const { data: offering, isPending, error, refetch } = useQuery({ queryKey, queryFn: () => getOffering(offeringId), retry: false })
  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const majors = useQuery({ queryKey: ['majors'], queryFn: getMajors })
  const term = terms.data?.terms.find((item) => item.id === offering?.termId)
  const listPath = offering ? `/offerings?term=${offering.termId}` : '/offerings'

  // Every change returns the offering; the list is refreshed too.
  const change = useMutation({
    mutationFn: ({ run }) => run(),
    onSuccess: (data, { message, leave }) => {
      queryClient.invalidateQueries({ queryKey: ['offerings'] })
      if (leave) {
        navigate(listPath)
      } else {
        if (data) queryClient.setQueryData(queryKey, data)
        setDialog(null)
      }
      toast.success(message)
    },
    onError: (failure, { quiet, failed }) => {
      // A group is saved in several requests; the ones before the refusal went through.
      queryClient.invalidateQueries({ queryKey: ['offerings'] })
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
        <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading the offering">
          <div className="grid gap-5 md:grid-cols-3">
            <Skeleton className="h-40 w-full rounded-lg" />
            <Skeleton className="h-40 w-full rounded-lg" />
            <Skeleton className="h-40 w-full rounded-lg" />
          </div>
          <Skeleton className="h-110 w-full rounded-lg" />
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
  const seats = seatTotals(offering)
  const published = offering.status === PUBLISHED
  const mostAssigned = Math.max(0, ...offering.slots.map((slot) => slot.assigned))
  // The server changes an offering only while it is unpublished and no student is in it.
  const locked = published ? 'Unpublish the offering to change it' : mostAssigned > 0 ? "Students are assigned to its groups, so it can't be changed" : undefined
  const counts = Object.fromEntries(TYPE_ORDER.map((type) => [type, offering.slots.filter((slot) => slot.type === type).length]))
  const visible = offering.slots.filter((slot) => tab === ALL || slot.type === tab).sort(bySchedule)
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const rows = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  // [[major, its eligible groups by semester]], majors in name order.
  const eligibleByMajor = [...new Map(offering.eligibleGroups.map((group) => [group.majorId, group])).values()]
    .sort((a, b) => a.major.localeCompare(b.major))
    .map((major) => [major, offering.eligibleGroups.filter((group) => group.majorId === major.majorId).sort((a, b) => a.semester - b.semester)])
  const remainingInTab = visible.reduce((total, slot) => total + slot.capacity - slot.assigned, 0)

  const saveSlot = (values) =>
    change.mutate({
      run: () => (dialog.slot ? updateSlot(offering.id, dialog.slot, values) : createSlot(offering.id, values)),
      message: dialog.slot ? `${slotName(values)} saved` : `${slotName(values)} added`,
      quiet: true,
    })

  const columns = [
    {
      key: 'type',
      header: 'Type',
      render: (slot) => (
        <span className="flex items-center gap-2">
          <i aria-hidden="true" className={cn('size-3 rounded-[3px] border', SESSION_TYPE_CLASSES[slot.type])} />
          {SESSION_TYPE_LABELS[slot.type]}
        </span>
      ),
    },
    { key: 'group', header: 'Group', mono: true, render: (slot) => <span className="font-semibold text-ink-strong">{slot.group}</span> },
    { key: 'day', header: 'Day', render: (slot) => (slot.meetings.length ? perMeeting(slot, (meeting) => dayLabel(meeting.day)) : <Badge tone="warning">No meeting</Badge>) },
    { key: 'time', header: 'Time', mono: true, render: (slot) => perMeeting(slot, meetingWhen) },
    { key: 'room', header: 'Room', mono: true, render: (slot) => perMeeting(slot, (meeting) => meeting.room) },
    {
      key: 'instructors',
      header: 'Instructor',
      render: (slot) =>
        slot.instructors.length ? (
          <>
            {slot.instructors[0]}
            {slot.instructors.length > 1 ? <span className="text-ink-muted"> +{slot.instructors.length - 1}</span> : null}
          </>
        ) : (
          <Badge tone="warning">Not set</Badge>
        ),
    },
    { key: 'capacity', header: 'Capacity', align: 'right', mono: true },
    { key: 'assigned', header: 'Assigned', align: 'right', mono: true },
    {
      key: 'remaining',
      header: 'Remaining',
      width: '190px',
      render: (slot) => {
        const left = slot.capacity - slot.assigned
        return (
          <span className="flex items-center gap-2">
            <Meter className="flex-1" value={slot.assigned} max={slot.capacity} label={`Seats assigned in ${slotName(slot)}`} />
            <span className={cn('w-14 text-right font-mono text-caption', left <= 0 ? 'font-semibold text-crimson-ink' : 'text-ink')}>{left <= 0 ? 'Full' : `${left} left`}</span>
          </span>
        )
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      width: '84px',
      render: (slot) => (
        <span className="inline-flex gap-1">
          <Button variant="ghost" size="sm" icon="edit" iconOnly aria-label={`Edit ${slotName(slot)}`} onClick={() => openDialog({ kind: 'slot', slot })} />
          <Button
            variant="ghost"
            size="sm"
            icon="trash"
            iconOnly
            aria-label={`Delete ${slotName(slot)}`}
            disabledReason={slot.assigned > 0 ? `${plural(slot.assigned, 'student')} assigned to this group, so it can't be deleted` : locked}
            onClick={() => openDialog({ kind: 'delete-slot', slot })}
          />
        </span>
      ),
    },
  ]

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
        meta={[
          term?.name,
          hoursSummary(offering.course),
          plural(offering.slots.length, 'group'),
          <>
            <span className="font-mono">
              {seats.assigned} / {seats.capacity}
            </span>{' '}
            seats assigned
          </>,
        ]}
        actions={
          <>
            <Button
              variant="danger-quiet"
              icon="trash"
              disabledReason={mostAssigned > 0 ? "Students are assigned to its groups, so it can't be deleted" : published ? 'Unpublish the offering to delete it' : undefined}
              onClick={() => openDialog({ kind: 'delete-offering' })}
            >
              Delete offering
            </Button>
            {published ? (
              <Button onClick={() => openDialog({ kind: 'unpublish' })}>Unpublish</Button>
            ) : (
              <Button
                loading={change.isPending && change.variables?.publish}
                disabledReason={offering.publishBlockedReason ? `Can't be published yet: ${offering.publishBlockedReason}` : undefined}
                onClick={() => change.mutate({ run: () => setOfferingPublication(offering.id, PUBLISHED), message: `${code} published`, failed: `Couldn't publish ${code}`, publish: true })}
              >
                Publish
              </Button>
            )}
            <Button variant="primary" icon="plus" disabledReason={locked} onClick={() => openDialog({ kind: 'slot', slot: null })}>
              Add group
            </Button>
          </>
        }
      />

      {locked ? (
        <Alert tone="locked" title={published ? 'This offering is published.' : 'Students are assigned to this offering.'}>
          {published ? "Unpublish it to change its instructors, eligible groups or groups. A group's capacity can still be changed." : "Its instructors, eligible groups and groups can't be changed, except a group's capacity."}
        </Alert>
      ) : null}

      {!published && offering.publishBlockedReason ? (
        <Alert tone="warning" icon="alert" title="Not ready to publish.">
          {offering.publishBlockedReason.charAt(0).toUpperCase() + offering.publishBlockedReason.slice(1)}.
        </Alert>
      ) : null}

      <div className="grid items-start gap-5 md:grid-cols-3">
        <Card>
          <Card.Header
            title="Instructors"
            actions={
              <Button size="sm" icon="edit" disabledReason={locked} onClick={() => openDialog({ kind: 'edit' })}>
                Edit
              </Button>
            }
          />
          <Card.Body dense>
            <ul className="flex flex-col gap-3">
              {offering.instructors.map((instructor) => (
                <li key={instructor} className="flex items-center gap-3">
                  <Avatar name={instructor} />
                  <span className="min-w-0 truncate text-body font-medium text-ink-strong">{instructor}</span>
                </li>
              ))}
            </ul>
          </Card.Body>
        </Card>
        <Card>
          <Card.Header
            title="Eligible groups"
            actions={
              <Button size="sm" icon="edit" disabledReason={locked} onClick={() => openDialog({ kind: 'edit' })}>
                Edit
              </Button>
            }
          />
          <Card.Body dense className="flex flex-col gap-3">
            {eligibleByMajor.map(([major, groups]) => (
              <div key={major.majorId} className="flex flex-col gap-1.5">
                <span className="text-caption text-ink-muted" title={major.majorName}>
                  {major.major}
                </span>
                <span className="flex flex-wrap gap-1.5">
                  {groups.map((group) => (
                    <Badge key={group.semester} tone="outline" dot={false}>
                      Semester {group.semester}
                    </Badge>
                  ))}
                </span>
              </div>
            ))}
            <p className="text-caption text-ink-muted">Students outside these groups can't be given a slot in this offering.</p>
          </Card.Body>
        </Card>
        <Card>
          <Card.Header title="Offering" />
          <Card.Body dense>
            <dl className="divide-y divide-line">
              {[
                ['Academic term', term?.name ?? ''],
                ['Publication', published ? 'Published' : 'Unpublished'],
                ['Weekly hours', hoursSummary(offering.course)],
                ['Seats remaining', seats.capacity ? String(seats.remaining) : 'No groups yet'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
                  <dt className="text-small text-ink-muted">{label}</dt>
                  <dd className="text-small font-medium text-ink-strong">{value}</dd>
                </div>
              ))}
            </dl>
          </Card.Body>
        </Card>
      </div>

      <section className="flex min-w-0 flex-col gap-3" aria-label="Groups">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Tabs
            label="Group type"
            className="flex-1"
            value={tab}
            onChange={(next) => {
              setTab(next)
              setPage(1)
            }}
            tabs={[{ key: ALL, label: 'All groups', count: offering.slots.length }, ...TYPE_ORDER.map((type) => ({ key: type, label: SESSION_TYPE_LABELS[type], count: counts[type] }))]}
          />
          {visible.length ? <span className="pb-2.5 text-small text-ink-muted">{plural(remainingInTab, 'seat')} remaining in this list</span> : null}
        </div>
        <DataTable
          caption={`Groups of ${code}`}
          dense
          columns={columns}
          rows={rows}
          page={currentPage}
          pageSize={PAGE_SIZE}
          total={visible.length}
          onPageChange={setPage}
          empty={{
            icon: 'calendar',
            title: tab === ALL ? 'No groups yet' : `No ${SESSION_TYPE_LABELS[tab].toLowerCase()} groups yet`,
            description: locked ? 'This offering has no group of this type.' : 'Add a group with its instructors, meetings and capacity.',
            action: locked ? undefined : (
              <Button size="sm" icon="plus" onClick={() => openDialog({ kind: 'slot', slot: null })}>
                Add group
              </Button>
            ),
          }}
        />
        <p className="text-caption text-ink-muted">Remaining capacity is calculated from capacity and assigned students; it can't be edited.</p>
      </section>

      {dialog?.kind === 'slot' ? <SlotDialog key={dialog.slot?.id ?? 'new'} course={offering.course} slot={dialog.slot} types={taughtTypes(offering.course)} defaultInstructors={offering.instructors} capacityOnly={dialog.slot ? locked : undefined} saving={change.isPending} error={change.error} onSave={saveSlot} onClose={closeDialog} /> : null}

      {dialog?.kind === 'edit' ? (
        <OfferingEditDialog
          offering={offering}
          majors={majors.data?.majors ?? []}
          saving={change.isPending}
          error={change.error}
          onClose={closeDialog}
          onSave={(values) => change.mutate({ run: () => updateOffering(offering, values), message: `${code} saved`, quiet: true })}
        />
      ) : null}

      <ConfirmDialog
        open={dialog?.kind === 'delete-slot'}
        title={dialog?.slot ? `Delete ${slotName(dialog.slot)}?` : ''}
        description={dialog?.slot ? `${code} ${slotName(dialog.slot)} and its ${plural(dialog.slot.meetings.length, 'weekly meeting')} will be removed from this offering. This can't be undone.` : ''}
        confirmLabel="Delete group"
        loading={change.isPending}
        error={change.error?.message}
        onCancel={closeDialog}
        onConfirm={() => change.mutate({ run: () => deleteSlot(offering.id, dialog.slot.id), message: `${slotName(dialog.slot)} deleted`, quiet: true })}
      />

      <ConfirmDialog
        open={dialog?.kind === 'delete-offering'}
        title={`Delete ${code} ${name}?`}
        description={`The offering and its ${plural(offering.slots.length, 'group')} will be removed from ${term?.name ?? 'this term'}. The course stays in the catalogue. This can't be undone.`}
        confirmLabel="Delete offering"
        loading={change.isPending}
        error={change.error?.message}
        onCancel={closeDialog}
        onConfirm={() => change.mutate({ run: () => deleteOffering(offering.id), message: `${code} offering deleted`, quiet: true, leave: true })}
      />

      <ConfirmDialog
        open={dialog?.kind === 'unpublish'}
        icon="eye"
        title={`Unpublish ${code} ${name}?`}
        description="It will no longer be available to schedule templates and draft schedules. Its groups and slots are kept, and you can publish it again."
        confirmLabel="Unpublish offering"
        loading={change.isPending}
        error={change.error?.message}
        onCancel={closeDialog}
        onConfirm={() => change.mutate({ run: () => setOfferingPublication(offering.id, UNPUBLISHED), message: `${code} unpublished`, quiet: true })}
      />
    </>
  )
}
