// Fournisseurs de génération : Gemini (API REST) ou simulation explicite.

export class LlmError extends Error {}

export type LlmResult = { text: string; inputTokens: number | null; outputTokens: number | null }
export type LlmProvider = { name: string; model: string; generate: (system: string, user: string) => Promise<LlmResult> }

export const MOCK_REPLY = '[SIMULATION — aucun modèle IA n’a été appelé. Configurez KORA_LLM_PROVIDER=gemini pour obtenir une vraie réponse.]'

export function mockProvider(): LlmProvider {
  return { name: 'mock', model: 'mock', generate: () => Promise.resolve({ text: MOCK_REPLY, inputTokens: null, outputTokens: null }) }
}

export function geminiProvider(apiKey: string, model: string, requestFetch: typeof fetch = fetch): LlmProvider {
  return {
    name: 'gemini',
    model,
    async generate(system, user) {
      let response: Response
      try {
        response = await requestFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: user }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: 4096 },
          }),
          signal: AbortSignal.timeout(60000),
        })
      } catch (error) {
        throw new LlmError(`Gemini injoignable (${(error as Error).name}).`)
      }
      if (!response.ok) throw new LlmError(`Gemini a répondu ${response.status}.`)
      const body = await response.json() as {
        candidates?: { content?: { parts?: { text?: string }[] } }[]
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }
      }
      const text = (body.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('').trim()
      if (!text) throw new LlmError('Réponse Gemini vide ou bloquée.')
      return { text, inputTokens: body.usageMetadata?.promptTokenCount ?? null, outputTokens: body.usageMetadata?.candidatesTokenCount ?? null }
    },
  }
}
