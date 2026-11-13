import { cn } from '../../utils/cn.js'
import { ADVISING_STATUS } from '../../utils/statuses.js'

const CLEAN = {
  [ADVISING_STATUS.READY_FOR_STUDENT_REVIEW]: 'No blocking issues. Ready to process once every request is resolved.',
  [ADVISING_STATUS.PROCESSED]: 'No blocking issues. The schedule is processed.',
}

export default function BuilderValidationPanel({ validation, status, onCourse }) {
  const issues = validation?.issues ?? []
  return (
    <section aria-labelledby="builder-validation" className="border-t border-line pt-5">
      <h3 id="builder-validation" className="font-semibold text-ink-strong">
        Validation issues
      </h3>
      {!issues.length ? (
        <p className="mt-2 text-small text-ink-muted">{validation?.valid ? (CLEAN[status] ?? 'No blocking issues. Ready to share.') : 'Select courses to validate the draft.'}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-3">
          {issues.map((issue, index) => (
            <li key={`${issue.code}-${index}`}>
              <button
                type="button"
                onClick={() => onCourse(issue)}
                className="w-full text-left text-small hover:underline"
                disabled={!issue.courseId && !issue.offeringId}
              >
                <span className={cn('block text-caption font-semibold', issue.severity === 'ERROR' ? 'text-crimson-ink' : 'text-ochre-ink')}>
                  {issue.severity === 'ERROR' ? 'Error' : 'Warning'}
                </span>
                {issue.message}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
