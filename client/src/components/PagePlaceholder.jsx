import { useAuth } from '../hooks/useAuth.js'
import { USE_MOCKS } from '../services/apiClient.js'
import { landingPathFor } from '../utils/roles.js'
import DevSignIn from './DevSignIn.jsx'
import EmptyState from './EmptyState.jsx'
import PageHeader from './PageHeader.jsx'
import Card from './ui/Card.jsx'

// Stands in for a page (or tab) whose file is still empty. It disappears as
// soon as that file exports a component.
export default function PagePlaceholder({ title, owner, reqs, path, kind = 'app' }) {
  const { user } = useAuth()
  const description = [owner ? `Owner: ${owner}.` : null, reqs ? `Requirements: ${reqs}.` : null].filter(Boolean).join(' ')
  const body = (
    <EmptyState icon="clipboard" title={`${title} is not built yet`} description={description || 'This page has no content yet.'} compact={kind !== 'app'} />
  )

  if (kind === 'tab') return <Card>{body}</Card>

  if (kind === 'public') {
    return (
      <div className="flex w-full max-w-md flex-col gap-4">
        <Card>{body}</Card>
        {USE_MOCKS && path === '/login' ? <DevSignIn /> : null}
      </div>
    )
  }

  const home = landingPathFor(user?.role)
  return (
    <>
      <PageHeader title={title} breadcrumbs={path === home ? [{ label: title }] : [{ label: 'Home', to: home }, { label: title }]} />
      <Card>{body}</Card>
    </>
  )
}
