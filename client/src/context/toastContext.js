import { createContext } from 'react'

// { success(title, options), error(title, options), info(title, options), dismiss(id) }
export const ToastContext = createContext(null)
