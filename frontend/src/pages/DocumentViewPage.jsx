import { useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../api/axios'
import { useAuth } from '../contexts/AuthContext'
import ClassificationBadge from '../components/ui/ClassificationBadge'
import ConfirmModal from '../components/ui/ConfirmModal'
import FileIcon from '../components/ui/FileIcon'
import Toast from '../components/ui/Toast'
import { useToast } from '../hooks/useToast'
import { FILE_TYPES, formatSize, sharedWithLabel } from '../constants/documents'
import { ArrowLeft, Calendar, CheckCircle, Download, Edit3, PenLine, ShieldAlert, Trash2, User, Users, XCircle } from 'lucide-react'

function CryptoBadge({ label, valid, detail }) {
  return (
    <div className={`bg-white p-5 rounded-2xl border-2 shadow-sm flex items-start gap-3 ${valid ? 'border-emerald-200' : 'border-rose-200'}`}>
      <div className={`w-9 h-9 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${valid ? 'border-emerald-400 text-emerald-600' : 'border-rose-400 text-rose-600'}`}>
        {valid ? <CheckCircle className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}
      </div>
      <div className="min-w-0">
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${valid ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${valid ? 'bg-emerald-500' : 'bg-rose-500'}`} />
          {valid ? 'Verified' : 'FAILED'}
        </span>
        <p className="text-xs font-bold text-slate-800 mt-2">{label}</p>
        <p className="text-[11px] text-slate-400 mt-0.5 truncate">{valid ? detail : 'Verification failed!'}</p>
      </div>
    </div>
  )
}

function Alert({ title, children }) {
  return (
    <div role="alert" className="bg-rose-50 border-2 border-rose-300 rounded-2xl p-4 flex items-center gap-3">
      <ShieldAlert className="w-6 h-6 text-rose-600 flex-shrink-0" />
      <div>
        <p className="font-bold text-rose-800">{title}</p>
        <p className="text-rose-700 text-sm">{children}</p>
      </div>
    </div>
  )
}

export default function DocumentViewPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const qc = useQueryClient()
  const { toasts, toast, dismiss } = useToast()
  const [confirmOpen, setConfirmOpen] = useState(false)

  const { data, isLoading, error } = useQuery({
    queryKey: ['document', id],
    queryFn: () => api.get(`/documents/${id}`).then(r => r.data),
    retry: false
  })

  const deleteMut = useMutation({
    mutationFn: () => api.delete(`/documents/${id}`),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['document', id] })
      qc.invalidateQueries({ queryKey: ['documents'] })
      navigate('/documents')
    },
    onError: (err) => toast({ type: 'error', title: 'Error', message: err.response?.data?.error || 'Failed to delete.' })
  })

  if (isLoading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin" />
    </div>
  )

  const doc       = data?.document
  const refusal   = error?.response?.data
  const canDelete = doc ? doc.canDelete : refusal?.canDelete
  const fileUrl   = `/api/documents/${id}/file`

  return (
    <div className="max-w-5xl space-y-6">
      <Toast toasts={toasts} dismiss={dismiss} />
      <ConfirmModal
        open={confirmOpen}
        title="Delete Document"
        message={`Are you sure you want to permanently delete ${doc ? `"${doc.title}"` : 'this blocked document'}? This action cannot be undone.`}
        confirmLabel="Delete permanently"
        confirmClass="bg-rose-600 hover:bg-rose-700 text-white"
        onConfirm={() => { setConfirmOpen(false); deleteMut.mutate() }}
        onCancel={() => setConfirmOpen(false)}
      />

      {/* Actions */}
      <div className="flex items-center justify-between flex-wrap gap-2.5">
        <Link to="/documents" className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs text-slate-700 hover:text-[#1b3b36] hover:border-[#1b3b36] font-bold transition-colors shadow-xs">
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Documents
        </Link>
        <div className="flex items-center flex-wrap gap-2.5">
          {doc?.aesValid && (
            <a href={`${fileUrl}?download=1`} download
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-black shadow-md shadow-emerald-600/30 transition-all">
              <Download className="w-3.5 h-3.5 stroke-[2.5]" />
              Download
            </a>
          )}
          {doc?.canEdit && (
            <Link to={`/documents/${id}/edit`}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-xs font-black shadow-md shadow-amber-500/30 transition-all">
              <Edit3 className="w-3.5 h-3.5 stroke-[2.5]" />
              Edit Document
            </Link>
          )}
          {canDelete && (
            <button onClick={() => setConfirmOpen(true)} disabled={deleteMut.isPending}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-700 hover:to-red-700 text-white text-xs font-black shadow-md shadow-rose-600/30 disabled:opacity-60 transition-all">
              <Trash2 className="w-3.5 h-3.5 stroke-[2.5]" />
              Delete Document
            </button>
          )}
        </div>
      </div>

      {error && (
        <Alert title={refusal?.tampered ? 'Document blocked' : 'Document unavailable'}>
          {refusal?.error || 'Failed to load document.'}
        </Alert>
      )}

      {doc && (
        <>
          {/* Document header */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 sm:p-6 flex flex-col sm:flex-row items-start justify-between gap-4">
            <div className="flex items-start gap-4 min-w-0">
              <FileIcon type={doc.fileType} className="w-12 h-12" />
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 leading-tight break-words">{doc.title}</h1>
                <p className="text-sm text-slate-500 mt-1 break-all">{doc.fileName} · {FILE_TYPES[doc.fileType]?.label} · {formatSize(doc.fileSize)}</p>
                <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-sm text-slate-500 mt-3">
                  <span className="flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5" />
                    {doc.username || 'Unknown'}{doc.user_id === user?.id ? ' (you)' : ''}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" />
                    {new Date(doc.created_at).toLocaleString()}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <PenLine className="w-3.5 h-3.5" />
                    Signed by {doc.signedBy || 'unknown'}
                  </span>
                  {doc.classification === 'SHARED WITH' && (
                    <span className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 flex-shrink-0" />
                      Shared with {sharedWithLabel(doc)}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <ClassificationBadge value={doc.classification} />
          </div>

          {/* Integrity */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <CryptoBadge label="AES-256-GCM" valid={doc.aesValid} detail="File decrypted" />
            <CryptoBadge label="HMAC-SHA256" valid={doc.hmacValid} detail="Record and file intact" />
            <CryptoBadge label="RSA-2048 Signature" valid={doc.signatureValid} detail={`Signed by ${doc.signedBy}`} />
          </div>

          {!doc.aesValid && (
            <Alert title="File blocked">The stored file is missing or was modified outside HyperVault. It cannot be opened.</Alert>
          )}
          {!doc.signatureValid && (
            <Alert title="Invalid signature">The signature does not match the key of {doc.signedBy || 'its signer'}.</Alert>
          )}

          {/* Content */}
          {doc.aesValid && (
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4">
              {doc.fileType === 'pdf' ? (
                <iframe key={doc.sha256} src={fileUrl} title={doc.title} className="w-full h-[75vh] rounded-xl border border-slate-200 bg-slate-100" />
              ) : (
                <div className="flex flex-col items-center text-center gap-2 py-8">
                  <FileIcon type={doc.fileType} className="w-14 h-14" />
                  <p className="text-sm font-bold text-slate-800 mt-2">{FILE_TYPES[doc.fileType]?.label} files open on your computer</p>
                  <p className="text-xs text-slate-500">Use the Download button above. The copy you download is no longer encrypted.</p>
                </div>
              )}
              <p className="text-[11px] text-slate-400 mt-3 break-all">
                SHA-256 fingerprint: <span className="font-mono select-all">{doc.sha256}</span>
              </p>
            </div>
          )}
        </>
      )}
    </div>
  )
}
