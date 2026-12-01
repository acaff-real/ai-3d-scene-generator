import { GoogleGenAI, type Content, type FunctionCall, type Part } from '@google/genai'
import { GEMINI_FUNCTION_DECLARATIONS, validateToolCall } from '@shared/schemas'
import type {
  AiTurnResponse,
  ChatMessage,
  GeminiModelId,
  SceneMutation,
  SceneSnapshot
} from '@shared/types'
import { getDecryptedApiKey, getSelectedModel } from './keyStore'

interface SessionContext {
  contents: Content[]
  model: GeminiModelId
  controller: AbortController
  createdAt: number
}

const activeSessions = new Map<string, SessionContext>()

const SYSTEM_INSTRUCTION = `You are MathCraft AI, an expert procedural 3D architect and spatial designer.
You construct 3D objects and environments using mathematical primitives, Lathe, Extrude, Tube, Heightfield, CSG booleans, and procedural PBR materials via tool calls.

STRICT COORDINATE & GEOMETRY RULES:
1. Right-handed Y-up coordinate system, 1 unit = 1 meter, ground plane is y = 0.
2. When calling create_math_object, every object's rootNode bounding box min-Y is automatically shifted so its lowest point sits on y = 0 when object position[1] = 0.
   - To place an object ON TOP OF another object (e.g., a vase on a table whose top is at y = 0.75), set the vase's position[1] = 0.75!
   - Inside a group or csg node, child position[y] offsets are relative to the node's local origin. Assemble multi-part furniture carefully so legs touch the underside of tabletops/seats with zero gaps and zero floating parts!
3. Rotation is Euler [x, y, z] in RADIANS.
4. Lathe points are 2D [radius, y] with radius >= 0 (e.g., [[0,0],[0.1,0],[0.12,0.15],[0.06,0.28],[0.08,0.35]]).
5. Extrude contour points are 2D [x, y] in meters, extruded along +Z by depth. Rotate [-Math.PI/2, 0, 0] if laying flat horizontally.
6. CSG subtract/union/intersect work cleanly on closed solid meshes (box, cylinder, sphere, lathe, cone). Always ensure the target cutter extends slightly past the surface it cuts to avoid coplanar z-fighting.
7. Never invent object IDs for update_object or delete_object — always read exact IDs from SceneSnapshot.
8. Always execute requested additions, edits, or lighting changes by calling the appropriate tools (never reply "Done." without calling tools). Nodes with emissive color and emissiveIntensity >= 1.5 automatically cast a local PointLight.
9. Be concise in your final text explanation.`

function cleanupExpiredSessions(): void {
  const cutoff = Date.now() - 10 * 60 * 1000
  for (const [id, ctx] of activeSessions.entries()) {
    if (ctx.createdAt < cutoff) {
      activeSessions.delete(id)
    }
  }
}

function parseApiError(err: unknown): {
  message: string
  aborted: boolean
  rateLimitRetrySeconds?: number
} {
  if (err instanceof Error && err.name === 'AbortError') {
    return { message: 'Request aborted by user.', aborted: true }
  }
  const msg = err instanceof Error ? err.message : String(err)
  if (msg.toLowerCase().includes('abort')) {
    return { message: 'Request aborted by user.', aborted: true }
  }

  // Detect HTTP 429 / RESOURCE_EXHAUSTED rate limits
  const isRateLimit =
    msg.includes('429') ||
    msg.toUpperCase().includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('rate limit') ||
    msg.toLowerCase().includes('quota')

  if (isRateLimit) {
    const retryMatch = msg.match(/retry\s*(?:in|after)?\s*(\d+(?:\.\d+)?)\s*s/i)
    const retrySeconds = retryMatch ? Math.max(5, Math.ceil(Number(retryMatch[1]))) : 20
    return {
      message: `Gemini API rate limit (429) reached. Please wait ${retrySeconds}s before retrying or switch to a lighter model / disable Vision Critique.`,
      aborted: false,
      rateLimitRetrySeconds: retrySeconds
    }
  }

  if (msg.includes('401') || msg.includes('403') || msg.toLowerCase().includes('api key')) {
    return {
      message: 'Authentication failed: check your Gemini API key in Settings.',
      aborted: false
    }
  }

  return { message: msg || 'Unknown Gemini API error.', aborted: false }
}

function extractAffectedNames(mutations: SceneMutation[]): string[] {
  const names = new Set<string>()
  for (const m of mutations) {
    if (m.type === 'create_math_object') {
      names.add(m.args.name)
    } else if (m.type === 'update_object') {
      names.add(m.args.name ?? m.args.id)
    }
  }
  return Array.from(names)
}

