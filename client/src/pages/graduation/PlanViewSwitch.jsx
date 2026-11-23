import ToggleChip from '../../components/ui/ToggleChip.jsx'

// Staircase or list, for a graduation plan (GraduationStaircase.jsx). The list
// is the page's original view, with a term picker per course for keyboard and
// screen-reader users. Pages leave the switch out in Simple view (list only).
export default function PlanViewSwitch({ view, onChange }) {
  return (
    <div role="group" aria-label="Plan view" className="flex gap-1.5">
      <ToggleChip pressed={view === 'stairs'} icon="cap" onChange={() => onChange('stairs')}>
        Staircase
      </ToggleChip>
      <ToggleChip pressed={view === 'list'} icon="menu" onChange={() => onChange('list')}>
        List
      </ToggleChip>
    </div>
  )
}
