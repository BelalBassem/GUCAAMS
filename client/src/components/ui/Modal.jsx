import { useEffect, useId, useRef } from 'react'
import { cn } from '../../utils/cn.js'
import Button from './Button.jsx'

const SIZES = { md: 'w-[520px]', lg: 'w-[720px]', xl: 'w-[1200px]' }

/**
 * Dialog on top of the page, built on the native <dialog> element, so focus is
 * kept inside it and Esc closes it.
 *
 * open / onClose: controlled visibility. onClose runs for Esc, the close
 *   button and a click on the backdrop.
 * title, description: heading and one line under it
 * footer: buttons, in the order Cancel, secondary, primary
 * busy: blocks closing while a request is running
 */
export default function Modal({ open, onClose, title, description, footer, size = 'md', busy = false, icon, children }) {
  const ref = useRef(null)
  const returnFocus = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      returnFocus.current = document.activeElement
      dialog.showModal()
    }
    if (!open && dialog.open) dialog.close()
    return () => {
      if (dialog.open) dialog.close()
      if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true })
    }
  }, [open])

  if (!open) return null

  const requestClose = () => {
    if (!busy) onClose?.()
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={cn('max-h-[calc(100vh-48px)] max-w-[calc(100vw-32px)] animate-rise overflow-hidden rounded-xl bg-surface p-0 text-ink shadow-lg', SIZES[size])}
      onCancel={(event) => {
        event.preventDefault()
        requestClose()
      }}
      onClick={(event) => {
        if (event.target === ref.current) requestClose()
      }}
    >
      <div className="flex max-h-[calc(100vh-48px)] flex-col">
        <div className="flex items-start gap-4 px-6 pt-5">
          {icon}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[17px] leading-6 font-semibold text-ink-strong">
              {title}
            </h2>
            {description ? <p className="mt-1 text-body text-ink-muted">{description}</p> : null}
          </div>
          <Button variant="ghost" size="sm" iconOnly icon="x" aria-label="Close" onClick={requestClose} disabled={busy} />
        </div>
        <div className="flex flex-col gap-4 overflow-y-auto px-6 py-5">{children}</div>
        {footer ? <div className="flex items-center justify-end gap-2 border-t border-line bg-surface-sunken px-6 py-3.5">{footer}</div> : null}
      </div>
    </dialog>
  )
}
