import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import DataTable from '../../components/DataTable.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import Icon from '../../components/ui/Icon.jsx'
import { useToast } from '../../hooks/useToast.js'
import { cn } from '../../utils/cn.js'
import { plural } from '../../utils/formatters.js'
import { COURSE_TYPES } from '../../utils/statuses.js'

// ---------------------------------------------------------------------------
// TEMPORARY MOCK - replace this whole block with the shared service.
// There is no import endpoint yet (backend: Belal) and no importCourses in
// courseService.js (frontend: Omar). Once they exist, delete this block, import
// getCatalogueCourses and importCourses from '../../services/courseService.js',
// and change QUERY_KEY to ['courses']. Nothing else changes.
//
// Proposed contract (not agreed yet):
//   POST /courses/import   multipart/form-data, field "file" (the CSV)
//   200 -> { created, updated }
//   400 -> { error, rowErrors: [{ row, message }] }  and nothing is imported
// importCourses(file) resolves to { created, updated }, or rejects with an
// error whose rowErrors lists every invalid row.
//
// Shares the 'mock.catalogue' sessionStorage key with the catalogue list and form.
// ---------------------------------------------------------------------------
const MOCK_KEY = 'mock.catalogue'
const MOCK_MAJORS = [
  { id: 'major-csen', name: 'Computer Science and Engineering', code: 'CSEN' },
  { id: 'major-dmet', name: 'Digital Media Engineering and Technology', code: 'DMET' },
]
// The same seed as the catalogue list's mock.
const MOCK_ROWS = [
  ['CSEN102', 'Introduction to Computer Science', 2, 2, 2, 'CORE', { CSEN: 1, DMET: 1 }, []],
  ['MATH103', 'Maths', 4, 4, 0, 'CORE', { CSEN: 1, DMET: 1 }, []],
  ['CSEN202', 'Introduction to Computer Programming', 2, 2, 2, 'CORE', { CSEN: 2, DMET: 2 }, ['CSEN102']],
  ['MATH203', 'Mathematics I', 4, 4, 0, 'CORE', { CSEN: 2, DMET: 2 }, ['MATH103']],
  ['CSEN301', 'Data Structures and Algorithms', 2, 2, 2, 'CORE', { CSEN: 3, DMET: 3 }, ['CSEN102', 'CSEN202']],
  ['CSEN401', 'Computer Programming Lab', 2, 0, 2, 'CORE', { CSEN: 4, DMET: 4 }, ['CSEN202', 'CSEN301']],
  ['CSEN501', 'Data Base I', 2, 2, 2, 'CORE', { CSEN: 5, DMET: 5 }, []],
  ['CSEN502', 'Theory of Computation', 4, 2, 0, 'CORE', { CSEN: 5 }, ['CSEN202']],
  ['DMET502', 'Computer Graphics', 2, 2, 2, 'CORE', { CSEN: 7, DMET: 5 }, ['CSEN202', 'CSEN301']],
  ['CSEN603', 'Software Engineering', 2, 0, 2, 'CORE', { CSEN: 6 }, []],
  ['CSEN604', 'Data Bases II', 2, 0, 2, 'CORE', { CSEN: 6 }, ['CSEN501']],
  ['DMET601', 'Web Technologies and Usability', 2, 0, 2, 'CORE', { DMET: 6 }, ['CSEN202']],
  ['CSEN710', 'Machine Learning', 2, 2, 0, 'ELECTIVE', { CSEN: 8, DMET: 8 }, ['CSEN301']],
  ['HUMA601', 'Research Paper Writing', 2, 0, 0, 'HUMA', { CSEN: 6, DMET: 6 }, []],
]

function seedCatalogue() {
  const courses = MOCK_ROWS.map(([code, name, lectureHours, tutorialHours, labHours, type, semesters]) => {
    const majors = MOCK_MAJORS.filter((major) => semesters[major.code])
    return {
      id: `course-${code}`,
      code,
      name,
      lectureHours,
      tutorialHours,
      labHours,
      type,
      majors,
      recommendedSemesters: majors.map((major) => ({ majorId: major.id, major: major.code, majorName: major.name, semester: semesters[major.code] })),
      prerequisiteIds: [],
    }
  })
  MOCK_ROWS.forEach(([, , , , , , , prerequisites], index) => {
    courses[index].prerequisiteIds = prerequisites.map((code) => `course-${code}`)
  })
  return courses
}

