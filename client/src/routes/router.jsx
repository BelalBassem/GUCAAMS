import { createBrowserRouter } from 'react-router-dom'
import AppShell from '../layouts/AppShell.jsx'
import AuthLayout from '../layouts/AuthLayout.jsx'
import LandingRedirect from './LandingRedirect.jsx'
import { lazyPage } from './lazyPage.jsx'
import ProtectedRoute from './ProtectedRoute.jsx'
import PublicOnlyRoute from './PublicOnlyRoute.jsx'
import { USE_MOCKS } from '../services/apiClient.js'
import { PUBLIC_ROUTES, enabledRoutes } from './routeConfig.js'

function pageElement(route, kind) {
  const Page = lazyPage(route.load, { title: route.label, owner: route.owner, reqs: route.reqs, path: route.path, kind })
  return <Page />
}

// Development only: the shared-component gallery, available while mocks are on.
const DEV_ROUTES = USE_MOCKS
  ? [{ path: '/dev/components', element: pageElement({ load: () => import('../pages/dev/ComponentGalleryPage.jsx'), label: 'Shared components' }, 'public') }]
  : []

const router = createBrowserRouter([
  ...DEV_ROUTES,
  {
    element: (
      <PublicOnlyRoute>
        <AuthLayout />
      </PublicOnlyRoute>
    ),
    children: PUBLIC_ROUTES.map((route) => ({ path: route.path, element: pageElement(route, 'public') })),
  },
  {
    element: (
      <ProtectedRoute>
        <AppShell />
      </ProtectedRoute>
    ),
    children: enabledRoutes().map((route) => ({
      path: route.path,
      element: <ProtectedRoute roles={route.roles}>{pageElement(route, 'app')}</ProtectedRoute>,
    })),
  },
  { path: '*', element: <LandingRedirect /> },
])

export default router
