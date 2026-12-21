// Client de l'Edge Function kora-chat (conversations et réponses de Kora).

const configured = import.meta.env.VITE_KORA_API_URL
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
export const koraApiUrl: string = configured || (supabaseUrl ? `${supabaseUrl}/functions/v1/kora-chat` : '')

export type KoraConversation = { id: string; title: string; status: string; created_at: string; updated_at: string }
export type KoraMessage = { id: string; role: 'user' | 'assistant'; content: string; status: string; created_at: string }
export type KoraSource = { title?: string; provider?: string; url?: string | null }
export type KoraExchange = {
  user_message: KoraMessage
  assistant_message: KoraMessage
  knowledge: { release_version: number | null; sources: KoraSource[] }
}

export class KoraApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

async function call<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  if (!koraApiUrl) throw new KoraApiError(503, 'Kora n’est pas configurée sur cette publication.')
  let response: Response
  try {
    response = await fetch(`${koraApiUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ? { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY } : {}),
        ...init.headers,
      },
    })
  } catch {
    throw new KoraApiError(0, 'Connexion à Kora impossible. Vérifiez votre réseau.')
  }
  if (!response.ok) {
    let detail = `Erreur ${response.status}`
    try {
      const body = await response.json() as { detail?: string }
      if (typeof body.detail === 'string') detail = body.detail
    } catch { /* Réponse non JSON. */ }
    throw new KoraApiError(response.status, detail)
  }
  return response.json() as Promise<T>
}

export const listConversations = (token: string) => call<KoraConversation[]>('/conversations', token)
export const createConversation = (token: string, title: string) =>
  call<KoraConversation>('/conversations', token, { method: 'POST', body: JSON.stringify({ title: title.slice(0, 120) }) })
export const listMessages = (token: string, id: string) => call<KoraMessage[]>(`/conversations/${id}/messages`, token)
export const sendMessage = (token: string, id: string, content: string) =>
  call<KoraExchange>(`/conversations/${id}/messages`, token, { method: 'POST', body: JSON.stringify({ content }) })
