import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { readSession, setUnauthorizedHandler, setWorkflowMutationHandler, writeSession } from '../services/apiClient.js'
import { invalidateWorkflow } from '../utils/workflow.js'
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
    // The token must be stored before the profile request can carry it.
    writeSession(next)
    try {
      // Login answers with the basic account only; the profile adds the student fields.
      next.user = (await authService.getCurrentUser()).user
      writeSession(next)
    } catch {
      // The basic account is enough to enter the app.
    }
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
    setWorkflowMutationHandler(() => invalidateWorkflow(queryClient))
    return () => { setUnauthorizedHandler(null); setWorkflowMutationHandler(null) }
  }, [clear, queryClient])

  // A stored session is checked against the server once per visit: a changed
  // role or profile is picked up, and an expired token signs the user out (401).
  useEffect(() => {
    const stored = readSession()
    if (!stored?.token) return undefined
    let current = true
    authService
      .getCurrentUser()
      .then(({ user }) => {
        if (!current || readSession()?.token !== stored.token) return
        const next = { token: stored.token, user }
        writeSession(next)
        setSession(next)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [])

  const value = useMemo(
    () => ({ user: session?.user ?? null, isAuthenticated: Boolean(session?.user), login, logout }),
    [session, login, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
