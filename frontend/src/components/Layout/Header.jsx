import { useLocation } from 'react-router-dom'
import { Menu } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'

const pageMeta = {
  '/dashboard'       : { title: 'Security Overview',     sub: 'Real-time security posture and vault status' },
  '/documents'       : { title: 'Document Vault',        sub: 'Encrypted document archive' },
  '/documents/create': { title: 'New Document',          sub: 'Encrypt and store a file (AES-256-GCM)' },
  '/admin/users'     : { title: 'User Management',       sub: 'RBAC actors, status and credentials' },
  '/audit/logs'      : { title: 'Security Audit Trail',  sub: 'Cryptographic event trail and exports' },
  '/change-password' : { title: 'Change Password',       sub: 'Credential update (Argon2id)' },
  '/security'        : { title: 'Biometric Passkey',     sub: 'WebAuthn / FIDO2 MFA configuration' }
}

export default function Header({ menuOpen, onOpenMenu }) {
  const location = useLocation()
  const { user } = useAuth()
  const meta = pageMeta[location.pathname]
    || (location.pathname.startsWith('/documents/') ? { title: 'Document', sub: 'Encrypted file' } : { title: 'HyperVault', sub: '' })

  return (
    <header className="bg-white border-b border-slate-200 px-3 lg:px-5 py-2 flex items-center justify-between gap-3 flex-shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button type="button" onClick={onOpenMenu} aria-label="Open the menu" aria-expanded={menuOpen} className="p-2 -my-1 rounded-xl text-slate-600 hover:bg-slate-100 lg:hidden">
          <Menu className="w-5 h-5" />
        </button>
        <h1 className="text-base font-bold text-slate-900 leading-tight truncate">{meta.title}</h1>
        <span className="text-slate-300 hidden sm:inline">|</span>
        <p className="text-xs text-slate-500 hidden sm:block whitespace-nowrap">
          Welcome, <span className="font-semibold text-slate-800">{user?.username}</span>
        </p>
      </div>
      <div className="flex items-center gap-3 flex-shrink-0">
        {/* System Status Ghost Badge */}
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-white text-emerald-700 border-2 border-emerald-400 shadow-xs whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          System Online
        </span>
      </div>
    </header>
  )
}
