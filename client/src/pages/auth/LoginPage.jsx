import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import { setCampusMood } from '../../context/campusTransition.js'
import { isSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { SIGNPOST_PATH } from '../../routes/routeConfig.js'
import { clearSignedOutNotice, readSignedOutNotice } from '../../services/authService.js'
import { isGucEmail, landingPathFor } from '../../utils/roles.js'

// Checks the form before anything is sent. Returns { fieldName: 'message' };
// an empty object means the form is valid.
function validate(form) {
  const errors = {}
  if (!form.email.trim()) errors.email = 'Enter your GUC email.'
  else if (!isGucEmail(form.email)) errors.email = 'Use your GUC email, ending in @guc.edu.eg or @student.guc.edu.eg.'
  if (!form.password) errors.password = 'Enter your password.'
  return errors
}

const DEACTIVATED = { title: 'Your account was deactivated.', message: 'You were signed out. You cannot sign in until an administrator reactivates it.' }

// Sign-in page (req 1): GUC email and password, no sign-up. An inactive
// account is refused by the server (403) and gets its own message.
export default function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ email: '', password: '' })
  // Fields the user has already left; their errors are shown from then on.
  const [touched, setTouched] = useState({})
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  // The server's refusal, shown above the form: { title, message } or null.
  // It starts with the reason when the app signed the user out itself.
  const [serverError, setServerError] = useState(() => (readSignedOutNotice() === 'deactivated' ? DEACTIVATED : null))

  // The reason is shown once: a later visit to this page starts clean.
  useEffect(() => clearSignedOutNotice(), [])

  // The campus gate behind the form reacts to it (layouts/campus): the booth
  // lights while typing, the gate rattles at a wrong password, and a padlock
  // drops for an inactive account. Every message stays in text as well.
  useEffect(() => {
    if (serverError === DEACTIVATED) setCampusMood('locked')
    return () => setCampusMood('idle')
    // Only the first message, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const errors = validate(form)
  const shown = (name) => (touched[name] ? errors[name] : undefined)

  const change = (name) => (event) => {
    setForm((current) => ({ ...current, [name]: event.target.value }))
    setServerError(null)
    setCampusMood('typing')
  }
  // Leaving an empty field, or leaving for a link or button, does not show the
  // error yet: the message would push that control away from under the pointer
  // and the click would be lost. Submitting shows every error.
  const blur = (name) => (event) => {
    if (!event.target.value || event.relatedTarget?.closest('a, button')) return
    setTouched((current) => ({ ...current, [name]: true }))
  }

  const submit = async (event) => {
    event.preventDefault()
    setTouched({ email: true, password: true })
    if (Object.keys(errors).length > 0) return

    setSubmitting(true)
    setServerError(null)
    setCampusMood('typing')
    try {
      const user = await login({ email: form.email.trim(), password: form.password })
      // Through the gate onto the campus signpost; Simple view goes straight to work.
      navigate(isSimpleView() ? landingPathFor(user.role) : SIGNPOST_PATH, { replace: true })
    } catch (error) {
      if (error.status === 403) {
        setServerError({ title: 'This account is inactive.', message: 'You cannot sign in until an administrator reactivates it.' })
        setCampusMood('locked')
      } else if (error.status === 401) {
        setServerError({ title: 'Email or password is incorrect.', message: 'Check both and try again, or reset your password.' })
        setCampusMood('error')
      } else {
        setServerError({ message: error.message })
      }
      setSubmitting(false)
    }
  }

  return (
    <div className="flex w-full max-w-sm flex-col gap-6">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-title font-semibold text-ink-strong">Sign in</h1>
        <p className="text-body text-ink-muted">Use your GUC email and password.</p>
      </header>

      {serverError ? (
        <Alert tone="danger" title={serverError.title}>
          {serverError.message}
        </Alert>
      ) : null}

      <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
        <Field label="GUC email" required error={shown('email')}>
          {(props) => (
            <Input
              {...props}
              type="email"
              icon="mail"
              autoComplete="username"
              autoFocus
              placeholder="name@student.guc.edu.eg"
              value={form.email}
              onFocus={() => setCampusMood('typing')}
              onChange={change('email')}
              onBlur={blur('email')}
            />
          )}
        </Field>

        <Field label="Password" required error={shown('password')}>
          {(props) => (
            <Input
              {...props}
              type={showPassword ? 'text' : 'password'}
              icon="lock"
              autoComplete="current-password"
              value={form.password}
              onChange={change('password')}
              onBlur={blur('password')}
              suffix={
                <Button
                  variant="ghost"
                  size="sm"
                  icon="eye"
                  iconOnly
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((current) => !current)}
                />
              }
            />
          )}
        </Field>

        <div className="flex justify-end">
          <Link to="/forgot-password" className="text-small font-medium">
            Forgot your password?
          </Link>
        </div>

        <Button type="submit" variant="primary" size="lg" loading={submitting} className="w-full">
          Sign in
        </Button>
      </form>

      <p className="text-small text-ink-muted">Accounts are created by the university. If you do not have one, contact the administration.</p>
    </div>
  )
}