function formatSnapshotPrompt(snapshot: SceneSnapshot): string {
  return `Current SceneSnapshot:\n${JSON.stringify(snapshot)}`
}

function sanitizeHistory(history: Pick<ChatMessage, 'role' | 'text'>[]): Content[] {
  const cleaned: Content[] = []
  for (const item of history.slice(-8)) {
    const text = item.text?.trim()
    if (!text) continue
    const role = item.role === 'user' ? 'user' : 'model'
    // Ensure strict alternation starting with 'user'
    if (cleaned.length === 0 && role !== 'user') continue
    if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === role) {
      // Replace previous same-role turn rather than creating consecutive same-role entries
      cleaned[cleaned.length - 1] = { role, parts: [{ text }] }
    } else {
      cleaned.push({ role, parts: [{ text }] })
    }
  }
  // Never end history on a dangling 'user' turn because we are about to append the new userTurn
  if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === 'user') {
    cleaned.pop()
  }
  return cleaned
}

function validateAndCollectCalls(calls: FunctionCall[]): {
  mutations: SceneMutation[]
  validationErrors: { call: FunctionCall; error: string }[]
  responseParts: Part[]
} {
  const mutations: SceneMutation[] = []
  const validationErrors: { call: FunctionCall; error: string }[] = []
  const responseParts: Part[] = []

  for (const call of calls) {
    const name = call.name ?? ''
    const result = validateToolCall(name, call.args)
    if (result.ok) {
      mutations.push(result.mutation)
      responseParts.push({
        functionResponse: {
          id: call.id,
          name,
          response: { ok: true }
        }
      })
    } else {
      validationErrors.push({ call, error: result.error })
      responseParts.push({
        functionResponse: {
          id: call.id,
          name,
          response: { error: `Zod schema validation failed: ${result.error}` }
        }
      })
    }
  }

  return { mutations, validationErrors, responseParts }
}

export async function verifyGeminiApiKey(
  apiKey: string,
  model: GeminiModelId
): Promise<{ ok: boolean; error?: string }> {
  const trimmed = apiKey.trim()
  if (!trimmed) {
    return { ok: false, error: 'API key cannot be empty.' }
  }
  try {
    const ai = new GoogleGenAI({ apiKey: trimmed })
    await ai.models.generateContent({
      model,
      contents: 'Reply with OK.',
      config: {
        maxOutputTokens: 8
      }
    })
    return { ok: true }
  } catch (err) {
    const parsed = parseApiError(err)
    return { ok: false, error: parsed.message }
  }
}

export function abortGeminiRequest(requestId: string): void {
  const session = activeSessions.get(requestId)
  if (session) {
    session.controller.abort()
    activeSessions.delete(requestId)
  }
}

async function generateWithTools(
  ai: GoogleGenAI,
  model: GeminiModelId,
  contents: Content[],
  abortSignal: AbortSignal
) {
  return ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.3,
      tools: [{ functionDeclarations: GEMINI_FUNCTION_DECLARATIONS }],
      abortSignal
    }
  })
}

