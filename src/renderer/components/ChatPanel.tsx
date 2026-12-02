import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import {
  AlertTriangle,
  AtSign,
  Box,
  Camera,
  Loader2,
  Send,
  Square,
  Terminal,
  Wrench
} from 'lucide-react'
import type { SceneObject, VisionCritiquePasses } from '@shared/types'
import { captureDualAngleContactSheet } from '@renderer/engine/captureRig'
import { sceneRegistry } from '@renderer/engine/sceneRegistry'
import { useSceneStore } from '@renderer/store/useSceneStore'

interface ChatPanelProps {
  apiConfigured: boolean
  onOpenSettings: () => void
}

interface MentionMatch {
  start: number
  end: number
  query: string
}

const SAMPLE_COMMANDS = [
  'Create a minimalist oak desk with a curved brass lamp on top and set the lighting to dusk',
  'Build a modern armchair with armrests and a fabric cushion beside @[Carved Oak Coffee Table]'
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

function findActiveMention(text: string, cursorPos: number): MentionMatch | null {
  const prefix = text.slice(0, cursorPos)
  const match = prefix.match(/(?:^|\s)@([^\s@\]]*)$/)
  if (!match) return null
  const atIndex = prefix.lastIndexOf('@')
  if (atIndex < 0) return null
  return {
    start: atIndex,
    end: cursorPos,
    query: match[1].toLowerCase()
  }
}

function extractMentionedObjectIds(text: string, objects: SceneObject[]): string[] {
  const ids = new Set<string>()

  const bracketedRegex = /@\[([^\]]+)\]/g
  let m: RegExpExecArray | null
  while ((m = bracketedRegex.exec(text)) !== null) {
    const targetName = m[1].trim().toLowerCase()
    for (const obj of objects) {
      if (obj.name.toLowerCase() === targetName || obj.id.toLowerCase() === targetName) {
        ids.add(obj.id)
      }
    }
  }

  const bareRegex = /(?:^|\s)@([a-zA-Z0-9_-]+)/g
  while ((m = bareRegex.exec(text)) !== null) {
    const token = m[1].toLowerCase()
    for (const obj of objects) {
      if (
        obj.id.toLowerCase() === token ||
        obj.name.toLowerCase() === token ||
        obj.name.toLowerCase().replace(/\s+/g, '_') === token
      ) {
        ids.add(obj.id)
      }
    }
  }

  return Array.from(ids)
}

function renderMessageWithMentions(text: string) {
  const parts = text.split(/(@\[[^\]]+\])/g)
  return parts.map((part, idx) => {
    const match = part.match(/^@\[([^\]]+)\]$/)
    if (match) {
      return (
        <span
          key={`mention_${idx}`}
          className="inline-flex items-center px-1.5 py-0.2 mx-0.5 bg-[#241b0e] border border-[#b45309] text-[#fbbf24] font-mono text-[11px]"
        >
          @{match[1]}
        </span>
      )
    }
    return <span key={`text_${idx}`}>{part}</span>
  })
}

