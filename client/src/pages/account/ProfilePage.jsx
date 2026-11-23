import { useQuery } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import IdCard from '../../components/IdCard.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WorkflowBadges from '../../components/WorkflowBadges.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { getCurrentUser } from '../../services/authService.js'
import { ROLES, ROLE_LABELS, STUDENT_TYPE_LABELS, isStudent, landingPathFor } from '../../utils/roles.js'

const NOT_SET = <span className="text-ink-muted">Not set</span>

function Value({ children, mono = false }) {
  if (children === null || children === undefined || children === '') return NOT_SET
  return mono ? <span className="font-mono">{children}</span> : children
}

function LoadingProfile() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading your profile">
      <div className="flex items-center gap-4">
        <Skeleton className="size-16 rounded-2xl" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-3 w-64" />
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Skeleton className="h-48 w-full rounded-lg" />
        <Skeleton className="h-48 w-full rounded-lg" />
      </div>
    </div>
  )
}

function AccountCard({ profile }) {
  return (
    <Card>
      <Card.Header title="Account" />
      <Card.Body>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Detail label="Full name">
            <Value>{profile.fullName}</Value>
          </Detail>
          <Detail label="GUC email">
            <Value>{profile.email}</Value>
          </Detail>
          <Detail label="Role">
            <Value>{ROLE_LABELS[profile.role]}</Value>
          </Detail>
          {isStudent(profile.role) ? (
            <Detail label="Student ID">
              <Value mono>{profile.studentId}</Value>
            </Detail>
          ) : null}
        </dl>
      </Card.Body>
    </Card>
  )
}

function StudiesCard({ profile }) {
  return (
    <Card>
      <Card.Header title="Studies" />
      <Card.Body>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Detail label="Student type">
            <Value>{STUDENT_TYPE_LABELS[profile.studentType]}</Value>
          </Detail>
          <Detail label="Major">
            <Value>{profile.major}</Value>
          </Detail>
          <Detail label="Current semester">
            <Value>{profile.semester ? `Semester ${profile.semester}` : null}</Value>
          </Detail>
          <Detail label="Academic standing">{profile.academicStanding ? <StatusBadge status={profile.academicStanding} /> : NOT_SET}</Detail>
          <Detail label="Schedule status"><WorkflowBadges values={profile.workflowStatuses} /></Detail>
          <Detail label="Blocking steps"><WorkflowBadges values={profile.blockingSteps} empty="None" /></Detail>
        </dl>
      </Card.Body>
    </Card>
  )
}

// Req 15: an advising student sees the assigned advisor's name and GUC email.
function AdvisorCard({ advisor }) {
  return (
    <Card>
      <Card.Header title="My advisor" />
      <Card.Body>
        {advisor ? (
          <div className="flex items-center gap-3.5">
            <Avatar name={advisor.fullName} size="lg" />
            <dl className="flex min-w-0 flex-col gap-3">
              <Detail label="Name">{advisor.fullName}</Detail>
              <Detail label="GUC email">
                <a href={`mailto:${advisor.email}`} className="inline-flex items-center gap-1.5">
                  <Icon name="mail" size={14} />
                  {advisor.email}
                </a>
              </Detail>
            </dl>
          </div>
        ) : (
          <EmptyState
            compact
            icon="user"
            title="No advisor assigned yet"
            description="A coordinator assigns one; their name and GUC email will show here."
          />
        )}
      </Card.Body>
    </Card>
  )
}

/**
 * Profile (reqs 4 and 15): the signed-in user's own profile, read-only.
 * Everyone sees full name, GUC email and role. Students also see student ID,
 * type, major, current semester, academic standing and schedule status, and
 * advising students also see their advisor.
 */
export default function ProfilePage() {
  const { user } = useAuth()
  // The user comes from the session token, so this is always the user's own profile.
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['profile', 'me'], queryFn: getCurrentUser })
  const simple = useSimpleView()

  const breadcrumbs = [{ label: 'Home', to: landingPathFor(user.role) }, { label: 'Profile' }]

  if (isPending) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader breadcrumbs={breadcrumbs} title="Profile" />
        <LoadingProfile />
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader breadcrumbs={breadcrumbs} title="Profile" />
        <Card>
          <ErrorState title="Couldn't load your profile" error={error} onRetry={refetch} />
        </Card>
      </div>
    )
  }

  // GET /users/me returns the full profile; the session user is a fallback.
  const profile = data?.user ?? user
  const student = isStudent(profile.role)
  const advising = profile.role === ROLES.ADVISING_STUDENT
  // Idea 2: a student sees their profile as their GUC student ID card, which
  // replaces the header's avatar. Staff, and Simple view, keep the avatar.
  const idCard = student && !simple

  // The header shows the role only: email and student ID are in the Account card, not repeated.
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        breadcrumbs={breadcrumbs}
        leading={idCard ? undefined : <Avatar name={profile.fullName} size="xl" dark />}
        title={profile.fullName}
        meta={[ROLE_LABELS[profile.role]]}
      />

      <div className={student ? 'grid items-start gap-5 lg:grid-cols-2' : 'grid gap-5'}>
        <div className="flex flex-col gap-5">
          {idCard ? <IdCard profile={profile} className="self-center lg:self-start" /> : null}
          <AccountCard profile={profile} />
          {advising ? <AdvisorCard advisor={profile.advisor} /> : null}
        </div>
        {student ? <StudiesCard profile={profile} /> : null}
      </div>

      <p className="flex items-center gap-2 text-small text-ink-muted">
        <Icon name="info" size={14} />
        Your profile is managed by the university and cannot be edited here. If something is wrong, contact the administration.
      </p>
    </div>
  )
}
