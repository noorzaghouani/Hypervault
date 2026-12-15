import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { sendForm } from '../api/axios'
import DocumentForm from '../components/DocumentForm'
import Toast from '../components/ui/Toast'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../hooks/useToast'
import { FileText } from 'lucide-react'

export default function DocumentCreatePage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const qc = useQueryClient()
  const { toasts, toast, dismiss } = useToast()

  const save = async (form, onProgress) => {
    await sendForm('post', '/documents', form, onProgress)
    qc.invalidateQueries({ queryKey: ['documents'] })
    toast({ type: 'success', title: 'Document saved', message: 'Your file was encrypted and signed.' })
    setTimeout(() => navigate('/documents'), 1000)
  }

  return (
    <div className="max-w-3xl space-y-6">
      <Toast toasts={toasts} dismiss={dismiss} />

      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center flex-shrink-0">
          <FileText className="w-5 h-5 text-emerald-700" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900">Add a Document</h2>
          <p className="text-sm text-slate-500">Encrypted with AES-256-GCM · Signed with RSA-2048</p>
        </div>
      </div>

      <DocumentForm ownerId={user.id} submitLabel="Encrypt & Save" onSubmit={save} onCancel={() => navigate('/documents')} />
    </div>
  )
}
