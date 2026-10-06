import { useQueries, useQuery } from '@tanstack/react-query'
import { getOfferings, getTerms } from '../services/offeringService.js'
import { TERM_SEASONS } from '../utils/statuses.js'

// The seasons each catalogue course is offered in. A course has no season of
// its own: it is offered in a term, and the term's name carries the season.
// Shares the ['terms'] and ['offerings', termId] queries with the offering pages.
//
// const { seasonsOf, isPending } = useOfferingSeasons()
// seasonsOf(courseId) -> [{ value: 'WINTER', label: 'Winter' }], in the order of TERM_SEASONS
export function useOfferingSeasons() {
  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const termList = terms.data?.terms ?? []
  const offerings = useQueries({
    queries: termList.map((term) => ({ queryKey: ['offerings', term.id], queryFn: () => getOfferings(term.id) })),
  })

  const byCourse = new Map()
  offerings.forEach((query, index) => {
    const season = termList[index].season
    if (!season) return
    for (const offering of query.data?.offerings ?? []) {
      if (!byCourse.has(offering.course.id)) byCourse.set(offering.course.id, new Set())
      byCourse.get(offering.course.id).add(season)
    }
  })

  return {
    seasonsOf: (courseId) => TERM_SEASONS.filter((season) => byCourse.get(courseId)?.has(season.value)),
    isPending: terms.isPending || offerings.some((query) => query.isPending),
  }
}
