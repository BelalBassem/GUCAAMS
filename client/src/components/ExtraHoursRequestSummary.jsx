import StatusBadge from './StatusBadge.jsx'
import { formatDateTime, formatMoney } from '../utils/formatters.js'

export default function ExtraHoursRequestSummary({ request }) {
  return <div className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center gap-3"><StatusBadge status={request.status} /><span className="text-small text-ink-muted">{formatDateTime(request.submittedAt)} · {request.academicTerm?.name}</span></div>
    <ul className="divide-y divide-line text-small">{request.courses.map((course) => <li key={course.courseId} className="flex flex-wrap justify-between gap-2 py-2">
      <span><span className="font-mono">{course.code}</span> · {course.name}<span className="block text-ink-muted">{course.creditHours} course hours · {course.repeated ? 'Repeated' : 'New'} · {formatMoney(course.pricePerHour)} / extra hour</span></span>
      <span className="font-mono">{course.hours} extra hours · {formatMoney(course.subtotal)}</span>
    </li>)}</ul>
    <p className="font-medium">{request.totalHours} extra hours · {formatMoney(request.totalCost)}</p>
    <p className="text-small text-ink-muted">{request.status === 'APPROVED' ? request.isPaid ? 'Payment confirmed · funding applies only to the named courses.' : 'Approved · awaiting payment · zero usable extra hours.' : request.status === 'PENDING' ? 'Awaiting Coordinator decision · zero usable extra hours.' : 'Rejected · zero usable extra hours.'}</p>
    {request.note ? <p className="whitespace-pre-wrap text-small">Advisor note: {request.note}</p> : null}
    {request.decision ? <div className="border-l-2 border-line pl-3"><p className="whitespace-pre-wrap text-small">{request.decision.note}</p><p className="mt-1 text-caption text-ink-muted">{request.decision.decidedBy?.fullName ?? 'Coordinator'} · {formatDateTime(request.decision.decidedAt)}</p></div> : null}
  </div>
}