function loadMock() {
  try {
    const stored = sessionStorage.getItem(MOCK_KEY)
    if (stored) return JSON.parse(stored)
  } catch {
    // Storage unavailable: fall back to the seed.
  }
  return seedCatalogue()
}

function saveMock(list) {
  try {
    sessionStorage.setItem(MOCK_KEY, JSON.stringify(list))
  } catch {
    // Storage unavailable: the change lasts until the next read.
  }
}

const wait = (data) => new Promise((resolve) => setTimeout(() => resolve(structuredClone(data)), 600))

function getCatalogueCourses() {
  const list = loadMock()
  return wait({ courses: list.map(({ id, code, name }) => ({ id, code, name })) })
}

// The server checks the file again and imports all rows or none.
async function importCourses(file) {
  const list = loadMock()
  const rows = checkRows(parseCsv(await file.text()), list)
  const rowErrors = rows.flatMap((row) => row.errors.map((message) => ({ row: row.row, message })))
  if (rowErrors.length) {
    await new Promise((resolve) => setTimeout(resolve, 600))
    throw Object.assign(new Error('Nothing was imported because some rows are invalid.'), { status: 400, rowErrors, fieldErrors: {} })
  }
  const byCode = new Map(list.map((course) => [course.code, course]))
  let created = 0
  let updated = 0
  for (const row of rows) {
    const existing = byCode.get(row.code)
    if (existing) updated += 1
    else created += 1
    const majors = row.semesters.map((entry) => MOCK_MAJORS.find((m) => m.id === entry.majorId))
    byCode.set(row.code, {
      id: existing?.id ?? `course-${row.code}`,
      code: row.code,
      name: row.name,
      lectureHours: row.lectureHours,
      tutorialHours: row.tutorialHours,
      labHours: row.labHours,
      type: row.type,
      majors,
      recommendedSemesters: row.semesters.map((entry, index) => ({ majorId: entry.majorId, major: majors[index].code, majorName: majors[index].name, semester: entry.semester })),
      prerequisiteCodes: row.prerequisites,
    })
  }
  const courses = [...byCode.values()]
  const idOf = new Map(courses.map((course) => [course.code, course.id]))
  saveMock(
    courses.map(({ prerequisiteCodes, ...course }) => ({
      ...course,
      prerequisiteIds: prerequisiteCodes ? prerequisiteCodes.map((code) => idOf.get(code)) : course.prerequisiteIds,
    })),
  )
  return wait({ created, updated })
}
// --------------------------- end of temporary mock ---------------------------

const QUERY_KEY = ['mock', 'catalogue']
const BACK = { label: 'Course Catalogue', to: '/catalogue' }
const COLUMNS = ['Semester', 'Major', 'Name', 'Code', 'LectureHours', 'TutorialHours', 'LabHours', 'Type', 'Prerequisite1', 'Prerequisite2', 'Prerequisite3']
const REQUIRED_COLUMNS = COLUMNS.slice(0, 8)
const TYPES = COURSE_TYPES.map((type) => type.value)
const MAX_FILE_BYTES = 2 * 1024 * 1024

// Splits CSV text into rows of cells; handles quoted cells, "" escapes and CRLF.
function parseCsv(text) {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += char
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ''))
}

const whole = (value) => /^\d+$/.test(value.trim())

