import { useEffect, useRef, useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import { exactCampusPlaces } from './campusRequest.js'
import { recordCommand, transcribe } from './speechRecognition.js'

function requestMessage(plan) {
  return plan.message ?? plan.to?.message ?? plan.from?.message ??
    (plan.from && !plan.from.choices.length ? 'I couldn’t find that starting point on the campus map.' :
      plan.to && !plan.to.choices.length ? 'I couldn’t find that destination on the campus map.' : '')
}

function choicePrompt(choices) {
  if (choices.from) return 'Which starting point did you mean?'
  if (choices.to) return choices.to.needsFloor ? 'Which floor did you mean?' : 'Which destination did you mean?'
  return ''
}

function choiceFromReply(text, pending) {
  const endpoint = pending.from ? 'from' : 'to'
  const options = pending[endpoint]?.choices
  if (!options?.length) return null
  const reply = text.toLowerCase().trim().replace(/[.!?]+$/, '')
    .replace(/^(?:i['’]ll (?:go with|choose|take)|i choose|go with|choose|take)\s+/, '')
    .replace(/^the\s+|\s+please$/g, '')
  const matches = exactCampusPlaces(reply, options)
  const option = /^(?:number |option )?(one|two|three|four|first|second|third|fourth|[1-4])(?: one)?$/.exec(reply)?.[1]
  const positions = { one: 1, two: 2, three: 3, four: 4, first: 1, second: 2, third: 3, fourth: 4 }
  const yes = options.length === 1 && /^(?:yes|yeah|yep|sure|that's right)$/.test(reply)
  const place = matches.length === 1 ? matches[0] : yes ? options[0] : options[(positions[option] ?? Number(option)) - 1]
  return place ? { endpoint, place } : null
}

export default function VoiceDestination({ onRoute, planRequest }) {
  const operation = useRef(null)
  const selectRoute = useRef(onRoute)
  useEffect(() => { selectRoute.current = onRoute }, [onRoute])
  const [phase, setPhase] = useState('idle')
  const [command, setCommand] = useState('')
  const [message, setMessage] = useState('')
  const [choices, setChoices] = useState({})

  useEffect(() => () => {
    const active = operation.current
    operation.current = null
    active?.abort()
  }, [])
  function choose(endpoint, place, pending = choices) {
    const remaining = { ...pending, [endpoint]: null }
    setChoices(remaining)
    const confirmation = selectRoute.current({ [endpoint]: place })
    setMessage(choicePrompt(remaining) || confirmation)
  }

  async function run(useMicrophone) {
    if (operation.current) return
    const active = new AbortController()
    operation.current = active
    const previousChoices = choices
    setChoices({})
    setMessage('')
    try {
      let request = command
      if (useMicrophone) {
        setPhase('permission')
        setCommand('')
        const recording = await recordCommand(active.signal, () => setPhase('recording'))
        if (operation.current !== active) return
        if (!recording.size) {
          setMessage('No audio was recorded. Try again or type your request.')
          return
        }
        setPhase('transcribing')
        request = await transcribe(recording)
        if (operation.current !== active) return
        if (!request) {
          setMessage('I didn’t hear a destination. Try again or type your request.')
          return
        }
        setCommand(request)
      }
      setPhase('matching')
      const choice = choiceFromReply(request, previousChoices)
      if (choice) {
        choose(choice.endpoint, choice.place, previousChoices)
        return
      }
      if ((previousChoices.from || previousChoices.to) && /^(?:no|nope|neither|none of those)[.!?]?$/i.test(request.trim())) {
        setMessage('Tell me what you’re looking for, or choose a location on the map.')
        return
      }
      const plan = await planRequest(request.trim(), active.signal)
      if (operation.current !== active) return
      const pending = {}
      const updates = {}
      for (const endpoint of ['from', 'to']) {
        const match = plan[endpoint]
        if (!match) continue
        const confirmed = match.choices.length === 1 && !match.needsFloor && !match.needsConfirmation
        updates[endpoint] = confirmed ? match.choices[0] : null
        if (!confirmed && match.choices.length) pending[endpoint] = match
      }
      const confirmation = selectRoute.current(updates)
      setChoices(pending)
      setMessage(requestMessage(plan) || choicePrompt(pending) || confirmation)
    } catch (error) {
      if (operation.current !== active) return
      const denied = ['NotAllowedError', 'NotFoundError', 'NotReadableError'].includes(error.name)
      setMessage(denied ? 'Microphone unavailable. Check permissions or type your request.' :
        'Campus Directions couldn’t complete the request. Try again or use the location pickers.')
    } finally {
      if (operation.current === active) {
        operation.current = null
        setPhase('idle')
      }
    }
  }

  const busy = phase !== 'idle'
  return (
    <form className="flex flex-col gap-2 pt-3" onSubmit={(event) => {
      event.preventDefault()
      if (command.trim()) void run(false)
    }}>
      <Field label="Destination request">
        {(props) => <Input {...props} placeholder="Take me to my next class" value={command} disabled={busy} maxLength={500}
          onChange={(event) => {
            setCommand(event.target.value)
            setMessage('')
          }} />}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy || !command.trim()}>Find destination</Button>
        <Button type="button" size="sm" disabled={busy && phase !== 'recording'}
          onClick={() => phase === 'recording' ? operation.current?.abort() : void run(true)}>
          {phase === 'recording' ? 'Stop recording' : 'Use microphone'}
        </Button>
      </div>
      <p className="text-small text-ink-muted">Say a place or what you need to do. You can include your starting point. Audio is transcribed on this device.</p>
      <p role="status" className="text-small text-ink">
        {{ permission: 'Waiting for microphone access…', recording: 'Listening…', transcribing: 'Transcribing…', matching: 'Checking your route request…' }[phase] ?? message}
      </p>
      {Object.entries(choices).filter(([, match]) => match).map(([endpoint, match]) => (
        <div key={endpoint} className="flex flex-wrap gap-2" aria-label={endpoint === 'from' ? 'Possible starting points' : 'Possible destinations'} role="group">
          {match.choices.map((place) => (
            <Button key={place.id} type="button" size="sm" onClick={() => choose(endpoint, place)}>{place.name}</Button>
          ))}
        </div>
      ))}
    </form>
  )
}
