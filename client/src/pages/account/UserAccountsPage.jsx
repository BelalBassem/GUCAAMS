import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { getUsers, setAccountStatus } from '../../services/studentService.js'
import { plural } from '../../utils/formatters.js'
import { ROLES, ROLE_LABELS, isStudent } from '../../utils/roles.js'
import { ACCOUNT_STATUS, statusOptions } from '../../utils/statuses.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

const { ACTIVE, INACTIVE } = ACCOUNT_STATUS

const QUERY_KEY = ['users']
const BREADCRUMBS = [{ label: 'Students' }, { label: 'User Accounts' }]
const ROLE_OPTIONS = Object.values(ROLES).map((role) => ({ value: role, label: ROLE_LABELS[role] }))

const SORTERS = {
  name: (a, b) => a.fullName.localeCompare(b.fullName),
  role: (a, b) => ROLE_LABELS[a.role].localeCompare(ROLE_LABELS[b.role]) || a.fullName.localeCompare(b.fullName),
}

// User Accounts (req 10): every account in the system, staff and students,
// with activate and deactivate after confirming. Administrator only.
export default function UserAccountsPage() {
  const [pageSize, tableRef] = useTablePageSize()
  const { user: me } = useAuth()
  const toast = useToast()
  const queryClient = useQueryClient()
  // Search, filters and page live in the URL, so a refresh keeps them.
  const [params, setParams] = useSearchParams()
  const [sort, setSort] = useState({ key: 'name', direction: 'asc' })
  // The account being activated or deactivated: { account, next } or null.
  const [pending, setPending] = useState(null)

  const { data, isPending, error, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: getUsers })

  const change = useMutation({
    mutationFn: ({ account, next }) => setAccountStatus(account.id, next),
    onSuccess: ({ accountStatus }, { account }) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      // Student lists and details show the account status too.
      queryClient.invalidateQueries({ queryKey: ['students'] })
      queryClient.invalidateQueries({ queryKey: ['student', account.id] })
      // A deactivated advisor leaves the advising system.
      queryClient.invalidateQueries({ queryKey: ['advisors'] })
      setPending(null)
      toast.success(accountStatus === ACTIVE ? 'Account activated' : 'Account deactivated', {
        description: accountStatus === ACTIVE ? `${account.fullName} can sign in again.` : `${account.fullName} can no longer sign in. Their history is kept.`,
      })
    },
    // A refusal is explained inside the dialog.
  })

  const setParam = (key, value) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set(key, value)
        else next.delete(key)
        if (key !== 'page') next.delete('page')
        return next
      },
      { replace: true },
    )

  const search = params.get('q') ?? ''
  const values = { role: params.get('role') ?? '', status: params.get('status') ?? '' }
  const all = data ?? []
  const needle = search.trim().toLowerCase()
  const matching = all
    .filter((u) => !needle || `${u.fullName} ${u.email} ${u.studentId ?? ''}`.toLowerCase().includes(needle))
    .filter((u) => !values.role || u.role === values.role)
    .filter((u) => !values.status || u.accountStatus === values.status)
    .sort((a, b) => SORTERS[sort.key](a, b) * (sort.direction === 'asc' ? 1 : -1))
  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize))
  const page = Math.min(pageCount, Math.max(1, Number(params.get('page')) || 1))
  const rows = matching.slice((page - 1) * pageSize, page * pageSize)
  const filtered = Boolean(needle || values.role || values.status)
  const inactive = all.filter((u) => u.accountStatus === INACTIVE).length

  const clearFilters = () => setParams({}, { replace: true })

  const ask = (account) => {
    change.reset()
    setPending({ account, next: account.accountStatus === INACTIVE ? ACTIVE : INACTIVE })
  }

  const columns = [
    {
      key: 'name',
      header: 'Name',
      sortable: true,
      render: (u) => (
        <span className="flex items-center gap-3 py-2">
          <Avatar name={u.fullName} />
          <span className="flex min-w-0 flex-col">
            <span className="font-medium text-ink-strong">
              {u.fullName}
              {u.id === me.id ? <span className="ml-1.5 text-caption font-normal text-ink-muted">(you)</span> : null}
            </span>
            <span className="truncate text-caption text-ink-muted">{u.email}</span>
          </span>
        </span>
      ),
    },
    { key: 'role', header: 'Role', sortable: true, width: '170px', render: (u) => ROLE_LABELS[u.role] },
    {
      key: 'studentId',
      header: 'Student ID',
      mono: true,
      width: '130px',
      copy: 'student ID',
      copyValue: (u) => (isStudent(u.role) ? u.studentId : null),
      render: (u) => (isStudent(u.role) ? u.studentId : <span className="font-sans text-ink-muted">Not applicable</span>),
    },
    { key: 'status', header: 'Account status', width: '150px', render: (u) => <StatusBadge status={u.accountStatus} /> },
    {
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      width: '150px',
      render: (u) =>
        u.accountStatus === INACTIVE ? (
          <Button size="sm" variant="dark" icon="power" onClick={() => ask(u)}>
            Activate
          </Button>
        ) : (
          <Button
            size="sm"
            variant="danger-quiet"
            icon="power"
            disabledReason={u.id === me.id ? "You can't deactivate your own account." : undefined}
            onClick={() => ask(u)}
          >
            Deactivate
          </Button>
        ),
    },
  ]

  const target = pending?.account
  const deactivating = pending?.next === INACTIVE

  return (
    <>
      <PageHeader breadcrumbs={BREADCRUMBS} title="User Accounts" meta={data ? [plural(all.length, 'account'), `${inactive} inactive`] : []} />

      <FilterBar
        search={{ value: search, onChange: (text) => setParam('q', text), placeholder: 'Search by name, GUC email or student ID' }}
        filters={[
          { key: 'role', label: 'Role', options: ROLE_OPTIONS },
          { key: 'status', label: 'Account status', options: statusOptions(ACCOUNT_STATUS) },
        ]}
        values={values}
        onChange={setParam}
        onClear={clearFilters}
      />

      <DataTable
        caption="User accounts with their role and account status"
        columns={columns}
        rows={rows}
        loading={isPending}
        error={error}
        errorTitle="Couldn't load the user accounts"
        onRetry={refetch}
        skeletonRows={8}
        sort={sort}
        onSortChange={setSort}
        page={page}
        ref={tableRef}
        pageSize={pageSize}
        total={matching.length}
        onPageChange={(next) => setParam('page', next > 1 ? String(next) : '')}
        empty={
          filtered
            ? {
                title: 'No accounts match these filters',
                description: 'Try removing a filter or changing the search.',
                action: (
                  <Button size="sm" icon="x" onClick={clearFilters}>
                    Clear all filters
                  </Button>
                ),
              }
            : { icon: 'users', title: 'No user accounts yet', description: 'Accounts are created by the university and appear here.' }
        }
      />

      <Alert tone="locked" icon="info" title="Deactivating an account blocks sign-in and keeps all its history.">
        Schedules, requests, advisor history and every other record stay as they are, and the account can be activated again.
      </Alert>

      <ConfirmDialog
        open={Boolean(pending)}
        tone={deactivating ? 'danger' : 'default'}
        icon="power"
        title={target ? `${deactivating ? 'Deactivate' : 'Activate'} ${target.fullName}'s account?` : ''}
        description={
          target
            ? deactivating
              ? `${target.fullName} (${ROLE_LABELS[target.role]}, ${target.email}) will be signed out and won't be able to sign in. ${target.role === ROLES.ADVISOR ? 'They also leave the advising system: their students will have no advisor until a coordinator assigns a new one, and a coordinator must add them again after reactivation. ' : ''}All their records and history are kept, and you can activate the account again at any time.`
              : `${target.fullName} (${ROLE_LABELS[target.role]}, ${target.email}) will be able to sign in again, with all their records as they were.`
            : ''
        }
        confirmLabel={deactivating ? 'Deactivate account' : 'Activate account'}
        loading={change.isPending}
        error={change.error ? `Couldn't change the account. ${change.error.message}` : undefined}
        onCancel={() => setPending(null)}
        onConfirm={() => change.mutate(pending)}
      />
    </>
  )
}
