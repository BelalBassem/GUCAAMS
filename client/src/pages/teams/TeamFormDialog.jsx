import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useToast } from '../../hooks/useToast.js'
import {
  createTeam,
  TEAM_MAX_SIZE,
  TEAM_MIN_SIZE,
  TEAM_NOTE_MAX,
  TEAM_STATUS,
  teamFinderKeys,
  updateTeam,
} from '../../services/teamFinderService.js'

// Create or edit a project team for a course.
// Create mode: pass course ({ id, code, name }) and team = null.
// Edit mode: pass team ({ id, capacity, memberCount, note, status }) and optional course.

function TeamForm({ course, team, onClose, onSaved }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const editing = Boolean(team)
  const minCapacity = editing ? Math.max(TEAM_MIN_SIZE, team.memberCount) : TEAM_MIN_SIZE
  const [capacity, setCapacity] = useState(editing ? String(team.capacity) : '4')
  const [note, setNote] = useState(editing ? team.note ?? '' : '')
  const [errors, setErrors] = useState({})

  const save = useMutation({
    mutationFn: () => {
      const parsed = Number(capacity)
      if (editing) return updateTeam(team.id, { capacity: parsed, note })
      return createTeam(course.id, { capacity: parsed, note })
    },
    onSuccess: (saved) => {
      const label = course?.code ?? team?.course?.code ?? 'your course'
      toast.success(editing ? 'Team updated' : 'Team created', {
        description: editing
          ? saved.status === TEAM_STATUS.FULL
            ? `Your ${label} team is now full (${saved.memberCount}/${saved.capacity}).`
            : `Capacity is now ${saved.capacity} (${saved.openSpots} open ${saved.openSpots === 1 ? 'spot' : 'spots'}).`
          : `Your ${label} team is open for ${saved.openSpots} more ${saved.openSpots === 1 ? 'member' : 'members'}.`,
      })
      onSaved?.(saved)
      onClose()
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: teamFinderKeys.all }),
  })

  function validate() {
    const next = {}
    const parsed = Number(capacity)
    if (!String(capacity).trim() || !Number.isInteger(parsed)) {
      next.capacity = 'Enter a whole number'
    } else if (parsed < minCapacity) {
      next.capacity = editing && team.memberCount > TEAM_MIN_SIZE
        ? `Your team already has ${team.memberCount} members`
        : `Minimum team size is ${TEAM_MIN_SIZE}`
    } else if (parsed > TEAM_MAX_SIZE) {
      next.capacity = `Maximum team size is ${TEAM_MAX_SIZE}`
    }
    if (note.trim().length > TEAM_NOTE_MAX) {
      next.note = `Keep the note to ${TEAM_NOTE_MAX} characters`
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  function submit(event) {
    event.preventDefault()
    if (validate()) save.mutate()
  }

  const courseLabel = course ? `${course.code} · ${course.name}` : team?.course ? `${team.course.code} · ${team.course.name}` : null

  return (
    <Modal
      open
      onClose={onClose}
      busy={save.isPending}
      title={editing ? 'Edit team' : 'Create a team'}
      description={courseLabel ?? 'Set the total team size (including you) and an optional note.'}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="team-form" loading={save.isPending}>
            {editing ? 'Save changes' : 'Create team'}
          </Button>
        </>
      )}
    >
      <form id="team-form" className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {save.error ? (
          <Alert tone="danger" title={editing ? "Couldn't update team." : "Couldn't create team."}>
            {save.error.message}
          </Alert>
        ) : null}

        <Field
          label="Team size"
          required
          error={errors.capacity}
          help={editing
            ? `Between ${minCapacity} and ${TEAM_MAX_SIZE} members (including you). Lowering it to ${team.memberCount} marks the team full and cancels pending requests.`
            : `Total members including you (${TEAM_MIN_SIZE}–${TEAM_MAX_SIZE}).`}
        >
          {(props) => (
            <Input
              {...props}
              type="number"
              mono
              min={minCapacity}
              max={TEAM_MAX_SIZE}
              step={1}
              value={capacity}
              onChange={(event) => setCapacity(event.target.value)}
              onBlur={() => errors.capacity && validate()}
            />
          )}
        </Field>

        <Field
          label="Note"
          optional
          error={errors.note}
          help={`${note.trim().length}/${TEAM_NOTE_MAX} characters. Share your project topic, preferred stack, or schedule availability.`}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              maxLength={TEAM_NOTE_MAX}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              onBlur={() => errors.note && validate()}
              placeholder="For example: Looking for teammates interested in backend or UI design"
            />
          )}
        </Field>
      </form>
    </Modal>
  )
}

export default function TeamFormDialog({ open, ...props }) {
  if (!open) return null
  if (!props.team && !props.course) return null
  return <TeamForm {...props} />
}
