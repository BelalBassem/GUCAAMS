import { useContext } from 'react'
import { ToastContext } from '../context/toastContext.js'

// const toast = useToast()
// toast.success('Term saved')
// toast.error("Couldn't save the term", { description: error.message })
// toast.success('Advisor removed', { action: { label: 'Undo', onClick: restore } })
export function useToast() {
  const value = useContext(ToastContext)
  if (!value) throw new Error('useToast must be used inside <ToastProvider>')
  return value
}