// Turns parsed rows into courses and lists what is wrong with each row.
// catalogue: existing courses ({ code }), to know new from updated codes and
// to accept prerequisites that are already in the catalogue.
function checkRows(cells, catalogue) {
  if (cells.length === 0) return []
  const header = cells[0].map((name) => name.trim())
  const missing = REQUIRED_COLUMNS.filter((name) => !header.includes(name))
  if (missing.length) {
    return [{ row: 1, code: '', name: '', errors: [`Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. The first row must name the columns.`] }]
  }
  const at = (rowCells, name) => (header.indexOf(name) >= 0 ? (rowCells[header.indexOf(name)] ?? '').trim() : '')
  const existingCodes = new Set(catalogue.map((course) => course.code))
  const fileCodes = cells.slice(1).map((rowCells) => at(rowCells, 'Code').toUpperCase())
  const seen = new Set()

  return cells.slice(1).map((rowCells, index) => {
    const errors = []
    const code = at(rowCells, 'Code').toUpperCase()
    const name = at(rowCells, 'Name')
    const type = at(rowCells, 'Type').toUpperCase()
    const hours = Object.fromEntries(['LectureHours', 'TutorialHours', 'LabHours'].map((column) => [column, at(rowCells, column)]))
    const majorNames = at(rowCells, 'Major').split('/').map((value) => value.trim()).filter(Boolean)
    const semesterValues = at(rowCells, 'Semester').split('/').map((value) => value.trim()).filter(Boolean)
    const prerequisites = ['Prerequisite1', 'Prerequisite2', 'Prerequisite3'].map((column) => at(rowCells, column).toUpperCase()).filter(Boolean)

    if (!code) errors.push('Code is empty.')
    else if (seen.has(code)) errors.push(`Code ${code} appears more than once in the file. Keep one row per course.`)
    seen.add(code)
    if (!name) errors.push('Name is empty.')
    for (const [column, value] of Object.entries(hours)) {
      if (!whole(value)) errors.push(`${column} must be a whole number (0 or more), not "${value}".`)
    }
    if (Object.values(hours).every((value) => whole(value) && Number(value) === 0)) errors.push('At least one of LectureHours, TutorialHours or LabHours must be more than 0.')
    if (!TYPES.includes(type)) errors.push(`Type must be ${TYPES.join(', ')}, not "${at(rowCells, 'Type')}".`)

    const majors = majorNames.map((majorName) => MOCK_MAJORS.find((major) => major.name.toLowerCase() === majorName.toLowerCase()))
    if (majorNames.length === 0) errors.push('Major is empty.')
    majorNames.forEach((majorName, i) => {
      if (!majors[i]) errors.push(`Unknown major "${majorName}". Use the full major name, for example Computer Science and Engineering.`)
    })
    if (semesterValues.length !== majorNames.length) errors.push(`Give one semester per major: ${majorNames.length} major(s) but ${semesterValues.length} semester(s). Separate them with "/".`)
    else if (semesterValues.some((value) => !whole(value) || Number(value) < 1)) errors.push('Each semester must be a whole number from 1.')

    for (const prerequisite of prerequisites) {
      if (prerequisite === code) errors.push('A course cannot be its own prerequisite.')
      else if (!existingCodes.has(prerequisite) && !fileCodes.includes(prerequisite)) errors.push(`Prerequisite ${prerequisite} is not in the catalogue or in this file.`)
    }

    return {
      row: index + 2,
      code,
      name,
      type,
      lectureHours: Number(hours.LectureHours),
      tutorialHours: Number(hours.TutorialHours),
      labHours: Number(hours.LabHours),
      semesters: majors.map((major, i) => ({ majorId: major?.id, majorCode: major?.code ?? majorNames[i], semester: Number(semesterValues[i]) })),
      prerequisites,
      exists: existingCodes.has(code),
      errors,
    }
  })
}

