import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { appLinkFor } from '../../routes/routeConfig.js'
import { getNotifications, markAllNotificationsRead, markNotificationRead } from '../../services/notificationService.js'
import { cn } from '../../utils/cn.js'
import { formatDateTime, formatRelative, plural } from '../../utils/formatters.js'
import { landingPathFor } from '../../utils/roles.js'
import { NOTIFICATION_CATEGORIES, notificationTypeMeta } from '../../utils/statuses.js'

const QUERY_KEY = ['notifications']
const VIEWS = { ALL: 'all', UNREAD: 'unread' }
const CATEGORY_PARAM = 'category'
const categoryLabel = (value) => NOTIFICATION_CATEGORIES.find((category) => category.value === value)?.label ?? null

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
// Sprint 2 (117, 119-121): each notification shows its type's icon and label and links
// to its related page (through appLinkFor, so an unmerged page is never a dead link);
// filter by category and by unread; deadline reminders are highlighted.
export default function NotificationsPage() {
  const { user } = useAuth()
  const toast = useToast()
  const queryClient = useQueryClient()
  // The All / Unread view and the category live in the URL, so a refresh keeps them.
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === VIEWS.UNREAD ? VIEWS.UNREAD : VIEWS.ALL
  const category = categoryLabel(params.get(CATEGORY_PARAM)) ? params.get(CATEGORY_PARAM) : ''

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
  // Opening a notification's page marks it as read on the way, without a toast.
  const markOpened = useMutation({ mutationFn: (notification) => markNotificationRead(notification.id), onSuccess: refresh })

  const items = data?.items ?? []
  const unread = data?.unreadCount ?? 0
  const inCategory = category ? items.filter((n) => notificationTypeMeta(n.type).category === category) : items
  const shown = view === VIEWS.UNREAD ? inCategory.filter((n) => !n.read) : inCategory

  // Starts from the address bar, so the view and the category never undo each other.
  const setParam = (key, value) =>
    setParams(
      () => {
        const next = new URLSearchParams(window.location.search)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  const setView = (next) => setParam('view', next === VIEWS.UNREAD ? VIEWS.UNREAD : '')
  const setCategory = (next) => setParam(CATEGORY_PARAM, next)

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

      <FilterBar
        filters={[{ key: CATEGORY_PARAM, label: 'Category', options: NOTIFICATION_CATEGORIES }]}
        values={{ [CATEGORY_PARAM]: category }}
        onChange={(_, value) => setCategory(value)}
        onClear={() => setParams({}, { replace: true })}
        active={view === VIEWS.UNREAD}
      />

      <Card>
        <div className="border-b border-line px-2">
          <Tabs
            label="Show notifications"
            value={view}
            onChange={setView}
            tabs={[
              { key: VIEWS.ALL, label: 'All', count: data ? inCategory.length : undefined },
              { key: VIEWS.UNREAD, label: 'Unread', count: data ? inCategory.filter((n) => !n.read).length : undefined },
            ]}
          />
        </div>

        <div className="vt-tab-panel">
          {isPending ? <LoadingList /> : null}

          {error ? <ErrorState title="Couldn't load your notifications" error={error} onRetry={refetch} /> : null}

          {data && shown.length === 0 ? (
            category ? (
              <EmptyState
                icon="filter"
                title={`No ${view === VIEWS.UNREAD ? 'unread ' : ''}notifications in ${categoryLabel(category)}`}
                description="Choose another category to see more."
                action={
                  <Button size="sm" onClick={() => setCategory('')}>
                    Show every category
                  </Button>
                }
              />
            ) : view === VIEWS.UNREAD ? (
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
                const meta = notificationTypeMeta(notification.type)
                const link = appLinkFor(notification.link, user.role)
                return (
                  <li
                    key={notification.id}
                    className={cn(
                      'flex items-start gap-4 px-5 py-4',
                      meta.reminder ? 'border-l-2 border-ochre-600 bg-ochre-50' : !notification.read && 'bg-surface-sunken',
                    )}
                  >
                    <span aria-hidden="true" className={cn('mt-2 size-2 shrink-0 rounded-full', notification.read ? 'bg-transparent' : 'bg-graphite-900')} />
                    <span
                      aria-hidden="true"
                      className={cn('grid size-9 shrink-0 place-items-center rounded-md', meta.reminder ? 'bg-surface text-ochre-600' : 'bg-surface-muted text-ink-muted')}
                    >
                      <Icon name={meta.icon} size={16} />
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className={cn('text-body text-ink-strong', !notification.read && 'font-semibold')}>{notification.title}</h2>
                        {meta.reminder ? (
                          <Badge tone="warning">Deadline reminder</Badge>
                        ) : (
                          <Badge tone="outline" dot={false}>
                            {meta.label}
                          </Badge>
                        )}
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
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                      {notification.read ? null : (
                        <Button size="sm" icon="check" loading={busy} disabled={markOne.isPending && !busy} onClick={() => markOne.mutate(notification)}>
                          Mark as read
                        </Button>
                      )}
                      {link ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          iconRight="chevron-right"
                          to={link}
                          onClick={() => {
                            if (!notification.read) markOpened.mutate(notification)
                          }}
                        >
                          Open
                        </Button>
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : null}
        </div>
      </Card>
    </>
  )
}
