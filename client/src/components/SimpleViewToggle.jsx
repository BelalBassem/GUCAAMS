import { setSimpleView, useSimpleView } from '../context/simpleView.js'
import { useToast } from '../hooks/useToast.js'
import ToggleChip from './ui/ToggleChip.jsx'

const HINT = 'Turns off animations and the campus extras (the gate at sign-in, the 404 signpost)'

// The Simple view switch (context/simpleView.js), in the top bar and on the
// sign-in pages. Pressed means simple: no animations, no campus extras.
export default function SimpleViewToggle({ className }) {
  const simple = useSimpleView()
  const toast = useToast()

  const toggle = (next) => {
    setSimpleView(next)
    toast.info(next ? 'Simple view is on. Animations and campus extras are off.' : 'Simple view is off. Animations and campus extras are back.')
  }

  return (
    <ToggleChip pressed={simple} icon={simple ? 'check' : undefined} onChange={toggle} title={HINT} className={className}>
      Simple view
    </ToggleChip>
  )
}