// Catalogue CSV import (req 128): upload a CSV, see row-level errors, and import
// only when every row is valid. Existing codes are updated, never duplicated.
export default function CatalogueImportPage() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const inputRef = useRef(null)
  const [file, setFile] = useState(null)
  // Parsed rows of the chosen file, each with its own errors.
  const [rows, setRows] = useState([])
  const [fileError, setFileError] = useState(null)
  const [onlyErrors, setOnlyErrors] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [result, setResult] = useState(null)

  const catalogue = useQuery({ queryKey: QUERY_KEY, queryFn: getCatalogueCourses })

  const upload = useMutation({
    mutationFn: importCourses,
    onSuccess: (counts) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      setResult(counts)
      toast.success('Courses imported', { description: `${plural(counts.created, 'course')} created, ${counts.updated} updated` })
    },
  })

  const chooseFile = async (chosen) => {
    upload.reset()
    setResult(null)
    setOnlyErrors(false)
    setFileError(null)
    setRows([])
    setFile(chosen ?? null)
    if (!chosen) return
    if (!/\.csv$/i.test(chosen.name)) {
      setFileError(`${chosen.name} is not a CSV file. Choose a file ending in .csv.`)
      return
    }
    if (chosen.size > MAX_FILE_BYTES) {
      setFileError('The file is larger than 2 MB. Split it into smaller files.')
      return
    }
    const parsed = checkRows(parseCsv(await chosen.text()), catalogue.data?.courses ?? [])
    if (parsed.length === 0) setFileError('The file is empty. Add a header row and at least one course.')
    setRows(parsed)
  }

  // The server's row errors replace the preview's when it refuses the file.
  const serverErrors = upload.error?.rowErrors ?? []
  const shownRows = rows.map((row) => {
    const fromServer = serverErrors.filter((e) => e.row === row.row).map((e) => e.message)
    return { ...row, errors: [...new Set([...row.errors, ...fromServer])] }
  })
  const invalid = shownRows.filter((row) => row.errors.length)
  const toCreate = shownRows.filter((row) => !row.errors.length && !row.exists).length
  const toUpdate = shownRows.filter((row) => !row.errors.length && row.exists).length
  const visibleRows = onlyErrors ? invalid : shownRows

  const blockedReason = !file
    ? 'Choose a CSV file first.'
    : fileError
      ? 'Choose a valid CSV file first.'
      : invalid.length
        ? `Fix ${plural(invalid.length, 'invalid row')} first; nothing is imported while any row is invalid.`
        : result
          ? 'This file was already imported.'
          : catalogue.isPending
            ? 'Loading the catalogue.'
            : undefined

  const columns = [
    { key: 'row', header: 'Row', mono: true, width: '64px' },
    {
      key: 'course',
      header: 'Course',
      render: (row) => (
        <span className="flex flex-col py-2">
          <span className="text-ink-strong">
            <span className="font-mono">{row.code || '—'}</span> {row.name}
          </span>
          {row.errors.length ? null : (
            <span className="text-caption text-ink-muted">
              {row.lectureHours} / {row.tutorialHours} / {row.labHours} h · {row.type} · {row.semesters.map((s) => `${s.majorCode} ${s.semester}`).join(', ')}
              {row.prerequisites.length ? ` · needs ${row.prerequisites.join(', ')}` : ''}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'result',
      header: 'Check',
      width: '45%',
      render: (row) =>
        row.errors.length ? (
          <ul className="flex flex-col gap-1 py-2">
            {row.errors.map((message) => (
              <li key={message} className="flex items-start gap-1.5 text-small text-crimson-ink">
                <Icon name="alert-circle" size={14} className="mt-0.5 shrink-0" />
                {message}
              </li>
            ))}
          </ul>
        ) : row.exists ? (
          <Badge tone="neutral">Updates the existing course</Badge>
        ) : (
          <Badge tone="success">New course</Badge>
        ),
    },
  ]

  return (
    <>
      <PageHeader
        back={BACK}
        title="Import courses"
        meta={['Upload a CSV file of courses', 'All rows are imported, or none']}
        actions={
          <>
            <Button to="/catalogue" disabled={upload.isPending}>
              Cancel
            </Button>
            <Button variant="primary" icon="upload" loading={upload.isPending} disabledReason={blockedReason} onClick={() => upload.mutate(file)}>
              {rows.length && !invalid.length ? `Import ${plural(rows.length, 'course')}` : 'Import courses'}
            </Button>
          </>
        }
      />

      {result ? (
        <Alert
          tone="success"
          title={`Import finished: ${plural(result.created, 'course')} created, ${plural(result.updated, 'course')} updated.`}
          action={
            <Button size="sm" to="/catalogue">
              View catalogue
            </Button>
          }
        >
          Existing codes were updated in place; no course was duplicated.
        </Alert>
      ) : null}

      {upload.error ? (
        <Alert tone="danger" title="Nothing was imported.">
          {serverErrors.length ? `${plural(new Set(serverErrors.map((e) => e.row)).size, 'row')} failed the server's checks; see the rows below.` : upload.error.message}
        </Alert>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <Card.Header title="CSV file" description="One course per row, with a header row first." />
          <Card.Body>
            <div
              onDragOver={(event) => {
                event.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault()
                setDragging(false)
                chooseFile(event.dataTransfer.files[0])
              }}
              className={cn(
                'flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-8 text-center transition-colors duration-150 ease-out',
                dragging ? 'border-graphite-900 bg-surface-muted' : 'border-line-control bg-surface-sunken',
              )}
            >
              <Icon name={file ? 'file-text' : 'upload'} size={22} className="text-ink-muted" />
              {file ? (
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium text-ink-strong">{file.name}</span>
                  <span className="text-small text-ink-muted">
                    {(file.size / 1024).toFixed(1)} KB{rows.length ? ` · ${plural(rows.length, 'course row')}` : ''}
                  </span>
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium text-ink-strong">Drop a CSV file here</span>
                  <span className="text-small text-ink-muted">or choose one from your computer. Up to 2 MB.</span>
                </div>
              )}
              <Button size="sm" icon="upload" disabled={upload.isPending} onClick={() => inputRef.current?.click()}>
                {file ? 'Choose another file' : 'Choose file'}
              </Button>
              <input
                ref={inputRef}
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                tabIndex={-1}
                aria-label="CSV file"
                onChange={(event) => {
                  chooseFile(event.target.files[0])
                  event.target.value = ''
                }}
              />
            </div>
            {fileError ? (
              <Alert tone="danger" className="mt-4" title="This file can't be imported.">
                {fileError}
              </Alert>
            ) : null}
          </Card.Body>
        </Card>

        <Card>
          <Card.Header title="Expected columns" description="The same columns as the MET and DMET curriculum file." />
          <Card.Body className="flex flex-col gap-3 text-small">
            <p className="font-mono text-caption break-all text-ink-strong">{COLUMNS.join(',')}</p>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-ink">
              <li>
                <span className="font-medium text-ink-strong">Major</span>: full major names; separate several with <span className="font-mono">/</span>.
              </li>
              <li>
                <span className="font-medium text-ink-strong">Semester</span>: one per major, in the same order, for example <span className="font-mono">7/5</span>.
              </li>
              <li>
                <span className="font-medium text-ink-strong">Type</span>: {TYPES.join(', ')}.
              </li>
              <li>
                <span className="font-medium text-ink-strong">Prerequisite1-3</span>: course codes, optional; they must be in the catalogue or the file.
              </li>
            </ul>
            <Alert tone="info" title="If any row is invalid, nothing is imported.">
              A code that is already in the catalogue updates that course instead of adding a second one.
            </Alert>
          </Card.Body>
        </Card>
      </div>

      {rows.length ? (
        <DataTable
          caption="Rows of the chosen CSV file and what is wrong with each"
          toolbar={
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-small text-ink">
                {invalid.length ? (
                  <span className="font-medium text-crimson-ink">{plural(invalid.length, 'invalid row')}. </span>
                ) : (
                  <span className="font-medium text-moss-600">All rows are valid. </span>
                )}
                {toCreate} new, {toUpdate} to update.
              </span>
              <Checkbox checked={onlyErrors} disabled={!invalid.length} onChange={(event) => setOnlyErrors(event.target.checked)}>
                Show only rows with errors
              </Checkbox>
            </div>
          }
          columns={columns}
          rows={visibleRows}
          rowKey={(row) => row.row}
          rowTone={(row) => (row.errors.length ? 'danger' : undefined)}
          empty={{ icon: 'check-circle', title: 'No rows with errors', description: 'Every row passed the checks.' }}
        />
      ) : null}
    </>
  )
}
