import { useState } from 'react'
import { AlertCircle, Eye, EyeOff, Lock, X } from 'lucide-react'

// Asks for the current password before a sensitive action.
// Render it only while it is needed, so the typed password disappears with the dialog.
export default function PasswordModal({ title, message, confirmLabel = 'Confirm', confirmClass = 'bg-emerald-600 hover:bg-emerald-700 text-white', error, busy = false, onConfirm, onCancel }) {
  const [password, setPassword] = useState('')
  const [show, setShow]         = useState(false)

  // Closing while the request is running would hide its result, not cancel it
  const cancel = () => { if (!busy) onCancel() }

  const handleSubmit = (e) => {
    e.preventDefault()
    onConfirm(password)
  }

  // !m-0: the parent page spaces its children (space-y-*), which would push the overlay down
  return (
    <div className="fixed inset-0 !m-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title} onKeyDown={e => { if (e.key === 'Escape') cancel() }}>
      {/* Overlay */}
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={cancel} />
      {/* Dialog */}
      <form onSubmit={handleSubmit} className="relative bg-white rounded-3xl shadow-2xl shadow-slate-300/50 w-full max-w-md p-6 border border-slate-100">
        <button type="button" onClick={cancel} aria-label="Close" className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors">
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-4 mb-5 pr-8">
          <div className="w-12 h-12 rounded-2xl bg-emerald-100 flex items-center justify-center flex-shrink-0">
            <Lock className="w-6 h-6 text-emerald-700" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">{title}</h3>
            <p className="text-sm text-slate-500 mt-0.5">{message}</p>
          </div>
        </div>

        <label htmlFor="confirm-password" className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1.5">Current password</label>
        <div className="relative">
          <input
            id="confirm-password"
            type={show ? 'text' : 'password'}
            value={password}
            onChange={e => setPassword(e.target.value)}
            required
            autoFocus
            autoComplete="current-password"
            className="w-full px-4 py-3 rounded-xl border-2 border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-emerald-500 transition-colors pr-11"
          />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
            {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 mt-3 text-sm font-semibold text-rose-700">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            {error}
          </p>
        )}

        <div className="flex gap-3 mt-6">
          <button type="button" onClick={cancel} disabled={busy} className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60 transition-colors">
            Cancel
          </button>
          <button type="submit" disabled={busy} className={`flex-1 py-2.5 rounded-xl text-sm font-bold disabled:opacity-60 transition-colors ${confirmClass}`}>
            {busy ? 'Checking…' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  )
}
