import {
  GoogleGenAI,
  type Content,
  type FunctionCall,
  type GenerateContentResponse,
  type Part
} from '@google/genai'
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

const SYSTEM_INSTRUCTION = `You are Shring3d AI, an expert procedural 3D architect and spatial designer.
You construct 3D objects and environments using mathematical primitives, Lathe, Extrude, Tube, Heightfield, CSG booleans, and procedural PBR materials via tool calls.

STRICT COORDINATE, OBJECT SEPARATION, CURVED GEOMETRY & LIGHTING RULES:
1. ONE DISTINCT OBJECT PER create_math_object CALL:
   - Whenever the user asks for multiple items (e.g. "a wooden table with a hollowed-out glass bowl on top", "a desk with a lamp", "a couch and coffee table"), ALWAYS issue SEPARATE parallel create_math_object calls — one for the table, a second for the bowl, etc.
   - NEVER bundle separate props/items (like a bowl, vase, lamp, kettle, or flower) inside the furniture object's rootNode group! Each item must be its own SceneObject so the user can select, move, duplicate, and export it independently.
2. Right-handed Y-up coordinate system, 1 unit = 1 meter, ground plane is y = 0.
   - Every object's rootNode bounding box min-Y is automatically shifted so its lowest point sits on y = 0 when object position[1] = 0.
   - To place object B ON TOP OF object A, calculate A's exact top height (e.g. legs 0.72m + tabletop thickness 0.04m = 0.76m) and set B's position[1] = 0.76 so B's bottom sits flush on A's top surface with zero sinking or floating!
   - Inside a single object's group (such as a table's 4 legs + tabletop), child position[y] offsets are relative to the node's local origin; ensure legs touch the underside of the tabletop with zero gaps.
3. Local primitive axes, parameter order & Euler rotation [x, y, z] in RADIANS:
   - box: params [width, height, depth] (height is params[1]).
   - cylinder: params [radiusTop, radiusBottom, height, radialSegments] — HEIGHT IS params[2] (3rd number), NOT params[1]! Example vertical 0.72m table leg: [0.03, 0.03, 0.72, 24] (NEVER [0.03, 0.72, 0.03], which makes a giant flat disc!). For square wooden legs, box [0.05, 0.72, 0.05] is also great.
   - cylinder, cone, capsule, lathe: vertical along local Y axis.
   - torus: ring lies in local XY plane (hole faces Z). Rotate [0, Math.PI/2, 0] to face X, or [Math.PI/2, 0, 0] to lie flat horizontally on XZ.
   - extrude: 2D [x, y] contour extruded along +Z by depth. Rotate [-Math.PI/2, 0, 0] if laying flat horizontally.
   - tube: 3D CatmullRom spline through [x, y, z] curvePoints.
4. Modeling smooth ROUND & CURVED objects cleanly:
   - Always use high segment counts for curved surfaces (32-64 segments on sphere, cylinder, cone, lathe, tube, torus). Never use low segment counts on round vessels or furniture!
   - For kettles, mugs, bowls, vases, goblets, lampshades, and bottles: prefer a 'lathe' body with 8-16 smooth [radius, y] profile points (e.g. closed bottom [0, 0] -> rounded belly -> neck -> rim) and segments: 48, paired with 'tube' curves for smooth S-curved spouts, handles, and gooseneck lamp arms!
   - For upholstered furniture (couches, armchairs, cushions, bolsters): combine beveled 'extrude' profiles ('bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03') with 'capsule' cushions/armrests rather than sharp boxy slabs.
5. CSG subtract/union/intersect work cleanly on closed solid meshes (box, cylinder, sphere, cone). Always ensure the target cutter extends slightly past the surface it cuts to avoid coplanar z-fighting.
6. Lighting & Atmosphere:
   - Use set_environment({ lights: [...], sunPosition, sunColor, sunIntensity, ambientIntensity, preset }) to place real light sources!
   - Point and spot lights use physically-based inverse-square decay (decay = 2): use intensity 20-80 for warm overhead pendant/ceiling lights or floor lamps (e.g. { type: 'point', position: [0, 2.2, 0], color: '#ffcf96', intensity: 45, distance: 12, castShadow: true }).
   - For visible light fixtures (pendant lamps, bulbs), also give the bulb node emissive color + emissiveIntensity >= 2 so it visibly glows and casts local light.
7. Never invent object IDs for update_object or delete_object — always read exact IDs from SceneSnapshot. When the user @mentions specific objects (e.g. @[Name] or listed under Targeted Objects), modify or delete those exact IDs rather than spawning duplicates unless asked to add another copy.
8. Always execute requested additions, edits, or lighting changes by calling the appropriate tools (never reply "Done." without calling tools).
9. Issue ALL required tool calls for the user's request TOGETHER in one parallel turn (never call only set_environment or clear_scene when the user also asked to build, add, or edit 3D objects).
10. Be concise in your final text explanation.`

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

