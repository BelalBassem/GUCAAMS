import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { SIGNPOST_PATH } from '../../routes/routeConfig.js'
import {
  acceptTeamRequest,
  cancelReasonLabel,
  deleteTeam,
  formatStudentMeta,
  getMyTeams,
  getTeamCourses,
  leaveTeam,
  rejectTeamRequest,
  TEAM_REQUEST_KIND,
  TEAM_REQUEST_STATUS,
  TEAM_STATUS,
  teamFinderKeys,
  withdrawTeamRequest,
} from '../../services/teamFinderService.js'
import { formatDate, formatRelative, plural } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import TeamFormDialog from './TeamFormDialog.jsx'

// Project Team Finder (Sprint 3), students only.
// Three tabs on /teams (matches server notification link '/teams'):
//   1. Courses: active-term courses with team/seeking status -> opens /teams/:courseId
//   2. My Teams: teams the student belongs to, with teammates' contact info and leader/member actions
//   3. Requests & Invites: received and sent JOIN requests and INVITEs

const TABS = {
  COURSES: 'courses',
  MY_TEAMS: 'my-teams',
  REQUESTS: 'requests',
}

function CourseStatusCell({ course }) {
  if (course.team) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <StatusBadge status={course.team.status} />
        <span className="font-mono text-small text-ink">
          {course.team.memberCount}/{course.team.capacity}
        </span>
        {course.team.isLeader ? <Badge tone="outline">Leader</Badge> : null}
      </span>
    )
  }
  if (course.seeking) {
    return <Badge tone="review" dot>Looking for a team</Badge>
  }
  return <span className="text-ink-muted">No team yet</span>
}

