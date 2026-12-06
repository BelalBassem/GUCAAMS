import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams, useSearchParams } from 'react-router-dom'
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
import Tabs from '../../components/ui/Tabs.jsx'
import { useToast } from '../../hooks/useToast.js'
import { SIGNPOST_PATH } from '../../routes/routeConfig.js'
import {
  formatStudentMeta,
  getCourseTeamBoard,
  getMyTeams,
  stopSeeking,
  TEAM_REQUEST_KIND,
  TEAM_REQUEST_STATUS,
  TEAM_STATUS,
  teamFinderKeys,
} from '../../services/teamFinderService.js'
import { formatRelative, plural } from '../../utils/formatters.js'
import RequestMessageDialog from './RequestMessageDialog.jsx'
import SeekingDialog from './SeekingDialog.jsx'
import TeamFormDialog from './TeamFormDialog.jsx'

// Course Team Board (/teams/:courseId), students only.
// Shows open teams and classmates looking for a team in one active-term course,
// with same-tutorial filtering and actions based on the student's current state.

const VIEWS = {
  TEAMS: 'teams',
  SEEKERS: 'seekers',
}

function OpenTeamCard({ team, myTeamId, onRequestJoin }) {
  const pending = team.myPendingRequest
  return (
    <Card>
      <Card.Header
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            {team.isMine ? (
              <Badge tone="done">Your team</Badge>
            ) : pending ? (
              <>
                <Badge tone="warning">
                  {pending.kind === TEAM_REQUEST_KIND.INVITE ? 'Invited you' : 'Request pending'}
                </Badge>
                <Button size="sm" variant="secondary" to="/teams?tab=requests">
                  View request
                </Button>
              </>
            ) : !myTeamId ? (
              <Button size="sm" variant="primary" icon="send" onClick={() => onRequestJoin(team)}>
                Request to join
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                disabledReason="You are already in a team for this course."
              >
                Request to join
              </Button>
            )}
          </div>
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={team.status} />
          <span className="font-mono text-small font-medium text-ink-strong">
            {team.memberCount}/{team.capacity}
          </span>
          <span className="text-small text-ink-muted">
            {plural(team.openSpots, 'open spot')} left
          </span>
          {team.createdAt ? (
            <span className="text-caption text-ink-muted">· Posted {formatRelative(team.createdAt)}</span>
          ) : null}
        </div>
        <h3 className="mt-1 text-section font-semibold text-ink-strong">
          {team.leader ? `Led by ${team.leader.fullName}` : 'Project team'}
        </h3>
      </Card.Header>

      <Card.Body className="flex flex-col gap-3">
        {team.note ? (
          <p className="rounded-md border border-line bg-surface-sunken px-3.5 py-2.5 text-body text-ink">
            {team.note}
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <p className="text-caption font-medium text-ink-muted">Current members</p>
          <ul className="flex flex-wrap gap-2">
            {team.members.map((member) => {
              const isLeader = member.id === team.leaderId
              const meta = formatStudentMeta(member)
              return (
                <li
                  key={member.id}
                  className="inline-flex items-center gap-2 rounded-md border border-line bg-surface-sunken px-2.5 py-1.5 text-small"
                >
                  <Avatar name={member.fullName} size="sm" />
                  <span className="font-medium text-ink-strong">{member.fullName}</span>
                  {isLeader ? <Badge tone="outline">Leader</Badge> : null}
                  {meta ? <span className="text-caption text-ink-muted">· {meta}</span> : null}
                </li>
              )
            })}
          </ul>
        </div>
      </Card.Body>
    </Card>
  )
}

export default function CourseTeamBoardPage() {
  const { courseId } = useParams()
  const [params, setParams] = useSearchParams()
  const queryClient = useQueryClient()
  const toast = useToast()

  const view = params.get('view') === VIEWS.SEEKERS ? VIEWS.SEEKERS : VIEWS.TEAMS
  const sameTutorialRequested = params.get('sameTutorial') === 'true'

  const [createOpen, setCreateOpen] = useState(false)
  const [editTeamOpen, setEditTeamOpen] = useState(false)
  const [seekingOpen, setSeekingOpen] = useState(false)
  const [stopSeekingOpen, setStopSeekingOpen] = useState(false)
  const [joinTarget, setJoinTarget] = useState(null)
  const [inviteTarget, setInviteTarget] = useState(null)

  // Always keep the unfiltered board available so a 409 TUTORIAL_FILTER_UNAVAILABLE
  // falls back cleanly without breaking the page.
  const baseBoardQuery = useQuery({
    queryKey: teamFinderKeys.board(courseId, false),
    queryFn: () => getCourseTeamBoard(courseId, { sameTutorial: false }),
    retry: false,
  })
  const filteredBoardQuery = useQuery({
    queryKey: teamFinderKeys.board(courseId, true),
    queryFn: () => getCourseTeamBoard(courseId, { sameTutorial: true }),
    enabled: sameTutorialRequested,
    retry: false,
  })
  const myTeamsQuery = useQuery({
    queryKey: teamFinderKeys.me(),
    queryFn: getMyTeams,
    retry: false,
  })

  const tutorialFilterUnavailable = sameTutorialRequested && filteredBoardQuery.error?.code === 'TUTORIAL_FILTER_UNAVAILABLE'
  const activeQuery = sameTutorialRequested && !tutorialFilterUnavailable ? filteredBoardQuery : baseBoardQuery
  const board = activeQuery.data ?? baseBoardQuery.data ?? null

  const stopSeekingMutation = useMutation({
    mutationFn: () => stopSeeking(courseId),
    onSuccess: () => {
      setStopSeekingOpen(false)
      toast.success('Seeker post removed', {
        description: 'You are no longer listed as looking for a team in this course.',
      })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: teamFinderKeys.all }),
  })

  function updateParams(changes) {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const [key, value] of Object.entries(changes)) {
        if (!value) next.delete(key)
        else next.set(key, String(value))
      }
      return next
    }, { replace: true })
  }

  const course = board?.course ?? null
  const termName = board?.term?.name ?? null
  const me = board?.me ?? { teamId: null, seeking: false, seekingNote: '' }
  const openTeams = board?.teams ?? []
  const seekers = board?.seekers ?? []

  const myCourseTeam = (myTeamsQuery.data?.teams ?? []).find((team) => team.courseId === String(courseId)) ?? null
  const canInvite = Boolean(myCourseTeam && myCourseTeam.isLeader && myCourseTeam.status === TEAM_STATUS.OPEN)

  // Track students who already have a pending request or invite with our team.
  const pendingWithMyTeam = new Map()
  if (myCourseTeam) {
    const allRequests = [
      ...(myTeamsQuery.data?.requests?.sent ?? []),
      ...(myTeamsQuery.data?.requests?.received ?? []),
    ]
    for (const req of allRequests) {
      if (req.status === TEAM_REQUEST_STATUS.PENDING && req.teamId === myCourseTeam.id) {
        pendingWithMyTeam.set(req.studentId, req)
      }
    }
  }

  const pendingReceivedCount = (myTeamsQuery.data?.requests?.received ?? [])
    .filter((r) => r.status === TEAM_REQUEST_STATUS.PENDING).length

  const seekerColumns = [
    {
      key: 'student',
      header: 'Student',
      render: (row) => (
        <span className="flex items-center gap-2.5">
          <Avatar name={row.student.fullName} size="sm" />
          <span className="font-medium text-ink-strong">{row.student.fullName}</span>
        </span>
      ),
    },
    {
      key: 'details',
      header: 'Group & major',
      hideBelow: 'md',
      render: (row) => <span className="text-ink-muted">{formatStudentMeta(row.student) || '—'}</span>,
    },
    {
      key: 'note',
      header: 'Note',
      render: (row) => (row.note ? <span className="text-ink">{row.note}</span> : <span className="text-ink-muted">—</span>),
    },
    {
      key: 'since',
      header: 'Posted',
      hideBelow: 'lg',
      render: (row) => <span className="text-ink-muted">{row.since ? formatRelative(row.since) : '—'}</span>,
    },
    ...(canInvite ? [{
      key: 'invite',
      header: 'Invite',
      srOnly: true,
      align: 'right',
      width: '132px',
      render: (row) => {
        const existing = pendingWithMyTeam.get(row.student.id)
        if (existing) {
          return (
            <Button size="sm" variant="secondary" to="/teams?tab=requests">
              {existing.kind === TEAM_REQUEST_KIND.INVITE ? 'Invited' : 'Requested'}
            </Button>
          )
        }
        return (
          <Button size="sm" variant="primary" icon="send" onClick={() => setInviteTarget(row.student)}>
            Invite
          </Button>
        )
      },
    }] : []),
  ]

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Campus', to: SIGNPOST_PATH },
          { label: 'Team Finder', to: '/teams' },
          { label: course?.code ?? 'Course board' },
        ]}
        title={course ? `${course.code} — ${course.name}` : 'Course Team Board'}
        meta={[
          termName,
          board ? plural(openTeams.length, 'open team') : null,
          board ? plural(seekers.length, 'student looking') : null,
        ]}
        actions={(
          <Button variant="secondary" icon="inbox" to="/teams?tab=requests">
            {pendingReceivedCount > 0 ? `Requests & invites (${pendingReceivedCount})` : 'Requests & invites'}
          </Button>
        )}
      />

      {baseBoardQuery.isPending ? (
        <LoadingSection shape="card" label="Loading course team board…" />
      ) : baseBoardQuery.error ? (
        <Card>
          <ErrorState
            title={baseBoardQuery.error.code === 'NOT_IN_COURSE'
              ? 'You are not registered in this course'
              : "Couldn't load the course team board"}
            error={baseBoardQuery.error}
            onRetry={baseBoardQuery.error.code === 'NOT_IN_COURSE' ? undefined : baseBoardQuery.refetch}
          />
          {baseBoardQuery.error.code === 'NOT_IN_COURSE' ? (
            <div className="flex justify-center pb-8">
              <Button variant="secondary" icon="arrow-left" to="/teams">
                Back to Team Finder
              </Button>
            </div>
          ) : null}
        </Card>
      ) : (
        <>
          <Card>
            <Card.Header
              title="Your status in this course"
              actions={me.teamId ? (
                <>
                  {myCourseTeam?.isLeader ? (
                    <Button size="sm" variant="secondary" icon="edit" onClick={() => setEditTeamOpen(true)}>
                      Edit team
                    </Button>
                  ) : null}
                  <Button size="sm" variant="primary" to="/teams?tab=my-teams">
                    Manage in My Teams
                  </Button>
                </>
              ) : me.seeking ? (
                <>
                  <Button
                    size="sm"
                    variant="danger-quiet"
                    icon="x"
                    onClick={() => {
                      stopSeekingMutation.reset()
                      setStopSeekingOpen(true)
                    }}
                  >
                    Stop looking
                  </Button>
                  <Button size="sm" variant="secondary" icon="edit" onClick={() => setSeekingOpen(true)}>
                    Edit post
                  </Button>
                  <Button size="sm" variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>
                    Create a team
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" variant="secondary" icon="user-check" onClick={() => setSeekingOpen(true)}>
                    Post as looking
                  </Button>
                  <Button size="sm" variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>
                    Create a team
                  </Button>
                </>
              )}
            />
            <Card.Body className="flex flex-col gap-2">
              {me.teamId ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={myCourseTeam?.status ?? TEAM_STATUS.OPEN} />
                    {myCourseTeam ? (
                      <span className="font-mono text-small text-ink-strong">
                        {myCourseTeam.memberCount}/{myCourseTeam.capacity} members
                      </span>
                    ) : null}
                    {myCourseTeam?.isLeader ? <Badge tone="outline">You are the leader</Badge> : null}
                  </div>
                  <p className="text-small text-ink-muted">
                    {canInvite
                      ? 'Your team has open spots. Switch to the Looking for a team tab below to invite classmates.'
                      : myCourseTeam?.status === TEAM_STATUS.FULL
                        ? 'Your team is full. Raise the team size from Edit team if you want to reopen it.'
                        : 'You are already in a team for this course. View teammates and contact details on My Teams.'}
                  </p>
                </>
              ) : me.seeking ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="review" dot>Looking for a team</Badge>
                    <span className="text-small text-ink-muted">Visible to team leaders taking {course.code}.</span>
                  </div>
                  {me.seekingNote ? (
                    <p className="rounded-md border border-line bg-surface-sunken px-3 py-2 text-small text-ink">
                      {me.seekingNote}
                    </p>
                  ) : (
                    <p className="text-small text-ink-muted">No note added yet. Add a short note about your skills or availability so team leaders know how you can help.</p>
                  )}
                </>
              ) : (
                <p className="text-body text-ink-muted">
                  You are not in a team for {course.code} yet. Request to join an open team below, create your own team, or post yourself as looking so leaders can invite you.
                </p>
              )}
            </Card.Body>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
              <Checkbox
                checked={sameTutorialRequested && !tutorialFilterUnavailable}
                disabled={tutorialFilterUnavailable}
                onChange={(event) => updateParams({ sameTutorial: event.target.checked ? 'true' : '' })}
              >
                Show only classmates in my tutorial group
              </Checkbox>
              <span className="text-caption text-ink-muted">
                Emails stay private on the board and appear only after joining the same team.
              </span>
            </div>
          </Card>

          {tutorialFilterUnavailable ? (
            <Alert tone="info" title="Same-tutorial filter is unavailable.">
              This filter requires an assigned tutorial group. Showing all open teams and seekers in {course.code} instead.
            </Alert>
          ) : null}

          <Tabs
            label="Course board views"
            tabs={[
              { key: VIEWS.TEAMS, label: 'Open Teams', count: openTeams.length },
              { key: VIEWS.SEEKERS, label: 'Looking for a Team', count: seekers.length },
            ]}
            value={view}
            onChange={(next) => updateParams({ view: next === VIEWS.SEEKERS ? VIEWS.SEEKERS : '' })}
          />

          <div className="vt-tab-panel flex flex-col gap-4">
            {view === VIEWS.TEAMS ? (
              activeQuery.isFetching && !board ? (
                <LoadingSection shape="card" label="Loading open teams…" />
              ) : openTeams.length === 0 ? (
                <Card>
                  <EmptyState
                    icon="users"
                    title={sameTutorialRequested && !tutorialFilterUnavailable
                      ? 'No open teams in your tutorial group'
                      : `No open teams in ${course.code} yet`}
                    description={sameTutorialRequested && !tutorialFilterUnavailable
                      ? 'Clear the same-tutorial filter to see open teams across the whole course, or start your own team.'
                      : me.teamId
                        ? 'No other teams are currently recruiting in this course.'
                        : 'Be the first to create a project team for this course, or post yourself as looking.'}
                    action={sameTutorialRequested && !tutorialFilterUnavailable ? (
                      <Button variant="secondary" onClick={() => updateParams({ sameTutorial: '' })}>
                        Show all tutorials
                      </Button>
                    ) : !me.teamId ? (
                      <Button variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>
                        Create a team
                      </Button>
                    ) : undefined}
                  />
                </Card>
              ) : (
                openTeams.map((team) => (
                  <OpenTeamCard
                    key={team.id}
                    team={team}
                    myTeamId={me.teamId}
                    onRequestJoin={(selected) => setJoinTarget(selected)}
                  />
                ))
              )
            ) : (
              <DataTable
                caption={`Students looking for a team in ${course.code}`}
                columns={seekerColumns}
                rows={seekers}
                rowKey={(row) => row.student.id}
                loading={activeQuery.isPending}
                error={tutorialFilterUnavailable ? null : activeQuery.error}
                onRetry={activeQuery.refetch}
                errorTitle="Couldn't load classmates looking for a team"
                toolbar={!canInvite && seekers.length > 0 ? (
                  <p className="text-small text-ink-muted">
                    {me.teamId
                      ? 'Only the leader of an open team can send invites.'
                      : 'Create a team in this course if you would like to invite any of these classmates.'}
                  </p>
                ) : null}
                empty={sameTutorialRequested && !tutorialFilterUnavailable
                  ? {
                      icon: 'users',
                      title: 'No classmates in your tutorial are looking right now',
                      description: 'Clear the same-tutorial filter to see everyone looking in this course.',
                      action: (
                        <Button variant="secondary" onClick={() => updateParams({ sameTutorial: '' })}>
                          Show all tutorials
                        </Button>
                      ),
                    }
                  : {
                      icon: 'users',
                      title: 'No other students are looking right now',
                      description: me.seeking
                        ? 'Your own seeker post is active above; other classmates who post will appear here.'
                        : 'Classmates who post that they are looking for a team will appear here.',
                    }}
              />
            )}
          </div>
        </>
      )}

      <TeamFormDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        course={course}
      />

      <TeamFormDialog
        open={editTeamOpen}
        onClose={() => setEditTeamOpen(false)}
        team={myCourseTeam}
        course={course}
      />

      <SeekingDialog
        open={seekingOpen}
        onClose={() => setSeekingOpen(false)}
        course={course}
        initialNote={me.seekingNote}
        editing={me.seeking}
      />

      <RequestMessageDialog
        open={Boolean(joinTarget)}
        onClose={() => setJoinTarget(null)}
        mode="join"
        team={joinTarget}
        courseCode={course?.code ?? ''}
      />

      <RequestMessageDialog
        open={Boolean(inviteTarget)}
        onClose={() => setInviteTarget(null)}
        mode="invite"
        teamId={myCourseTeam?.id}
        student={inviteTarget}
        courseCode={course?.code ?? ''}
      />

      <ConfirmDialog
        open={stopSeekingOpen}
        onCancel={() => setStopSeekingOpen(false)}
        onConfirm={() => stopSeekingMutation.mutate()}
        title={`Stop looking for a team in ${course?.code ?? 'this course'}?`}
        description="Your seeker post will be removed from the course board and any pending team invites sent to you for this course will be cancelled."
        confirmLabel="Stop looking"
        cancelLabel="Keep post"
        icon="x"
        loading={stopSeekingMutation.isPending}
        error={stopSeekingMutation.error?.message}
      />
    </>
  )
}
