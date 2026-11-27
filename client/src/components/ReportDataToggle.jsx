import Button from './ui/Button.jsx'

export default function ReportDataToggle({ demo, onChange }) {
  return (
    <Button variant="secondary" onClick={() => onChange(demo ? {} : { data: 'demo' })}>
      {demo ? 'Show live data' : 'Show demo data'}
    </Button>
  )
}
