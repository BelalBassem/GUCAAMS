import { useState } from 'react'
import Avatar from '../../components/ui/Avatar.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import { INSTRUCTOR_TYPES, INSTRUCTOR_TYPE_OPTIONS } from '../../utils/offerings.js'
import { ROLE_LABELS } from '../../utils/roles.js'

/**
 * The instructor roster of an offering: pick an account and what it teaches,
 * add it, remove it from the list. The same account can hold several
 * categories, once each. Used by the offering form and by "Edit instructors"
 * on the offering page.
 *
 * value: [{ userId, name, email, type (INSTRUCTOR_TYPES) }];  onChange(entries)
 * accounts: [{ id, fullName, email, role }]   the accounts that can teach
 * loading: the accounts are still being read
 * error: message under the field;  onBlur: for validate-on-blur
 */
export default function InstructorsField({ value, onChange, accounts = [], loading = false, error, onBlur }) {
  const [userId, setUserId] = useState('')
  const [type, setType] = useState(INSTRUCTOR_TYPES.LECTURER)
  const account = accounts.find((item) => item.id === userId)
  const duplicate = value.some((entry) => entry.userId === userId && entry.type === type)

  const add = () => {
    if (!account || duplicate) return
    onChange([...value, { userId: account.id, name: account.fullName, email: account.email, type }])
    setUserId('')
  }

  return (
    <Field
      label="Instructors"
      required
      error={error}
      help="Active staff, advisor and coordinator accounts. An instructor's teaching major must be one of the course's majors."
    >
      {(props) => (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <div className="min-w-56 flex-1">
              <Select
                {...props}
                placeholder={loading ? 'Loading accounts' : 'Choose an account'}
                disabled={loading}
                value={userId}
                options={accounts.map((item) => ({ value: item.id, label: `${item.fullName} · ${item.email} (${ROLE_LABELS[item.role]})` }))}
                onChange={(event) => setUserId(event.target.value)}
                onBlur={onBlur}
              />
            </div>
            <Select className="w-36" aria-label="Category" value={type} options={INSTRUCTOR_TYPE_OPTIONS} onChange={(event) => setType(event.target.value)} />
            <Button icon="plus" disabledReason={!account ? 'Choose an account first' : duplicate ? `${account.fullName} is already on the list as ${type}` : undefined} onClick={add}>
              Add
            </Button>
          </div>
          {value.length ? (
            <ul className="divide-y divide-line rounded-md border border-line">
              {value.map((entry) => (
                <li key={`${entry.userId}-${entry.type}`} className="flex items-center gap-3 py-1.5 pr-1.5 pl-3">
                  <Avatar name={entry.name} size="sm" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body text-ink-strong">{entry.name}</span>
                    {entry.email ? <span className="truncate text-caption text-ink-muted">{entry.email}</span> : null}
                  </span>
                  <Badge tone="outline" dot={false}>
                    {entry.type}
                  </Badge>
                  <Button variant="ghost" size="sm" icon="x" iconOnly aria-label={`Remove ${entry.name} as ${entry.type}`} onClick={() => onChange(value.filter((other) => other !== entry))} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </Field>
  )
}
