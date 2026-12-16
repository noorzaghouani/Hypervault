import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../api/axios'
import { useAuth } from '../contexts/AuthContext'
import RoleBadge from '../components/ui/RoleBadge'
import Modal from '../components/ui/Modal'
import PasswordModal from '../components/ui/PasswordModal'
import Toast from '../components/ui/Toast'
import { useToast } from '../hooks/useToast'
import { ROLE_LABELS } from '../constants/roles'
import { Users, Plus, RotateCcw, Shield, ShieldAlert, X, Lock, Unlock, UserX, UserCheck, AlertCircle, Fingerprint, Smartphone } from 'lucide-react'

const ROLES = [
  { value: 'employee',    label: 'Employee',    color: 'text-teal-700 border-teal-400 bg-teal-50' },
  { value: 'hr_manager',  label: 'HR Manager',  color: 'text-orange-700 border-orange-400 bg-orange-50' },
  { value: 'super_admin', label: 'Super Admin',  color: 'text-violet-700 border-violet-400 bg-violet-50' }
]

export default function AdminUsersPage() {
  const qc = useQueryClient()
  const { user: me } = useAuth()
  const { toasts, toast, dismiss } = useToast()
  const [showCreate, setShowCreate] = useState(false)
  const [pending, setPending]       = useState(null)
  const [pwdError, setPwdError]     = useState('')
  const [tempPwd, setTempPwd]       = useState(null)

  const { data, isLoading } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => api.get('/admin/users').then(r => r.data)
  })

  const users = data?.users || []

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['admin-users'] })
    qc.invalidateQueries({ queryKey: ['dashboard'] })
  }

  const unlockMut = useMutation({
    mutationFn: ({ id }) => api.post(`/admin/users/${id}/unlock`),
    onSuccess: () => { invalidate(); toast({ type: 'success', message: 'Account unlocked.' }) },
    onError: (err) => toast({ type: 'error', message: err.response?.data?.error || 'Action failed.' })
  })

  const ask = (action) => { setPwdError(''); setPending(action) }

  const confirmMut = useMutation({
    mutationFn: (password) => api.post(`/admin/users/${pending.user.id}/${pending.path}`, { ...pending.body, current_password: password }),
    onSuccess: ({ data }) => { setPending(null); invalidate(); pending.onDone(data) },
    onError: (err) => setPwdError(err.response?.data?.error || 'Action failed.')
  })

  const askRole = (u, role) => ask({
    user: u, path: 'role', body: { role },
    title: `${u.username}: ${ROLE_LABELS[role]}`,
    message: `Change the role from ${ROLE_LABELS[u.role]} to ${ROLE_LABELS[role]}? They will have to log in again.`,
    confirmLabel: 'Change role',
    onDone: () => toast({ type: 'success', message: 'Role updated.' })
  })

  const askToggle = (u) => ask({
    user: u, path: 'toggle',
    title: `${u.is_active ? 'Disable' : 'Enable'} ${u.username}`,
    message: u.is_active ? 'They are logged out at once and can no longer log in.' : 'They will be able to log in again.',
    confirmLabel: u.is_active ? 'Disable account' : 'Enable account',
    danger: u.is_active,
    onDone: () => toast({ type: 'success', message: 'Account status updated.' })
  })

  const askReset = (u) => ask({
    user: u, path: 'reset-password',
    title: `New password for ${u.username}`,
    message: 'Their password stops working. You will get a temporary one to give them. Make sure the request really comes from them.',
    confirmLabel: 'Reset password',
    onDone: (data) => { setTempPwd(data); toast({ type: 'success', message: 'Password reset. Temporary password shown below.' }) }
  })

  const askPasskey = (u) => ask({
    user: u, path: 'reset-passkey',
    title: `Lost phone: ${u.username}`,
    message: 'Their passkey and recovery codes are removed: the password alone will open the account. Make sure the request really comes from them.',
    confirmLabel: 'Remove passkey',
    danger: true,
    onDone: (data) => toast({ type: 'success', title: 'Passkey removed', message: data.message })
  })

  return (
    <div className="max-w-7xl space-y-6">
      <Toast toasts={toasts} dismiss={dismiss} />

      {pending && (
        <PasswordModal
          title={pending.title}
          message={pending.message}
          confirmLabel={pending.confirmLabel}
          confirmClass={pending.danger ? 'bg-rose-600 hover:bg-rose-700 text-white' : undefined}
          error={pwdError}
          busy={confirmMut.isPending}
          onConfirm={(password) => { setPwdError(''); confirmMut.mutate(password) }}
          onCancel={() => setPending(null)}
        />
      )}

      {tempPwd && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex items-start justify-between gap-4">
          <div>
            <p className="font-bold text-amber-800 text-sm">Temporary Password Generated</p>
            <p className="text-amber-700 text-sm mt-1">
              User: <strong>{tempPwd.username}</strong> — Temp password:{' '}
              <code className="bg-amber-100 px-2 py-0.5 rounded font-mono text-amber-900 select-all break-all">{tempPwd.tempPassword}</code>
            </p>
            <p className="text-amber-700 text-xs mt-1">Give it to them in person or by phone: it will not be shown again. It works for 72 hours, and {tempPwd.username} will have to replace it at the next login.</p>
          </div>
          <button onClick={() => setTempPwd(null)} aria-label="Hide the password" className="text-amber-500 hover:text-amber-700">
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center flex-shrink-0">
            <Users className="w-5 h-5 text-emerald-700" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">User Management</h2>
            <p className="text-sm text-slate-500">{users.length} registered actors</p>
          </div>
        </div>
        <button onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl whitespace-nowrap bg-gradient-to-r from-emerald-600 via-teal-600 to-[#1b3b36] hover:from-emerald-500 hover:to-teal-700 text-white text-sm font-bold shadow-lg shadow-emerald-700/25 transition-all cursor-pointer">
          <Plus className="w-4 h-4" />
          Add User
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-x-auto">
        {isLoading ? (
          <div className="flex items-center justify-center h-40">
            <div className="w-7 h-7 border-4 border-violet-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50">
                <th className="text-left px-3 sm:px-6 py-3.5 text-xs font-bold text-slate-500 uppercase tracking-wider">User</th>
                <th className="text-left px-1 sm:px-4 py-3.5 text-xs font-bold text-slate-500 uppercase tracking-wider">Role</th>
                <th className="text-left px-4 py-3.5 text-xs font-bold text-slate-500 uppercase tracking-wider hidden md:table-cell">Status</th>
                <th className="text-left px-4 py-3.5 text-xs font-bold text-slate-500 uppercase tracking-wider hidden xl:table-cell">Last Login</th>
                <th className="text-right px-3 sm:px-6 py-3.5 text-xs font-bold text-slate-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {users.map(u => {
                const blocked = u.tampered
                return (
                  <tr key={u.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-3 sm:px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="hidden sm:flex w-9 h-9 rounded-full bg-gradient-to-br from-indigo-400 to-violet-500 text-white text-sm font-bold items-center justify-center flex-shrink-0">
                          {u.username.charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                            {u.username}
                            {u.has_passkey && <span title="Passkey registered"><Fingerprint className="w-3.5 h-3.5 text-emerald-600" /></span>}
                          </p>
                          <p className="text-xs text-slate-400 truncate max-w-[100px] sm:max-w-[160px]">{u.email}</p>
                          {(!u.is_active || u.locked) && <p className="text-xs font-bold text-rose-600 md:hidden">{u.locked ? 'Locked' : 'Disabled'}</p>}
                          {u.must_change_password && <p className="text-xs font-semibold text-amber-700">Temporary password</p>}
                          {blocked && (
                            <p className="flex items-start gap-1 text-xs font-bold text-rose-700 max-w-[220px]">
                              <ShieldAlert className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                              Modified outside HyperVault and blocked. On the server: node scripts/repair.js
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-1 sm:px-4 py-4">
                      <div className="flex items-center gap-2">
                        <span className="hidden lg:block whitespace-nowrap"><RoleBadge role={u.role} /></span>
                        <select
                          value={u.role}
                          disabled={blocked}
                          aria-label={`Role of ${u.username}`}
                          onChange={e => askRole(u, e.target.value)}
                          className="text-xs border border-slate-200 rounded-lg px-1 sm:px-2 py-1 text-slate-600 bg-white focus:outline-none focus:border-indigo-400"
                        >
                          {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                        </select>
                      </div>
                    </td>
                    <td className="px-4 py-4 hidden md:table-cell">
                      <div className="flex flex-col gap-1">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold w-fit ${u.is_active ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${u.is_active ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                          {u.is_active ? 'Active' : 'Disabled'}
                        </span>
                        {u.locked && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 w-fit">
                            <Lock className="w-3 h-3" />
                            Locked
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-4 text-xs text-slate-400 hidden xl:table-cell">
                      {u.last_login ? new Date(u.last_login).toLocaleString() : 'Never'}
                    </td>
                    <td className="px-1 sm:px-6 py-4">
                      <div className={`flex items-center gap-0.5 sm:gap-1.5 justify-end ${blocked ? 'invisible' : ''}`}>
                        <button onClick={() => askToggle(u)}
                          title={u.is_active ? 'Disable account' : 'Enable account'}
                          className={`p-2 rounded-xl transition-colors ${u.is_active ? 'text-slate-400 hover:bg-rose-50 hover:text-rose-600' : 'text-slate-400 hover:bg-emerald-50 hover:text-emerald-600'}`}>
                          {u.is_active ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                        </button>
                        {u.locked && (
                          <button onClick={() => unlockMut.mutate({ id: u.id })}
                            title="Unlock account"
                            className="p-2 rounded-xl text-slate-400 hover:bg-amber-50 hover:text-amber-600 transition-colors">
                            <Unlock className="w-4 h-4" />
                          </button>
                        )}
                        {u.id !== me?.id && (
                          <button onClick={() => askReset(u)}
                            title="Reset password"
                            className="p-2 rounded-xl text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 transition-colors">
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                        {u.has_passkey && u.id !== me?.id && (
                          <button onClick={() => askPasskey(u)}
                            title="Lost phone: remove the passkey"
                            className="p-2 rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors">
                            <Smartphone className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {showCreate && <CreateUserModal onClose={() => setShowCreate(false)} onCreated={(d) => {
        invalidate()
        setTempPwd(d)
        setShowCreate(false)
        toast({ type: 'success', title: 'User created', message: `${d.username} has been added.` })
      }} />}
    </div>
  )
}

function CreateUserModal({ onClose, onCreated }) {
  const [form, setForm]     = useState({ username: '', email: '', role: 'employee', current_password: '' })
  const [error, setError]   = useState('')
  const [loading, setLoad]  = useState(false)

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setLoad(true)
    try {
      const res = await api.post('/admin/users', form)
      onCreated(res.data)
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create user.')
    } finally {
      setLoad(false)
    }
  }

  return (
    <Modal title="Add New User" onClose={onClose}>
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center flex-shrink-0">
          <Shield className="w-5 h-5 text-emerald-700" />
        </div>
        <h3 className="text-lg font-bold text-slate-900">Add New User</h3>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold mb-4">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />{error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {[
          { key: 'username', label: 'Username', type: 'text', placeholder: 'john_doe' },
          { key: 'email',    label: 'Email',    type: 'email', placeholder: 'john@company.com' }
        ].map(f => (
          <div key={f.key}>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1">{f.label} *</label>
            <input type={f.type} value={form[f.key]} onChange={e => set(f.key, e.target.value)}
              required placeholder={f.placeholder}
              className="w-full px-4 py-2.5 rounded-xl border-2 border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-emerald-600 transition-colors" />
          </div>
        ))}

        <div>
          <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1">Role *</label>
          <select value={form.role} onChange={e => set('role', e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border-2 border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-emerald-600">
            {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>

        <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
          HyperVault creates a temporary password, valid for 72 hours and shown once. They will choose their own at the first login.
        </p>

        <div className="pt-3 border-t border-slate-100">
          <label htmlFor="admin-password" className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1">Your current password *</label>
          <input id="admin-password" type="password" value={form.current_password} onChange={e => set('current_password', e.target.value)}
            required autoComplete="current-password"
            className="w-full px-4 py-2.5 rounded-xl border-2 border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-emerald-600 transition-colors" />
        </div>

        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50 cursor-pointer">Cancel</button>
          <button type="submit" disabled={loading}
            className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-[#1b3b36] hover:from-emerald-500 hover:to-teal-700 text-white text-sm font-bold shadow-lg shadow-emerald-700/25 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer transition-all">
            {loading ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : null}
            Create User
          </button>
        </div>
      </form>
    </Modal>
  )
}
