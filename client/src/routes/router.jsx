import { createBrowserRouter } from 'react-router-dom'
import AppShell from '../layouts/AppShell.jsx'
import AuthLayout from '../layouts/AuthLayout.jsx'
import CampusRoot from '../layouts/campus/CampusRoot.jsx'
import LandingRedirect from './LandingRedirect.jsx'
import NotFound from './NotFound.jsx'
import { lazyPage } from './lazyPage.jsx'
import ProtectedRoute from './ProtectedRoute.jsx'
import PublicOnlyRoute from './PublicOnlyRoute.jsx'
import { USE_MOCKS } from '../services/apiClient.js'
import { PUBLIC_ROUTES, enabledRoutes } from './routeConfig.js'

function pageElement(route, kind) {
  const Page = lazyPage(route.load, { title: route.label, owner: route.owner, reqs: route.reqs, path: route.path, kind })
  return <Page />
}

// Development only, available while mocks are on: the shared-component
// gallery, and a preview of single tabs of the student detail hub.
const DEV_ROUTES = USE_MOCKS
  ? [
      {
        path: '/dev/components',
        element: pageElement(
          {
            load: () => import('../pages/dev/ComponentGalleryPage.jsx'),
            label: 'Shared components',
          },
          'public',
        ),
      },
      {
        path: '/dev/student-tab/:tab/:studentId',
        element: (
          <ProtectedRoute>
            {pageElement(
              {
                load: () => import('../pages/dev/StudentTabPreviewPage.jsx'),
                label: 'Student tab preview',
              },
              'public',
            )}
          </ProtectedRoute>
        ),
      },
    ]
  : []

const router = createBrowserRouter([
  {
    // The campus gate (layouts/campus/CampusStage.jsx) sits above both layouts.
    element: <CampusRoot />,
    children: [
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
        children: [
          ...enabledRoutes().map((route) => ({
            path: route.path,
            handle: route.signpost ? { signpost: true } : undefined,
            element: <ProtectedRoute roles={route.roles} minSemester={route.minSemester}>{pageElement(route, 'app')}</ProtectedRoute>,
          })),
          // An address that is no page: said so inside the app, on the campus
          // signpost (a way back to every page). A signed-out user goes to /login.
          { path: '*', element: <NotFound />, handle: { signpost: true } },
        ],
      },
      { path: '/', element: <LandingRedirect /> },
    ],
  },
])

export default router
