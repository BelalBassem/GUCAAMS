import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { appLinkFor } from '../../routes/routeConfig.js'
import { getNotifications, markAllNotificationsRead, markNotificationRead } from '../../services/notificationService.js'
import { cn } from '../../utils/cn.js'
import { formatRelative } from '../../utils/formatters.js'
import { notificationTypeMeta } from '../../utils/statuses.js'

// How many of the latest notifications the dropdown shows; the rest are on /notifications.
const LATEST_COUNT = 5
const QUERY_KEY = ['notifications']

function LoadingList() {
  return (
    <ul aria-busy="true" aria-label="Loading notifications" className="flex flex-col gap-1 p-1.5">
      {[0, 1, 2].map((row) => (
        <li key={row} className="flex flex-col gap-2 rounded-md px-2.5 py-2.5">
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-2.5 w-56" />
        </li>
      ))}
    </ul>
  )
}

// Notification bell in the top bar (req 5): unread count on the bell, a
// dropdown with the latest notifications, mark as read, and a link to the
// Notifications page. Sprint 2 (117, 119-121): each notification shows its type's
// icon and label, deadline reminders are highlighted, and one with a related page
// opens it (marking it read on the way); the others are marked read when selected.
export default function NotificationBell() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const panelId = useId()
  const headingId = useId()

  const { data, isPending, error, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: getNotifications })

  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY })
  const markOne = useMutation({
    mutationFn: markNotificationRead,
    onSuccess: refresh,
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

  const unread = data?.unreadCount ?? 0
  // The bell swings once and the count pops when the unread count goes up,
  // never on the first load. `ring` re-keys the icon to replay the animation.
  const [ring, setRing] = useState(0)
  const [seenUnread, setSeenUnread] = useState(null)
  if (data && unread !== seenUnread) {
    if (seenUnread != null && unread > seenUnread) setRing((count) => count + 1)
    setSeenUnread(unread)
  }
  const latest = data?.items.slice(0, LATEST_COUNT) ?? []

  // Close on a click outside, or on Escape (focus goes back to the bell).
  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const bellLabel = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={bellLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          'relative grid size-control place-items-center rounded-md text-ink transition-colors duration-150 ease-out hover:bg-surface-muted hover:text-ink-strong',
          open && 'bg-surface-muted text-ink-strong',
        )}
      >
        <Icon key={`bell-${ring}`} name="bell" size={18} className={ring ? 'origin-[50%_3px] animate-bell' : undefined} />
        {unread > 0 ? (
          <span
            key={`count-${ring}`}
            aria-hidden="true"
            className={cn(
              'absolute -right-0.5 -top-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-graphite-900 px-1 font-mono text-[10px] leading-none font-semibold text-white ring-2 ring-surface',
              ring && 'animate-count-pop',
            )}
          >
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-labelledby={headingId}
          className="absolute right-0 top-full z-50 mt-2 flex w-96 origin-top-right animate-pop flex-col rounded-lg border border-line bg-surface shadow-md"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <h2 id={headingId} className="text-section font-semibold text-ink-strong">
              Notifications
              {unread > 0 ? <span className="ml-2 text-small font-normal text-ink-muted">{unread} unread</span> : null}
            </h2>
            <Button
              variant="ghost"
              size="sm"
              icon="check"
              loading={markAll.isPending}
              disabledReason={isPending || error ? 'Notifications are not loaded yet.' : unread === 0 ? 'Everything is already read.' : undefined}
              onClick={() => markAll.mutate()}
            >
              Mark all as read
            </Button>
          </div>

          {isPending ? <LoadingList /> : null}

          {error ? <ErrorState compact title="Couldn't load notifications" error={error} onRetry={refetch} /> : null}

          {data && latest.length === 0 ? (
            <EmptyState compact icon="bell" title="No notifications yet" description="Updates about your schedule, advisor and account will appear here." />
          ) : null}

          {latest.length > 0 ? (
            <ul className="flex max-h-96 flex-col gap-0.5 overflow-y-auto p-1.5">
              {latest.map((notification) => {
                const meta = notificationTypeMeta(notification.type)
                const link = appLinkFor(notification.link, user?.role)
                const rowClass = cn(
                  'flex w-full gap-3 rounded-md px-2.5 py-2.5 text-left no-underline transition-colors duration-150 ease-out',
                  meta.reminder ? 'bg-ochre-50 hover:bg-surface-muted' : notification.read ? (link ? 'hover:bg-surface-muted' : 'cursor-default') : 'bg-surface-sunken hover:bg-surface-muted',
                )
                const content = (
                  <>
                    <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full', notification.read ? 'bg-transparent' : 'bg-graphite-900')} />
                    <Icon name={meta.icon} size={16} className={cn('mt-0.5 shrink-0', meta.reminder ? 'text-ochre-600' : 'text-ink-muted')} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className={cn('truncate text-small text-ink-strong', !notification.read && 'font-semibold')}>{notification.title}</span>
                        <span className="shrink-0 text-caption text-ink-muted">{formatRelative(notification.createdAt)}</span>
                      </span>
                      <span className="line-clamp-2 text-small text-ink">{notification.message}</span>
                      {meta.reminder ? <span className="text-caption font-medium text-ochre-ink">Deadline reminder</span> : null}
                      {/* The dot and bold title show this visually; screen readers get it in words. */}
                      <span className="sr-only">
                        {meta.reminder ? '' : `${meta.label}. `}
                        {link ? (notification.read ? 'Select to open' : 'Unread. Select to open.') : notification.read ? 'Read' : 'Unread. Select to mark as read.'}
                      </span>
                    </span>
                  </>
                )
                return (
                  <li key={notification.id}>
                    {link ? (
                      <Link
                        to={link}
                        className={rowClass}
                        onClick={() => {
                          if (!notification.read) markOne.mutate(notification.id)
                          setOpen(false)
                        }}
                      >
                        {content}
                      </Link>
                    ) : (
                      <button type="button" disabled={notification.read || markOne.isPending} onClick={() => markOne.mutate(notification.id)} className={rowClass}>
                        {content}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : null}

          <div className="border-t border-line p-1.5">
            <Link
              to="/notifications"
              onClick={() => setOpen(false)}
              className="flex h-control items-center justify-center gap-1.5 rounded-md text-small font-medium no-underline hover:bg-surface-muted"
            >
              View all notifications
              <Icon name="arrow-right" size={14} />
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  )
}
