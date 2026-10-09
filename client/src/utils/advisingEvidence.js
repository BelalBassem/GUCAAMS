const BACKLOG_SOURCES = new Set(['UNPASSED', 'UNATTENDED', 'UNREGISTERED'])

// Standing evidence also contains courses awaiting results. The overview's
// reasons card shows only evidence supporting a current advising reason.
export function overviewAdvisingEvidence(student) {
  const reasons = new Set(student?.advisingReasons ?? [])
  const evidence = student?.advisingEvidence ?? []
  const blockedPrerequisites = new Set(reasons.has('PREREQUISITE_BLOCKED')
    ? evidence.filter((item) => item.source === 'PREREQUISITE_BLOCKED')
      .flatMap((item) => item.prerequisites ?? []).map(String) : [])

  return evidence.filter((item) => {
    const semester = item.recommendedSemester
    if (!Number.isInteger(semester) || semester < 1 || !Number.isInteger(student.currentSemester)
      || semester === student.currentSemester) return false
    if (item.source === 'ADVANCED_COURSES') return reasons.has('ADVANCED_COURSES')
    if (item.source === 'PREREQUISITE_BLOCKED') return reasons.has('PREREQUISITE_BLOCKED')
    return semester < student.currentSemester && item.overdue === true && BACKLOG_SOURCES.has(item.source)
      && (reasons.has('FAILED_COURSES') || blockedPrerequisites.has(String(item.courseId)))
  })
}
