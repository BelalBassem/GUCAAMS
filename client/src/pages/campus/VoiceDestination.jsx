import { useEffect, useRef, useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import { detectDestination } from './destinationRecognition.js'
import { recordCommand, transcribe } from './speechRecognition.js'
import { speakDirections, stopSpeaking } from './voiceNavigation.js'

export default function VoiceDestination({ onDestination }) {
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
    stopSpeaking()
  }, [])

  function report(text, spoken) {
    setMessage(text)
    if (spoken) speakDirections(text)
  }

  function choose(place, spoken) {
    setChoices([])
    report(selectDestination.current(place, spoken), spoken)
  }

  async function run(useMicrophone) {
    if (operation.current) return
    const active = new AbortController()
    operation.current = active
    setChoices([])
    setMessage('')
    stopSpeaking()
    try {
      let request = command
      if (useMicrophone) {
        setPhase('permission')
        setCommand('')
        const recording = await recordCommand(active.signal, () => setPhase('recording'))
        if (operation.current !== active) return
        if (!recording.size) {
          report('No audio was recorded. Try again or type your request.', false)
          return
        }
        setPhase('transcribing')
        request = await transcribe(recording)
        if (operation.current !== active) return
        setCommand(request)
      }
      setPhase('matching')
      const matches = await detectDestination(request)
      if (operation.current !== active) return
      if (matches.length === 1) {
        choose(matches[0], useMicrophone)
      } else {
        setChoices(matches.map((place) => ({ place, spoken: useMicrophone })))
        report(matches.length ? 'Which destination did you mean?' : 'I could not identify a destination. Try a room code or use the destination picker.', useMicrophone)
      }
    } catch (error) {
      if (operation.current !== active) return
      const denied = ['NotAllowedError', 'NotFoundError', 'NotReadableError'].includes(error.name)
      report(denied ? 'Microphone unavailable. Check permissions or type your request.' :
        'Voice navigation could not complete the request. Check your connection for the first model download or use the destination picker.', false)
    } finally {
      if (operation.current === active) {
        operation.current = null
        setPhase('idle')
      }
    }
  }

  const busy = phase !== 'idle'
  return (
    <form className="flex flex-col gap-2 border-t border-line pt-4" onSubmit={(event) => {
      event.preventDefault()
      if (command.trim()) void run(false)
    }}>
      <Field label="Destination request">
        {(props) => <Input {...props} placeholder="Take me to the library" value={command} disabled={busy}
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
          {choices.map(({ place, spoken }) => (
            <Button key={place.id} type="button" size="sm" onClick={() => choose(place, spoken)}>{place.name}</Button>
          ))}
        </div>
      )}
    </form>
  )
}
