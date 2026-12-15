import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { AlertCircle, CheckCircle, Eye, EyeOff } from 'lucide-react'
import api from '../api/axios'
import PasswordStrengthBar from './ui/PasswordStrengthBar'

const POLICY = [
  'At least 12 characters',
  'One uppercase (A-Z) and lowercase (a-z)',
  'At least one digit (0-9)',
  'At least one special character (!@#$%…)',
  'Different from the current password'
]

// Declared OUTSIDE the parent component to avoid re-creation on every render
// (which caused cursor-loss on every keystroke)
function PwdField({ id, label, value, onChange, autoComplete, placeholder }) {
  const [show, setShow] = useState(false)
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1.5">{label} *</label>
      <div className="relative">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={e => onChange(e.target.value)}
          required
          autoComplete={autoComplete}
          placeholder={placeholder}
          className="w-full px-4 py-3 rounded-xl border-2 border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-emerald-500 transition-colors pr-11"
        />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
          {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </div>
  )
}

// Used by the Change Password page and by the first login
export default function ChangePasswordForm({ currentLabel = 'Current Password', submitLabel = 'Change Password Securely', onChanged }) {
  const [current, setCurrent] = useState('')
  const [newPwd,  setNew]     = useState('')
  const [confirm, setConfirm] = useState('')

  const mutation = useMutation({
    mutationFn: () => api.post('/auth/change-password', { current_password: current, new_password: newPwd, confirm_password: confirm }),
    onSuccess: () => {
      setCurrent('')
      setNew('')
      setConfirm('')
      onChanged?.()
    }
  })

  const handleSubmit = (e) => {
    e.preventDefault()
    mutation.mutate()
  }

  return (
    <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 sm:p-6 space-y-5">
      {mutation.isError && (
        <div role="alert" className="flex items-center gap-3 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-semibold">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {mutation.error.response?.data?.error || 'Failed to change password.'}
        </div>
      )}

      {mutation.isSuccess && (
        <div role="status" className="flex items-center gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">
          <CheckCircle className="w-5 h-5 flex-shrink-0" />
          <p><strong>Password changed successfully!</strong> Your other sessions have been closed.</p>
        </div>
      )}

      <PwdField id="current-password" label={currentLabel} value={current} onChange={setCurrent} autoComplete="current-password" />

      <div className="pt-2 border-t border-slate-100" />

      <div>
        <PwdField id="new-password" label="New Password" value={newPwd} onChange={setNew} autoComplete="new-password" placeholder="Min 12 chars, upper, lower, digit, special" />
        <PasswordStrengthBar password={newPwd} />
      </div>

      <PwdField id="confirm-new-password" label="Confirm New Password" value={confirm} onChange={setConfirm} autoComplete="new-password" placeholder="Re-type new password" />
      {confirm && newPwd !== confirm && (
        <p className="text-xs text-rose-600 font-semibold">⚠ Passwords do not match</p>
      )}

      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
        <p className="font-bold text-slate-700 mb-2">Password Policy</p>
        {POLICY.map(rule => (
          <div key={rule} className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 flex-shrink-0" />
            {rule}
          </div>
        ))}
      </div>

      <button
        type="submit"
        disabled={mutation.isPending || (confirm && newPwd !== confirm)}
        className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold text-sm shadow-lg shadow-emerald-200 disabled:opacity-60 transition-all flex items-center justify-center gap-2"
      >
        {mutation.isPending ? (
          <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Updating…</>
        ) : submitLabel}
      </button>
    </form>
  )
}
