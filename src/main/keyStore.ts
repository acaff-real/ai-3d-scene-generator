import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { DEFAULT_GEMINI_MODEL, type ApiKeyStatus, type GeminiModelId } from '@shared/types'

interface StoredKeyConfig {
  encryptedKeyBase64?: string
  model: GeminiModelId
}

const VALID_MODELS = new Set<GeminiModelId>([
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.1-pro-preview',
  'gemini-4-argon'
])

/** Session-only fallback if OS keyring encryption is unavailable (never persisted to disk). */
let sessionOnlyKey: string | null = null

function getConfigPath(): string {
  return join(app.getPath('userData'), 'gemini-config.json')
}

function readConfig(): StoredKeyConfig {
  const filePath = getConfigPath()
  if (!existsSync(filePath)) {
    return { model: DEFAULT_GEMINI_MODEL }
  }
  try {
    const raw = readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<StoredKeyConfig>
    const model =
      parsed.model && VALID_MODELS.has(parsed.model) ? parsed.model : DEFAULT_GEMINI_MODEL
    return {
      encryptedKeyBase64:
        typeof parsed.encryptedKeyBase64 === 'string' ? parsed.encryptedKeyBase64 : undefined,
      model
    }
  } catch {
    return { model: DEFAULT_GEMINI_MODEL }
  }
}

function writeConfig(config: StoredKeyConfig): void {
  const filePath = getConfigPath()
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
}

export function getApiKeyStatus(): ApiKeyStatus {
  const encryptionAvailable = safeStorage.isEncryptionAvailable()
  const config = readConfig()
  const hasStoredKey = Boolean(config.encryptedKeyBase64 && encryptionAvailable)
  const configured = hasStoredKey || Boolean(sessionOnlyKey)

  return {
    configured,
    model: config.model,
    encryptionAvailable,
    warning: encryptionAvailable
      ? undefined
      : 'OS keyring encryption (safeStorage) is unavailable in this environment. Keys are kept in memory for this session only and will not be written to disk.'
  }
}

export function getDecryptedApiKey(): string | null {
  if (sessionOnlyKey) return sessionOnlyKey
  if (!safeStorage.isEncryptionAvailable()) return null
  const config = readConfig()
  if (!config.encryptedKeyBase64) return null
  try {
    const buf = Buffer.from(config.encryptedKeyBase64, 'base64')
    return safeStorage.decryptString(buf)
  } catch {
    return null
  }
}

export function getSelectedModel(): GeminiModelId {
  return readConfig().model
}

export function saveApiKeyAndModel(apiKey: string, model: GeminiModelId): { ok: boolean; warning?: string } {
  const trimmed = apiKey.trim()
  const safeModel = VALID_MODELS.has(model) ? model : DEFAULT_GEMINI_MODEL

  if (!safeStorage.isEncryptionAvailable()) {
    sessionOnlyKey = trimmed
    writeConfig({ model: safeModel })
    return {
      ok: true,
      warning:
        'OS keyring encryption is unavailable; your key is active for this session only and not saved to disk.'
    }
  }

  const encrypted = safeStorage.encryptString(trimmed)
  sessionOnlyKey = null
  writeConfig({
    encryptedKeyBase64: encrypted.toString('base64'),
    model: safeModel
  })
  return { ok: true }
}

export function saveSelectedModel(model: GeminiModelId): void {
  const safeModel = VALID_MODELS.has(model) ? model : DEFAULT_GEMINI_MODEL
  const config = readConfig()
  writeConfig({
    ...config,
    model: safeModel
  })
}

export function clearApiKey(): void {
  sessionOnlyKey = null
  const filePath = getConfigPath()
  if (existsSync(filePath)) {
    try {
      const config = readConfig()
      if (config.encryptedKeyBase64) {
        writeConfig({ model: config.model })
      } else {
        unlinkSync(filePath)
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}
