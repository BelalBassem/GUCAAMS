import { useParams, useSearchParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import { useLostFoundAccess } from '../../hooks/useLostFoundAccess.js'
import { LOST_FOUND_PATH, LOST_FOUND_TABS, hubTabsFor } from '../../utils/lostFound.js'
import StaffItemDetail from './StaffItemDetail.jsx'
import StudentItemDetail from './StudentItemDetail.jsx'

const TAB_LABELS = {
  [LOST_FOUND_TABS.BROWSE]: 'Browse items',
  [LOST_FOUND_TABS.MY_CLAIMS]: 'My claims',
  [LOST_FOUND_TABS.INVENTORY]: 'Inventory',
  [LOST_FOUND_TABS.CLAIMS]: 'Claims',
}

// The Back link: the hub list the user came from (with its filters), or their first tab.
function backFor(from, access) {
  const fallback = hubTabsFor(access)[0]?.id ?? LOST_FOUND_TABS.BROWSE
  const valid = typeof from === 'string' && /^\/lost-found\/[a-z-]+(\?[^#]*)?$/.test(from)
  const to = valid ? from : `${LOST_FOUND_PATH}/${fallback}`
  const tab = to.split('?')[0].split('/').at(-1)
  return { to, label: TAB_LABELS[tab] ?? 'Lost & Found' }
}

// /lost-found/items/:itemId. Which view opens depends only on GET /lost-found/me:
// staff and Coordinators read the inventory record (with its reference), students
// the public item.
export default function LostFoundItemPage() {
  const { itemId } = useParams()
  const [params] = useSearchParams()
  const { data: access, isPending, error, refetch } = useLostFoundAccess()

  if (isPending || error) {
    return (
      <>
        <PageHeader title="Lost item" back={{ label: 'Lost & Found', to: LOST_FOUND_PATH }} />
        <Card>
          {isPending ? (
            <Card.Body>
              <LoadingSection label="Loading Lost & Found…" shape="card" />
            </Card.Body>
          ) : (
            <ErrorState title="Couldn't load Lost & Found" error={error} onRetry={refetch} />
          )}
        </Card>
      </>
    )
  }

  const back = backFor(params.get('from'), access)
  if (access.inventoryBuildings.length) return <StaffItemDetail itemId={itemId} access={access} back={back} />
  if (access.canBrowse) return <StudentItemDetail itemId={itemId} access={access} back={back} />

  return (
    <>
      <PageHeader title="Lost item" back={back} />
      <Card>
        <EmptyState
          icon="lock"
          title="This item is not available to your account"
          action={<Button to={back.to} icon="arrow-left">Back to {back.label}</Button>}
        />
      </Card>
    </>
  )
}
