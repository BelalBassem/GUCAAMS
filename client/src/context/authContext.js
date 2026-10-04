import { createContext } from 'react'

// { user, isAuthenticated, login(credentials), logout() }
export const AuthContext = createContext(null)
