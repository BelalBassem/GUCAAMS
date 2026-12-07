import { useState } from 'react'
import Input from './ui/Input.jsx'

// A complete date with a real year. While a year is typed digit by digit the
// browser reports '0002-12-01', '0020-12-01' and so on.
const complete = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number(value.slice(0, 4)) >= 1900

/**
 * A date input for a filter whose value lives in the URL (FilterBar,
 * DateRangeFilter). Passing every keystroke on would rewrite the field while
 * the year is still being typed: '0002-12-01' goes to the URL, the next digit
 * reads as empty, and the whole date is wiped. This keeps what is being typed
 * here and calls onChange only with a complete date, or with '' when the field
 * is really cleared (not when it merely holds an unfinished date).
 *
 * value: 'YYYY-MM-DD' or ''; onChange(value); other props go to Input.
 */
export default function DateFilterInput({ value = '', onChange, ...rest }) {
  // What is typed, and the value it was typed over. When the value changes
  // from outside (Clear all, the Back link), the field shows the new value.
  const [draft, setDraft] = useState({ over: value, text: value })
  const text = draft.over === value ? draft.text : value

  const change = (event) => {
    const next = event.target.value
    const cleared = next === '' && !event.target.validity.badInput
    if (cleared || complete(next)) {
      // Passed on: once the URL holds it, it is the value typed over.
      setDraft({ over: next, text: next })
      if (next !== value) onChange(next)
    } else {
      setDraft({ over: value, text: next })
    }
  }

  return <Input type="date" {...rest} value={text} onChange={change} />
}
