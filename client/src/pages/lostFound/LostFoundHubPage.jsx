import { Navigate, useParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useLostFoundAccess } from '../../hooks/useLostFoundAccess.js'
import { LOST_FOUND_PATH, LOST_FOUND_TABS, buildingLabel, buildingList, hubTabsFor, isReadOnlyViewer } from '../../utils/lostFound.js'
import { landingPathFor } from '../../utils/roles.js'
import BrowseItemsTab from './BrowseItemsTab.jsx'
import InventoryTab from './InventoryTab.jsx'
import MyClaimsTab from './MyClaimsTab.jsx'
import StaffClaimsTab from './StaffClaimsTab.jsx'

// Lost & Found Hub (Sprint 3, frontend: Mariam, backend: Habiba). One page for
// students, the Staff member running each building's Lost & Found room and
// Coordinators. Which tabs and actions appear comes only from
// GET /lost-found/me (useLostFoundAccess), never from the global role: a
// building's worker keeps the plain `staff` role.
//
// Each tab's panel receives the access object: <Panel access={access} />.
const PANELS = {
  [LOST_FOUND_TABS.BROWSE]: BrowseItemsTab,
  [LOST_FOUND_TABS.MY_CLAIMS]: MyClaimsTab,
  [LOST_FOUND_TABS.INVENTORY]: InventoryTab,
  [LOST_FOUND_TABS.CLAIMS]: StaffClaimsTab,
}

// The header's badge and facts for this user.
function headerFor(access) {
  if (access.staffBuilding) {
    return {
      badge: <Badge tone="review">{buildingLabel(access.staffBuilding)}</Badge>,
      meta: [`You run the Lost & Found room of ${buildingLabel(access.staffBuilding)}`],
    }
  }
  if (isReadOnlyViewer(access)) {
    return {
      badge: <Badge tone="outline">Read-only</Badge>,
      meta: [`Inventory and claims of ${buildingList(access.inventoryBuildings)}`],
    }
  }
  if (access.canBrowse) {
    return {
      meta: [
        `Items handed in to the Lost & Found rooms of ${buildingList(access.buildings)}`,
        access.retentionYears ? `Unclaimed items stay listed for ${access.retentionYears} years` : null,
      ],
    }
  }
  return {}
}

export default function LostFoundHubPage() {
  const { tab } = useParams()
  const { user } = useAuth()
  const { data: access, isPending, error, refetch } = useLostFoundAccess()
  const tabs = hubTabsFor(access)
  const selected = tabs.find((item) => item.id === tab)

  // No tab, or one this user may not open: go to their first tab.
  if (access && tabs.length && !selected) return <Navigate to={`${LOST_FOUND_PATH}/${tabs[0].id}`} replace />

  const header = access ? headerFor(access) : {}
  const Panel = selected ? PANELS[selected.id] : null

  return (
    <>
      <PageHeader
        title="Lost & Found Hub"
        breadcrumbs={[{ label: 'Services' }, { label: 'Lost & Found Hub' }]}
        badge={header.badge}
        meta={header.meta}
      />
      {isPending ? (
        <Card>
          <Card.Body>
            <LoadingSection label="Loading Lost & Found…" shape="card" />
          </Card.Body>
        </Card>
      ) : error ? (
        <Card>
          <ErrorState title="Couldn't load Lost & Found" error={error} onRetry={refetch} />
        </Card>
      ) : !tabs.length ? (
        <Card>
          <EmptyState
            icon="lock"
            title="You don't have Lost & Found access"
            description="The hub is for students, the staff member running each building's Lost & Found room, and Coordinators."
            action={<Button to={landingPathFor(user.role)} icon="arrow-left">Back to your home page</Button>}
          />
        </Card>
      ) : (
        <>
          {access.canBrowse && !access.canClaim ? (
            <Alert tone="warning" title="You can browse items but not request claims.">
              A claim needs the student ID on your account, and yours has none yet.
            </Alert>
          ) : null}
          <Tabs tabs={tabs.map((item) => ({ key: item.id, label: item.label, to: `${LOST_FOUND_PATH}/${item.id}` }))} label="Lost & Found sections" />
          <section className="vt-tab-panel" aria-label={selected.label}>
            {Panel ? (
              <Panel access={access} />
            ) : (
              <Card>
                <EmptyState compact icon="clock" title={`${selected.label} is not available yet.`} />
              </Card>
            )}
          </section>
        </>
      )}
    </>
  )
}
