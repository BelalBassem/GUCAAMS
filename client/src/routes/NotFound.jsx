import EmptyState from '../components/EmptyState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import Button from '../components/ui/Button.jsx'
import Card from '../components/ui/Card.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { landingPathFor } from '../utils/roles.js'

// An address that matches no page, for a signed-in user.
export default function NotFound() {
  const { user } = useAuth()
  const home = landingPathFor(user.role)
  return (
    <div className="flex flex-col gap-6">
      <PageHeader breadcrumbs={[{ label: 'Home', to: home }, { label: 'Page not found' }]} title="Page not found" />
      <Card>
        <EmptyState
          icon="search"
          title="There is no page at this address"
          description="The link may be old or mistyped. Use the sidebar, or go back to your home page."
          action={<Button variant="primary" to={home}>Go to home page</Button>}
        />
      </Card>
    </div>
  )
}
