import { useEffect, useRef, useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import { detectDestination } from './destinationRecognition.js'
import { recordCommand, transcribe } from './speechRecognition.js'

export default function VoiceDestination({ onDestination, matchDestination = detectDestination, placeholder = 'Take me to the library' }) {
  const operation = useRef(null)
  const selectDestination = useRef(onDestination)
  useEffect(() => { selectDestination.current = onDestination }, [onDestination])
  const [phase, setPhase] = useState('idle')
  const [command, setCommand] = useState('')
  const [message, setMessage] = useState('')
  const [choices, setChoices] = useState([])

  useEffect(() => () => {
    const active = operation.current
    operation.current = null
    active?.abort()
  }, [])
  function choose(place) {
    setChoices([])
    setMessage(selectDestination.current(place))
  }

  async function run(useMicrophone) {
    if (operation.current) return
    const active = new AbortController()
    operation.current = active
    setChoices([])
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
        setCommand(request)
      }
      setPhase('matching')
      const matches = await matchDestination(request)
      if (operation.current !== active) return
      if (matches.length === 1) {
        choose(matches[0])
      } else {
        setChoices(matches)
        setMessage(matches.length ? 'Which destination did you mean?' : 'I could not identify a destination. Try a room code or use the destination picker.')
      }
    } catch (error) {
      if (operation.current !== active) return
      const denied = ['NotAllowedError', 'NotFoundError', 'NotReadableError'].includes(error.name)
      setMessage(denied ? 'Microphone unavailable. Check permissions or type your request.' :
        'Voice navigation could not complete the request. Check your connection for the first model download or use the destination picker.')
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
        {(props) => <Input {...props} placeholder={placeholder} value={command} disabled={busy}
          onChange={(event) => {
            setCommand(event.target.value)
            setChoices([])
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
      <p className="text-small text-ink-muted">Choose a starting point to get directions. Voice models download on first use and run on this device.</p>
      <p role="status" className="text-small text-ink">
        {{ permission: 'Waiting for microphone access…', recording: 'Listening…', transcribing: 'Transcribing…', matching: 'Finding the destination…' }[phase] ?? message}
      </p>
      {choices.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Possible destinations" role="group">
          {choices.map((place) => (
            <Button key={place.id} type="button" size="sm" onClick={() => choose(place)}>{place.name}</Button>
          ))}
        </div>
      )}
    </form>
  )
}
