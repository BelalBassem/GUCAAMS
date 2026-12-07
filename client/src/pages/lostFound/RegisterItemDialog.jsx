import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { LOST_FOUND_KEY } from '../../hooks/useLostFoundAccess.js'
import { useToast } from '../../hooks/useToast.js'
import { registerItem } from '../../services/lostFoundService.js'
import { EMPTY_ITEM_FORM, ITEM_LIMITS, buildingLabel, cairoToday, itemPayload, validateItemForm } from '../../utils/lostFound.js'

// Register an item handed in to the worker's own Lost & Found room
// (POST /lost-found/items). The room is the worker's building and cannot be
// changed. The server generates the inventory reference, the date received,
// the five-year retention deadline and the FOUND status, so the form has no
// fields for them.
export default function RegisterItemDialog({ open, onClose, access }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [form, setForm] = useState(EMPTY_ITEM_FORM)
  const [touched, setTouched] = useState({})
  const [submitted, setSubmitted] = useState(false)
  const today = cairoToday()
  const errors = validateItemForm(form, { categories: access.categories, buildings: access.buildings, today })
  const errorFor = (field) => (submitted || touched[field] ? errors[field] : undefined)

  const mutation = useMutation({
    mutationFn: () => registerItem(itemPayload(form, access.staffBuilding)),
    onSuccess: (item) => {
      queryClient.invalidateQueries({ queryKey: [LOST_FOUND_KEY] })
      toast.success(`Registered as ${item.inventoryReference}`, { description: `Label "${item.name}" with ${item.inventoryReference} before storing it.` })
      reset()
      onClose()
    },
    // A 403 means this account no longer runs the room: refresh what it may do.
    onError: (error) => {
      if (error.status === 403) queryClient.invalidateQueries({ queryKey: [LOST_FOUND_KEY, 'me'] })
    },
  })

  function reset() {
    setForm(EMPTY_ITEM_FORM)
    setTouched({})
    setSubmitted(false)
    mutation.reset()
  }

  const close = () => {
    if (mutation.isPending) return
    reset()
    onClose()
  }

  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }))
  const blur = (field) => () => setTouched((current) => ({ ...current, [field]: true }))

  const submit = (event) => {
    event.preventDefault()
    setSubmitted(true)
    if (Object.keys(errors).length || mutation.isPending) return
    mutation.mutate()
  }

  return (
    <Modal
      open={open}
      onClose={close}
      busy={mutation.isPending}
      size="lg"
      title="Register a found item"
      description={`For items handed in to the Lost & Found room of ${buildingLabel(access.staffBuilding)}. Students can find it as soon as it is registered.`}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="register-lost-item" loading={mutation.isPending} icon="plus">
            Register item
          </Button>
        </>
      }
    >
      <form id="register-lost-item" noValidate onSubmit={submit} className="flex flex-col gap-4">
        {mutation.error ? (
          <Alert tone="danger" title="The item was not registered.">
            {mutation.error.message}
          </Alert>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Item name" required error={errorFor('name')}>
            {(props) => (
              <Input {...props} value={form.name} onChange={set('name')} onBlur={blur('name')} maxLength={ITEM_LIMITS.name} placeholder="Black scientific calculator" />
            )}
          </Field>
          <Field label="Category" required error={errorFor('category')}>
            {(props) => (
              <Select {...props} value={form.category} onChange={set('category')} onBlur={blur('category')} placeholder="Choose a category" options={access.categories} />
            )}
          </Field>
        </div>

        <Field label="Description" required error={errorFor('description')} help="Colour, brand and marks that help its owner recognise it. Leave out anything only the owner should know.">
          {(props) => (
            <Textarea {...props} rows={3} value={form.description} onChange={set('description')} onBlur={blur('description')} maxLength={ITEM_LIMITS.description} />
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Lost & Found room" help="Your assigned room. Items are registered where they are stored.">
            {(props) => <Input {...props} value={buildingLabel(access.staffBuilding)} readOnly disabled />}
          </Field>
          <Field label="Found in building" optional error={errorFor('foundBuilding')}>
            {(props) => (
              <Select
                {...props}
                value={form.foundBuilding}
                onChange={set('foundBuilding')}
                onBlur={blur('foundBuilding')}
                placeholder="Not known"
                options={access.buildings.map((building) => ({ value: building, label: buildingLabel(building) }))}
              />
            )}
          </Field>
          <Field label="Where it was found" optional error={errorFor('locationDetails')}>
            {(props) => (
              <Input {...props} value={form.locationDetails} onChange={set('locationDetails')} onBlur={blur('locationDetails')} maxLength={ITEM_LIMITS.locationDetails} placeholder="Near the lecture hall entrance" />
            )}
          </Field>
          <Field label="Date found" optional error={errorFor('dateFound')} help="Only if you know it. The date received is recorded automatically.">
            {(props) => <Input {...props} type="date" max={today} value={form.dateFound} onChange={set('dateFound')} onBlur={blur('dateFound')} />}
          </Field>
        </div>
      </form>
    </Modal>
  )
}
