import { useState } from 'react'
import Avatar from '../../components/ui/Avatar.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'

/**
 * The instructors of an offering: type a name, add it, remove it from the list.
 * Used by the offering form and by "Edit instructors" on the offering page.
 *
 * value: [fullName];  onChange(names)
 * label, help, required: the field's wording; a group's instructors are optional until it is published
 * error: message under the field;  onBlur: for validate-on-blur
 */
export default function InstructorsField({ value, onChange, error, onBlur, label = 'Instructors', help = 'Type a full name with its title, then press Enter or Add.', required = true }) {
  const [draft, setDraft] = useState('')
  const name = draft.trim().replace(/\s+/g, ' ')
  const duplicate = value.some((existing) => existing.toLowerCase() === name.toLowerCase())

  const add = () => {
    if (!name || duplicate) return
    onChange([...value, name])
    setDraft('')
  }

  return (
    <Field label={label} required={required} error={error} help={help}>
      {(props) => (
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <Input
                {...props}
                placeholder="Dr. Nada Sherif"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={onBlur}
                onKeyDown={(event) => {
                  // Enter adds the name; it must not submit the whole form.
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    add()
                  }
                }}
              />
            </div>
            <Button icon="plus" disabledReason={!name ? 'Type a name first' : duplicate ? 'That instructor is already on the list' : undefined} onClick={add}>
              Add
            </Button>
          </div>
          {value.length ? (
            <ul className="divide-y divide-line rounded-md border border-line">
              {value.map((instructor) => (
                <li key={instructor} className="flex items-center gap-3 py-1.5 pr-1.5 pl-3">
                  <Avatar name={instructor} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-body text-ink-strong">{instructor}</span>
                  <Button variant="ghost" size="sm" icon="x" iconOnly aria-label={`Remove ${instructor}`} onClick={() => onChange(value.filter((existing) => existing !== instructor))} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </Field>
  )
}
