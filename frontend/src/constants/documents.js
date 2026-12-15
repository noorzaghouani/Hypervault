import { FileSpreadsheet, FileText, FileType } from 'lucide-react'

export const FILE_TYPES = {
  pdf : { label: 'PDF',   Icon: FileText,        color: 'bg-rose-100 text-rose-600' },
  docx: { label: 'Word',  Icon: FileType,        color: 'bg-blue-100 text-blue-600' },
  xlsx: { label: 'Excel', Icon: FileSpreadsheet, color: 'bg-emerald-100 text-emerald-600' }
}
export const ACCEPTED_FILES = Object.keys(FILE_TYPES).map(type => `.${type}`).join(',')
export const MAX_FILE_MB    = 10

export const CLASSIFICATIONS = {
  PRIVATE      : { desc: 'Only visible to you.',       selected: 'border-rose-400 bg-rose-50 text-rose-700' },
  'SHARED WITH': { desc: 'Visible to those you choose.', selected: 'border-amber-400 bg-amber-50 text-amber-800' },
  PUBLIC       : { desc: 'Visible to all users.',      selected: 'border-emerald-400 bg-emerald-50 text-emerald-700' }
}

export const SHARE_TARGETS = [
  { value: 'employee',    label: 'Employees' },
  { value: 'hr_manager',  label: 'HR Managers' },
  { value: 'super_admin', label: 'Super Admins' },
  { value: 'all',         label: 'All roles' }
]

// What follows "SHARED WITH". Only those who manage the document receive the names.
export const sharedWithLabel = ({ classification, shared_with, named, recipients }) => {
  if (classification !== 'SHARED WITH') return null
  if (!named) return SHARE_TARGETS.find(target => target.value === shared_with)?.label
  if (!recipients) return 'you'
  return recipients.map(({ username }) => username).join(', ') || 'nobody any more'
}

export const fileTypeOf = (name) => name.split('.').pop().toLowerCase()

export const formatSize = (bytes) => bytes >= 1024 * 1024
  ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  : `${Math.max(1, Math.round(bytes / 1024))} KB`

// Immediate answer before uploading. The server checks again, including what the file contains.
export const checkFile = (file) => {
  if (!Object.hasOwn(FILE_TYPES, fileTypeOf(file.name))) return 'Only PDF, Word (.docx) and Excel (.xlsx) files are accepted.'
  if (file.size > MAX_FILE_MB * 1024 * 1024) return `The file is larger than ${MAX_FILE_MB} MB.`
  return null
}
