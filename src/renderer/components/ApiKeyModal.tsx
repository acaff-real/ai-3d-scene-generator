import { useState, type FormEvent } from 'react'
import { AlertTriangle, CheckCircle2, KeyRound, Loader2, ShieldCheck, Trash2, X } from 'lucide-react'
import {
  AVAILABLE_MODELS,
  type ApiKeyStatus,
  type GeminiModelId
} from '@shared/types'

interface ApiKeyModalProps {
  isOpen: boolean
  status: ApiKeyStatus
  onClose: () => void
  onRefreshStatus: () => Promise<void>
}

export function ApiKeyModal({ isOpen, status, onClose, onRefreshStatus }: ApiKeyModalProps) {
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [selectedModel, setSelectedModel] = useState<GeminiModelId>(status.model)
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  if (!isOpen) return null

  const handleSave = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccessMsg(null)

    if (!apiKeyInput.trim()) {
      if (status.configured) {
        await window.api.apiKey.setModel(selectedModel)
        await onRefreshStatus()
        setSuccessMsg('Updated active Gemini model.')
        return
      }
      setError('Please enter a valid Gemini API key.')
      return
    }

    setVerifying(true)
    try {
      const res = await window.api.apiKey.save(apiKeyInput, selectedModel)
      if (!res.ok) {
        setError(res.error ?? 'Could not verify API key.')
        return
      }
      setApiKeyInput('')
      await onRefreshStatus()
      setSuccessMsg('Key verified and encrypted in OS secure storage.')
      setTimeout(onClose, 700)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setVerifying(false)
    }
  }

  const handleClear = async () => {
    setError(null)
    setSuccessMsg(null)
    await window.api.apiKey.clear()
    await onRefreshStatus()
    setSuccessMsg('Stored API key cleared.')
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-md bg-[#181a1e] border border-[#343842] shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#2b2e35] bg-[#14161a] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-3.5 h-3.5 text-[#f59e0b]" />
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#eef0f3]">
              Gemini API & Model Config
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 hover:bg-[#23272f] text-[#8b93a1] hover:text-[#eef0f3]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="p-4 space-y-4">
          <div className="flex items-start gap-2.5 p-3 bg-[#101215] border border-[#2b2e35] border-l-2 border-l-[#34d399] text-xs text-[#b8bec9]">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#34d399]" />
            <div>
              Key is verified in the Electron main process and encrypted via OS{' '}
              <code className="text-[#eef0f3]">safeStorage</code>. Never exposed to the renderer or{' '}
              <code className="text-[#eef0f3]">localStorage</code>.
            </div>
          </div>

          {!status.encryptionAvailable && status.warning && (
            <div className="flex items-start gap-2 p-2.5 bg-[#241b0e] border border-[#854d0e] text-[#fde68a] text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#f59e0b]" />
              <span>{status.warning}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-[11px] font-mono uppercase tracking-wide text-[#9aa1ad]">
              Gemini API Key{' '}
              {status.configured && (
                <span className="text-[#34d399] ml-1">[CONFIGURED]</span>
              )}
            </label>
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                status.configured
                  ? 'Enter a new key to replace encrypted key...'
                  : 'AIza...'
              }
              autoComplete="off"
              className="w-full bg-[#101215] border border-[#2e333c] focus:border-[#f59e0b] focus:outline-none px-3 py-2 text-xs font-mono text-[#eef0f3] placeholder:text-[#6b7280]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-mono uppercase tracking-wide text-[#9aa1ad]">
              Active Model
            </label>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value as GeminiModelId)}
              className="w-full bg-[#101215] border border-[#2e333c] focus:border-[#f59e0b] focus:outline-none px-3 py-2 text-xs font-mono text-[#eef0f3]"
            >
              {AVAILABLE_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} — {m.description}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <div className="p-2.5 bg-[#251315] border border-[#7f1d1d] text-[#fecaca] text-xs font-mono flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#f87171]" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-2.5 bg-[#0f241c] border border-[#065f46] text-[#a7f3d0] text-xs font-mono flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-[#34d399]" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-[#2b2e35]">
            {status.configured ? (
              <button
                type="button"
                onClick={() => void handleClear()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#22252b] hover:bg-[#2c1517] hover:text-[#fca5a5] border border-[#32363f] text-[#b8bec9] text-[11px] font-mono transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>CLEAR KEY</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-[11px] font-mono text-[#8b93a1] hover:text-[#eef0f3]"
              >
                CANCEL
              </button>
              <button
                type="submit"
                disabled={verifying}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#d97706] hover:bg-[#f59e0b] disabled:opacity-50 text-[#111214] text-[11px] font-mono font-semibold transition-colors"
              >
                {verifying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {apiKeyInput.trim()
                    ? 'VERIFY & SAVE'
                    : status.configured
                      ? 'SAVE MODEL'
                      : 'VERIFY & SAVE'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