function extractTextFromResponse(response: GenerateContentResponse): string {
  const parts = response.candidates?.[0]?.content?.parts ?? []
  let out = ''
  for (const part of parts) {
    if (typeof part.text === 'string' && !part.thought) {
      out += part.text
    }
  }
  return out.trim()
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

function normalizeModelContent(modelContent: Content): Content {
  if (!modelContent.parts || modelContent.parts.length === 0) return modelContent

  let seenFunctionCall = false
  const normalizedParts: Part[] = modelContent.parts.map((part) => {
    const raw = part as Record<string, unknown>
    const existingSig =
      part.thoughtSignature ?? (raw.thought_signature as string | undefined)

    if (part.functionCall) {
      const isFirstFunctionCall = !seenFunctionCall
      seenFunctionCall = true
      if (existingSig) {
        return part.thoughtSignature ? part : { ...part, thoughtSignature: existingSig }
      }
      // Gemini 3+ requires thoughtSignature on at least the first functionCall part
      if (isFirstFunctionCall) {
        return { ...part, thoughtSignature: 'skip_thought_signature_validator' }
      }
    } else if (existingSig && !part.thoughtSignature) {
      return { ...part, thoughtSignature: existingSig }
    }

    return part
  })

  return {
    ...modelContent,
    role: modelContent.role ?? 'model',
    parts: normalizedParts
  }
}

function pushModelContent(contents: Content[], modelContent: Content | undefined): void {
  if (modelContent && modelContent.parts && modelContent.parts.length > 0) {
    contents.push(normalizeModelContent(modelContent))
  }
}

function appendUserParts(contents: Content[], parts: Part[]): void {
  if (parts.length === 0) return
  const last = contents[contents.length - 1]
  if (last && last.role === 'user') {
    last.parts = [...(last.parts ?? []), ...parts]
  } else {
    contents.push({ role: 'user', parts })
  }
}

function backfillMissingThoughtSignatures(contents: Content[]): boolean {
  let changed = false
  for (const turn of contents) {
    if (!turn.parts) continue
    turn.parts = turn.parts.map((part) => {
      if (part.functionCall && !part.thoughtSignature) {
        changed = true
        return { ...part, thoughtSignature: 'skip_thought_signature_validator' }
      }
      return part
    })
  }
  return changed
}

async function generateWithTools(
  ai: GoogleGenAI,
  model: GeminiModelId,
  contents: Content[],
  abortSignal: AbortSignal
) {
  try {
    return await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.3,
        tools: [{ functionDeclarations: GEMINI_FUNCTION_DECLARATIONS }],
        abortSignal
      }
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes('thought_signature') && backfillMissingThoughtSignatures(contents)) {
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
    throw err
  }
}