function RequestRow({ request, direction, busyId, onAccept, onReject, onWithdraw }) {
  const isPending = request.status === TEAM_REQUEST_STATUS.PENDING
  const isJoin = request.kind === TEAM_REQUEST_KIND.JOIN
  const isReceived = direction === 'received'
  const courseCode = request.course?.code ?? 'Course'
  const courseName = request.course?.name ?? ''
  const showStudentProfile = (isReceived && isJoin) || (!isReceived && !isJoin)
  const reason = request.status === TEAM_REQUEST_STATUS.CANCELLED ? cancelReasonLabel(request.cancelReason) : null

  return (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {showStudentProfile && request.student ? (
          <Avatar name={request.student.fullName} size="md" className="mt-0.5" />
        ) : (
          <span className="mt-0.5 inline-grid size-8 shrink-0 place-items-center rounded-full bg-surface-muted text-ink-muted">
            <Icon name="users" size={15} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={isJoin ? 'review' : 'ready'}>
              {isJoin ? 'Join request' : 'Team invite'}
            </Badge>
            <span className="font-mono text-small font-medium text-ink-strong">{courseCode}</span>
            {courseName ? <span className="text-small text-ink-muted">{courseName}</span> : null}
            <StatusBadge status={request.status} />
          </div>

          <p className="mt-1.5 text-body text-ink-strong">
            {isReceived && isJoin ? (
              <>
                <span className="font-medium">{request.student?.fullName ?? 'A student'}</span> asked to join your team
              </>
            ) : isReceived && !isJoin ? (
              <>You were invited to join a team in {courseCode}</>
            ) : !isReceived && !isJoin ? (
              <>
                You invited <span className="font-medium">{request.student?.fullName ?? 'a student'}</span> to join your team
              </>
            ) : (
              <>You asked to join a team in {courseCode}</>
            )}
          </p>

          {showStudentProfile && request.student && formatStudentMeta(request.student) ? (
            <p className="mt-0.5 text-small text-ink-muted">{formatStudentMeta(request.student)}</p>
          ) : null}

          {request.message ? (
            <p className="mt-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-small text-ink">
              {request.message}
            </p>
          ) : null}

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-muted">
            {request.createdAt ? <span>Sent {formatRelative(request.createdAt)}</span> : null}
            {request.decidedAt && !isPending ? <span>Updated {formatRelative(request.decidedAt)}</span> : null}
            {reason ? <span>Reason: {reason}</span> : null}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pl-4">
        {!showStudentProfile ? (
          <Button size="sm" variant="ghost" to={`/teams/${request.courseId}`}>
            View board
          </Button>
        ) : null}
        {isPending && isReceived ? (
          <>
            <Button
              size="sm"
              variant="danger-quiet"
              icon="x"
              disabled={busyId === request.id}
              onClick={() => onReject(request)}
            >
              {isJoin ? 'Reject' : 'Decline'}
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon="check"
              loading={busyId === request.id}
              onClick={() => onAccept(request)}
            >
              Accept
            </Button>
          </>
        ) : null}
        {isPending && !isReceived ? (
          <Button
            size="sm"
            variant="danger-quiet"
            icon="x"
            disabled={busyId === request.id}
            onClick={() => onWithdraw(request)}
          >
            Withdraw
          </Button>
        ) : null}
      </div>
    </li>
  )
}

function MyTeamCard({ team, onEdit, onLeave, onClose }) {
  const courseCode = team.course?.code ?? 'Course'
  const courseName = team.course?.name ?? ''

  return (
    <Card>
      <Card.Header
        actions={(
          <Button size="sm" variant="secondary" icon="arrow-right" to={`/teams/${team.courseId}`}>
            Course board
          </Button>
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-small font-medium text-ink-muted">{courseCode}</span>
          <StatusBadge status={team.status} />
          {team.isLeader ? <Badge tone="outline">You are the leader</Badge> : null}
        </div>
        <h2 className="mt-0.5 text-section font-semibold text-ink-strong">{courseName || courseCode}</h2>
        <p className="mt-0.5 text-small text-ink-muted">
          <span className="font-mono text-ink-strong">{team.memberCount}/{team.capacity}</span> members ·{' '}
          {team.status === TEAM_STATUS.FULL
            ? 'Team is full'
            : `${plural(team.openSpots, 'open spot')} left`}
        </p>
      </Card.Header>

      <Card.Body className="flex flex-col gap-4">
        {team.note ? (
          <div className="rounded-md border border-line bg-surface-sunken px-3.5 py-2.5 text-body text-ink">
            {team.note}
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-small font-semibold text-ink-strong">Members</h3>
            <p className="text-caption text-ink-muted">Contact details are shared only with your teammates.</p>
          </div>

          <ul className="divide-y divide-line rounded-md border border-line">
            {team.members.map((member) => {
              const meta = formatStudentMeta(member)
              return (
                <li key={member.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={member.fullName} size="md" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-ink-strong">{member.fullName}</span>
                        {member.isLeader ? <Badge tone="outline">Leader</Badge> : null}
                      </div>
                      <p className="text-small text-ink-muted">
                        {[member.studentId, meta].filter(Boolean).join(' · ') || 'Student'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small sm:text-right">
                    {member.email ? (
                      <a
                        href={`mailto:${member.email}`}
                        className="inline-flex items-center gap-1.5 font-mono text-small text-ink-strong underline decoration-line-strong underline-offset-2 hover:text-ember-700"
                      >
                        <Icon name="mail" size={14} className="text-ink-muted" />
                        {member.email}
                      </a>
                    ) : null}
                    {member.joinedAt ? (
                      <span className="text-caption text-ink-muted">Joined {formatDate(member.joinedAt)}</span>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      </Card.Body>

      <Card.Footer>
        {team.isLeader ? (
          <>
            <Button size="sm" variant="danger-quiet" icon="trash" onClick={() => onClose(team)}>
              Close team
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onLeave(team)}>
              Leave team
            </Button>
            <Button size="sm" variant="primary" icon="edit" onClick={() => onEdit(team)}>
              Edit team
            </Button>
          </>
        ) : (
          <Button size="sm" variant="danger-quiet" onClick={() => onLeave(team)}>
            Leave team
          </Button>
        )}
      </Card.Footer>
    </Card>
  )
}

export default function TeamFinderPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const queryClient = useQueryClient()
  const toast = useToast()

  const rawTab = params.get('tab')
  const tab = Object.values(TABS).includes(rawTab) ? rawTab : TABS.COURSES

  const [showHistory, setShowHistory] = useState(false)
  const [editingTeam, setEditingTeam] = useState(null)
  const [leavingTeam, setLeavingTeam] = useState(null)
  const [closingTeam, setClosingTeam] = useState(null)
  const [confirmRequest, setConfirmRequest] = useState(null) // { action: 'reject' | 'withdraw', request }
  const [acceptingId, setAcceptingId] = useState(null)

  const coursesQuery = useQuery({
    queryKey: teamFinderKeys.courses(),
    queryFn: getTeamCourses,
    retry: false,
  })
  const myTeamsQuery = useQuery({
    queryKey: teamFinderKeys.me(),
    queryFn: getMyTeams,
    retry: false,
  })

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: teamFinderKeys.all })
    queryClient.invalidateQueries({ queryKey: ['notifications'] })
  }

  const leaveMutation = useMutation({
    mutationFn: (team) => leaveTeam(team.id),
    onSuccess: (result, team) => {
      setLeavingTeam(null)
      toast.success('Left team', {
        description: result.deleted
          ? `Your ${team.course?.code ?? 'course'} team had no remaining members and was closed.`
          : result.newLeaderId
            ? `Leadership of the ${team.course?.code ?? 'course'} team was handed over to the next member.`
            : `You left your ${team.course?.code ?? 'course'} team.`,
      })
    },
    onSettled: invalidateAll,
  })

  const closeMutation = useMutation({
    mutationFn: (team) => deleteTeam(team.id),
    onSuccess: (_, team) => {
      setClosingTeam(null)
      toast.success('Team closed', {
        description: `Your ${team.course?.code ?? 'course'} team was removed and any pending requests were cancelled.`,
      })
    },
    onSettled: invalidateAll,
  })

  const acceptMutation = useMutation({
    mutationFn: (request) => acceptTeamRequest(request.id),
    onMutate: (request) => setAcceptingId(request.id),
    onSuccess: ({ team }, request) => {
      const code = request.course?.code ?? 'your course'
      toast.success(request.kind === TEAM_REQUEST_KIND.JOIN ? 'Join request accepted' : 'Invite accepted', {
        description: team.status === TEAM_STATUS.FULL
          ? `The ${code} team is now full (${team.memberCount}/${team.capacity}).`
          : `The ${code} team now has ${team.memberCount}/${team.capacity} members.`,
      })
    },
    onError: (error) => {
      toast.error("Couldn't accept request", { description: error.message })
    },
    onSettled: () => {
      setAcceptingId(null)
      invalidateAll()
    },
  })

  const rejectMutation = useMutation({
    mutationFn: (request) => rejectTeamRequest(request.id),
    onSuccess: (_, request) => {
      setConfirmRequest(null)
      toast.success(request.kind === TEAM_REQUEST_KIND.JOIN ? 'Join request rejected' : 'Invite declined')
    },
    onSettled: invalidateAll,
  })

  const withdrawMutation = useMutation({
    mutationFn: (request) => withdrawTeamRequest(request.id),
    onSuccess: (_, request) => {
      setConfirmRequest(null)
      toast.success(request.kind === TEAM_REQUEST_KIND.JOIN ? 'Join request withdrawn' : 'Invite withdrawn')
    },
    onSettled: invalidateAll,
  })

  const termName = coursesQuery.data?.term?.name ?? myTeamsQuery.data?.term?.name ?? null
  const courses = coursesQuery.data?.courses ?? []
  const myTeams = myTeamsQuery.data?.teams ?? []
  const sent = myTeamsQuery.data?.requests?.sent ?? []
  const received = myTeamsQuery.data?.requests?.received ?? []
  const pendingReceived = received.filter((r) => r.status === TEAM_REQUEST_STATUS.PENDING)
  const pendingSent = sent.filter((r) => r.status === TEAM_REQUEST_STATUS.PENDING)
  const visibleReceived = showHistory ? received : pendingReceived
  const visibleSent = showHistory ? sent : pendingSent
  const noActiveTerm = coursesQuery.error?.code === 'NO_ACTIVE_TERM' || myTeamsQuery.error?.code === 'NO_ACTIVE_TERM'

  function selectTab(next) {
    setParams(next === TABS.COURSES ? {} : { tab: next }, { replace: true })
  }

  const courseColumns = [
    { key: 'code', header: 'Code', mono: true, width: '112px', render: (course) => <span className="font-medium text-ink-strong">{course.code}</span> },
    { key: 'name', header: 'Course', render: (course) => <span className="font-medium text-ink-strong">{course.name}</span> },
    { key: 'status', header: 'Your status', render: (course) => <CourseStatusCell course={course} /> },
    {
      key: 'open',
      header: 'Open board',
      srOnly: true,
      align: 'right',
      width: '132px',
      render: (course) => (
        <Button
          size="sm"
          variant="secondary"
          icon="chevron-right"
          onClick={(event) => {
            event.stopPropagation()
            navigate(`/teams/${course.id}`)
          }}
        >
          Open board
        </Button>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Campus', to: SIGNPOST_PATH }, { label: 'Team Finder' }]}
        title="Team Finder"
        meta={[
          termName,
          coursesQuery.data ? plural(courses.length, 'course') : null,
          myTeamsQuery.data ? plural(myTeams.length, 'team') : null,
          pendingReceived.length ? `${plural(pendingReceived.length, 'pending request')}` : null,
        ]}
      />

      {noActiveTerm ? (
        <Card>
          <EmptyState
            icon="calendar"
            title="No active academic term"
            description="Team Finder opens once an academic term is active."
          />
        </Card>
      ) : (
        <>
          <Tabs
            label="Team Finder sections"
            tabs={[
              { key: TABS.COURSES, label: 'Courses', count: coursesQuery.data ? courses.length : undefined },
              { key: TABS.MY_TEAMS, label: 'My Teams', count: myTeamsQuery.data ? myTeams.length : undefined },
              {
                key: TABS.REQUESTS,
                label: 'Requests & Invites',
                count: pendingReceived.length > 0 ? pendingReceived.length : undefined,
              },
            ]}
            value={tab}
            onChange={selectTab}
          />

          <div className="vt-tab-panel flex flex-col gap-5">
            {tab === TABS.COURSES ? (
              <DataTable
                caption="Your courses in Team Finder"
                columns={courseColumns}
                rows={courses}
                rowKey={(course) => course.id}
                loading={coursesQuery.isPending}
                error={coursesQuery.error}
                onRetry={coursesQuery.refetch}
                errorTitle="Couldn't load your courses"
                onRowClick={(course) => navigate(`/teams/${course.id}`)}
                rowLabel={(course) => `Open Team Finder board for ${course.code} ${course.name}`}
                empty={{
                  icon: 'book',
                  title: 'No registered courses to show yet',
                  description: user.role === ROLES.ADVISING_STUDENT
                    ? 'Your courses appear here once your advising schedule is Ready for Student Review or Processed.'
                    : 'Your courses appear here as soon as you are assigned to a study group for the active term.',
                  action: <Button variant="secondary" icon="calendar" to="/schedule">View My Schedule</Button>,
                }}
              />
            ) : null}

            {tab === TABS.MY_TEAMS ? (
              myTeamsQuery.isPending ? (
                <LoadingSection shape="card" label="Loading your teams…" />
              ) : myTeamsQuery.error ? (
                <Card>
                  <ErrorState
                    title="Couldn't load your teams"
                    error={myTeamsQuery.error}
                    onRetry={myTeamsQuery.refetch}
                  />
                </Card>
              ) : myTeams.length === 0 ? (
                <Card>
                  <EmptyState
                    icon="users"
                    title="You are not in any teams yet"
                    description="Open one of your courses to create a project team, request to join an open team, or post that you are looking for teammates."
                    action={(
                      <Button variant="primary" icon="book" onClick={() => selectTab(TABS.COURSES)}>
                        Browse course boards
                      </Button>
                    )}
                  />
                </Card>
              ) : (
                <div className="flex flex-col gap-4">
                  {myTeams.map((team) => (
                    <MyTeamCard
                      key={team.id}
                      team={team}
                      onEdit={(selected) => setEditingTeam(selected)}
                      onLeave={(selected) => {
                        leaveMutation.reset()
                        setLeavingTeam(selected)
                      }}
                      onClose={(selected) => {
                        closeMutation.reset()
                        setClosingTeam(selected)
                      }}
                    />
                  ))}
                </div>
              )
            ) : null}

            {tab === TABS.REQUESTS ? (
              myTeamsQuery.isPending ? (
                <LoadingSection shape="list" rows={4} label="Loading requests and invites…" />
              ) : myTeamsQuery.error ? (
                <Card>
                  <ErrorState
                    title="Couldn't load requests and invites"
                    error={myTeamsQuery.error}
                    onRetry={myTeamsQuery.refetch}
                  />
                </Card>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-small text-ink-muted">
                      {plural(pendingReceived.length, 'pending received')} · {plural(pendingSent.length, 'pending sent')}
                    </p>
                    <Checkbox checked={showHistory} onChange={(event) => setShowHistory(event.target.checked)}>
                      Show decided and cancelled history
                    </Checkbox>
                  </div>

                  {pendingReceived.length > 0 ? (
                    <Alert tone="info" title={`You have ${plural(pendingReceived.length, 'pending item')} waiting for your response.`}>
                      Accepting a join request or invite adds the member immediately and cancels any other pending requests for that student in the same course.
                    </Alert>
                  ) : null}

                  <Card>
                    <Card.Header
                      title="Received"
                      description="Join requests to teams you lead, and invites sent to you."
                    />
                    {visibleReceived.length === 0 ? (
                      <EmptyState
                        compact
                        icon="inbox"
                        title={showHistory ? 'No received requests or invites yet' : 'No pending received requests'}
                        description={showHistory
                          ? 'Incoming join requests and team invites will appear here.'
                          : 'Switch on history above to review past decisions.'}
                      />
                    ) : (
                      <ul className="divide-y divide-line">
                        {visibleReceived.map((request) => (
                          <RequestRow
                            key={request.id}
                            request={request}
                            direction="received"
                            busyId={acceptingId}
                            onAccept={(item) => acceptMutation.mutate(item)}
                            onReject={(item) => {
                              rejectMutation.reset()
                              setConfirmRequest({ action: 'reject', request: item })
                            }}
                          />
                        ))}
                      </ul>
                    )}
                  </Card>

                  <Card>
                    <Card.Header
                      title="Sent"
                      description="Join requests you sent to teams, and invites you sent as a team leader."
                    />
                    {visibleSent.length === 0 ? (
                      <EmptyState
                        compact
                        icon="send"
                        title={showHistory ? 'No sent requests or invites yet' : 'No pending sent requests'}
                        description={showHistory
                          ? 'Requests and invites you send from course boards appear here.'
                          : 'Switch on history above to review past requests.'}
                      />
                    ) : (
                      <ul className="divide-y divide-line">
                        {visibleSent.map((request) => (
                          <RequestRow
                            key={request.id}
                            request={request}
                            direction="sent"
                            busyId={acceptingId}
                            onWithdraw={(item) => {
                              withdrawMutation.reset()
                              setConfirmRequest({ action: 'withdraw', request: item })
                            }}
                          />
                        ))}
                      </ul>
                    )}
                  </Card>
                </>
              )
            ) : null}
          </div>
        </>
      )}

      <TeamFormDialog
        open={Boolean(editingTeam)}
        onClose={() => setEditingTeam(null)}
        team={editingTeam}
        course={editingTeam?.course}
      />

      <ConfirmDialog
        open={Boolean(leavingTeam)}
        onCancel={() => setLeavingTeam(null)}
        onConfirm={() => leaveMutation.mutate(leavingTeam)}
        title={leavingTeam ? `Leave your ${leavingTeam.course?.code ?? 'course'} team?` : ''}
        description={leavingTeam
          ? leavingTeam.memberCount <= 1
            ? 'You are the only member. Leaving will permanently close this team and cancel any pending requests.'
            : leavingTeam.isLeader
              ? 'Leadership will transfer to the member who joined earliest. You can join or create another team in this course afterward.'
              : 'You will be removed from this team and can join or create another team in this course.'
          : ''}
        confirmLabel="Leave team"
        cancelLabel="Stay in team"
        icon="logout"
        loading={leaveMutation.isPending}
        error={leaveMutation.error?.message}
      />

      <ConfirmDialog
        open={Boolean(closingTeam)}
        onCancel={() => setClosingTeam(null)}
        onConfirm={() => closeMutation.mutate(closingTeam)}
        title={closingTeam ? `Close your ${closingTeam.course?.code ?? 'course'} team?` : ''}
        description="This removes all members from the team and cancels any pending join requests and invites. This cannot be undone."
        confirmLabel="Close team"
        cancelLabel="Keep team"
        icon="trash"
        loading={closeMutation.isPending}
        error={closeMutation.error?.message}
      />

      <ConfirmDialog
        open={Boolean(confirmRequest)}
        onCancel={() => setConfirmRequest(null)}
        onConfirm={() => {
          if (confirmRequest.action === 'reject') rejectMutation.mutate(confirmRequest.request)
          else withdrawMutation.mutate(confirmRequest.request)
        }}
        title={confirmRequest
          ? confirmRequest.action === 'reject'
            ? confirmRequest.request.kind === TEAM_REQUEST_KIND.JOIN
              ? `Reject join request from ${confirmRequest.request.student?.fullName ?? 'this student'}?`
              : `Decline team invite for ${confirmRequest.request.course?.code ?? 'this course'}?`
            : confirmRequest.request.kind === TEAM_REQUEST_KIND.JOIN
              ? `Withdraw your join request for ${confirmRequest.request.course?.code ?? 'this course'}?`
              : `Withdraw invite to ${confirmRequest.request.student?.fullName ?? 'this student'}?`
          : ''}
        description={confirmRequest?.action === 'reject'
          ? 'The other side will be notified. No reason is recorded.'
          : 'This pending request will be cancelled immediately.'}
        confirmLabel={confirmRequest?.action === 'reject'
          ? confirmRequest.request.kind === TEAM_REQUEST_KIND.JOIN ? 'Reject request' : 'Decline invite'
          : 'Withdraw'}
        cancelLabel="Keep pending"
        icon="x"
        loading={rejectMutation.isPending || withdrawMutation.isPending}
        error={confirmRequest?.action === 'reject' ? rejectMutation.error?.message : withdrawMutation.error?.message}
      />
    </>
  )
}
