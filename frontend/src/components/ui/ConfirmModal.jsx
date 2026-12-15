import { AlertTriangle } from 'lucide-react'
import Modal from './Modal'

export default function ConfirmModal({ open, title, message, confirmLabel = 'Confirm', confirmClass = 'bg-rose-600 hover:bg-rose-700 text-white', onConfirm, onCancel }) {
  if (!open) return null
  return (
    <Modal title={title} onClose={onCancel}>
      <div className="flex items-center gap-4 mb-4 pr-8">
        <div className="w-12 h-12 rounded-2xl bg-rose-100 flex items-center justify-center flex-shrink-0">
          <AlertTriangle className="w-6 h-6 text-rose-600" />
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          <p className="text-sm text-slate-500 mt-0.5 break-words">{message}</p>
        </div>
      </div>

      <div className="flex gap-3 mt-6">
        <button onClick={onCancel} className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors">
          Cancel
        </button>
        <button onClick={onConfirm} className={`flex-1 py-2.5 rounded-xl text-sm font-bold transition-colors ${confirmClass}`}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
