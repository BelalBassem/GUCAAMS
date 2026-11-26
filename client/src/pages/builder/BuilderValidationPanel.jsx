import { cn } from '../../utils/cn.js'
import { ADVISING_STATUS } from '../../utils/statuses.js'

const CLEAN = {
  [ADVISING_STATUS.READY_FOR_STUDENT_REVIEW]: 'No blocking issues. Ready to process once every request is resolved.',
  [ADVISING_STATUS.PROCESSED]: 'No blocking issues. The schedule is processed.',
}

/**
 * The draft's validation issues, at the top of the builder's course panel so
 * they stay in view while courses are picked. A long list scrolls on its own,
 * so the mandatory courses below stay on screen.
 *
 * validation: { valid, issues: [{ code, severity, message, offeringId?, courseId? }] }
 * status: the schedule's status (for the "no issues" sentence)
 * onCourse(issue): open the course an issue is about
 * courseLabel(issue): the course code to show before the message, or null
 */
export default function BuilderValidationPanel({ validation, status, onCourse, courseLabel = () => null, className }) {
  const issues = validation?.issues ?? []
  const errors = issues.filter((issue) => issue.severity === 'ERROR').length
  return (
    <section aria-labelledby="builder-validation" className={cn('flex flex-col gap-2', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="builder-validation" className="text-small font-semibold text-ink-strong">
          Validation issues
        </h3>
        {issues.length ? (
          <span className={cn('text-caption font-medium', errors ? 'text-crimson-ink' : 'text-ochre-ink')}>
            {errors ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : null}
            {errors && issues.length > errors ? ' · ' : null}
            {issues.length > errors ? `${issues.length - errors} ${issues.length - errors === 1 ? 'warning' : 'warnings'}` : null}
          </span>
        ) : null}
      </div>
      {!issues.length ? (
        <p className="text-caption text-ink-muted">{validation?.valid ? (CLEAN[status] ?? 'No blocking issues. Ready to share.') : 'Select courses to validate the draft.'}</p>
      ) : (
        <ul className="-mx-2 flex max-h-40 flex-col gap-0.5 overflow-y-auto">
          {issues.map((issue, index) => {
            const course = courseLabel(issue)
            return (
              <li key={`${issue.code}-${index}`}>
                <button
                  type="button"
                  onClick={() => onCourse(issue)}
                  className="w-full rounded-md px-2 py-1 text-left text-caption text-ink enabled:hover:bg-surface-sunken"
                  disabled={!issue.courseId && !issue.offeringId}
                >
                  <span className={cn('font-semibold', issue.severity === 'ERROR' ? 'text-crimson-ink' : 'text-ochre-ink')}>
                    {issue.severity === 'ERROR' ? 'Error' : 'Warning'}
                  </span>
                  {course ? <span className="font-mono font-medium text-ink-strong"> · {course}</span> : null}
                  <span className="block">{issue.message}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