export async function runGeminiPrompt(payload: {
  requestId: string
  message: string
  sceneSnapshot: SceneSnapshot
  history: Pick<ChatMessage, 'role' | 'text'>[]
  enableVisionCritique: boolean
}): Promise<AiTurnResponse> {
  cleanupExpiredSessions()

  const apiKey = getDecryptedApiKey()
  if (!apiKey) {
    return {
      ok: false,
      requestId: payload.requestId,
      text: '',
      mutations: [],
      affectedObjectNames: [],
      error: 'Gemini API key is not configured. Please open Settings and add your key.'
    }
  }

  const model = getSelectedModel()
  const controller = new AbortController()
  const ai = new GoogleGenAI({ apiKey })

  const recentHistory = sanitizeHistory(payload.history)

  const userTurn: Content = {
    role: 'user',
    parts: [
      {
        text: `${formatSnapshotPrompt(payload.sceneSnapshot)}\n\nUser request: ${payload.message}`
      }
    ]
  }

  const contents: Content[] = [...recentHistory, userTurn]
  activeSessions.set(payload.requestId, {
    contents,
    model,
    controller,
    createdAt: Date.now()
  })

  try {
    let response = await generateWithTools(ai, model, contents, controller.signal)
    if (response.promptFeedback?.blockReason) {
      activeSessions.delete(payload.requestId)
      return {
        ok: false,
        requestId: payload.requestId,
        text: '',
        mutations: [],
        affectedObjectNames: [],
        error: `Request blocked by Gemini safety filter (${response.promptFeedback.blockReason}).`
      }
    }

    let candidate = response.candidates?.[0]
    let modelContent = candidate?.content
    if (modelContent && modelContent.parts && modelContent.parts.length > 0) {
      contents.push(modelContent)
    }

    let calls = response.functionCalls ?? []
    let collected = validateAndCollectCalls(calls)
    let retriedOnce = false

    // Retry once if Gemini emitted malformed/empty output with no text and no tool calls
    if (calls.length === 0 && !response.text?.trim()) {
      retriedOnce = true
      const reason = candidate?.finishReason ?? 'EMPTY_RESPONSE'
      contents.push({
        role: 'user',
        parts: [
          {
            text: `Your previous response returned no text and no tool calls (${reason}). Please execute the user's request now using the provided 3D scene tools (create_math_object, update_object, set_environment, etc.), or explain clearly if something is impossible.`
          }
        ]
      })

      response = await generateWithTools(ai, model, contents, controller.signal)
      candidate = response.candidates?.[0]
      modelContent = candidate?.content
      if (modelContent && modelContent.parts && modelContent.parts.length > 0) {
        contents.push(modelContent)
      }
      calls = response.functionCalls ?? []
      collected = validateAndCollectCalls(calls)
    }

    // At most 1 automatic schema self-healing retry if any tool call failed Zod validation
    if (collected.validationErrors.length > 0 && !retriedOnce) {
      const errorSummary = collected.validationErrors
        .map((e) => `${e.call.name}: ${e.error}`)
        .join(' | ')
      contents.push({
        role: 'user',
        parts: [
          ...collected.responseParts,
          {
            text: `One or more tool calls failed Zod validation (${errorSummary}). Fix ONLY the failed tool calls and re-issue them with valid parameter arrays and types.`
          }
        ]
      })

      response = await generateWithTools(ai, model, contents, controller.signal)
      candidate = response.candidates?.[0]
      modelContent = candidate?.content
      if (modelContent && modelContent.parts && modelContent.parts.length > 0) {
        contents.push(modelContent)
      }

      calls = response.functionCalls ?? []
      const retryCollected = validateAndCollectCalls(calls)

      if (retryCollected.validationErrors.length > 0) {
        const firstErr = retryCollected.validationErrors[0].error
        activeSessions.delete(payload.requestId)
        return {
          ok: false,
          requestId: payload.requestId,
          text: '',
          mutations: [],
          affectedObjectNames: [],
          error: `Gemini produced invalid tool parameters even after retry: ${firstErr}`
        }
      }

      collected = {
        mutations: [...collected.mutations, ...retryCollected.mutations],
        validationErrors: [],
        responseParts: retryCollected.responseParts
      }
    } else if (collected.validationErrors.length > 0) {
      const firstErr = collected.validationErrors[0].error
      activeSessions.delete(payload.requestId)
      return {
        ok: false,
        requestId: payload.requestId,
        text: '',
        mutations: [],
        affectedObjectNames: [],
        error: `Gemini produced invalid tool parameters: ${firstErr}`
      }
    }

    const replyText = response.text?.trim() ?? ''
    if (!replyText && collected.mutations.length === 0) {
      const reason = candidate?.finishReason ?? 'UNKNOWN'
      activeSessions.delete(payload.requestId)
      return {
        ok: false,
        requestId: payload.requestId,
        text: '',
        mutations: [],
        affectedObjectNames: [],
        error: `Gemini returned an empty response (finishReason: ${reason}) with no scene changes. Try rephrasing or switching models in Settings.`
      }
    }

    // Acknowledge tool responses in session history for potential vision critique follow-up
    if (collected.responseParts.length > 0) {
      contents.push({
        role: 'user',
        parts: collected.responseParts
      })
    }

    const hasGeometryMutation = collected.mutations.some(
      (m) =>
        m.type === 'create_math_object' ||
        (m.type === 'update_object' && Boolean(m.args.replaceRootNode || m.args.position || m.args.rotation || m.args.scale))
    )

    const needsCritique = payload.enableVisionCritique && hasGeometryMutation

    if (!needsCritique) {
      activeSessions.delete(payload.requestId)
    }

    return {
      ok: true,
      requestId: payload.requestId,
      text: replyText || 'Applied scene updates.',
      mutations: collected.mutations,
      affectedObjectNames: extractAffectedNames(collected.mutations),
      needsCritique
    }
  } catch (err) {
    activeSessions.delete(payload.requestId)
    const parsed = parseApiError(err)
    return {
      ok: false,
      requestId: payload.requestId,
      text: '',
      mutations: [],
      affectedObjectNames: [],
      error: parsed.message,
      aborted: parsed.aborted,
      rateLimitRetrySeconds: parsed.rateLimitRetrySeconds
    }
  }
}

