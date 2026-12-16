import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import api, { initCsrf } from '../api/axios'

const AuthContext = createContext(null)

const MINUTE  = 60 * 1000
const IDLE_MS = 30 * MINUTE

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [waiting, setWaiting] = useState(false)

  useEffect(() => {
    let stopped = false
    const start = async () => {
      while (!stopped) {
        try {
          await initCsrf()
          setUser((await api.get('/auth/me')).data.user)
          break
        } catch (err) {
          if (err.response && err.response.status !== 503) break
          setWaiting(true)
          await new Promise(resolve => setTimeout(resolve, 2000))
        }
      }
      setWaiting(false)
      setLoading(false)
    }
    start()
    return () => { stopped = true }
  }, [])

  const enter = useCallback(async (loggedIn) => {
    await initCsrf()
    setUser(loggedIn)
  }, [])

  const login = async (identifier, password) => {
    await initCsrf()
    const res = await api.post('/auth/login', { email: identifier, password })
    if (res.data.requiresWebAuthn) await initCsrf()
    else await enter(res.data.user)
    return res.data
  }

  const logout = useCallback(async (address = '/login') => {
    try { await api.post('/auth/logout') } catch {}
    window.location.href = address
  }, [])

  const userId = user?.id
  useEffect(() => {
    if (!userId) return
    const channel = new BroadcastChannel('hypervault-activity')
    let last = Date.now(), told = last

    const isActive = () => {
      if (Date.now() - last > 1000) channel.postMessage('active')
      last = Date.now()
    }
    channel.onmessage = () => { last = Date.now() }

    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchmove']
    events.forEach(name => window.addEventListener(name, isActive, { passive: true }))

    const timer = setInterval(() => {
      if (Date.now() - last >= IDLE_MS) logout('/login?ended')
      else if (last > told && Date.now() - told >= 5 * MINUTE) {
        told = Date.now()
        api.get('/auth/me').catch(() => {})
      }
    }, 15 * 1000)

    return () => {
      clearInterval(timer)
      channel.close()
      events.forEach(name => window.removeEventListener(name, isActive))
    }
  }, [userId, logout])

  return (
    <AuthContext.Provider value={{ user, loading, waiting, login, enter, logout, setUser }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
