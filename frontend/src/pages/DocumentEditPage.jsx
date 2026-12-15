import { useParams, useNavigate, Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import api, { sendForm } from '../api/axios'
import DocumentForm from '../components/DocumentForm'
import Toast from '../components/ui/Toast'
import { useToast } from '../hooks/useToast'
import { FileText, XCircle } from 'lucide-react'

export default function DocumentEditPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { toasts, toast, dismiss } = useToast()

  const { data, isLoading, error } = useQuery({
    queryKey: ['document', id],
    queryFn: () => api.get(`/documents/${id}`).then(r => r.data)
  })

  const save = async (form, onProgress) => {
    await sendForm('put', `/documents/${id}`, form, onProgress)
    qc.invalidateQueries({ queryKey: ['document', id] })
    qc.invalidateQueries({ queryKey: ['documents'] })
    toast({ type: 'success', title: 'Saved', message: 'The document was encrypted and signed again.' })
    setTimeout(() => navigate(`/documents/${id}`), 1000)
  }

  if (isLoading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin" />
    </div>
  )

  const doc = data?.document

  if (error || !doc.canEdit) return (
    <div className="max-w-2xl bg-rose-50 border border-rose-200 rounded-2xl p-6 text-rose-700 text-center">
      <XCircle className="w-10 h-10 mx-auto mb-3" />
      <p className="font-bold">{error ? error.response?.data?.error || 'Failed to load document.' : 'You cannot edit this document.'}</p>
      <Link to="/documents" className="text-sm underline mt-2 inline-block">← Back to documents</Link>
    </div>
  )

  return (
    <div className="max-w-3xl space-y-6">
      <Toast toasts={toasts} dismiss={dismiss} />

      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0">
          <FileText className="w-5 h-5 text-amber-600" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900">Edit Document</h2>
          <p className="text-sm text-slate-500">Encrypted again on save · Signed with your own key</p>
        </div>
      </div>

      <DocumentForm
        initial={{
          title: doc.title, classification: doc.classification, version: doc.version,
          sharing: doc.classification === 'SHARED WITH'
            ? { role: doc.shared_with, everyone: !doc.named, people: doc.recipients.map(person => person.id) }
            : undefined
        }}
        ownerId={doc.user_id}
        currentFile={{ name: doc.fileName, type: doc.fileType, size: doc.fileSize }}
        submitLabel="Encrypt & Save"
        onSubmit={save}
        onCancel={() => navigate(`/documents/${id}`)}
      />
    </div>
  )
}
