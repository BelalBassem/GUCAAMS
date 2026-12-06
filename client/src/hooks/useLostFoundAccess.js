import { useQuery } from '@tanstack/react-query'
import { getLostFoundAccess } from '../services/lostFoundService.js'

// Root query key of every Lost & Found read, so one invalidation refreshes them all.
export const LOST_FOUND_KEY = 'lost-found'

// What the signed-in user may do in the Lost & Found Hub (GET /lost-found/me),
// in the shape of toAccess (utils/lostFound.js). Every hub view and action
// reads this, never the global role. Logging out clears it with the rest of
// the query cache (context/AuthProvider.jsx).
// const { data: access, isPending, error, refetch } = useLostFoundAccess()
export function useLostFoundAccess() {
  return useQuery({
    queryKey: [LOST_FOUND_KEY, 'me'],
    queryFn: getLostFoundAccess,
    // A refusal (4xx) will not change on a retry; a server or network failure might.
    retry: (failures, error) => failures < 1 && (!error?.status || error.status >= 500),
  })
}
