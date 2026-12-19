import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import Brand from './components/Brand'
import { isProposal, RichMessage } from './components/RichMessage'
import { supabase } from './lib/supabase'
import {
  createConversation, KoraApiError, koraApiUrl, listConversations, listMessages, sendMessage,
  type KoraConversation, type KoraSource,
} from './lib/kora'

type Message = { id: string; role: 'user' | 'assistant'; text: string; sources?: KoraSource[]; mode?: 'demo' }

const MAX_LENGTH = 2000

// Impression d'une seule proposition (Enregistrer au format PDF dans la fenêtre d'impression).
function printMessage(id: string) {
  const target = document.getElementById(id)
  if (!target) return
  target.classList.add('print-target')
  document.body.classList.add('print-one')
  const reset = () => {
    target.classList.remove('print-target')
    document.body.classList.remove('print-one')
    window.removeEventListener('afterprint', reset)
  }
  window.addEventListener('afterprint', reset)
  window.print()
}
const DEMO_REPLY = 'Mode démonstration : Kora n’est pas configurée sur cette publication. Votre message reste dans ce navigateur.'

function useSession() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!supabase) { setReady(true); return }
    void supabase.auth.getSession().then(({ data }) => setSession(data.session)).catch(() => setSession(null)).finally(() => setReady(true))
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])
  return { session, ready }
}

function KoraLogin() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  async function login(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setBusy(true); setError(''); setNotice('')
    try {
      const { error: failure } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (failure) setError('Connexion impossible. Vérifie ton adresse et ton mot de passe.')
    } catch { setError('Le service de connexion est indisponible.') }
    finally { setBusy(false) }
  }
  async function sendLink() {
    if (!supabase || !email.trim()) { setError('Saisis ton adresse e-mail.'); return }
    setBusy(true); setError(''); setNotice('')
    try {
      const { error: failure } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: false, emailRedirectTo: window.location.origin + '/#/' } })
      if (failure) setError('Envoi impossible. Vérifie que ton compte existe.')
      else setNotice('Si ce compte existe, un lien de connexion arrive par e-mail.')
    } catch { setError('Le service de connexion est indisponible.') }
    finally { setBusy(false) }
  }
  return <form className="kora-login stacked-form" onSubmit={login}>
    <strong>Connecte-toi pour discuter avec Kora</strong>
    <label>Adresse e-mail<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></label>
    <label>Mot de passe<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" /></label>
    <button className="primary-button" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
    <button type="button" className="outline-button" disabled={busy} onClick={() => void sendLink()}>Recevoir un lien par e-mail</button>
    {notice && <p role="status">{notice}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </form>
}

