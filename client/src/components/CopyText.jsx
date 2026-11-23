import { useEffect, useRef, useState } from 'react'
import { cn } from '../utils/cn.js'

/**
 * An ID or code that copies itself when clicked, with a short "Copied" tip.
 *
 * <CopyText value={student.studentId} label="student ID" />
 *
 * value: the text copied (children default to it)
 * label: what it is, for the hover title and description ("Copy student ID")
 * focusable: false inside a clickable table row, so the row stays one stop for
 *   the keyboard; the click still copies and does not open the row.
 */
export default function CopyText({ value, label = 'value', focusable = true, className, children }) {
  const [tip, setTip] = useState(null)
  const ref = useRef(null)
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = async (event) => {
    event.stopPropagation()
    try {
      await navigator.clipboard.writeText(String(value))
      setTip('Copied')
    } catch {
      // No clipboard access (an insecure page): select the text instead.
      const range = document.createRange()
      range.selectNodeContents(ref.current)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      setTip('Selected, press Ctrl+C')
    }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setTip(null), 1400)
  }

  // The button's name is its visible text, so a table cell still reads "61-10233";
  // "Copy student ID" is its description. The tip sits outside the button.
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        tabIndex={focusable ? undefined : -1}
        title={`Copy ${label}`}
        onClick={copy}
        onKeyDown={(event) => event.stopPropagation()}
        className={cn(
          'inline-flex cursor-copy items-center rounded-sm border-0 bg-transparent p-0 font-[inherit] text-[length:inherit] text-inherit',
          'underline decoration-transparent decoration-dashed underline-offset-3 transition-colors duration-150 hover:decoration-line-control',
          className,
        )}
      >
        <span ref={ref}>{children ?? value}</span>
      </button>
      <span
        role="status"
        className={cn(
          'pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-graphite-900 px-2 py-1 font-sans text-caption font-medium text-white transition-[opacity,translate] duration-150',
          tip ? 'opacity-100' : 'translate-y-1 opacity-0',
        )}
      >
        {tip}
      </span>
    </span>
  )
}
