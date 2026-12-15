import { useState } from 'react'
import { AlertCircle, UploadCloud, X } from 'lucide-react'
import FileIcon from './ui/FileIcon'
import { ACCEPTED_FILES, CLASSIFICATIONS, MAX_FILE_MB, SHARE_TARGETS, checkFile, fileTypeOf, formatSize } from '../constants/documents'

const labelClass = 'block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1.5'

// Shared by the creation and edit pages. When editing, `currentFile` is the file already stored and
// `initial.version` the version being changed: the server refuses to overwrite a newer one.
// `onSubmit(form, onProgress)` sends the form and rejects if the server refuses it.
export default function DocumentForm({ initial = {}, currentFile, submitLabel, onSubmit, onCancel }) {
  const [title, setTitle]           = useState(initial.title ?? '')
  const [classification, setClass]  = useState(initial.classification ?? 'PRIVATE')
  const [sharedWith, setSharedWith] = useState(SHARE_TARGETS.some(t => t.value === initial.sharedWith) ? initial.sharedWith : 'all')
  const [version]                   = useState(initial.version)
  const [file, setFile]             = useState(null)
  const [dragging, setDragging]     = useState(false)
  const [error, setError]           = useState('')
  const [progress, setProgress]     = useState(null)   // percentage sent, null when not saving

  const saving = progress !== null

  const chooseFile = (chosen) => {
    if (!chosen) return
    const problem = checkFile(chosen)
    setError(problem ?? '')
    if (problem) return
    setFile(chosen)
    if (!title.trim()) setTitle(chosen.name.replace(/\.[^.]+$/, '').slice(0, 200))
  }

  const handleDrop = (e) => {
    e.preventDefault()
    setDragging(false)
    if (!saving) chooseFile(e.dataTransfer.files[0])
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!file && !currentFile) return setError('Choose a PDF, Word or Excel file.')

    const form = new FormData()
    form.append('title', title)
    form.append('classification', classification)
    if (classification === 'SHARED WITH') form.append('shared_with', sharedWith)
    if (version) form.append('version', version)
    if (file) form.append('file', file)

    setError('')
    setProgress(0)
    try {
      await onSubmit(form, setProgress)
    } catch (err) {
      setError(err.response?.data?.error || 'The document could not be saved. Check your connection and try again.')
      setProgress(null)
    }
  }

  const shown = file
    ? { name: file.name, type: fileTypeOf(file.name), size: file.size }
    : currentFile

  return (
    <>
      {error && (
        <div role="alert" className="flex items-center gap-3 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-semibold">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 sm:p-6 space-y-6">

        {/* File */}
        <div>
          <span className={labelClass}>File *</span>
          {shown && (
            <div className="flex items-center gap-3 p-3 mb-3 rounded-xl border-2 border-slate-200 bg-slate-50">
              <FileIcon type={shown.type} />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-slate-800 truncate">{shown.name}</p>
                <p className="text-xs text-slate-500">{formatSize(shown.size)}{!file && ' · current file'}</p>
              </div>
              {file && (
                <button type="button" onClick={() => setFile(null)} disabled={saving} aria-label="Remove the selected file"
                  className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition-colors">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
          <label
            onDragOver={e => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center gap-1 py-6 px-4 rounded-xl border-2 border-dashed text-center cursor-pointer transition-colors focus-within:border-emerald-500 ${
              dragging ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 hover:border-emerald-400 hover:bg-slate-50'
            }`}
          >
            <UploadCloud className="w-7 h-7 text-emerald-600" />
            <span className="text-sm font-semibold text-slate-700">
              {shown ? 'Choose another file or drop it here' : 'Choose a file or drop it here'}
            </span>
            <span className="text-xs text-slate-400">PDF, Word (.docx) or Excel (.xlsx), without macros, up to {MAX_FILE_MB} MB</span>
            <input
              type="file"
              accept={ACCEPTED_FILES}
              disabled={saving}
              onChange={e => { chooseFile(e.target.files[0]); e.target.value = '' }}
              className="sr-only"
            />
          </label>
        </div>

        {/* Title */}
        <div>
          <label htmlFor="document-title" className={labelClass}>Title *</label>
          <input
            id="document-title"
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            required
            minLength={3}
            maxLength={200}
            placeholder="e.g. Q4 Financial Report 2026"
            className="w-full px-4 py-3 rounded-xl border-2 border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-emerald-500 transition-colors"
          />
        </div>

        {/* Classification */}
        <div>
          <span className={labelClass}>Classification *</span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {Object.entries(CLASSIFICATIONS).map(([value, { desc, selected }]) => (
              <button
                key={value}
                type="button"
                aria-pressed={classification === value}
                onClick={() => setClass(value)}
                className={`p-3.5 rounded-xl border-2 text-left transition-all ${classification === value ? selected : 'border-slate-200 text-slate-600 hover:border-slate-300'}`}
              >
                <p className="text-sm font-bold">{value}</p>
                <p className="text-xs opacity-70 mt-0.5">{desc}</p>
              </button>
            ))}
          </div>
        </div>

        {classification === 'SHARED WITH' && (
          <div>
            <label htmlFor="document-target" className={labelClass}>Share with role</label>
            <select
              id="document-target"
              value={sharedWith}
              onChange={e => setSharedWith(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border-2 border-amber-200 text-slate-900 text-sm focus:outline-none focus:border-amber-500 bg-amber-50"
            >
              {SHARE_TARGETS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onCancel} disabled={saving}
            className="flex-1 py-3 rounded-xl border-2 border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60 transition-colors">
            Cancel
          </button>
          <button type="submit" disabled={saving}
            className="flex-1 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-sm font-bold shadow-lg shadow-emerald-200 disabled:opacity-60 transition-all flex items-center justify-center gap-2">
            {saving && <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />}
            {!saving ? submitLabel : file && progress < 100 ? `Uploading ${progress}%` : 'Encrypting & signing…'}
          </button>
        </div>
      </form>
    </>
  )
}