export function ChatPanel({ apiConfigured, onOpenSettings }: ChatPanelProps) {
  const [input, setInput] = useState('')
  const [cursorPos, setCursorPos] = useState(0)
  const [activeMentionIdx, setActiveMentionIdx] = useState(0)
  const [dismissedMentionStart, setDismissedMentionStart] = useState<number | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const objects = useSceneStore((s) => s.objects)
  const selectedId = useSceneStore((s) => s.selectedId)
  const boundingBoxes = useSceneStore((s) => s.boundingBoxes)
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

  const activeMention = useMemo(() => {
    const found = findActiveMention(input, cursorPos)
    if (!found) return null
    if (dismissedMentionStart === found.start) return null
    return found
  }, [input, cursorPos, dismissedMentionStart])

  const mentionCandidates = useMemo(() => {
    if (!activeMention) return []
    const q = activeMention.query
    const filtered = objects.filter(
      (obj) => obj.name.toLowerCase().includes(q) || obj.id.toLowerCase().includes(q)
    )
    return filtered.sort((a, b) => {
      if (a.id === selectedId) return -1
      if (b.id === selectedId) return 1
      return 0
    })
  }, [activeMention, objects, selectedId])

  useEffect(() => {
    setActiveMentionIdx(0)
  }, [activeMention?.start, activeMention?.query])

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

  const insertMention = (obj: SceneObject) => {
    if (!activeMention) return
    const token = `@[${obj.name}] `
    const nextText =
      input.slice(0, activeMention.start) + token + input.slice(activeMention.end)
    const nextCursor = activeMention.start + token.length
    setInput(nextText)
    setCursorPos(nextCursor)
    setDismissedMentionStart(null)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(nextCursor, nextCursor)
      }
    })
  }

  const triggerMentionPicker = () => {
    const el = textareaRef.current
    const pos = el ? (el.selectionStart ?? input.length) : input.length
    const needsLeadingSpace = pos > 0 && !/\s$/.test(input.slice(0, pos))
    const insertStr = needsLeadingSpace ? ' @' : '@'
    const nextText = input.slice(0, pos) + insertStr + input.slice(pos)
    const nextCursor = pos + insertStr.length
    setInput(nextText)
    setCursorPos(nextCursor)
    setDismissedMentionStart(null)
    requestAnimationFrame(() => {
      const target = textareaRef.current
      if (target) {
        target.focus()
        target.setSelectionRange(nextCursor, nextCursor)
      }
    })
  }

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

    const mentionedObjectIds = extractMentionedObjectIds(trimmed, objects)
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
      text: 'Evaluating procedural geometry...',
      timestamp: Date.now()
    })

    setInput('')
    setCursorPos(0)
    setDismissedMentionStart(null)
    setGenerating(true, requestId)

    const beforeTransaction = captureSnapshot()
    const allMsgs = useSceneStore.getState().chatMessages
    const historySlice: { role: 'user' | 'assistant' | 'system'; text: string }[] = []
    for (let i = 0; i < allMsgs.length; i++) {
      const m = allMsgs[i]
      if (m.id === userMsgId || m.id === assistantMsgId || m.error) continue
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
        sceneSnapshot: getSceneSnapshot(mentionedObjectIds),
        history: historySlice,
        enableVisionCritique: visionCritiquePasses > 0,
        mentionedObjectIds
      })

      if (!initialRes.ok) {
        if (initialRes.rateLimitRetrySeconds) {
          setRateLimitSeconds(initialRes.rateLimitRetrySeconds)
        }
        updateChatMessage(assistantMsgId, {
          text: initialRes.aborted ? 'Execution aborted.' : 'Execution failed.',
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
            text: `Inspecting dual-angle render (${pass}/${visionCritiquePasses})...`,
            mutationsSummary: allSummaries
          })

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
        text: 'Unexpected execution error.',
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

  const handleTextareaKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (activeMention && mentionCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveMentionIdx((idx) => (idx + 1) % mentionCandidates.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveMentionIdx(
          (idx) => (idx - 1 + mentionCandidates.length) % mentionCandidates.length
        )
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault()
        const picked = mentionCandidates[activeMentionIdx] ?? mentionCandidates[0]
        if (picked) insertMention(picked)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setDismissedMentionStart(activeMention.start)
        return
      }
    } else if (activeMention && e.key === 'Escape') {
      e.preventDefault()
      setDismissedMentionStart(activeMention.start)
      return
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submitPrompt(input)
    }
  }

  const passOptions: { value: VisionCritiquePasses; label: string }[] = [
    { value: 0, label: 'OFF' },
    { value: 1, label: '1X' },
    { value: 2, label: '2X' }
  ]

  return (
    <aside className="w-[376px] shrink-0 border-l border-[#2b2e35] bg-[#181a1e] flex flex-col h-full">
      <div className="px-3 py-2 border-b border-[#2b2e35] bg-[#15171b] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Terminal className="w-3.5 h-3.5 text-[#f59e0b]" />
          <h2 className="text-[11px] font-mono uppercase tracking-wider text-[#d4d8df]">
            Command Console
          </h2>
        </div>

        {/* Critique Pass Switch */}
        <div
          className="flex items-center bg-[#101215] border border-[#2b2e35]"
          title="Vision Critique inspects rendered dual-angle screenshots to catch floating or misaligned geometry"
        >
          <span className="px-1.5 text-[9px] font-mono text-[#7c8390] border-r border-[#2b2e35]">
            CRITIQUE
          </span>
          {passOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setVisionCritiquePasses(opt.value)}
              className={`px-2 py-0.5 text-[10px] font-mono transition-colors ${
                visionCritiquePasses === opt.value
                  ? 'bg-[#d97706] text-[#111214] font-semibold'
                  : 'text-[#9aa1ad] hover:text-[#e2e5ea]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Rate Limit Banner */}
      {rateLimitSeconds > 0 && (
        <div className="mx-3 mt-2.5 p-2 bg-[#241b0e] border border-[#854d0e] text-[#fde68a] text-[11px] font-mono flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#f59e0b]" />
          <span>RATE LIMIT COOLDOWN: {rateLimitSeconds}S</span>
        </div>
      )}

      {/* Command Log */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-2.5 select-text">
        {chatMessages.length === 0 ? (
          <div className="space-y-4 pt-2">
            <div className="border-l-2 border-[#38bdf8] pl-2.5 text-xs text-[#9ba3b0] leading-relaxed select-text cursor-text">
              Specify objects, CSG cuts, materials, or scene lighting. Use{' '}
              <kbd className="px-1 py-0.5 bg-[#101215] border border-[#2b2e35] text-[#e2e5ea] text-[10px]">
                @
              </kbd>{' '}
              to bind edits to an existing Outliner item. Each run commits as one{' '}
              <kbd className="px-1 py-0.5 bg-[#101215] border border-[#2b2e35] text-[#e2e5ea] text-[10px]">
                Ctrl+Z
              </kbd>{' '}
              transaction.
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#747c8a]">
                Example Commands
              </div>
              {SAMPLE_COMMANDS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void submitPrompt(prompt)}
                  className="w-full text-left px-2.5 py-2 bg-[#121418] hover:bg-[#1d2026] border border-[#282b33] border-l-2 border-l-[#4b5260] hover:border-l-[#f59e0b] text-xs text-[#c7cdd6] transition-colors"
                >
                  <span className="font-mono text-[#f59e0b] mr-1.5">&gt;</span>
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          chatMessages.map((msg) => (
            <div
              key={msg.id}
              className={`p-2.5 text-xs leading-relaxed select-text border border-[#272a32] border-l-2 ${
                msg.role === 'user'
                  ? 'bg-[#14171c] border-l-[#f59e0b] text-[#edf0f5]'
                  : 'bg-[#101215] border-l-[#38bdf8] text-[#cbd1db]'
              }`}
            >
              <div className="text-[9px] font-mono uppercase tracking-wider text-[#78808e] mb-1">
                {msg.role === 'user' ? 'CMD>' : 'OUT>'}
              </div>

              <div className="whitespace-pre-wrap select-text cursor-text">
                {msg.role === 'user' ? renderMessageWithMentions(msg.text) : msg.text}
              </div>

              {msg.error && (
                <div className="mt-2 p-2 bg-[#251315] border border-[#7f1d1d] text-[#fecaca] flex items-start gap-1.5 select-text cursor-text">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#f87171]" />
                  <span className="select-text font-mono text-[11px]">{msg.error}</span>
                </div>
              )}

              {msg.mutationsSummary && msg.mutationsSummary.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {msg.mutationsSummary.map((chip, idx) => (
                    <span
                      key={`${msg.id}_chip_${idx}`}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#1b1e24] text-[#c7cdd6] border border-[#2e333c] text-[10px] font-mono"
                    >
                      <Wrench className="w-2.5 h-2.5 text-[#f59e0b]" />
                      {chip}
                    </span>
                  ))}
                </div>
              )}

              {msg.critiqueThumbnail && (
                <div className="mt-2.5 space-y-1">
                  <div className="text-[10px] font-mono text-[#8b93a1] flex items-center gap-1">
                    <Camera className="w-3 h-3 text-[#34d399]" />
                    <span>
                      RENDER CAPTURE ({msg.critiquePassCount ?? 1}{' '}
                      {(msg.critiquePassCount ?? 1) === 1 ? 'PASS' : 'PASSES'})
                    </span>
                  </div>
                  <img
                    src={msg.critiqueThumbnail}
                    alt="Dual-angle WebGPU critique render"
                    className="w-full border border-[#32363f]"
                  />
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Command Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="relative p-2.5 border-t border-[#2b2e35] bg-[#14161a] space-y-2"
      >
        {/* @object Autocomplete Popover */}
        {activeMention && objects.length > 0 && (
          <div className="absolute left-2.5 right-2.5 bottom-full mb-1 bg-[#181a1e] border border-[#3a3f4a] shadow-2xl overflow-hidden z-40">
            <div className="px-2.5 py-1 border-b border-[#2b2e35] bg-[#14161a] flex items-center justify-between text-[10px] font-mono text-[#8b93a1]">
              <span>TARGET OUTLINER OBJECT</span>
              <span>↑↓ · ENTER/TAB</span>
            </div>
            {mentionCandidates.length === 0 ? (
              <div className="px-3 py-2 text-xs font-mono text-[#6b7280]">
                No match for @{activeMention.query}
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto divide-y divide-[#22252b]">
                {mentionCandidates.map((obj, idx) => {
                  const bounds = boundingBoxes[obj.id]
                  const isActive = idx === activeMentionIdx
                  return (
                    <button
                      key={obj.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault()
                        insertMention(obj)
                      }}
                      onMouseEnter={() => setActiveMentionIdx(idx)}
                      className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                        isActive
                          ? 'bg-[#241b0e] text-[#fde68a] border-l-2 border-l-[#f59e0b]'
                          : 'text-[#d4d8df] hover:bg-[#1f2228]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Box className="w-3.5 h-3.5 shrink-0 text-[#f59e0b]" />
                        <span className="truncate font-medium">{obj.name}</span>
                        {obj.importedGlb && (
                          <span className="shrink-0 px-1 bg-[#101215] border border-[#2b2e35] text-[9px] font-mono text-[#8b93a1]">
                            GLB
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 text-[10px] font-mono text-[#8b93a1]">
                        {bounds
                          ? `${bounds.size[0]}×${bounds.size[1]}×${bounds.size[2]}m`
                          : obj.id}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {!apiConfigured && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="w-full py-1.5 px-3 bg-[#241b0e] hover:bg-[#2e2212] border border-[#854d0e] text-[#fde68a] text-[11px] font-mono transition-colors"
          >
            CONFIGURE GEMINI API KEY IN SETTINGS
          </button>
        )}

        <div className="flex gap-1.5 items-stretch">
          <button
            type="button"
            onClick={triggerMentionPicker}
            disabled={isGenerating || objects.length === 0}
            title="Target scene object (@)"
            className="px-2.5 bg-[#1f2228] hover:bg-[#292d35] border border-[#2e333c] text-[#9aa1ad] hover:text-[#f59e0b] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <AtSign className="w-3.5 h-3.5" />
          </button>

          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value)
              setCursorPos(e.target.selectionStart ?? e.target.value.length)
              setDismissedMentionStart(null)
            }}
            onClick={(e) => {
              setCursorPos(e.currentTarget.selectionStart ?? input.length)
            }}
            onKeyUp={(e) => {
              setCursorPos(e.currentTarget.selectionStart ?? input.length)
            }}
            onKeyDown={handleTextareaKeyDown}
            rows={2}
            placeholder={
              apiConfigured
                ? 'Command scene edit or type @ to target object...'
                : 'Add Gemini API key first...'
            }
            disabled={isGenerating}
            className="flex-1 resize-none bg-[#101215] border border-[#2e333c] focus:border-[#f59e0b] focus:outline-none px-2.5 py-2 text-xs text-[#e2e5ea] placeholder:text-[#6b7280] disabled:opacity-50"
          />

          {isGenerating ? (
            <button
              type="button"
              onClick={() => void handleAbort()}
              title="Abort execution"
              className="px-3 bg-[#991b1b] hover:bg-[#b91c1c] text-[#fee2e2] text-[11px] font-mono inline-flex items-center gap-1.5 transition-colors"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <Square className="w-3 h-3 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim() || rateLimitSeconds > 0}
              title="Execute command"
              className="px-3 bg-[#d97706] hover:bg-[#f59e0b] disabled:opacity-35 disabled:pointer-events-none text-[#111214] text-[11px] font-mono font-semibold inline-flex items-center gap-1 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </form>
    </aside>
  )
}
