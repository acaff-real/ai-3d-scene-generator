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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">Gemini API & Model Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="p-5 space-y-4">
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-300">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            <div>
              Your key is verified in the Electron main process and encrypted with OS{' '}
              <code className="text-zinc-200">safeStorage</code>. It is never exposed to the
              renderer or <code className="text-zinc-200">localStorage</code>.
            </div>
          </div>

          {!status.encryptionAvailable && status.warning && (
            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-950/60 border border-amber-700/60 text-amber-200 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>{status.warning}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">
              Gemini API Key{' '}
              {status.configured && (
                <span className="text-emerald-400 font-normal ml-1">(Configured)</span>
              )}
            </label>
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                status.configured
                  ? 'Enter a new key to replace existing encrypted key...'
                  : 'AIza...'
              }
              autoComplete="off"
              className="w-full rounded-lg bg-zinc-950 border border-zinc-800 focus:border-indigo-500 focus:outline-none px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">Active Model</label>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value as GeminiModelId)}
              className="w-full rounded-lg bg-zinc-950 border border-zinc-800 focus:border-indigo-500 focus:outline-none px-3 py-2 text-xs text-zinc-100"
            >
              {AVAILABLE_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} — {m.description}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <div className="p-2.5 rounded-lg bg-red-950/70 border border-red-800/60 text-red-200 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-2.5 rounded-lg bg-emerald-950/70 border border-emerald-800/60 text-emerald-200 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            {status.configured ? (
              <button
                type="button"
                onClick={() => void handleClear()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-red-950/80 hover:text-red-300 text-zinc-300 text-xs font-medium transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Key</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 rounded-lg text-xs text-zinc-400 hover:text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={verifying}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium transition-colors"
              >
                {verifying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {apiKeyInput.trim()
                    ? 'Verify & Save'
                    : status.configured
                      ? 'Save Model'
                      : 'Verify & Save'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
