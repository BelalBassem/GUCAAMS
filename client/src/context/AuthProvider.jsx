import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { readSession, setUnauthorizedHandler, writeSession } from '../services/apiClient.js'
import * as authService from '../services/authService.js'
import { AuthContext } from './authContext.js'

// Holds the signed-in user. Read it with the useAuth() hook.
export default function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState(() => readSession())

  const clear = useCallback(() => {
    writeSession(null)
    setSession(null)
    // Cached data belongs to the previous user and must not leak to the next one.
    queryClient.clear()
  }, [queryClient])

  const login = useCallback(async (credentials) => {
    const next = await authService.login(credentials)
    writeSession(next)
    setSession(next)
    return next.user
  }, [])

  const logout = useCallback(async () => {
    try {
      await authService.logout()
    } catch {
      // Signing out locally must work even when the server can't be reached.
    }
    clear()
  }, [clear])

  useEffect(() => {
    setUnauthorizedHandler(clear)
    return () => setUnauthorizedHandler(null)
  }, [clear])

  const value = useMemo(
    () => ({ user: session?.user ?? null, isAuthenticated: Boolean(session?.user), login, logout }),
    [session, login, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
