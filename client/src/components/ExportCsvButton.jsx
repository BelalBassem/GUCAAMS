import { useToast } from '../hooks/useToast.js'
import { downloadCsv, toCsv } from '../utils/csv.js'
import { plural } from '../utils/formatters.js'
import Button from './ui/Button.jsx'

/**
 * "Export CSV" for a list page, placed in PageHeader `actions`. Downloads the
 * rows it is given and confirms with a toast.
 *
 * filename: 'financial-records' (".csv" is added)
 * columns: [{ header: 'Student ID', value: (row) => row.studentId }]
 *   Values are the words on screen: statusLabel(row.status), formatDateTime(...).
 * rows: every row matching the current search and filters, not one page
 * noun: what a row is, for the toast ("record" -> "Exported 12 records")
 * disabledReason: why exporting is unavailable (still loading, failed to load).
 *   With no rows the button is disabled with "Nothing matches to export".
 * label, size, variant: passed to Button; defaults "Export CSV", md, secondary
 */
export default function ExportCsvButton({ filename, columns, rows = [], noun = 'row', disabledReason, label = 'Export CSV', size, variant }) {
  const toast = useToast()
  const reason = disabledReason ?? (rows.length ? undefined : 'Nothing matches to export')

  const exportRows = () => {
    try {
      downloadCsv(filename, toCsv(columns, rows))
      toast.success(`Exported ${plural(rows.length, noun)}`, { description: `${filename.replace(/\.csv$/, '')}.csv` })
    } catch (error) {
      toast.error("Couldn't export the file", { description: error.message })
    }
  }

  return (
    <Button icon="download" size={size} variant={variant} onClick={exportRows} disabledReason={reason}>
      {label}
    </Button>
  )
}
