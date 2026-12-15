import { KeyRound } from 'lucide-react'
import ChangePasswordForm from '../components/ChangePasswordForm'

export default function ChangePasswordPage() {
  return (
    <div className="max-w-lg space-y-6">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center flex-shrink-0">
          <KeyRound className="w-5 h-5 text-emerald-600" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900">Change Password</h2>
          <p className="text-sm text-slate-500">Hashed with Argon2id (64MB, 3 iterations)</p>
        </div>
      </div>

      <ChangePasswordForm />
    </div>
  )
}
