import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  Camera,
  Loader2,
  Send,
  Sparkles,
  Square,
  Wrench
} from 'lucide-react'
import type { VisionCritiquePasses } from '@shared/types'
import { captureDualAngleContactSheet } from '@renderer/engine/captureRig'
import { sceneRegistry } from '@renderer/engine/sceneRegistry'
import { useSceneStore } from '@renderer/store/useSceneStore'

interface ChatPanelProps {
  apiConfigured: boolean
  onOpenSettings: () => void
}

const EXAMPLE_PROMPTS = [
  'Create a minimalist oak desk with a curved brass lamp on top and set the lighting to dusk',
  'Build a modern armchair with armrests and a fabric cushion beside the coffee table',
  'Replace everything with a concrete pergola arch and a marble pedestal with a hollow glass bowl'
]

function waitNextFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    let remaining = count
    const tick = () => {
      remaining -= 1
      if (remaining <= 0) resolve()
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

export function ChatPanel({ apiConfigured, onOpenSettings }: ChatPanelProps) {
  const [input, setInput] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  const chatMessages = useSceneStore((s) => s.chatMessages)
  const addChatMessage = useSceneStore((s) => s.addChatMessage)
  const updateChatMessage = useSceneStore((s) => s.updateChatMessage)
  const isGenerating = useSceneStore((s) => s.isGenerating)
  const activeRequestId = useSceneStore((s) => s.activeRequestId)
  const setGenerating = useSceneStore((s) => s.setGenerating)
  const visionCritiquePasses = useSceneStore((s) => s.visionCritiquePasses)
  const setVisionCritiquePasses = useSceneStore((s) => s.setVisionCritiquePasses)
  const rateLimitSeconds = useSceneStore((s) => s.rateLimitSeconds)
  const setRateLimitSeconds = useSceneStore((s) => s.setRateLimitSeconds)

  const captureSnapshot = useSceneStore((s) => s.captureSnapshot)
  const commitTransaction = useSceneStore((s) => s.commitTransaction)
  const applyMutations = useSceneStore((s) => s.applyMutations)
  const getSceneSnapshot = useSceneStore((s) => s.getSceneSnapshot)

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [chatMessages, isGenerating])

  useEffect(() => {
    if (rateLimitSeconds <= 0) return
    const timer = setInterval(() => {
      setRateLimitSeconds(useSceneStore.getState().rateLimitSeconds - 1)
    }, 1000)
    return () => clearInterval(timer)
  }, [rateLimitSeconds, setRateLimitSeconds])

  const handleAbort = async () => {
    if (activeRequestId) {
      await window.api.ai.abort(activeRequestId)
      setGenerating(false, null)
    }
  }

  const submitPrompt = async (promptText: string) => {
    const trimmed = promptText.trim()
    if (!trimmed || isGenerating) return
    if (!apiConfigured) {
      onOpenSettings()
      return
    }

    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const userMsgId = `msg_u_${Date.now()}`
    const assistantMsgId = `msg_a_${Date.now() + 1}`

    addChatMessage({
      id: userMsgId,
      role: 'user',
      text: trimmed,
      timestamp: Date.now()
    })

    addChatMessage({
      id: assistantMsgId,
      role: 'assistant',
      text: 'Building procedural geometry...',
      timestamp: Date.now()
    })

    setInput('')
    setGenerating(true, requestId)

    const beforeTransaction = captureSnapshot()
    const allMsgs = useSceneStore.getState().chatMessages
    const historySlice: { role: 'user' | 'assistant' | 'system'; text: string }[] = []
    for (let i = 0; i < allMsgs.length; i++) {
      const m = allMsgs[i]
      if (m.id === userMsgId || m.id === assistantMsgId || m.error) continue
      // Skip a user message whose immediate assistant reply errored or is empty
      if (m.role === 'user') {
        const next = allMsgs[i + 1]
        if (!next || next.id === assistantMsgId || next.error) continue
      }
      historySlice.push({ role: m.role, text: m.text })
    }

    try {
      const initialRes = await window.api.ai.runPrompt({
        requestId,
        message: trimmed,
        sceneSnapshot: getSceneSnapshot(),
        history: historySlice,
        enableVisionCritique: visionCritiquePasses > 0
      })

      if (!initialRes.ok) {
        if (initialRes.rateLimitRetrySeconds) {
          setRateLimitSeconds(initialRes.rateLimitRetrySeconds)
        }
        updateChatMessage(assistantMsgId, {
          text: initialRes.aborted ? 'Generation aborted.' : 'Could not complete request.',
          error: initialRes.error
        })
        return
      }

      const allSummaries = applyMutations(initialRes.mutations, false)
      let finalText = initialRes.text
      let latestThumbnail: string | undefined
      let critiquePassesRun = 0

      if (initialRes.needsCritique && visionCritiquePasses > 0) {
        let affectedNames = initialRes.affectedObjectNames
        for (let pass = 1; pass <= visionCritiquePasses; pass++) {
          if (useSceneStore.getState().activeRequestId !== requestId) break

          updateChatMessage(assistantMsgId, {
            text: `Running Vision Critique (Pass ${pass}/${visionCritiquePasses})...`,
            mutationsSummary: allSummaries
          })

          // Allow ProceduralMesh to mount & update bounding boxes before capturing frame
          await waitNextFrames(3)

          const ctx = sceneRegistry.getRendererContext()
          if (!ctx) break

          const compositeImageBase64 = captureDualAngleContactSheet({
            renderer: ctx.renderer,
            scene: ctx.scene,
            affectedObjectNames: affectedNames
          })
          latestThumbnail = compositeImageBase64
          critiquePassesRun = pass

          const critiqueRes = await window.api.ai.sendCritiqueFrame({
            requestId,
            compositeImageBase64,
            sceneSnapshot: getSceneSnapshot(),
            passNumber: pass,
            maxPasses: visionCritiquePasses
          })

          if (!critiqueRes.ok) {
            if (critiqueRes.rateLimitRetrySeconds) {
              setRateLimitSeconds(critiqueRes.rateLimitRetrySeconds)
            }
            updateChatMessage(assistantMsgId, {
              text: `${finalText}\n\n(Vision critique interrupted: ${critiqueRes.error ?? 'error'})`,
              mutationsSummary: allSummaries,
              critiqueThumbnail: latestThumbnail,
              critiquePassCount: critiquePassesRun
            })
            break
          }

          if (critiqueRes.mutations.length > 0) {
            const patchSummaries = applyMutations(critiqueRes.mutations, false)
            allSummaries.push(...patchSummaries.map((s) => `[critique] ${s}`))
            affectedNames = critiqueRes.affectedObjectNames
          }

          finalText = critiqueRes.text || finalText

          if (!critiqueRes.needsCritique || critiqueRes.mutations.length === 0) {
            break
          }
        }
      }

      commitTransaction(beforeTransaction)

      updateChatMessage(assistantMsgId, {
        text: finalText,
        mutationsSummary: allSummaries,
        critiqueThumbnail: latestThumbnail,
        critiquePassCount: critiquePassesRun
      })
    } catch (err) {
      updateChatMessage(assistantMsgId, {
        text: 'Unexpected error during generation.',
        error: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setGenerating(false, null)
    }
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    void submitPrompt(input)
  }

  const passOptions: { value: VisionCritiquePasses; label: string }[] = [
    { value: 0, label: 'Off' },
    { value: 1, label: '1 Pass' },
    { value: 2, label: '2 Passes' }
  ]

  return (
    <aside className="w-96 shrink-0 border-l border-zinc-800 bg-zinc-950 flex flex-col h-full">
      <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-indigo-400" />
          <h2 className="text-sm font-semibold text-zinc-100">AI Scene Architect</h2>
        </div>

        {/* Vision Critique Pass Selector */}
        <div
          className="flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded-md p-0.5"
          title="Multimodal Vision Critique inspects rendered dual-angle screenshots to fix floating or misaligned geometry"
        >
          <Camera className="w-3 h-3 text-zinc-400 ml-1.5 mr-0.5" />
          {passOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setVisionCritiquePasses(opt.value)}
              className={`px-2 py-0.5 text-[11px] rounded font-medium transition-colors ${
                visionCritiquePasses === opt.value
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Rate Limit Banner */}
      {rateLimitSeconds > 0 && (
        <div className="mx-3 mt-3 p-2.5 rounded-lg bg-amber-950/60 border border-amber-700/60 text-amber-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>Rate limit cooldown: retry in {rateLimitSeconds}s</span>
        </div>
      )}

      {/* Message List */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-3 select-text">
        {chatMessages.length === 0 ? (
          <div className="space-y-3 pt-4">
            <p className="text-xs text-zinc-400 leading-relaxed px-1 select-text cursor-text">
              Describe objects, furniture, CSG cutouts, materials, or lighting presets. Every prompt
              runs atomically so <kbd className="px-1 py-0.5 bg-zinc-800 rounded text-zinc-200">Ctrl+Z</kbd> reverts the whole turn.
            </p>
            <div className="space-y-2">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 px-1 font-medium">
                Try a prompt
              </div>
              {EXAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void submitPrompt(prompt)}
                  className="w-full text-left p-2.5 rounded-lg bg-zinc-900/70 hover:bg-zinc-800/80 border border-zinc-800/90 text-xs text-zinc-300 transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          chatMessages.map((msg) => (
            <div
              key={msg.id}
              className={`rounded-lg p-3 text-xs leading-relaxed select-text ${
                msg.role === 'user'
                  ? 'bg-indigo-950/50 border border-indigo-800/50 text-indigo-100 ml-6'
                  : 'bg-zinc-900/80 border border-zinc-800 text-zinc-200 mr-2'
              }`}
            >
              <div className="whitespace-pre-wrap select-text cursor-text">{msg.text}</div>

              {msg.error && (
                <div className="mt-2 p-2 rounded bg-red-950/70 border border-red-800/60 text-red-200 flex items-start gap-1.5 select-text cursor-text">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" />
                  <span className="select-text">{msg.error}</span>
                </div>
              )}

              {msg.mutationsSummary && msg.mutationsSummary.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {msg.mutationsSummary.map((chip, idx) => (
                    <span
                      key={`${msg.id}_chip_${idx}`}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700/70 text-[10px]"
                    >
                      <Wrench className="w-2.5 h-2.5 text-indigo-400" />
                      {chip}
                    </span>
                  ))}
                </div>
              )}

              {msg.critiqueThumbnail && (
                <div className="mt-2.5 space-y-1">
                  <div className="text-[10px] text-zinc-400 flex items-center gap-1">
                    <Camera className="w-3 h-3 text-emerald-400" />
                    <span>
                      Vision Critique Contact Sheet ({msg.critiquePassCount ?? 1}{' '}
                      {(msg.critiquePassCount ?? 1) === 1 ? 'pass' : 'passes'})
                    </span>
                  </div>
                  <img
                    src={msg.critiqueThumbnail}
                    alt="Dual-angle WebGPU critique render"
                    className="w-full rounded border border-zinc-700/80"
                  />
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Prompt Input Bar */}
      <form onSubmit={handleSubmit} className="p-3 border-t border-zinc-800 bg-zinc-950 space-y-2">
        {!apiConfigured && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="w-full py-1.5 px-3 rounded-md bg-amber-600/20 hover:bg-amber-600/30 border border-amber-600/50 text-amber-200 text-xs font-medium transition-colors"
          >
            Configure Gemini API Key to Enable AI Generation
          </button>
        )}

        <div className="flex gap-2 items-end">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void submitPrompt(input)
              }
            }}
            rows={2}
            placeholder={
              apiConfigured
                ? 'Describe a 3D object or scene edit... (Enter to send)'
                : 'Add your Gemini API key first...'
            }
            disabled={isGenerating}
            className="flex-1 resize-none rounded-lg bg-zinc-900 border border-zinc-800 focus:border-indigo-500 focus:outline-none px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 disabled:opacity-50"
          />

          {isGenerating ? (
            <button
              type="button"
              onClick={() => void handleAbort()}
              title="Abort request"
              className="h-10 px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <Square className="w-3 h-3 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim() || rateLimitSeconds > 0}
              title="Send prompt"
              className="h-10 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:pointer-events-none text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </form>
    </aside>
  )
}
