export const MIN_LENGTH = 15

export default function PasswordStrengthBar({ password }) {
  if (!password) return null
  const missing = MIN_LENGTH - password.length
  const [label, color, text] = missing > 0
    ? [`${missing} more character${missing > 1 ? 's' : ''}`, 'bg-amber-500', 'text-amber-700']
    : password.length < 25
    ? ['Long enough', 'bg-emerald-500', 'text-emerald-700']
    : ['Excellent length', 'bg-emerald-600', 'text-emerald-700']

  return (
    <div className="flex items-center gap-3 mt-2">
      <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-300 ${color}`} style={{ width: `${Math.min(100, password.length * 100 / 25)}%` }} />
      </div>
      <span className={`text-xs font-bold whitespace-nowrap ${text}`}>{label}</span>
    </div>
  )
}
