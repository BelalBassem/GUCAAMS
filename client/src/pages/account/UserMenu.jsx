import { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Avatar from '../../components/ui/Avatar.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Spinner from '../../components/ui/Spinner.jsx'
import { setSimpleView, useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { cn } from '../../utils/cn.js'
import { ROLE_LABELS } from '../../utils/roles.js'

const ITEM =
  'flex h-control w-full items-center gap-2.5 rounded-md px-2.5 text-left text-body no-underline outline-none ' +
  'transition-colors duration-150 ease-out hover:bg-surface-muted focus-visible:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50'

// User menu in the top bar (req 3): the signed-in user, a link to Profile, the
// Simple view switch (context/simpleView.js), and Log out. Logging out clears the auth state and every cached query (done by
// AuthProvider), then goes to /login.
export default function UserMenu() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const menuId = useId()
  const simple = useSimpleView()

  const items = () => [...(menuRef.current?.querySelectorAll('[role^="menuitem"]') ?? [])]

  const toggleSimple = () => {
    const next = !simple
    setSimpleView(next)
    toast.info(next ? 'Simple view is on. Animations and campus extras are off.' : 'Simple view is off. Animations and campus extras are back.')
  }

  const close = ({ restoreFocus = true } = {}) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  // Close on a click outside the menu; focus the first item when it opens.
  useEffect(() => {
    if (!open) return undefined
    items()[0]?.focus()
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  // Escape closes; arrow keys, Home and End move between the items.
  const onMenuKeyDown = (event) => {
    const list = items()
    const index = list.indexOf(document.activeElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'Tab') {
      setOpen(false)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      list[(index + step + list.length) % list.length]?.focus()
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      list[event.key === 'Home' ? 0 : list.length - 1]?.focus()
    }
  }

  const onTriggerKeyDown = (event) => {
    if (event.key === 'ArrowDown' && !open) {
      event.preventDefault()
      setOpen(true)
    }
  }

  const signOut = async () => {
    setSigningOut(true)
    await logout()
    toast.success('Signed out')
    navigate('/login', { replace: true })
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          'flex items-center gap-2.5 rounded-lg py-1 pl-1 pr-2 text-left transition-colors duration-150 ease-out hover:bg-surface-muted',
          open && 'bg-surface-muted',
        )}
      >
        <Avatar name={user.fullName} dark />
        <span className="hidden flex-col sm:flex">
          <span className="whitespace-nowrap text-small leading-4 font-medium text-ink-strong">{user.fullName}</span>
          <span className="text-caption text-ink-muted">{ROLE_LABELS[user.role]}</span>
        </span>
        <Icon name="chevron-down" size={14} className={cn('text-ink-muted transition-transform duration-150 ease-out', open && 'rotate-180')} />
        <span className="sr-only">Open the user menu</span>
      </button>

      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="User menu"
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-50 mt-2 w-72 origin-top-right animate-pop rounded-lg border border-line bg-surface p-1.5 shadow-md"
        >
          <div className="flex items-center gap-2.5 px-2.5 pb-2.5 pt-1.5">
            <Avatar name={user.fullName} />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-small font-medium text-ink-strong">{user.fullName}</span>
              <span className="truncate text-caption text-ink-muted">{user.email}</span>
            </div>
          </div>
          <div aria-hidden="true" className="-mx-1.5 mb-1.5 h-px bg-line" />
          <Link to="/profile" role="menuitem" tabIndex={-1} onClick={() => close({ restoreFocus: false })} className={cn(ITEM, 'text-ink-strong')}>
            <Icon name="user" className="text-ink-muted" />
            Profile
          </Link>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={simple}
            tabIndex={-1}
            title="Turns off animations and the campus extras (the gate at sign-in, the 404 signpost)"
            onClick={toggleSimple}
            className={cn(ITEM, 'text-ink-strong')}
          >
            <Icon name="eye" className="text-ink-muted" />
            <span className="flex-1">Simple view</span>
            <span className={cn('rounded-sm px-1.5 text-caption font-medium', simple ? 'bg-graphite-900 text-white' : 'bg-surface-muted text-ink-muted')}>{simple ? 'On' : 'Off'}</span>
          </button>
          <div aria-hidden="true" className="-mx-1.5 my-1.5 h-px bg-line" />
          <button type="button" role="menuitem" tabIndex={-1} disabled={signingOut} aria-busy={signingOut || undefined} onClick={signOut} className={cn(ITEM, 'text-crimson-ink')}>
            {signingOut ? <Spinner size={16} label="Signing out" /> : <Icon name="logout" />}
            {signingOut ? 'Signing out…' : 'Log out'}
          </button>
        </div>
      ) : null}
    </div>
  )
}
