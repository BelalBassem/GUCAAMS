import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { USE_MOCKS } from '../services/apiClient.js'
import { isGucEmail, landingPathFor } from '../utils/roles.js'
import Alert from './ui/Alert.jsx'
import Button from './ui/Button.jsx'
import Card from './ui/Card.jsx'
import Field from './ui/Field.jsx'
import Input from './ui/Input.jsx'

// Development only: signs in against the server with a real account while the
// Login page (Loay, req 1) is not built. It goes away with the placeholder as
// soon as pages/auth/LoginPage.jsx exports a component.
export default function DevSignIn() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ email: '', password: '' })
  const [touched, setTouched] = useState({})
  const [error, setError] = useState(null)
  const [pending, setPending] = useState(false)

  const errors = {
    email: !form.email.trim() ? 'Enter your GUC email.' : !isGucEmail(form.email) ? 'Use an @guc.edu.eg or @student.guc.edu.eg email.' : null,
    password: !form.password ? 'Enter your password.' : null,
  }
  const shown = (key) => (touched[key] ? errors[key] : null)
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }))
  const touch = (key) => () => setTouched((current) => ({ ...current, [key]: true }))

  const submit = async (event) => {
    event.preventDefault()
    setTouched({ email: true, password: true })
    if (errors.email || errors.password) return
    setPending(true)
    setError(null)
    try {
      const user = await login({ email: form.email.trim(), password: form.password })
      navigate(landingPathFor(user.role), { replace: true })
    } catch (failure) {
      setError(failure.message)
      setPending(false)
    }
  }

  return (
    <Card>
      <Card.Header title="Developer sign-in" description="Signs in against the server with a real account, until the Login page is built." />
      <form className="flex flex-col gap-4 p-5" noValidate onSubmit={submit}>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Field label="GUC email" required error={shown('email')}>
          {(props) => <Input {...props} type="email" autoComplete="username" value={form.email} onChange={update('email')} onBlur={touch('email')} />}
        </Field>
        <Field label="Password" required error={shown('password')}>
          {(props) => <Input {...props} type="password" autoComplete="current-password" value={form.password} onChange={update('password')} onBlur={touch('password')} />}
        </Field>
        <Button type="submit" variant="primary" loading={pending}>
          Sign in
        </Button>
      </form>
      {USE_MOCKS ? (
        <Card.Footer className="justify-start">
          <Link to="/dev/components" className="text-small font-medium">
            See the shared components
          </Link>
        </Card.Footer>
      ) : null}
    </Card>
  )
}
