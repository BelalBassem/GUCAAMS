import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { ROLES } from '../../utils/roles.js'
import { ACCOUNT_STATUS } from '../../utils/statuses.js'

// ---------------------------------------------------------------------------
// TEMPORARY MOCK - replace this whole block with the shared service.
// There is no activation endpoint yet (backend: Karam) and no
// setAccountStatus in a service (frontend: Omar). Once they exist, delete this
// block and import setAccountStatus from the service. Nothing else changes.
//
// Proposed contract (not agreed yet):
//   PATCH /users/:id/status   { isActive: true | false }  (Administrator only)
//   200 -> { id, isActive }
//   Errors carry the server's reason (for example, an administrator can't deactivate themselves).
// setAccountStatus(userId, status) with status ACCOUNT_STATUS.ACTIVE | INACTIVE
// resolves to { id, accountStatus }.
// ---------------------------------------------------------------------------
function setAccountStatus(userId, status) {
  return new Promise((resolve) => setTimeout(() => resolve({ id: userId, accountStatus: status }), 450))
}
// --------------------------- end of temporary mock ---------------------------

const { ACTIVE, INACTIVE } = ACCOUNT_STATUS

/**
 * Activate or deactivate one account, after confirming (req 10). Shown on the
 * student detail Overview tab; renders nothing for anyone but an Administrator.
 *
 * student: { id, fullName, accountStatus (ACCOUNT_STATUS) }
 */
export default function AccountStatusAction({ student }) {
  const { user } = useAuth()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  // The status after a change made here, until the student is loaded again.
  const [changed, setChanged] = useState(null)
  const status = changed ?? student.accountStatus

  const change = useMutation({
    mutationFn: (next) => setAccountStatus(student.id, next),
    onSuccess: ({ accountStatus }) => {
      setChanged(accountStatus)
      setConfirming(false)
      // Student lists and details show the account status too.
      queryClient.invalidateQueries({ queryKey: ['students'] })
      queryClient.invalidateQueries({ queryKey: ['student', student.id] })
      toast.success(accountStatus === ACTIVE ? 'Account activated' : 'Account deactivated', {
        description: accountStatus === ACTIVE ? `${student.fullName} can sign in again.` : `${student.fullName} can no longer sign in. Their history is kept.`,
      })
    },
    // A refusal is explained inside the dialog.
  })

  if (user?.role !== ROLES.ADMINISTRATOR) return null

  const deactivating = status !== INACTIVE
  const unknown = status !== ACTIVE && status !== INACTIVE

  const open = () => {
    change.reset()
    setConfirming(true)
  }

  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-small text-ink-muted">
        Account
        {unknown ? <span>status not available</span> : <StatusBadge status={status} />}
      </span>
      {deactivating ? (
        <Button variant="danger-quiet" icon="power" disabledReason={unknown ? "The account status hasn't loaded yet." : undefined} onClick={open}>
          Deactivate account
        </Button>
      ) : (
        <Button variant="dark" icon="power" onClick={open}>
          Activate account
        </Button>
      )}

      <ConfirmDialog
        open={confirming}
        tone={deactivating ? 'danger' : 'default'}
        icon="power"
        title={deactivating ? `Deactivate ${student.fullName}'s account?` : `Activate ${student.fullName}'s account?`}
        description={
          deactivating
            ? `${student.fullName} will be signed out and won't be able to sign in. Their schedule, requests, advisor history and every other record are kept, and you can activate the account again at any time.`
            : `${student.fullName} will be able to sign in again, with all their records as they were.`
        }
        confirmLabel={deactivating ? 'Deactivate account' : 'Activate account'}
        loading={change.isPending}
        error={change.error ? `Couldn't change the account. ${change.error.message}` : undefined}
        onCancel={() => setConfirming(false)}
        onConfirm={() => change.mutate(deactivating ? INACTIVE : ACTIVE)}
      />
    </div>
  )
}
