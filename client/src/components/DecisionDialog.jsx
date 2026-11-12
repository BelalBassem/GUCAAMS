import { useState } from 'react'
import { cn } from '../utils/cn.js'
import { DECISIONS } from '../utils/statuses.js'
import Button from './ui/Button.jsx'
import Field from './ui/Field.jsx'
import Icon from './ui/Icon.jsx'
import Modal from './ui/Modal.jsx'
import Textarea from './ui/Textarea.jsx'


function DecisionOption({ selected, title, hint, onSelect, disabled }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'flex items-center gap-3 rounded-lg border bg-surface p-3.5 text-left transition-colors duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-50',
        selected ? 'border-ember-600 bg-ember-50' : 'border-line hover:border-line-control',
      )}
    >
      <span aria-hidden="true" className={cn('grid size-4 shrink-0 place-items-center rounded-full border bg-surface', selected ? 'border-ember-600' : 'border-line-control')}>
        {selected ? <span className="size-2 rounded-full bg-ember-600" /> : null}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="font-medium text-ink-strong">{title}</span>
        {hint ? <span className="text-caption text-ink-muted">{hint}</span> : null}
      </span>
    </button>
  )
}

// The dialog's body lives in its own component, mounted only while open, so
// the choice and the note start fresh every time it opens.
function DecisionForm({
  onCancel,
  onSubmit,
  title,
  description,
  decision: initialDecision,
  fixed,
  approve,
  reject,
  noteRequired,
  noteMinLength,
  noteMaxLength,
  noteLabel,
  noteHelp,
  notePlaceholder,
  approveDisabledReason,
  loading,
  error,
  children,
}) {
  const [decision, setDecision] = useState(initialDecision)
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState(false)

  const approving = decision === DECISIONS.APPROVE
  const required = noteRequired === true || noteRequired === decision
  const trimmed = note.trim()
  const noteError = trimmed.length > noteMaxLength ? `Use at most ${noteMaxLength} characters.` : !required ? null : !trimmed ? 'Add a note so the requester knows why.' : trimmed.length < noteMinLength ? `Write at least ${noteMinLength} characters.` : null

  const submit = () => {
    setTouched(true)
    if (noteError) return
    onSubmit({ decision, note: trimmed })
  }

  return (
    <Modal
      open
      onClose={onCancel}
      busy={loading}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button
            variant={approving ? 'primary' : 'danger'}
            icon={approving ? 'check' : 'x'}
            loading={loading}
            disabledReason={approving ? approveDisabledReason : undefined}
            onClick={submit}
          >
            {approving ? approve.action : reject.action}
          </Button>
        </>
      }
    >
      {fixed ? null : (
        <div role="radiogroup" aria-label="Decision" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <DecisionOption selected={approving} title={approve.title} hint={approve.hint} disabled={loading} onSelect={() => setDecision(DECISIONS.APPROVE)} />
          <DecisionOption selected={!approving} title={reject.title} hint={reject.hint} disabled={loading} onSelect={() => setDecision(DECISIONS.REJECT)} />
        </div>
      )}
      {typeof children === 'function' ? children(decision) : children}
      <Field label={noteLabel} required={required} optional={!required} error={touched ? noteError : null} help={noteHelp}>
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            maxLength={noteMaxLength}
            value={note}
            disabled={loading}
            placeholder={notePlaceholder?.[decision]}
            onChange={(event) => setNote(event.target.value)}
            onBlur={() => setTouched(true)}
          />
        )}
      </Field>
      {error ? (
        <p role="alert" className="flex items-start gap-2 rounded-md bg-crimson-50 px-3.5 py-3 text-small text-crimson-ink">
          <Icon name="alert" className="mt-px" />
          <span>{error}</span>
        </p>
      ) : null}
    </Modal>
  )
}

/**
 * Approve or reject a request with a note. Shared by the five Sprint 2
 * decisions: slot change, mandatory-course removal, extra hours, graduation
 * plan and exit exam. Matches "Request queue" on the design canvas.
 *
 * open, onCancel: controlled visibility; Cancel, Esc and the backdrop close it
 * onSubmit({ decision, note }): run the request; note is trimmed, '' when empty.
 *   Close the dialog yourself on success (and show a toast); on failure pass
 *   the server's reason in `error` and keep it open.
 * title: names the request ("Decide on Salma Farouk's slot change")
 * description: one line of facts ("CSEN 501 Lab · requested Thu 1 Oct 2026, 14:02")
 * decision: DECISIONS.APPROVE | DECISIONS.REJECT (utils/statuses.js), the choice it opens on
 * fixed: true hides the Approve/Reject choice, for a page with two buttons
 * approve, reject: { title, hint, action } wording of each choice and its
 *   button; defaults "Approve" / "Reject", "Approve request" / "Reject request"
 * noteRequired: 'reject' (default) | 'approve' | true | false. A required
 *   note needs at least 10 characters.
 * noteLabel, noteHelp, notePlaceholder: { approve, reject }
 * approveDisabledReason: keeps Approve disabled and says why ("Pick a
 *   replacement group first")
 * loading: request running; blocks closing and both buttons
 * error: the server's reason when it refused
 * children: extra content above the note, such as the replacement-slot
 *   picker; a function receives the current decision
 */
export default function DecisionDialog({
  open,
  decision = DECISIONS.APPROVE,
  approve,
  reject,
  noteRequired = DECISIONS.REJECT,
  noteMinLength = 10,
  noteMaxLength = 500,
  noteLabel = 'Response note',
  noteHelp = 'The requester sees this note.',
  notePlaceholder = { approve: 'Add a note for the requester', reject: 'Why is this rejected? What can they do instead?' },
  ...rest
}) {
  if (!open) return null
  return (
    <DecisionForm
      key={decision}
      decision={decision}
      approve={{ title: 'Approve', action: 'Approve request', ...approve }}
      reject={{ title: 'Reject', action: 'Reject request', ...reject }}
      noteRequired={noteRequired}
      noteMinLength={noteMinLength}
      noteMaxLength={noteMaxLength}
      noteLabel={noteLabel}
      noteHelp={noteHelp}
      notePlaceholder={notePlaceholder}
      {...rest}
    />
  )
}
