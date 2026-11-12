import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import { getExtraHoursRequests } from '../../services/extraHoursService.js'
import { formatDateTime, formatMoney } from '../../utils/formatters.js'

export default function ExtraHoursRequestsPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const status = ['PENDING', 'APPROVED', 'REJECTED'].includes(params.get('status')) ? params.get('status') : ''
  const page = Math.max(1, Math.floor(Number(params.get('page')) || 1))
  const query = useQuery({ queryKey: ['extra-hours-requests', { status, page }], queryFn: () => getExtraHoursRequests({ ...(status ? { status } : {}), page, limit: 25 }), retry: false })
  const columns = [
    { key: 'student', header: 'Student', render: (row) => <span className="flex flex-col py-2"><strong className="font-medium">{row.student?.fullName ?? 'Unavailable student'}</strong><span className="font-mono text-caption text-ink-muted">{row.student?.studentId}</span></span> },
    { key: 'advisor', header: 'Advisor', render: (row) => row.advisor?.fullName ?? 'Unavailable Advisor' },
    { key: 'term', header: 'Term', render: (row) => row.academicTerm?.name },
    { key: 'courses', header: 'Courses', render: (row) => row.courses.map((course) => course.code).join(', ') },
    { key: 'hours', header: 'Extra hours', render: (row) => row.totalHours },
    { key: 'cost', header: 'Cost', render: (row) => formatMoney(row.totalCost) },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'submittedAt', header: 'Submitted', render: (row) => formatDateTime(row.submittedAt) },
  ]
  return <><PageHeader title="Extra-hours requests" back={{ label: 'Students', to: '/students' }} meta={['Approval reserves the quoted hours. Payment activates course-specific funding.']} />
    <FilterBar filters={[{ key: 'status', label: 'Status', options: ['PENDING', 'APPROVED', 'REJECTED'].map((value) => ({ value, label: value[0] + value.slice(1).toLowerCase() })) }]} values={{ status }} onChange={(_, value) => setParams(value ? { status: value } : {})} onClear={() => setParams({})} />
    <DataTable columns={columns} rows={query.data?.requests ?? []} loading={query.isPending} error={query.error} onRetry={query.refetch} caption="Extra-hours requests"
      empty={{ title: 'No matching requests', description: 'Change the status filter or return later.', action: page > 1 ? <Button onClick={() => setParams(status ? { status } : {})}>First page</Button> : null }}
      page={query.data?.page ?? page} pageSize={25} total={query.data?.total ?? 0} onPageChange={(next) => setParams({ ...(status ? { status } : {}), page: String(next) })}
      onRowClick={(row) => navigate(`/extra-hours-requests/${row.id}?${new URLSearchParams({ from: location.pathname + location.search })}`)} rowLabel={(row) => `Open ${row.student?.fullName}'s extra-hours request`} />
  </>
}
