import Checkbox from '../../components/ui/Checkbox.jsx'
import Field from '../../components/ui/Field.jsx'
import { SEMESTERS } from '../../utils/statuses.js'

/**
 * Which students may take an offering: one tick box per major and semester.
 * Used by the offering form and by "Edit eligible groups" on the offering page.
 *
 * majors: [{ id, name, code }], the majors the course belongs to; one row each
 * value: [{ majorId, major (code), majorName, semester }];  onChange(groups)
 * error: message under the field
 */
export default function EligibleGroupsField({ majors, value, onChange, error }) {
  const has = (major, semester) => value.some((group) => group.majorId === major.id && group.semester === semester)

  const toggle = (major, semester, on) => {
    const rest = value.filter((group) => !(group.majorId === major.id && group.semester === semester))
    onChange(on ? [...rest, { majorId: major.id, major: major.code, majorName: major.name, semester }] : rest)
  }

  return (
    <Field label="Eligible major and semester groups" required error={error} help="Students outside these groups can't be given a slot in this offering.">
      {(props) => (
        <div id={props.id} role="group" aria-label="Eligible major and semester groups" aria-describedby={props['aria-describedby']} className="overflow-x-auto rounded-md border border-line">
          <table className="w-full border-separate border-spacing-0 text-small">
            <thead>
              <tr>
                <th scope="col" className="h-9 border-b border-line bg-surface-sunken px-3 text-left text-caption font-medium text-ink-muted">
                  Semester
                </th>
                {SEMESTERS.map((semester) => (
                  <th key={semester} scope="col" className="h-9 w-10 border-b border-line bg-surface-sunken text-center font-mono text-caption font-medium text-ink-muted">
                    {semester}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {majors.map((major) => (
                <tr key={major.id} className="group">
                  <th scope="row" title={major.name} className="h-10 border-b border-line px-3 text-left font-medium text-ink-strong group-last:border-b-0">
                    {major.code}
                  </th>
                  {SEMESTERS.map((semester) => (
                    <td key={semester} className="border-b border-line text-center group-last:border-b-0">
                      <Checkbox
                        className="align-middle"
                        aria-label={`${major.code}, semester ${semester}`}
                        checked={has(major, semester)}
                        onChange={(event) => toggle(major, semester, event.target.checked)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Field>
  )
}