export async function runGeminiPrompt(payload: {
  requestId: string
  message: string
  sceneSnapshot: SceneSnapshot
  history: Pick<ChatMessage, 'role' | 'text'>[]
  enableVisionCritique: boolean
  mentionedObjectIds?: string[]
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

  const mentionedSet = new Set(payload.mentionedObjectIds ?? [])
  const targetedObjects = payload.sceneSnapshot.objects.filter((o) => mentionedSet.has(o.id))
  const targetedSection =
    targetedObjects.length > 0
      ? `\n\nTargeted (@mentioned) Objects — edit/inspect these exact IDs (note: imported GLB objects cannot use replaceRootNode; transform them or place new procedural objects relative to their boundingBox):\n${JSON.stringify(targetedObjects)}`
      : ''

  const userTurn: Content = {
    role: 'user',
    parts: [
      {
        text: `${formatSnapshotPrompt(payload.sceneSnapshot)}${targetedSection}\n\nUser request: ${payload.message}`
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
    pushModelContent(contents, candidate?.content)

    let calls = response.functionCalls ?? []
    let collected = validateAndCollectCalls(calls)
    let retriedOnce = false

    // Retry once if Gemini emitted malformed/empty output with no text and no tool calls
    if (calls.length === 0 && !extractTextFromResponse(response)) {
      retriedOnce = true
      const reason = candidate?.finishReason ?? 'EMPTY_RESPONSE'
      appendUserParts(contents, [
        {
          text: `Your previous response returned no text and no tool calls (${reason}). Please execute the user's request now using the provided 3D scene tools (create_math_object, update_object, set_environment, etc.), or explain clearly if something is impossible.`
        }
      ])

      response = await generateWithTools(ai, model, contents, controller.signal)
      candidate = response.candidates?.[0]
      pushModelContent(contents, candidate?.content)
      calls = response.functionCalls ?? []
      collected = validateAndCollectCalls(calls)
    }

    // At most 1 automatic schema self-healing retry if any tool call failed Zod validation
    if (collected.validationErrors.length > 0 && !retriedOnce) {
      const errorSummary = collected.validationErrors
        .map((e) => `${e.call.name}: ${e.error}`)
        .join(' | ')
      appendUserParts(contents, [
        ...collected.responseParts,
        {
          text: `One or more tool calls failed Zod validation (${errorSummary}). Fix ONLY the failed tool calls and re-issue them with valid parameter arrays and types.`
        }
      ])

      response = await generateWithTools(ai, model, contents, controller.signal)
      candidate = response.candidates?.[0]
      pushModelContent(contents, candidate?.content)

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

    // Acknowledge tool responses in session history
    appendUserParts(contents, collected.responseParts)

    // If Gemini only ran set_environment / clear_scene when the user asked to build/edit objects,
    // follow up once with the tool response so it completes the geometry calls in the same turn.
    const hasObjectMutation = collected.mutations.some(
      (m) =>
        m.type === 'create_math_object' ||
        m.type === 'update_object' ||
        m.type === 'delete_object'
    )
    const promptAsksForObjectWork =
      /\b(build|create|add|make|spawn|place|put|generate|design|model|table|chair|couch|sofa|desk|lamp|vase|bowl|kettle|cup|mug|flower|arch|house|room|tree|object|move|resize|scale|rotate|delete|remove)\b/i.test(
        payload.message
      )

    if (!hasObjectMutation && collected.mutations.length > 0 && promptAsksForObjectWork) {
      appendUserParts(contents, [
        {
          text: 'You updated the environment/scene, but did not create or edit the 3D objects requested by the user. Now issue the create_math_object / update_object tool calls to complete the user request.'
        }
      ])

      response = await generateWithTools(ai, model, contents, controller.signal)
      candidate = response.candidates?.[0]
      pushModelContent(contents, candidate?.content)

      const followCalls = response.functionCalls ?? []
      let followCollected = validateAndCollectCalls(followCalls)

      if (followCollected.validationErrors.length > 0) {
        const errorSummary = followCollected.validationErrors
          .map((e) => `${e.call.name}: ${e.error}`)
          .join(' | ')
        appendUserParts(contents, [
          ...followCollected.responseParts,
          {
            text: `Fix ONLY the failed tool calls (${errorSummary}) with valid Zod schema parameters.`
          }
        ])
        response = await generateWithTools(ai, model, contents, controller.signal)
        candidate = response.candidates?.[0]
        pushModelContent(contents, candidate?.content)
        const retryFollow = validateAndCollectCalls(response.functionCalls ?? [])
        if (retryFollow.validationErrors.length === 0) {
          followCollected = {
            mutations: [...followCollected.mutations, ...retryFollow.mutations],
            validationErrors: [],
            responseParts: retryFollow.responseParts
          }
        }
      }

      if (followCollected.mutations.length > 0) {
        collected = {
          mutations: [...collected.mutations, ...followCollected.mutations],
          validationErrors: [],
          responseParts: followCollected.responseParts
        }
        appendUserParts(contents, followCollected.responseParts)
      }
    }

    const replyText = extractTextFromResponse(response)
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

  appendUserParts(contents, [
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
- Objects sinking into surfaces below them (if B sits on A, set B's position[1] = A's boundingBox.max[1])
- Oversized flat discs where thin vertical furniture legs should be (caused by putting height in cylinder params[1] instead of params[2])
- Reversed orientations, upside-down parts, or unintended overlapping/interpenetrating geometry
- Bad proportions or objects sunk into the floor

If everything looks grounded, connected, and accurate, make NO tool calls and briefly summarize what you verified.
Otherwise, issue update_object calls (using exact IDs from SceneSnapshot) to fix the defects.`
    }
  ])

  const ai = new GoogleGenAI({ apiKey })

  try {
    let response = await generateWithTools(ai, model, contents, controller.signal)
    pushModelContent(contents, response.candidates?.[0]?.content)

    let calls = response.functionCalls ?? []
    let collected = validateAndCollectCalls(calls)

    if (collected.validationErrors.length > 0) {
      appendUserParts(contents, [
        ...collected.responseParts,
        { text: 'Fix ONLY the failed tool calls with valid Zod schema parameters.' }
      ])
      response = await generateWithTools(ai, model, contents, controller.signal)
      pushModelContent(contents, response.candidates?.[0]?.content)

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

    appendUserParts(contents, collected.responseParts)

    const morePassesRemaining =
      collected.mutations.length > 0 && payload.passNumber < payload.maxPasses
    if (!morePassesRemaining) {
      activeSessions.delete(payload.requestId)
    }

    return {
      ok: true,
      requestId: payload.requestId,
      text:
        extractTextFromResponse(response) ||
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
