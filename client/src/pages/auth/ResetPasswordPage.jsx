import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Input from '../../components/ui/Input.jsx'
import { useToast } from '../../hooks/useToast.js'
import { requestPasswordReset, resetPassword } from '../../services/authService.js'
import { isGucEmail } from '../../utils/roles.js'

const STEPS = ['Email', 'Code', 'New password']
const CODE_LENGTH = 6
const MIN_PASSWORD_LENGTH = 8
// The server ignores a new code request for 60 seconds after the last one.
const RESEND_COOLDOWN_SECONDS = 60

function validateEmail(email) {
  if (!email.trim()) return 'Enter your GUC email.'
  if (!isGucEmail(email)) return 'Use your GUC email, ending in @guc.edu.eg or @student.guc.edu.eg.'
  return undefined
}

function validateCode(code) {
  if (!code) return 'Enter the 6-digit code from the email.'
  if (!/^\d{6}$/.test(code)) return 'The code is 6 digits, numbers only.'
  return undefined
}

function validatePasswords({ password, confirm }) {
  const errors = {}
  if (!password) errors.password = 'Enter a new password.'
  else if (password.length < MIN_PASSWORD_LENGTH) errors.password = `Use at least ${MIN_PASSWORD_LENGTH} characters.`
  if (!confirm) errors.confirm = 'Enter the new password again.'
  else if (confirm !== password) errors.confirm = 'The two passwords do not match. Type the same password in both fields.'
  return errors
}

// The server answers a wrong or expired code with a 400 that mentions the code.
function isCodeError(error) {
  return error?.status === 400 && /code|otp/i.test(error.message)
}

// "Step 2 of 3" with the step names; the current one is marked for screen readers.
function StepIndicator({ step }) {
  return (
    <ol className="flex items-center gap-2" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
      {STEPS.map((name, index) => {
        const done = index < step
        const current = index === step
        return (
          <li key={name} aria-current={current ? 'step' : undefined} className="flex items-center gap-2">
            {index > 0 ? <span aria-hidden="true" className="h-px w-4 bg-line" /> : null}
            <span
              aria-hidden="true"
              className={
                current
                  ? 'grid size-5.5 place-items-center rounded-full bg-ember-600 text-caption font-semibold text-white'
                  : done
                    ? 'grid size-5.5 place-items-center rounded-full bg-graphite-900 text-white'
                    : 'grid size-5.5 place-items-center rounded-full border border-line-control text-caption text-ink-muted'
              }
            >
              {done ? <Icon name="check" size={12} /> : index + 1}
            </span>
            <span className={current ? 'text-small font-medium text-ink-strong' : 'text-small text-ink-muted'}>{name}</span>
          </li>
        )
      })}
    </ol>
  )
}

