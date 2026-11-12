import { useQuery } from '@tanstack/react-query'
import { SWAP_WINDOW_CODES, getOpenSwapRequests } from '../services/swapRequestService.js'

// Other students' Open swap requests the signed-in normal student may take
// (req 36). Shared by the Schedule Swap tab count and the Open requests tab.
// const { data: { term, currentPair, requests }, isPending, error } = useOpenSwapRequests()
export function useOpenSwapRequests() {
  return useQuery({
    queryKey: ['swap-requests', 'eligible'],
    queryFn: getOpenSwapRequests,
    // Outside the swap window the server refuses the read; asking again changes nothing.
    retry: (failures, error) => failures < 1 && !SWAP_WINDOW_CODES.includes(error?.code) && (!error?.status || error.status >= 500),
  })
}
