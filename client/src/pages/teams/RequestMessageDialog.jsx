import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useToast } from '../../hooks/useToast.js'
import {
  formatStudentMeta,
  inviteStudentToTeam,
  requestToJoinTeam,
  TEAM_NOTE_MAX,
  teamFinderKeys,
} from '../../services/teamFinderService.js'

// Send a JOIN request to an open team, or send an INVITE to a seeking student.
// mode: 'join' (requires team) | 'invite' (requires teamId and student)

function RequestMessageForm({ mode, team, teamId, student, courseCode, onClose }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [message, setMessage] = useState('')
  const [errors, setErrors] = useState({})
  const isInvite = mode === 'invite'

  const send = useMutation({
    mutationFn: () => (isInvite
      ? inviteStudentToTeam(teamId, { studentId: student.id, message })
      : requestToJoinTeam(team.id, { message })),
    onSuccess: () => {
      if (isInvite) {
        toast.success('Invite sent', { description: `${student.fullName} will be notified about your ${courseCode} team.` })
      } else {
        toast.success('Join request sent', { description: `The team leader will review your request for ${courseCode}.` })
      }
      onClose()
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: teamFinderKeys.all }),
  })

  function validate() {
    const next = {}
    if (message.trim().length > TEAM_NOTE_MAX) {
      next.message = `Keep the message to ${TEAM_NOTE_MAX} characters`
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  function submit(event) {
    event.preventDefault()
    if (validate()) send.mutate()
  }

  const title = isInvite ? `Invite ${student.fullName}` : 'Request to join team'
  const description = isInvite
    ? [formatStudentMeta(student), courseCode].filter(Boolean).join(' · ')
    : [team.leader?.fullName ? `Led by ${team.leader.fullName}` : null, `${team.memberCount}/${team.capacity} members`, courseCode].filter(Boolean).join(' · ')

  return (
    <Modal
      open
      onClose={onClose}
      busy={send.isPending}
      title={title}
      description={description}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button variant="primary" icon="send" type="submit" form="team-request-message-form" loading={send.isPending}>
            {isInvite ? 'Send invite' : 'Send request'}
          </Button>
        </>
      )}
    >
      <form id="team-request-message-form" className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {send.error ? (
          <Alert tone="danger" title={isInvite ? "Couldn't send invite." : "Couldn't send join request."}>
            {send.error.message}
          </Alert>
        ) : null}

        <Field
          label="Message"
          optional
          error={errors.message}
          help={`${message.trim().length}/${TEAM_NOTE_MAX} characters.`}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              maxLength={TEAM_NOTE_MAX}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              onBlur={() => errors.message && validate()}
              placeholder={isInvite
                ? 'Introduce your team and project idea'
                : 'Share a short note about your skills or availability'}
            />
          )}
        </Field>
      </form>
    </Modal>
  )
}

export default function RequestMessageDialog({ open, ...props }) {
  if (!open) return null
  if (props.mode === 'invite' && (!props.teamId || !props.student)) return null
  if (props.mode === 'join' && !props.team) return null
  return <RequestMessageForm {...props} />
}
