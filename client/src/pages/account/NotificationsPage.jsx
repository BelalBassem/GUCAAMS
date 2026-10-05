import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { cn } from '../../utils/cn.js'
import { formatDateTime, formatRelative, plural } from '../../utils/formatters.js'
import { landingPathFor } from '../../utils/roles.js'

// ---------------------------------------------------------------------------
// TEMPORARY MOCK - replace this whole block with the shared service.
// There is no notifications endpoint yet (backend: Karam) and no
// notificationService.js (frontend: Omar). Once they exist, delete this block
// and import getNotifications, markNotificationRead and markAllNotificationsRead
// from '../../services/notificationService.js'. Nothing else in this file changes.
//
// Proposed contract (not agreed yet):
//   GET   /notifications                -> { items: [{ id, title, message, createdAt, read }], unreadCount }
//   PATCH /notifications/:id/read       -> 204
//   PATCH /notifications/read-all       -> 204
//
// The list is kept in sessionStorage under the same key as the bell's mock, so
// the bell and this page agree while both are mocked.
// ---------------------------------------------------------------------------
const MOCK_KEY = 'mock.notifications'
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000).toISOString()

const MOCK_SEED = [
  { id: 'n1', title: 'Schedule ready for review', message: 'Your advisor prepared your schedule. Review it before the advising deadline.', createdAt: minutesAgo(12), read: false },
  { id: 'n2', title: 'Advisor assigned', message: 'Dr. Mona Khalil is now your advisor.', createdAt: minutesAgo(190), read: false },
  { id: 'n3', title: 'Preferences saved', message: 'Your scheduling preferences were submitted.', createdAt: minutesAgo(26 * 60), read: false },
  { id: 'n4', title: 'Password changed', message: 'Your password was reset. You were signed out on other devices.', createdAt: minutesAgo(3 * 24 * 60), read: true },
  { id: 'n5', title: 'Welcome to GUC Schedules', message: 'Your account is active.', createdAt: minutesAgo(9 * 24 * 60), read: true },
  { id: 'n6', title: 'Term dates published', message: 'The Winter 2026 registration and advising dates are now available.', createdAt: minutesAgo(12 * 24 * 60), read: true },
]

function loadMock() {
  try {
    const stored = sessionStorage.getItem(MOCK_KEY)
    if (stored) return JSON.parse(stored)
  } catch {
    // Storage unavailable: fall back to the seed.
  }
  return MOCK_SEED
}

function saveMock(list) {
  try {
    sessionStorage.setItem(MOCK_KEY, JSON.stringify(list))
  } catch {
    // Storage unavailable: the change lasts until the next read.
  }
}

const wait = (data) => new Promise((resolve) => setTimeout(() => resolve(structuredClone(data)), 350))

function getNotifications() {
  const items = loadMock()
  return wait({ items, unreadCount: items.filter((n) => !n.read).length })
}

function markNotificationRead(id) {
  saveMock(loadMock().map((n) => (n.id === id ? { ...n, read: true } : n)))
  return wait(null)
}

function markAllNotificationsRead() {
  saveMock(loadMock().map((n) => ({ ...n, read: true })))
  return wait(null)
}
// --------------------------- end of temporary mock ---------------------------

const QUERY_KEY = ['notifications']
const VIEWS = { ALL: 'all', UNREAD: 'unread' }

function LoadingList() {
  return (
    <ul aria-busy="true" aria-label="Loading notifications" className="divide-y divide-line">
      {[0, 1, 2, 3].map((row) => (
        <li key={row} className="flex flex-col gap-2 px-5 py-4">
          <Skeleton className="h-3 w-56" />
          <Skeleton className="h-2.5 w-96 max-w-full" />
        </li>
      ))}
    </ul>
  )
}

