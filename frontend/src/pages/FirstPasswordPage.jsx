import { KeyRound, LogOut } from 'lucide-react'
import ChangePasswordForm from '../components/ChangePasswordForm'
import { useAuth } from '../contexts/AuthContext'

// Shown instead of every page while the user still has the password given to them (first login,
// or password reset by an admin). The server refuses everything else in the meantime.
export default function FirstPasswordPage() {
  const { user, setUser, logout } = useAuth()

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-lg space-y-5 py-4">
        <div className="flex items-start gap-4 p-5 rounded-2xl bg-[#1b3b36] text-white">
          <div className="w-11 h-11 rounded-xl bg-emerald-500 flex items-center justify-center flex-shrink-0">
            <KeyRound className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold">Choose your own password</h1>
            <p className="text-sm text-emerald-100/90 mt-1 leading-relaxed">
              Welcome, <strong>{user.username}</strong>. Someone else gave you your current password, so they know it. Replace it to open the vault.
            </p>
          </div>
        </div>

        <ChangePasswordForm
          currentLabel="Password you were given"
          submitLabel="Save and open the vault"
          onChanged={() => setUser({ ...user, mustChangePassword: false })}
        />

        <button type="button" onClick={logout} className="mx-auto flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-500 hover:text-slate-800">
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </div>
    </div>
  )
}
