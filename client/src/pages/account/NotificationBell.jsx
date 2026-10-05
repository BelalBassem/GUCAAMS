import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useToast } from '../../hooks/useToast.js'
import { cn } from '../../utils/cn.js'
import { formatRelative } from '../../utils/formatters.js'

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
// ---------------------------------------------------------------------------
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000).toISOString()

let mockNotifications = [
  { id: 'n1', title: 'Schedule ready for review', message: 'Your advisor prepared your schedule. Review it before the advising deadline.', createdAt: minutesAgo(12), read: false },
  { id: 'n2', title: 'Advisor assigned', message: 'Dr. Mona Khalil is now your advisor.', createdAt: minutesAgo(190), read: false },
  { id: 'n3', title: 'Preferences saved', message: 'Your scheduling preferences were submitted.', createdAt: minutesAgo(26 * 60), read: false },
  { id: 'n4', title: 'Password changed', message: 'Your password was reset. You were signed out on other devices.', createdAt: minutesAgo(3 * 24 * 60), read: true },
  { id: 'n5', title: 'Welcome to GUC Schedules', message: 'Your account is active.', createdAt: minutesAgo(9 * 24 * 60), read: true },
]

const wait = (data) => new Promise((resolve) => setTimeout(() => resolve(structuredClone(data)), 350))

function getNotifications() {
  return wait({ items: mockNotifications, unreadCount: mockNotifications.filter((n) => !n.read).length })
}

function markNotificationRead(id) {
  mockNotifications = mockNotifications.map((n) => (n.id === id ? { ...n, read: true } : n))
  return wait(null)
}

function markAllNotificationsRead() {
  mockNotifications = mockNotifications.map((n) => ({ ...n, read: true }))
  return wait(null)
}
// --------------------------- end of temporary mock ---------------------------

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
// Notifications page.
export default function NotificationBell() {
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
        <Icon name="bell" size={18} />
        {unread > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-graphite-900 px-1 font-mono text-[10px] leading-none font-semibold text-white ring-2 ring-surface"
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
              {latest.map((notification) => (
                <li key={notification.id}>
                  <button
                    type="button"
                    disabled={notification.read || markOne.isPending}
                    onClick={() => markOne.mutate(notification.id)}
                    className={cn(
                      'flex w-full gap-3 rounded-md px-2.5 py-2.5 text-left transition-colors duration-150 ease-out',
                      notification.read ? 'cursor-default' : 'bg-surface-sunken hover:bg-surface-muted',
                    )}
                  >
                    <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full', notification.read ? 'bg-transparent' : 'bg-graphite-900')} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className={cn('truncate text-small text-ink-strong', !notification.read && 'font-semibold')}>{notification.title}</span>
                        <span className="shrink-0 text-caption text-ink-muted">{formatRelative(notification.createdAt)}</span>
                      </span>
                      <span className="line-clamp-2 text-small text-ink">{notification.message}</span>
                      <span className="text-caption text-ink-muted">{notification.read ? 'Read' : 'Unread. Select to mark as read.'}</span>
                    </span>
                  </button>
                </li>
              ))}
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
