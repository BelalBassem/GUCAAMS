import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useToast } from '../../hooks/useToast.js'
import { startSeeking, TEAM_NOTE_MAX, teamFinderKeys } from '../../services/teamFinderService.js'

// Post or update a "looking for a team" entry on a course board.

function SeekingForm({ course, initialNote = '', editing = false, onClose }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [note, setNote] = useState(initialNote)
  const [errors, setErrors] = useState({})

  const save = useMutation({
    mutationFn: () => startSeeking(course.id, { note }),
    onSuccess: () => {
      toast.success(editing ? 'Seeker post updated' : 'Posted as looking for a team', {
        description: `Team leaders in ${course.code} can now see your post and invite you.`,
      })
      onClose()
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: teamFinderKeys.all }),
  })

  function validate() {
    const next = {}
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

  return (
    <Modal
      open
      onClose={onClose}
      busy={save.isPending}
      title={editing ? 'Edit your seeker post' : 'Post as looking for a team'}
      description={`${course.code} · ${course.name}`}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="seeking-form" loading={save.isPending}>
            {editing ? 'Save post' : 'Post on board'}
          </Button>
        </>
      )}
    >
      <form id="seeking-form" className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {save.error ? (
          <Alert tone="danger" title="Couldn't save your post.">
            {save.error.message}
          </Alert>
        ) : null}

        <Field
          label="About you"
          optional
          error={errors.note}
          help={`${note.trim().length}/${TEAM_NOTE_MAX} characters. Shown to classmates on the course board (your email stays private until you join a team).`}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              maxLength={TEAM_NOTE_MAX}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              onBlur={() => errors.note && validate()}
              placeholder="For example: Comfortable with React and Node.js, free Sunday and Tuesday afternoons"
            />
          )}
        </Field>
      </form>
    </Modal>
  )
}

export default function SeekingDialog({ open, ...props }) {
  if (!open || !props.course) return null
  return <SeekingForm {...props} />
}
