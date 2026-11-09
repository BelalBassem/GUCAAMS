// CSV export for list pages. Use components/ExportCsvButton.jsx on a page;
// these two helpers are what it calls.
//
// columns: [{ header: 'Student ID', value: (row) => row.studentId }]
// Export every row that matches the current search and filters, not only the
// page on screen.

// One cell, quoted. Text that a spreadsheet would run as a formula (=, +, -, @,
// or a leading tab or line break) gets a leading apostrophe so it stays text.
function cell(value) {
  const text = String(value ?? '')
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

// The CSV text: a header line, then one line per row, with Windows line endings.
export function toCsv(columns, rows) {
  const lines = [columns.map((column) => column.header), ...rows.map((row) => columns.map((column) => column.value(row)))]
  return lines.map((line) => line.map(cell).join(',')).join('\r\n')
}

// Saves the text as a file. The byte-order mark makes Excel read it as UTF-8,
// so Arabic names survive.
export function downloadCsv(filename, csv) {
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8;' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
