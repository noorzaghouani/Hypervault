import { Fingerprint, LogOut } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import WebAuthnSetupPage from './WebAuthnSetupPage'

export default function FirstPasskeyPage() {
  const { user, setUser, logout } = useAuth()

  return (
    <div className="min-h-screen bg-slate-100 flex justify-center p-4">
      <div className="w-full max-w-2xl space-y-5 py-4">
        <div className="flex items-start gap-4 p-5 rounded-2xl bg-[#1b3b36] text-white">
          <div className="w-11 h-11 rounded-xl bg-emerald-500 flex items-center justify-center flex-shrink-0">
            <Fingerprint className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold">Register your phone</h1>
            <p className="text-sm text-emerald-100/90 mt-1 leading-relaxed">
              <strong>{user.username}</strong>, your account gives access to too much for a password alone. Register a passkey to open the vault.
            </p>
          </div>
        </div>

        <WebAuthnSetupPage onReady={() => setUser({ ...user, mustRegisterPasskey: false })} />

        <button type="button" onClick={() => logout()} className="mx-auto flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-500 hover:text-slate-800">
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </div>
    </div>
  )
}