// Notifications (req 5): every notification with its read or unread state,
// mark one or all as read. The bell in the top bar shows the latest ones.
export default function NotificationsPage() {
  const { user } = useAuth()
  const toast = useToast()
  const queryClient = useQueryClient()
  // The All / Unread view lives in the URL, so a refresh keeps it.
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === VIEWS.UNREAD ? VIEWS.UNREAD : VIEWS.ALL

  const { data, isPending, error, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: getNotifications })

  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY })
  const markOne = useMutation({
    mutationFn: (notification) => markNotificationRead(notification.id),
    onSuccess: (_, notification) => {
      refresh()
      toast.success('Marked as read', { description: notification.title })
    },
    onError: (err) => toast.error("Couldn't mark the notification as read", { description: err.message }),
  })
  const markAll = useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: () => {
      refresh()
      toast.success('All notifications marked as read')
    },
    onError: (err) => toast.error("Couldn't mark notifications as read", { description: err.message }),
  })

  const items = data?.items ?? []
  const unread = data?.unreadCount ?? 0
  const shown = view === VIEWS.UNREAD ? items.filter((n) => !n.read) : items

  const setView = (next) => setParams(next === VIEWS.UNREAD ? { view: VIEWS.UNREAD } : {}, { replace: true })

  return (
    <>
      <PageHeader
        back={{ label: 'Home', to: landingPathFor(user.role) }}
        title="Notifications"
        meta={data ? [plural(items.length, 'notification'), `${unread} unread`] : []}
        actions={
          <Button
            variant="primary"
            icon="check"
            loading={markAll.isPending}
            disabledReason={isPending || error ? 'Notifications are not loaded yet.' : unread === 0 ? 'Everything is already read.' : undefined}
            onClick={() => markAll.mutate()}
          >
            Mark all as read
          </Button>
        }
      />

      <Card>
        <div className="border-b border-line px-2">
          <Tabs
            label="Show notifications"
            value={view}
            onChange={setView}
            tabs={[
              { key: VIEWS.ALL, label: 'All', count: data ? items.length : undefined },
              { key: VIEWS.UNREAD, label: 'Unread', count: data ? unread : undefined },
            ]}
          />
        </div>

        {isPending ? <LoadingList /> : null}

        {error ? <ErrorState title="Couldn't load your notifications" error={error} onRetry={refetch} /> : null}

        {data && shown.length === 0 ? (
          view === VIEWS.UNREAD ? (
            <EmptyState
              icon="check-circle"
              title="You're all caught up"
              description="There are no unread notifications."
              action={
                <Button size="sm" onClick={() => setView(VIEWS.ALL)}>
                  Show all notifications
                </Button>
              }
            />
          ) : (
            <EmptyState icon="bell" title="No notifications yet" description="Updates about your schedule, advisor and account will appear here." />
          )
        ) : null}

        {shown.length > 0 ? (
          <ul className="divide-y divide-line">
            {shown.map((notification) => {
              const busy = markOne.isPending && markOne.variables?.id === notification.id
              return (
                <li key={notification.id} className={cn('flex items-start gap-4 px-5 py-4', !notification.read && 'bg-surface-sunken')}>
                  <span aria-hidden="true" className={cn('mt-2 size-2 shrink-0 rounded-full', notification.read ? 'bg-transparent' : 'bg-graphite-900')} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className={cn('text-body text-ink-strong', !notification.read && 'font-semibold')}>{notification.title}</h2>
                      {notification.read ? (
                        <Badge tone="outline" dot={false}>
                          Read
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Unread</Badge>
                      )}
                    </div>
                    <p className="text-body text-ink">{notification.message}</p>
                    <time dateTime={notification.createdAt} title={formatDateTime(notification.createdAt)} className="text-caption text-ink-muted">
                      {formatRelative(notification.createdAt)}
                    </time>
                  </div>
                  {notification.read ? null : (
                    <Button size="sm" icon="check" loading={busy} disabled={markOne.isPending && !busy} onClick={() => markOne.mutate(notification)}>
                      Mark as read
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        ) : null}
      </Card>
    </>
  )
}
