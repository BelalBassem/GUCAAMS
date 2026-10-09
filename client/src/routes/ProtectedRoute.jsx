import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { landingPathFor } from '../utils/roles.js'

// Signed-out users go to /login. A signed-in user who opens a route their role
// may not access goes to their own landing page.
export default function ProtectedRoute({ roles, minSemester, children }) {
  const { user, isAuthenticated } = useAuth()
  const location = useLocation()

  if (!isAuthenticated) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (roles && !roles.includes(user.role)) return <Navigate to={landingPathFor(user.role)} replace />
  if (minSemester && Number(user?.semester ?? 0) < minSemester) return <Navigate to={landingPathFor(user.role)} replace />
  return children
}