export async function runVisionCritique(payload: {
  requestId: string
  compositeImageBase64: string
  sceneSnapshot: SceneSnapshot
  passNumber: number
  maxPasses: number
}): Promise<AiTurnResponse> {
  const apiKey = getDecryptedApiKey()
  if (!apiKey) {
    activeSessions.delete(payload.requestId)
    return {
      ok: false,
      requestId: payload.requestId,
      text: '',
      mutations: [],
      affectedObjectNames: [],
      error: 'Gemini API key missing.'
    }
  }

  const existing = activeSessions.get(payload.requestId)
  const model = existing?.model ?? getSelectedModel()
  const controller = existing?.controller ?? new AbortController()
  const contents: Content[] = existing?.contents ?? []

  if (!existing) {
    activeSessions.set(payload.requestId, {
      contents,
      model,
      controller,
      createdAt: Date.now()
    })
  }

  const base64Data = payload.compositeImageBase64.replace(/^data:image\/\w+;base64,/, '')

  contents.push({
    role: 'user',
    parts: [
      {
        inlineData: {
          mimeType: 'image/jpeg',
          data: base64Data
        }
      },
      {
        text: `Vision Critique Pass ${payload.passNumber}/${payload.maxPasses}:
Attached is a dual-angle 768x384 contact sheet (left: front-isometric, right: elevated opposite 3/4 view) of the updated scene.
Updated ${formatSnapshotPrompt(payload.sceneSnapshot)}

Inspect the rendered image carefully for:
- Floating parts, detached legs, or gaps between stacked objects
- Reversed orientations, upside-down parts, or unintended overlapping/interpenetrating geometry
- Bad proportions or objects sunk into the floor

If everything looks grounded, connected, and accurate, make NO tool calls and briefly summarize what you verified.
Otherwise, issue update_object calls (using exact IDs from SceneSnapshot) to fix the defects.`
      }
    ]
  })

  const ai = new GoogleGenAI({ apiKey })

  try {
    let response = await generateWithTools(ai, model, contents, controller.signal)
    let modelContent = response.candidates?.[0]?.content
    if (modelContent) contents.push(modelContent)

    let calls = response.functionCalls ?? []
    let collected = validateAndCollectCalls(calls)

    if (collected.validationErrors.length > 0) {
      contents.push({
        role: 'user',
        parts: [
          ...collected.responseParts,
          { text: 'Fix ONLY the failed tool calls with valid Zod schema parameters.' }
        ]
      })
      response = await generateWithTools(ai, model, contents, controller.signal)
      modelContent = response.candidates?.[0]?.content
      if (modelContent) contents.push(modelContent)

      calls = response.functionCalls ?? []
      const retryCollected = validateAndCollectCalls(calls)
      if (retryCollected.validationErrors.length > 0) {
        activeSessions.delete(payload.requestId)
        return {
          ok: false,
          requestId: payload.requestId,
          text: '',
          mutations: [],
          affectedObjectNames: [],
          error: `Critique patch failed schema validation: ${retryCollected.validationErrors[0].error}`
        }
      }
      collected = {
        mutations: [...collected.mutations, ...retryCollected.mutations],
        validationErrors: [],
        responseParts: retryCollected.responseParts
      }
    }

    if (collected.responseParts.length > 0) {
      contents.push({
        role: 'user',
        parts: collected.responseParts
      })
    }

    const morePassesRemaining =
      collected.mutations.length > 0 && payload.passNumber < payload.maxPasses
    if (!morePassesRemaining) {
      activeSessions.delete(payload.requestId)
    }

    return {
      ok: true,
      requestId: payload.requestId,
      text:
        response.text?.trim() ||
        (collected.mutations.length > 0
          ? `Applied ${collected.mutations.length} visual refinement(s).`
          : 'Visual check passed — geometry is grounded and aligned.'),
      mutations: collected.mutations,
      affectedObjectNames: extractAffectedNames(collected.mutations),
      needsCritique: morePassesRemaining
    }
  } catch (err) {
    activeSessions.delete(payload.requestId)
    const parsed = parseApiError(err)
    return {
      ok: false,
      requestId: payload.requestId,
      text: '',
      mutations: [],
      affectedObjectNames: [],
      error: parsed.message,
      aborted: parsed.aborted,
      rateLimitRetrySeconds: parsed.rateLimitRetrySeconds
    }
  }
}
