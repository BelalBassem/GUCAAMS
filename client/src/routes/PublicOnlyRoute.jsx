import { Navigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { landingPathFor } from '../utils/roles.js'

// Login and reset password: a user who is already signed in is sent to their landing page.
export default function PublicOnlyRoute({ children }) {
  const { user, isAuthenticated } = useAuth()
  if (isAuthenticated) return <Navigate to={landingPathFor(user.role)} replace />
  return children
}
