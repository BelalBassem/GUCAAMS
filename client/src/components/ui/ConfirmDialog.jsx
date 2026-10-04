import Button from './Button.jsx'
import Icon from './Icon.jsx'
import Modal from './Modal.jsx'

/**
 * Asks before a destructive or hard-to-undo action: delete, remove, deactivate,
 * unpublish.
 *
 * title: a question that names the thing ("Delete DMET 502 Computer Graphics?")
 * description: what will happen
 * confirmLabel: the action as a verb ("Delete course"); never "OK" or "Yes"
 * tone: "danger" (red button) or "default" (ember button)
 * loading: the request is running; blocks both buttons
 * error: the server's reason when it refused; shown above the buttons
 * children: extra content, such as a warning about consequences
 */
export default function ConfirmDialog({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  icon = 'trash',
  loading = false,
  error,
  confirmDisabledReason,
  children,
}) {
  const danger = tone === 'danger'
  return (
    <Modal
      open={open}
      onClose={onCancel}
      busy={loading}
      title={title}
      description={description}
      icon={
        <span className={`grid size-10 shrink-0 place-items-center rounded-lg ${danger ? 'bg-crimson-50 text-crimson-600' : 'bg-ember-50 text-ember-600'}`}>
          <Icon name={icon} size={20} />
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading} disabledReason={confirmDisabledReason}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      {error ? (
        <p role="alert" className="flex items-start gap-2 rounded-md bg-crimson-50 px-3.5 py-3 text-small text-crimson-ink">
          <Icon name="alert" className="mt-px" />
          <span>{error}</span>
        </p>
      ) : null}
    </Modal>
  )
}
