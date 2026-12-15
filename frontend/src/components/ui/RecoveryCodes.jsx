import { useState } from 'react'
import { Check, Copy, Download, KeyRound } from 'lucide-react'

// Shows new recovery codes, the only time they can be read
export default function RecoveryCodes({ codes, onDone }) {
  const [copied, setCopied] = useState(false)

  const text = [
    'HyperVault recovery codes',
    `Created on ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    'Each code replaces the phone once, after the password.',
    '',
    ...codes
  ].join('\n')

  const copy = async () => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
  }

  const download = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    link.download = 'hypervault-recovery-codes.txt'
    link.click()
    URL.revokeObjectURL(link.href)
  }

  const buttonClass = 'flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 border-amber-300 bg-white text-amber-800 text-sm font-semibold hover:bg-amber-100 transition-colors'

  return (
    <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 space-y-4">
      <div className="flex items-start gap-3">
        <KeyRound className="w-6 h-6 text-amber-700 flex-shrink-0" />
        <div>
          <p className="font-bold text-amber-900">Save your recovery codes now</p>
          <p className="text-sm text-amber-800 mt-0.5">
            If you lose your phone, each code lets you log in once. They will never be shown again: print them or keep them in a safe place, not on your phone.
          </p>
        </div>
      </div>

      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 select-text">
        {codes.map(code => (
          <li key={code} className="bg-white border border-amber-200 rounded-lg px-3 py-2 text-center font-mono text-sm font-semibold text-slate-900 tracking-wide">{code}</li>
        ))}
      </ul>

      <div className="flex flex-col sm:flex-row gap-3">
        <button type="button" onClick={copy} className={buttonClass}>
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" onClick={download} className={buttonClass}>
          <Download className="w-4 h-4" />
          Download
        </button>
        <button type="button" onClick={onDone} className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold transition-colors">
          I saved them
        </button>
      </div>
    </div>
  )
}
