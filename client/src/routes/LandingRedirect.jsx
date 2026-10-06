import { Navigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { landingPathFor } from '../utils/roles.js'

// "/" and unknown paths: send the user to their landing page, or to /login.
export default function LandingRedirect() {
  const { user, isAuthenticated } = useAuth()
  return <Navigate to={isAuthenticated ? landingPathFor(user.role) : '/login'} replace />
}