// Reset password (req 2): email, then the one-time code sent to it, then a new
// password. Every step can go back, and a link always returns to Login.
// The code is checked by the server together with the new password, in step 3.
export default function ResetPasswordPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const [step, setStep] = useState(0)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [passwords, setPasswords] = useState({ password: '', confirm: '' })
  const [showPassword, setShowPassword] = useState(false)
  // Fields the user has already left; their errors are shown from then on.
  const [touched, setTouched] = useState({})
  // The server's refusal, shown above the form: { title, message, codeProblem } or null.
  const [serverError, setServerError] = useState(null)
  // Seconds left before another code can be requested.
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return undefined
    const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  const requestCode = useMutation({ mutationFn: requestPasswordReset })
  const confirmReset = useMutation({ mutationFn: resetPassword })

  const emailError = validateEmail(email)
  const codeError = validateCode(code)
  const passwordErrors = validatePasswords(passwords)
  const shown = (name, error) => (touched[name] ? error : undefined)
  // Leaving an empty field, or leaving for a link or button, does not show the
  // error yet: the message would push that control away from under the pointer
  // and the click would be lost. Submitting shows every error.
  const blur = (name) => (event) => {
    if (!event.target.value || event.relatedTarget?.closest('a, button')) return
    setTouched((current) => ({ ...current, [name]: true }))
  }

  const goTo = (next) => {
    setServerError(null)
    setTouched({})
    setStep(next)
  }

  const sendCode = (onSent) => {
    setServerError(null)
    requestCode.mutate(
      { email: email.trim() },
      {
        onSuccess: () => {
          setCooldown(RESEND_COOLDOWN_SECONDS)
          onSent()
        },
        onError: (error) => setServerError({ title: "Couldn't send the code.", message: error.message }),
      },
    )
  }

  const submitEmail = (event) => {
    event.preventDefault()
    setTouched({ email: true })
    if (emailError) return
    sendCode(() => goTo(1))
  }

  const resendCode = () => {
    sendCode(() => {
      setCode('')
      toast.success('New code sent', { description: `Check ${email.trim()} for the latest code.` })
    })
  }

  const submitCode = (event) => {
    event.preventDefault()
    setTouched({ code: true })
    if (codeError) return
    goTo(2)
  }

  const submitPassword = (event) => {
    event.preventDefault()
    setTouched({ password: true, confirm: true })
    if (Object.keys(passwordErrors).length > 0) return
    setServerError(null)
    confirmReset.mutate(
      { email: email.trim(), otp: code, newPassword: passwords.password },
      {
        onSuccess: () => {
          toast.success('Password reset', { description: 'Sign in with your new password.' })
          navigate('/login', { replace: true })
        },
        onError: (error) => {
          if (isCodeError(error)) {
            setServerError({
              title: 'That code is wrong or has expired.',
              message: 'Go back to enter the code again, or request a new one.',
              codeProblem: true,
            })
          } else {
            setServerError({ title: "Couldn't reset your password.", message: error.message })
          }
        },
      },
    )
  }

  const backToCode = () => {
    setCode('')
    goTo(1)
  }

  const passwordToggle = (
    <Button
      variant="ghost"
      size="sm"
      icon="eye"
      iconOnly
      aria-label={showPassword ? 'Hide passwords' : 'Show passwords'}
      aria-pressed={showPassword}
      onClick={() => setShowPassword((current) => !current)}
    />
  )

  return (
    <div className="flex w-full max-w-sm flex-col gap-6">
      <Link
        to="/login"
        className="-ml-0.5 inline-flex w-max items-center gap-1.5 rounded-md py-0.5 pl-0.5 pr-1.5 text-small font-medium text-ink no-underline hover:bg-surface-muted hover:text-ink-strong"
      >
        <Icon name="arrow-left" />
        Back to sign in
      </Link>

      <header className="flex flex-col gap-4">
        <StepIndicator step={step} />
        <div className="flex flex-col gap-1.5">
          <h1 className="text-title font-semibold text-ink-strong">Reset password</h1>
          <p className="text-body text-ink-muted">
            {step === 0 ? 'Enter your GUC email. We will send a one-time code to it.' : null}
            {step === 1 ? (
              <>
                If an active account exists for <span className="font-medium text-ink-strong">{email.trim()}</span>, a 6-digit code was sent to it. The code expires in 10 minutes.
              </>
            ) : null}
            {step === 2 ? 'Choose a new password. You will be signed out on all devices.' : null}
          </p>
        </div>
      </header>

      {serverError ? (
        <Alert
          tone="danger"
          title={serverError.title}
          action={
            serverError.codeProblem ? (
              <Button size="sm" onClick={backToCode}>
                Enter code again
              </Button>
            ) : null
          }
        >
          {serverError.message}
        </Alert>
      ) : null}

      {step === 0 ? (
        <form noValidate className="flex flex-col gap-4" onSubmit={submitEmail}>
          <Field label="GUC email" required error={shown('email', emailError)}>
            {(props) => (
              <Input
                {...props}
                type="email"
                icon="mail"
                autoComplete="username"
                autoFocus
                placeholder="name@student.guc.edu.eg"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value)
                  setServerError(null)
                }}
                onBlur={blur('email')}
              />
            )}
          </Field>
          <div className="flex justify-end gap-2">
            <Button to="/login">Cancel</Button>
            <Button type="submit" variant="primary" loading={requestCode.isPending}>
              Send code
            </Button>
          </div>
        </form>
      ) : null}

      {step === 1 ? (
        <form noValidate className="flex flex-col gap-4" onSubmit={submitCode}>
          <Field
            label="One-time code"
            required
            error={shown('code', codeError)}
            help={
              cooldown > 0 ? `Didn't get it? You can request a new code in ${cooldown} s.` : "Didn't get it? Check your spam folder, or request a new code."
            }
          >
            {(props) => (
              <Input
                {...props}
                mono
                icon="lock"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={CODE_LENGTH}
                placeholder="000000"
                value={code}
                onChange={(event) => {
                  setCode(event.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))
                  setServerError(null)
                }}
                onBlur={blur('code')}
              />
            )}
          </Field>
          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="ghost" icon="refresh" loading={requestCode.isPending} disabledReason={cooldown > 0 ? `Wait ${cooldown} seconds before requesting another code.` : undefined} onClick={resendCode}>
              Resend code
            </Button>
            <div className="flex gap-2">
              <Button icon="arrow-left" onClick={() => goTo(0)}>
                Back
              </Button>
              <Button type="submit" variant="primary">
                Continue
              </Button>
            </div>
          </div>
        </form>
      ) : null}

      {step === 2 ? (
        <form noValidate className="flex flex-col gap-4" onSubmit={submitPassword}>
          <Field label="New password" required help={`At least ${MIN_PASSWORD_LENGTH} characters.`} error={shown('password', passwordErrors.password)}>
            {(props) => (
              <Input
                {...props}
                type={showPassword ? 'text' : 'password'}
                icon="lock"
                autoComplete="new-password"
                autoFocus
                value={passwords.password}
                onChange={(event) => {
                  setPasswords((current) => ({ ...current, password: event.target.value }))
                  setServerError(null)
                }}
                onBlur={blur('password')}
                suffix={passwordToggle}
              />
            )}
          </Field>
          <Field label="Confirm new password" required error={shown('confirm', passwordErrors.confirm)}>
            {(props) => (
              <Input
                {...props}
                type={showPassword ? 'text' : 'password'}
                icon="lock"
                autoComplete="new-password"
                value={passwords.confirm}
                onChange={(event) => {
                  setPasswords((current) => ({ ...current, confirm: event.target.value }))
                  setServerError(null)
                }}
                onBlur={blur('confirm')}
              />
            )}
          </Field>
          <div className="flex justify-end gap-2">
            <Button icon="arrow-left" disabled={confirmReset.isPending} onClick={() => goTo(1)}>
              Back
            </Button>
            <Button type="submit" variant="primary" loading={confirmReset.isPending}>
              Reset password
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  )
}
