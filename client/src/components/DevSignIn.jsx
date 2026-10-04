import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { MOCK_USERS } from '../mocks/users.js'
import { ROLE_LABELS, landingPathFor } from '../utils/roles.js'
import Avatar from './ui/Avatar.jsx'
import Card from './ui/Card.jsx'
import Spinner from './ui/Spinner.jsx'

// Development only: signs in as one of the mock users while the real Login page
// is not built. Rendered only when VITE_USE_MOCKS is "true".
export default function DevSignIn() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [pending, setPending] = useState(null)

  const signIn = async (mockUser) => {
    setPending(mockUser.id)
    try {
      const user = await login({ email: mockUser.email, password: 'mock' })
      navigate(landingPathFor(user.role), { replace: true })
    } finally {
      setPending(null)
    }
  }

  return (
    <Card>
      <Card.Header title="Mock sign-in" description="Mocks are on. Pick a role to enter the app." />
      <ul className="flex flex-col p-2">
        {MOCK_USERS.map((mockUser) => (
          <li key={mockUser.id}>
            <button
              type="button"
              disabled={pending !== null}
              className="flex w-full items-center gap-3 rounded-md border-0 bg-transparent px-3 py-2 text-left hover:bg-surface-sunken disabled:cursor-not-allowed"
              onClick={() => signIn(mockUser)}
            >
              <Avatar name={mockUser.fullName} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium text-ink-strong">{mockUser.fullName}</span>
                <span className="truncate font-mono text-caption text-ink-muted">{mockUser.email}</span>
              </span>
              {pending === mockUser.id ? <Spinner label="Signing in" /> : <span className="text-small text-ink-muted">{ROLE_LABELS[mockUser.role]}</span>}
            </button>
          </li>
        ))}
      </ul>
      <Card.Footer className="justify-start">
        <Link to="/dev/components" className="text-small font-medium">
          See the shared components
        </Link>
      </Card.Footer>
    </Card>
  )
}