export default function PublicKora() {
  const { session, ready } = useSession()
  const live = Boolean(supabase && koraApiUrl)
  const token = session?.access_token ?? ''
  const [conversations, setConversations] = useState<KoraConversation[]>([])
  const [current, setCurrent] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const refreshConversations = useCallback(async () => {
    if (!token) return
    try { setConversations(await listConversations(token)) } catch { /* La liste reste vide. */ }
  }, [token])

  useEffect(() => { void refreshConversations() }, [refreshConversations])
  useEffect(() => { if (!session) { setConversations([]); setCurrent(null); setMessages([]) } }, [session])

  function reset() { setCurrent(null); setMessages([]); setDraft(''); setError('') }

  async function open(id: string) {
    if (!token || busy) return
    setError(''); setCurrent(id); setMessages([])
    try {
      const rows = await listMessages(token, id)
      setMessages(rows.map((row) => ({ id: row.id, role: row.role, text: row.content })))
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Chargement impossible.') }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!text) { setError('Écris quelques mots pour commencer.'); return }
    if (text.length > MAX_LENGTH) { setError(`Le message doit contenir au plus ${MAX_LENGTH.toLocaleString('fr-FR')} caractères.`); return }
    setError(''); setDraft(''); setBusy(true)
    const pending: Message = { id: `local-${Date.now()}`, role: 'user', text }
    setMessages((list) => [...list, pending])
    if (!live) {
      await new Promise((resolve) => window.setTimeout(resolve, 450))
      setMessages((list) => [...list, { id: `demo-${Date.now()}`, role: 'assistant', text: DEMO_REPLY, mode: 'demo' }])
      setBusy(false)
      return
    }
    try {
      let id = current
      if (!id) {
        const created = await createConversation(token, text.replace(/\s+/g, ' ').slice(0, 60))
        id = created.id
        setCurrent(id)
      }
      const exchange = await sendMessage(token, id, text)
      setMessages((list) => [
        ...list.filter((message) => message.id !== pending.id),
        { id: exchange.user_message.id, role: 'user', text: exchange.user_message.content },
        { id: exchange.assistant_message.id, role: 'assistant', text: exchange.assistant_message.content, sources: exchange.knowledge.sources },
      ])
      void refreshConversations()
    } catch (failure) {
      const status = failure instanceof KoraApiError ? failure.status : 0
      if (status === 401) setError('Ta session a expiré. Reconnecte-toi.')
      else setError(failure instanceof Error ? failure.message : 'Envoi impossible.')
      if (status === 429 || status === 401 || status === 0) setMessages((list) => list.filter((message) => message.id !== pending.id))
    } finally { setBusy(false) }
  }

  const needsLogin = live && ready && !session
  return <div className="public-shell">
    <aside className="public-rail">
      <div className="rail-brand"><Brand compact /></div>
      <button className="rail-new" onClick={reset} disabled={busy}><span>＋</span> Nouvelle conversation</button>
      <div className="rail-section">
        <span>{session ? 'Vos conversations' : 'Cette session'}</span>
        {session ? (conversations.length
          ? <ul className="rail-conversations">{conversations.map((item) => <li key={item.id}>
            <button className={item.id === current ? 'active' : ''} onClick={() => void open(item.id)} disabled={busy}>{item.title}</button>
          </li>)}</ul>
          : <p>Aucune conversation pour l’instant.</p>)
          : <p>{live ? 'Connecte-toi pour enregistrer tes échanges.' : 'Les échanges de démonstration ne sont pas enregistrés.'}</p>}
      </div>
      <div className="rail-bottom">
        {session ? <span className="rail-account">{session.user.email}<button onClick={() => void supabase?.auth.signOut()}>Se déconnecter</button></span>
          : <span className="demo-status"><i /> Prototype en cours</span>}
        <a href="#/console">Espace équipe <span aria-hidden="true">↗</span></a>
      </div>
    </aside>
    <main className="public-main">
      <header className="public-top"><Brand /><span className="top-tag">{live ? 'Kora · IA générative' : 'Aperçu conversationnel'}</span></header>
      <div className="conversation-area">
        {messages.length === 0 ? <section className="empty-chat">
          <div className="empty-mark"><img src="/brand/kora-cloud.png" alt="" /></div>
          <span className="eyebrow">Kora · AI for Cloud</span>
          <h1>Parlons de votre<br /><em>projet cloud.</em></h1>
          <p>Décrivez votre contexte en quelques mots : Kora vous aide à formaliser votre besoin et à préparer vos choix entre AWS, Azure et Google Cloud.</p>
          {needsLogin ? <KoraLogin /> : <div className="starter-prompts" aria-label="Exemples de questions">
            {['Présenter mon besoin cloud', 'Identifier mes contraintes', 'Comprendre le futur dossier'].map((prompt) => <button key={prompt} onClick={() => setDraft(prompt)}>{prompt}<span aria-hidden="true">↗</span></button>)}
          </div>}
        </section> : <div className="message-list" aria-live="polite">
          {messages.map((message) => {
            const proposal = message.role === 'assistant' && !message.mode && isProposal(message.text)
            return <div className={`message message-${message.role}${proposal ? ' message-proposal' : ''}`} key={message.id} id={`message-${message.id}`}>
            <span className="message-avatar">{message.role === 'assistant' ? <img src="/brand/kora-cloud.png" alt="" /> : 'V'}</span>
            <div className="message-body">
              <div className="message-head">
                <strong>{message.role === 'assistant' ? (message.mode === 'demo' ? 'Kora · démonstration' : 'Kora') : 'Vous'}</strong>
                {proposal && <button type="button" className="message-print" onClick={() => printMessage(`message-${message.id}`)}>Exporter en PDF</button>}
              </div>
              {message.role === 'assistant' ? <RichMessage text={message.text} /> : <p>{message.text}</p>}
              {message.sources && message.sources.length > 0 && <ul className="message-sources" aria-label="Sources utilisées">
                {message.sources.map((source, index) => <li key={index}>{source.url ? <a href={source.url} target="_blank" rel="noreferrer noopener">{source.title}</a> : source.title}{source.provider ? ` · ${source.provider}` : ''}</li>)}
              </ul>}
            </div>
          </div>})}
          {busy && <div className="message message-assistant"><span className="message-avatar"><img src="/brand/kora-cloud.png" alt="" /></span><div><strong>Kora</strong><p className="typing">Préparation de la réponse <span>•••</span></p></div></div>}
        </div>}
      </div>
      <div className="composer-wrap"><form className="composer" onSubmit={submit}>
        <label className="sr-only" htmlFor="chat-message">Votre message</label>
        <textarea id="chat-message" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} placeholder={needsLogin ? 'Connecte-toi pour écrire à Kora…' : 'Décrivez votre projet ou posez une question…'} rows={2} maxLength={MAX_LENGTH + 1} disabled={busy || needsLogin || !ready} />
        <button type="submit" disabled={busy || needsLogin || !ready} aria-label="Envoyer le message">↑</button>
      </form><div className="composer-note"><span>{live ? 'Données fictives uniquement · ne partagez aucune information confidentielle' : 'Démo locale · aucun message transmis au serveur'}</span><span>{draft.length}/{MAX_LENGTH}</span></div>{error && <p className="form-error" role="alert">{error}</p>}</div>
    </main>
  </div>
}
