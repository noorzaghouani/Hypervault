import { FILE_TYPES } from '../../constants/documents'

export default function FileIcon({ type, className = 'w-9 h-9' }) {
  const { Icon, color, label } = FILE_TYPES[type] || FILE_TYPES.pdf
  return (
    <span title={label} className={`rounded-xl flex items-center justify-center flex-shrink-0 ${color} ${className}`}>
      <Icon className="w-1/2 h-1/2" />
    </span>
  )
}
