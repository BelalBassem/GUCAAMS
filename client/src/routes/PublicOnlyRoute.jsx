import { Navigate } from 'react-router-dom'
import { useSimpleView } from '../context/simpleView.js'
import { useAuth } from '../hooks/useAuth.js'
import { landingPathFor } from '../utils/roles.js'
import { SIGNPOST_PATH } from './routeConfig.js'

// Login and reset password: a user who is signed in (or has just signed in) is
// sent on through the gate to the campus signpost, or in Simple view straight
// to their landing page.
export default function PublicOnlyRoute({ children }) {
  const { user, isAuthenticated } = useAuth()
  const simple = useSimpleView()
  if (isAuthenticated) return <Navigate to={simple ? landingPathFor(user.role) : SIGNPOST_PATH} replace />
  return children
}
