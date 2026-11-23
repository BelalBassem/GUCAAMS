import { useCallback, useMemo, useRef, useState } from 'react'
import { ToastContext } from '../context/toastContext.js'
import Icon from './ui/Icon.jsx'
import { cn } from '../utils/cn.js'

const ICONS = {
  success: { name: 'check-circle', className: 'text-moss-300' },
  error: { name: 'alert-circle', className: 'text-crimson-300', edge: 'var(--color-crimson-300)' },
  info: { name: 'info', className: 'text-side-muted' },
}

const DURATION = 5000
// How long a dismissed toast takes to leave (the slip-out animation).
const LEAVE_MS = 200

// Shows the result of an action, bottom right. Use it through useToast().
// Each toast slides in (under 300 ms) and fades down when it goes. Only an
// error carries a coloured, perforated edge: colour on an edge means status.
export default function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const nextId = useRef(1)
  const timers = useRef(new Map())

  const dismiss = useCallback((id) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setToasts((list) => list.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast)))
    setTimeout(() => setToasts((list) => list.filter((toast) => toast.id !== id)), LEAVE_MS)
  }, [])

  const push = useCallback(
    (tone, title, options = {}) => {
      const id = nextId.current++
      setToasts((list) => [...list.slice(-3), { id, tone, title, ...options }])
      // Errors stay until dismissed; they may need to be read twice.
      if (tone !== 'error') timers.current.set(id, setTimeout(() => dismiss(id), options.duration ?? DURATION))
      return id
    },
    [dismiss],
  )

  const api = useMemo(
    () => ({
      success: (title, options) => push('success', title, options),
      error: (title, options) => push('error', title, options),
      info: (title, options) => push('info', title, options),
      dismiss,
    }),
    [push, dismiss],
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="no-print pointer-events-none fixed bottom-6 right-6 z-50 flex w-[380px] max-w-[calc(100vw-32px)] flex-col gap-2">
        {toasts.map((toast) => {
          const icon = ICONS[toast.tone]
          return (
            <div
              key={toast.id}
              role={toast.tone === 'error' ? 'alert' : 'status'}
              style={icon.edge ? { '--slip': icon.edge } : undefined}
              className={cn(
                icon.edge && 'toast-slip',
                'pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-lg bg-graphite-900 py-3 pl-4.5 pr-3.5 text-body text-white shadow-md',
                toast.leaving ? 'animate-slip-out' : 'animate-slip-in',
              )}
            >
              <Icon name={icon.name} size={18} className={`mt-px ${icon.className}`} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{toast.title}</p>
                {toast.description ? <p className="mt-0.5 text-small text-side-muted">{toast.description}</p> : null}
              </div>
              {toast.action ? (
                <button
                  type="button"
                  className="h-6.5 shrink-0 rounded-md border-0 bg-graphite-700 px-2 text-caption font-medium text-white hover:bg-graphite-600"
                  onClick={() => {
                    toast.action.onClick()
                    dismiss(toast.id)
                  }}
                >
                  {toast.action.label}
                </button>
              ) : null}
              <button
                type="button"
                aria-label="Dismiss"
                className="grid size-6.5 shrink-0 place-items-center rounded-md border-0 bg-transparent text-side-muted hover:bg-graphite-700 hover:text-white"
                onClick={() => dismiss(toast.id)}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}
