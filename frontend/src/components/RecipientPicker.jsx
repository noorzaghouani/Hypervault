import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Search } from 'lucide-react'
import api from '../api/axios'
import { SHARE_TARGETS } from '../constants/documents'
import RoleBadge from './ui/RoleBadge'

const SEARCH_FROM = 7   // below that, the whole list is visible at a glance

function Choice({ checked, onChange, title, children }) {
  return (
    <label className={`flex items-start gap-3 p-3 rounded-xl border-2 bg-white cursor-pointer transition-colors ${checked ? 'border-amber-400' : 'border-slate-200 hover:border-amber-200'}`}>
      <input type="radio" name="who" checked={checked} onChange={onChange} className="mt-0.5 w-4 h-4 accent-amber-600 flex-shrink-0" />
      <span>
        <span className="block text-sm font-bold text-slate-800">{title}</span>
        <span className="block text-xs text-slate-500 mt-0.5">{children}</span>
      </span>
    </label>
  )
}

// Who a document is shared with: a role, then the people of that role, or all of them when asked for.
// `value` is { role, everyone, people: [user numbers] }. The owner is left out: the document is theirs.
export default function RecipientPicker({ value, onChange, ownerId }) {
  const [search, setSearch] = useState('')
  const { role, everyone, people } = value

  const { data, isLoading, isError } = useQuery({
    queryKey: ['people'],
    queryFn: () => api.get('/documents/people').then(r => r.data.people)
  })

  const candidates = (data ?? []).filter(person => person.id !== ownerId && ['all', person.role].includes(role))
  const shown      = candidates.filter(person => person.username.toLowerCase().includes(search.trim().toLowerCase()))

  const changeRole = (e) => {
    setSearch('')
    onChange({ role: e.target.value, everyone: false, people: [] })
  }
  const toggle = (id) => onChange({ ...value, people: people.includes(id) ? people.filter(other => other !== id) : [...people, id] })

  return (
    <div className="rounded-xl border-2 border-amber-200 bg-amber-50 p-3 sm:p-4 space-y-4">
      <div>
        <label htmlFor="share-role" className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1.5">Share with *</label>
        <select id="share-role" value={role} onChange={changeRole}
          className="w-full px-4 py-3 rounded-xl border-2 border-slate-200 bg-white text-slate-900 text-sm focus:outline-none focus:border-amber-500">
          {SHARE_TARGETS.map(target => <option key={target.value} value={target.value}>{target.label}</option>)}
        </select>
      </div>

      <fieldset>
        <legend className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-1.5">Who exactly? *</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Choice checked={!everyone} onChange={() => onChange({ ...value, everyone: false })} title="Only the people I choose">
            Nobody else can open it, not even a Super Admin.
          </Choice>
          <Choice checked={everyone} onChange={() => onChange({ ...value, everyone: true })} title={role === 'all' ? 'Everyone' : 'Everyone with this role'}>
            {candidates.length} now, and those who join later.{['employee', 'hr_manager'].includes(role) && ' Super Admins too.'}
          </Choice>
        </div>
      </fieldset>

      {!everyone && (
        <div className="rounded-xl border-2 border-slate-200 bg-white overflow-hidden">
          {candidates.length >= SEARCH_FROM && (
            <div className="relative border-b border-slate-200">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search a name…" aria-label="Search a name"
                className="w-full pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:outline-none" />
            </div>
          )}

          {isLoading ? (
            <p className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Loading the names…</p>
          ) : isError ? (
            <p className="p-4 text-sm font-semibold text-rose-700">The names could not be loaded. Reload the page.</p>
          ) : shown.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">{candidates.length === 0 ? 'Nobody else has this role.' : 'Nobody has this name.'}</p>
          ) : (
            <ul className="max-h-56 overflow-y-auto scrollbar-thin divide-y divide-slate-100">
              {shown.map(person => (
                <li key={person.id}>
                  <label className="flex items-center gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-amber-50 transition-colors">
                    <input type="checkbox" checked={people.includes(person.id)} onChange={() => toggle(person.id)} className="w-4 h-4 accent-amber-600 flex-shrink-0" />
                    <span className="flex-1 min-w-0 text-sm font-semibold text-slate-800 truncate">{person.username}</span>
                    {role === 'all' && <RoleBadge role={person.role} />}
                  </label>
                </li>
              ))}
            </ul>
          )}

          {candidates.length > 0 && (
            <p aria-live="polite" className={`px-3.5 py-2 border-t border-slate-200 text-xs font-semibold ${people.length > 0 ? 'text-emerald-700' : 'text-slate-500'}`}>
              {people.length === 0 ? 'Nobody chosen yet' : `${people.length} chosen`}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
