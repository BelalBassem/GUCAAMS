import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { downloadTranscriptPdf, getTranscript } from '../../services/academicHistoryService.js'
import { ROLES, STUDENT_TYPES } from '../../utils/roles.js'

const PERIODS = [
  { key: 'winter', label: 'Winter' },
  { key: 'spring', label: 'Spring' },
  { key: 'summerRound1', label: 'Summer Round 1' },
  { key: 'summerRound2', label: 'Summer Round 2' },
  { key: 'springMakeup', label: 'Spring Makeup' },
  { key: 'summerMakeup', label: 'Summer Makeup' },
]
const COLUMNS = [
  { key: 'code', header: 'Course code', mono: true, copy: 'course code' },
  { key: 'name', header: 'Course name' },
  { key: 'creditHours', header: 'Credit hours', mono: true, align: 'right', render: (course) => course.creditHours ?? '—' },
  { key: 'grade', header: 'Grade', mono: true, render: (course) => course.grade ?? '—' },
]

// Reqs 55 and 56, shared between the student's page and the staff detail-hub
// tab. The hub passes the student; on /transcript the student is the signed-in
// user. The transcript's shape is in academicHistoryService.js.
export default function TranscriptPage({ student }) {
  const { user } = useAuth()
  const toast = useToast()
  const [selectedYearId, setSelectedYearId] = useState('')
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState(null)
  const embedded = Boolean(student)
  const self = user?.role === ROLES.ADVISING_STUDENT
  const staff = user?.role === ROLES.ADVISOR || user?.role === ROLES.COORDINATOR
  const subject = student ?? (self ? user : null)
  const permitted = subject?.studentType === STUDENT_TYPES.ADVISING && (self ? subject.id === user.id : staff && embedded)
  // The attended years first; then the results of the chosen year (the newest until one is chosen).
  const yearsQuery = useQuery({ queryKey: ['transcript', subject?.id, 'years'], queryFn: () => getTranscript(subject.id), enabled: Boolean(permitted) })
  const years = yearsQuery.data?.years ?? []
  const selected = years.find((year) => String(year.id) === selectedYearId) ?? years[0] ?? null
  const resultsQuery = useQuery({ queryKey: ['transcript', subject?.id, selected?.id], queryFn: () => getTranscript(subject.id, selected.id), enabled: Boolean(permitted && selected) })
  const loading = permitted && (yearsQuery.isPending || (Boolean(selected) && resultsQuery.isPending))
  const error = yearsQuery.error ?? resultsQuery.error
  const onRetry = () => (yearsQuery.error ? yearsQuery.refetch() : resultsQuery.refetch())
  const results = resultsQuery.data?.results ?? null
  const ready = permitted && !loading && !error && yearsQuery.isSuccess
  // The server sends every period for every year; only those with results apply.
  const periods = selected && results ? PERIODS.filter((period) => results[period.key]?.length) : []
  const downloadDisabled = !ready || !selected || !periods.length ? 'Choose an academic year with available transcript results.' : null

  const download = async () => {
    if (downloading || downloadDisabled || !permitted) return
    setDownloading(true); setDownloadError(null)
    try {
      const blob = await downloadTranscriptPdf(subject.id, selected.id)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `transcript_${subject.studentId ?? subject.id}_${String(selected.id).replace('/', '_')}.pdf`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
      toast.success(`Transcript downloaded for ${selected.label}`)
    } catch (failure) {
      setDownloadError(failure?.message || 'Could not download the transcript. Try again.')
    } finally { setDownloading(false) }
  }
  const header = !embedded ? <PageHeader title="Transcript" back={{ label: 'Back to My Schedule', to: '/schedule' }} breadcrumbs={[{ label: 'Academics' }, { label: 'Transcript' }]} /> : null

  if (!permitted) {
    return <>{header}<Card><EmptyState icon="lock" title="Transcript is not available" description={self ? 'You can only view your own transcript.' : 'Advisors and Coordinators can view transcripts from an advising student’s detail page.'} /></Card></>
  }

  return (
    <>
      {header}
      <div className="flex flex-col gap-5">
        <Card>
          <Card.Header title="Academic transcript" description="Choose an attended academic year to view its results." />
          <Card.Body>
            <dl className="mb-5 grid gap-4 sm:grid-cols-3">
              <Detail label="Student">{subject.fullName}</Detail>
              <Detail label="Student ID" mono>{subject.studentId ?? '—'}</Detail>
              <Detail label="Major">{subject.major ?? '—'}</Detail>
            </dl>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <Field label="Academic year" help="Only attended years are listed." className="w-full sm:w-64">
                {(props) => <Select {...props} value={selected ? String(selected.id) : ''} placeholder={!years.length ? 'No academic years available' : undefined} options={years.map((year) => ({ value: String(year.id), label: year.label }))} disabled={!years.length || downloading} onChange={(event) => { setSelectedYearId(event.target.value); setDownloadError(null) }} />}
              </Field>
              <Button variant="primary" icon="download" loading={downloading} disabledReason={downloadDisabled} onClick={download}>Download PDF</Button>
            </div>
          </Card.Body>
        </Card>
        {downloadError ? <Alert tone="danger" title="Download failed.">{downloadError}</Alert> : null}
        {loading || error ? (
          <DataTable columns={COLUMNS} loading={loading} error={error} onRetry={onRetry} errorTitle="Couldn't load transcript" caption="Transcript results" />
        ) : !ready ? (
          <Card><EmptyState title="Transcript data is not available yet" description="Academic years and their results will appear once records are connected." /></Card>
        ) : !selected ? (
          <Card><EmptyState title="No attended academic years" description="No academic years were returned in the student's transcript." /></Card>
        ) : !periods.length ? (
          <Card><EmptyState title="No results available for this year" description={`No applicable result periods were returned for ${selected.label}. Choose another academic year.`} /></Card>
        ) : (
          <div className="flex flex-col gap-5" aria-label={`Transcript for ${selected.label}`}>
            <p className="text-small text-ink-muted">Showing {selected.label}. Winter, Spring, Summer and makeup results appear where applicable.</p>
            {periods.map((period) => (
              <section key={`${selected.id}-${period.key}`} aria-labelledby={`transcript-${period.key}`} className="flex flex-col gap-3">
                <h2 id={`transcript-${period.key}`} className="text-section font-semibold text-ink-strong">{period.label} <span className="font-normal text-ink-muted">· {selected.label}</span></h2>
                <DataTable columns={COLUMNS} rows={results[period.key]} rowKey={(course) => course.id} caption={`${period.label} results for ${selected.label}`} empty={{ title: `No ${period.label.toLowerCase()} results`, description: `No course results were returned for ${period.label} in ${selected.label}.` }} />
              </section>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
