'use client';
import '@/styles/kayo.css';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, ImagePlus, Loader2, Mic, Send, Square, Trash2, Volume2, X, History, Plus } from 'lucide-react';
import { API_BASE, brandFetch, getBrandId, getCurrentUser, logout } from '@/lib/api';
import { capture } from '@/lib/posthog';
import { canListen, canSpeak, listen, speak, stopSpeaking } from '@/lib/kayoVoice';
import { suggestionsFor, KAYO_OPEN_EVENT, type KayoOpenDetail } from '@/lib/kayo';
import { KayoAvatar } from '@/components/kayo/Kayo';
import { useKayoMood } from '@/lib/useKayoMood';

interface Action { id: string; label: string; href?: string }
interface Proposal { id: string; action: string; summary: string; status: 'pending' | 'done' | 'failed' | 'expired' | 'dismissed'; needsNotPublishedCheck: boolean; result: string | null }
interface Msg { id: string; role: 'USER' | 'ASSISTANT'; content: string; actions: Action[]; attachments: { id: string; url: string }[]; proposals?: Proposal[]; pending?: boolean }
interface Convo { id: string; title: string | null; status: string; updatedAt: string }
interface Pending { id: string; url: string; name: string }

const MAX_BYTES = 4 * 1024 * 1024;
const statusOf = (e: unknown) => (e as { status?: number } | null)?.status;
const errorText = (e: unknown, fallback: string) => {
  // The rate limiter's own wording ("ThrottlerException: Too Many Requests") is not for people.
  if (statusOf(e) === 429 && e instanceof Error && /^ThrottlerException/i.test(e.message)) return 'That’s a lot of messages at once. Wait a minute, then try again.';
  return e instanceof Error && e.message ? e.message : fallback;
};
let localSeq = 0;

/**
 * Help with Kayo: a side panel available on every dashboard page. Kayo reads
 * the user's real account state on the server and explains it. He only
 * suggests changes; each runs only when the user presses Confirm. Closing
 * the panel never interrupts work.
 */
export default function KayoHelp() {
  const mood = useKayoMood();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [convoId, setConvoId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [history, setHistory] = useState<Convo[]>([]);
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<Pending[]>([]);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [confirmSupport, setConfirmSupport] = useState(false);
  const [supportState, setSupportState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [focusPostId, setFocusPostId] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const userEmail = getCurrentUser()?.email;

  // Agency pages switch client without a reload. Conversations belong to one
  // brand, so start fresh when the brand changes instead of sending the old
  // conversation to the new brand (which the server rightly refuses).
  const brandId = getBrandId();
  const [chatBrand, setChatBrand] = useState(brandId);
  if (brandId !== chatBrand) {
    setChatBrand(brandId);
    setConvoId(null); setMessages([]); setAttachments([]); setHistory([]); setError('');
    setSupportState('idle'); setConfirmSupport(false); setRemaining(null); setFocusPostId(null);
  }

  const close = useCallback(() => {
    setOpen(false);
    setConfirmSupport(false);
    // after the panel unmounts and the corner button shows again
    requestAnimationFrame(() => openerRef.current?.focus());
  }, []);

  // Other screens can open Kayo with a question (e.g. "Ask Kayo why" on a failed post).
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<KayoOpenDetail>).detail || {};
      openerRef.current = document.activeElement as HTMLElement | null;
      setOpen(true);
      setView('chat');
      if (detail.postId) setFocusPostId(detail.postId);
      if (detail.question) setText(detail.question);
      capture('kayo_opened', { from: detail.from || 'event' });
    };
    window.addEventListener(KAYO_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(KAYO_OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    queueMicrotask(() => inputRef.current?.focus());
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages, sending]);

  const ensureConversation = async (): Promise<string> => {
    if (convoId) return convoId;
    const c = await brandFetch<Convo>('/kayo/conversations', { method: 'POST', body: '{}' });
    setConvoId(c.id);
    return c.id;
  };

  const [listening, setListening] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const voiceKey = useSyncExternalStore(() => () => {}, () => `${canListen() ? 'L' : ''}${canSpeak() ? 'S' : ''}`, () => '');
  const voice = { listen: voiceKey.includes('L'), speak: voiceKey.includes('S') };
  const stopListenRef = useRef<(() => void) | null>(null);
  // Closing the panel or leaving the page ends any microphone or speech.
  useEffect(() => {
    if (!open) { stopListenRef.current?.(); stopSpeaking(); }
  }, [open]);
  useEffect(() => () => { stopListenRef.current?.(); stopSpeaking(); }, []);
  const toggleListen = () => {
    if (listening) { stopListenRef.current?.(); return; }
    setError('');
    stopSpeaking(); setSpeakingId(null);
    const base = text.trim();
    setListening(true);
    stopListenRef.current = listen({
      // Fills the box only; the person reads it and presses Send.
      onText: (heard) => setText((base ? `${base} ${heard}` : heard).slice(0, 2000)),
      onEnd: () => { setListening(false); stopListenRef.current = null; inputRef.current?.focus(); },
      onError: (message) => setError(message),
    });
  };
  const toggleSpeak = (m: Msg) => {
    if (speakingId === m.id) { stopSpeaking(); setSpeakingId(null); return; }
    setSpeakingId(m.id);
    speak(m.content, () => setSpeakingId((cur) => (cur === m.id ? null : cur)));
  };
  const [busyProposal, setBusyProposal] = useState<string | null>(null);
  const [checkedLive, setCheckedLive] = useState<Record<string, boolean>>({});
  const patchProposal = (id: string, patch: Partial<Proposal>) =>
    setMessages((ms) => ms.map((m) => (m.proposals ? { ...m, proposals: m.proposals.map((p) => (p.id === id ? { ...p, ...patch } : p)) } : m)));
  // Only a press of this button runs a change; nothing Kayo writes can.
  const decide = async (p: Proposal, confirm: boolean) => {
    if (busyProposal) return;
    setBusyProposal(p.id);
    setError('');
    try {
      await brandFetch(`/kayo/proposals/${encodeURIComponent(p.id)}/${confirm ? 'confirm' : 'dismiss'}`, {
        method: 'POST',
        body: JSON.stringify(confirm && p.needsNotPublishedCheck ? { confirmNotPublished: checkedLive[p.id] === true } : {}),
      });
      patchProposal(p.id, { status: confirm ? 'done' : 'dismissed' });
      capture('kayo_proposal', { action: p.action, confirmed: confirm });
    } catch (e) {
      const msg = errorText(e, 'That didn’t go through. Try again.');
      if (confirm && p.needsNotPublishedCheck && /Check TikTok first/i.test(msg)) setError(msg);
      else patchProposal(p.id, { status: 'failed', result: msg });
    } finally {
      setBusyProposal(null);
    }
  };

  const send = async (raw?: string) => {
    const body = (raw ?? text).trim();
    if ((!body && attachments.length === 0) || sending) return;
    setError('');
    setSending(true);
    const optimistic: Msg = { id: `local-${++localSeq}`, role: 'USER', content: body || '(screenshot)', actions: [], attachments: attachments.map((a) => ({ id: a.id, url: a.url })), pending: true };
    setMessages((m) => [...m, optimistic]);
    const sentAttachments = attachments;
    setText('');
    setAttachments([]);
    type SendResult = { message: Msg; reply: Msg; remainingToday: number; degraded: boolean };
    const post = (id: string) => brandFetch<SendResult>(`/kayo/conversations/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text: body, page: pathname, postId: focusPostId, attachmentIds: sentAttachments.map((a) => a.id) }),
    });
    try {
      let res: SendResult;
      try {
        res = await post(await ensureConversation());
      } catch (e) {
        // The conversation was deleted elsewhere or belongs to another brand:
        // start a new one and send once more (screenshots can't move across).
        if (statusOf(e) !== 404 || !convoId || sentAttachments.length > 0) throw e;
        const fresh = await brandFetch<Convo>('/kayo/conversations', { method: 'POST', body: '{}' });
        setConvoId(fresh.id);
        setMessages([]);
        res = await post(fresh.id);
      }
      setMessages((m) => [...m.filter((x) => x.id !== optimistic.id), res.message, res.reply]);
      setRemaining(res.remainingToday);
      setFocusPostId(null);
      capture('kayo_message_sent', { page: pathname, screenshot: sentAttachments.length > 0, degraded: res.degraded });
    } catch (e) {
      setMessages((m) => m.filter((x) => x.id !== optimistic.id));
      setText(body);
      setAttachments(sentAttachments);
      setError(errorText(e, 'Couldn’t reach Kayo. Try again.'));
    } finally {
      setSending(false);
    }
  };

  const attach = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setError('Attach a PNG, JPEG or WebP screenshot.'); return; }
    if (file.size > MAX_BYTES) { setError('That image is over 4 MB. Take a smaller screenshot and try again.'); return; }
    if (attachments.length >= 2) { setError('You can attach 2 screenshots per message.'); return; }
    setUploading(true);
    try {
      const id = await ensureConversation();
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/brands/${encodeURIComponent(getBrandId())}/kayo/conversations/${id}/attachments`, { method: 'POST', body: form, credentials: 'include' });
      if (res.status === 401) { void logout(); throw new Error('You’ve been signed out. Sign in again.'); }
      const data = await res.json().catch(() => null);
      if (!res.ok) throw Object.assign(new Error(data?.message || 'The screenshot didn’t upload. Try again.'), { status: res.status });
      setAttachments((a) => [...a, { id: data.id, url: data.url, name: file.name }]);
    } catch (e) {
      setError(errorText(e, 'The screenshot didn’t upload. Try again.'));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removeAttachment = (attachmentId: string) => {
    setAttachments((x) => x.filter((y) => y.id !== attachmentId));
    if (convoId) void brandFetch(`/kayo/conversations/${convoId}/attachments/${attachmentId}`, { method: 'DELETE' }).catch(() => undefined);
  };

  const openHistory = async () => {
    setView('history');
    try { setHistory(await brandFetch<Convo[]>('/kayo/conversations')); } catch { setHistory([]); }
  };

  const resume = async (id: string) => {
    try {
      const c = await brandFetch<{ id: string; messages: Msg[] }>(`/kayo/conversations/${id}`);
      setConvoId(c.id);
      setMessages(c.messages);
      setView('chat');
      setSupportState('idle');
    } catch (e) {
      setError(errorText(e, 'That conversation didn’t load.'));
    }
  };

  const startNew = () => {
    setConvoId(null); setMessages([]); setAttachments([]); setText(''); setError(''); setView('chat'); setSupportState('idle'); setConfirmSupport(false);
  };

  const remove = async (id: string) => {
    try {
      await brandFetch(`/kayo/conversations/${id}`, { method: 'DELETE' });
      setHistory((h) => h.filter((c) => c.id !== id));
      if (id === convoId) { startNew(); setView('history'); }
    } catch (e) {
      setError(errorText(e, 'Couldn’t delete that conversation. Try again.'));
    }
  };

  const contactSupport = async () => {
    setSupportState('sending');
    setError('');
    try {
      const id = await ensureConversation();
      await brandFetch(`/kayo/conversations/${id}/escalate`, { method: 'POST', body: JSON.stringify({ consent: true }) });
      setSupportState('sent');
      setConfirmSupport(false);
      setMessages((m) => [...m, { id: `sent-${++localSeq}`, role: 'ASSISTANT', content: 'I’ve sent this conversation to the Oyinca team. They’ll reply by email.', actions: [], attachments: [] }]);
      capture('kayo_escalated', { page: pathname });
    } catch (e) {
      setSupportState('idle');
      setError(errorText(e, 'That didn’t send. Email hello@oyinca.com instead.'));
    }
  };

  // On phones the panel covers the whole screen, so following an action would
  // load the new page out of sight. Close it there; on wider screens the side
  // panel stays open beside the page so Kayo can keep guiding.
  const onAction = (id: string) => {
    capture('kayo_action', { id });
    if (window.matchMedia('(max-width: 640px)').matches) close();
  };

  const suggestions = suggestionsFor(pathname);

  return (
    <>
      <button
          type="button"
          hidden={open}
          className="kayo-fab"
          aria-label="Help with Kayo"
          onClick={(e) => { openerRef.current = e.currentTarget; setView('chat'); setOpen(true); capture('kayo_opened', { from: 'button', page: pathname }); }}
        >
          {/* He reacts to real events (a post approved, published or failed) and is otherwise still. */}
          <KayoAvatar size={44} mood={mood} />
          <span className="kayo-fab-label">Help</span>
        </button>

      {open && (
        <div ref={panelRef} className="kayo-panel" role="dialog" aria-modal="false" aria-labelledby="kayo-panel-title">
          <header className="kayo-panel-head">
            {view === 'history' ? (
              <button type="button" className="kayo-icon-btn" aria-label="Back to chat" onClick={() => setView('chat')}><ArrowLeft className="h-4 w-4" /></button>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- small decorative avatar
              <img src="/kayo/kayo-avatar.webp" alt="" aria-hidden="true" width={32} height={32} className="kayo-head-avatar" />
            )}
            <div className="min-w-0 flex-1">
              <h2 id="kayo-panel-title" className="kayo-panel-title">{view === 'history' ? 'Past conversations' : 'Help with Kayo'}</h2>
              {view === 'chat' && <p className="kayo-panel-sub">Answers from your account. Kayo can’t change anything for you.</p>}
            </div>
            {view === 'chat' && (
              <>
                <button type="button" className="kayo-icon-btn" aria-label="New conversation" onClick={startNew}><Plus className="h-4 w-4" /></button>
                <button type="button" className="kayo-icon-btn" aria-label="Past conversations" onClick={() => void openHistory()}><History className="h-4 w-4" /></button>
              </>
            )}
            <button type="button" className="kayo-icon-btn" aria-label="Close help" onClick={close}><X className="h-4 w-4" /></button>
          </header>

          {view === 'history' ? (
            <div className="kayo-body">
              {history.length === 0 ? (
                <p className="kayo-empty">No past conversations.</p>
              ) : (
                <ul className="kayo-history">
                  {history.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="kayo-history-item" onClick={() => void resume(c.id)}>
                        <span className="kayo-history-title">{c.title || 'Untitled conversation'}</span>
                        <span className="kayo-history-meta">{new Date(c.updatedAt).toLocaleDateString()}{c.status === 'ESCALATED' ? ' · Sent to support' : ''}</span>
                      </button>
                      <button type="button" className="kayo-icon-btn" aria-label={`Delete conversation: ${c.title || 'Untitled'}`} onClick={() => void remove(c.id)}><Trash2 className="h-4 w-4" /></button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <>
              <div className="kayo-body" aria-live="polite">
                {messages.length === 0 && (
                  <div className="kayo-intro">
                    <p className="kayo-bubble kayo-bubble-kayo">Hi, I’m Kayo. Ask me how something works, or what’s going wrong. I can see your posts, connection and plan, so you don’t have to explain everything.</p>
                    <div className="kayo-suggestions" role="group" aria-label="Suggested questions">
                      {suggestions.map((q) => (
                        <button key={q} type="button" className="kayo-chip" disabled={sending} onClick={() => void send(q)}>{q}</button>
                      ))}
                    </div>
                  </div>
                )}
                {messages.map((m) => (
                  <div key={m.id} className={`kayo-row ${m.role === 'USER' ? 'kayo-row-user' : ''}`}>
                    <div className={`kayo-bubble ${m.role === 'USER' ? 'kayo-bubble-user' : 'kayo-bubble-kayo'}`}>
                      {m.role === 'ASSISTANT' && <span className="sr-only">Kayo: </span>}
                      {m.content.split('\n').map((line, i) => <p key={i}>{line}</p>)}
                      {m.attachments.length > 0 && (
                        <div className="kayo-thumbs">
                          {/* eslint-disable-next-line @next/next/no-img-element -- the user's own screenshot */}
                          {m.attachments.map((a) => <img key={a.id} src={a.url} alt="Your screenshot" />)}
                        </div>
                      )}
                    </div>
                    {voice.speak && m.role === 'ASSISTANT' && !m.id.startsWith('local-') && (
                      <button type="button" className="kayo-quiet kayo-readaloud" aria-label={speakingId === m.id ? 'Stop reading' : 'Read this answer aloud'} onClick={() => toggleSpeak(m)}>
                        {speakingId === m.id ? <Square className="h-3 w-3" aria-hidden="true" /> : <Volume2 className="h-3 w-3" aria-hidden="true" />}
                        <span>{speakingId === m.id ? 'Stop' : 'Listen'}</span>
                      </button>
                    )}
                    {(m.proposals ?? []).map((p) => (
                      <div key={p.id} className="kayo-proposal" role="group" aria-label="Suggested change">
                        <p className="kayo-proposal-text">{p.summary}</p>
                        {p.status === 'pending' && (
                          <>
                            {p.needsNotPublishedCheck && (
                              <label className="kayo-proposal-check">
                                <input type="checkbox" checked={checkedLive[p.id] === true} onChange={(e) => setCheckedLive((c) => ({ ...c, [p.id]: e.target.checked }))} />
                                <span>I checked TikTok and this post is not already live.</span>
                              </label>
                            )}
                            <div className="kayo-confirm-actions">
                              <button type="button" className="btn-primary-gradient touch-target px-4" disabled={busyProposal !== null || (p.needsNotPublishedCheck && checkedLive[p.id] !== true)} onClick={() => void decide(p, true)}>
                                {busyProposal === p.id ? 'Working…' : 'Confirm'}
                              </button>
                              <button type="button" className="kayo-quiet" disabled={busyProposal !== null} onClick={() => void decide(p, false)}>Not now</button>
                            </div>
                          </>
                        )}
                        {p.status === 'done' && <p className="kayo-proposal-state" role="status">Done.</p>}
                        {p.status === 'dismissed' && <p className="kayo-proposal-state">Not changed.</p>}
                        {p.status === 'expired' && <p className="kayo-proposal-state">This suggestion is no longer active. Ask Kayo again if you still want it.</p>}
                        {p.status === 'failed' && <p className="kayo-proposal-state" role="alert">Nothing was changed. {p.result}</p>}
                      </div>
                    ))}
                    {m.actions.length > 0 && (
                      <div className="kayo-actions">
                        {m.actions.map((a) => a.id === 'contact_support'
                          ? <button key={a.id} type="button" className="kayo-action" onClick={() => setConfirmSupport(true)} disabled={supportState !== 'idle'}>{a.label}</button>
                          : <Link key={a.id} href={a.href || '/dashboard'} className="kayo-action" onClick={() => onAction(a.id)}>{a.label}</Link>)}
                      </div>
                    )}
                  </div>
                ))}
                {sending && (
                  <div className="kayo-row"><div className="kayo-bubble kayo-bubble-kayo kayo-typing" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Checking your account…</div></div>
                )}
                <div ref={endRef} />
              </div>

              {confirmSupport && (
                <div className="kayo-confirm" role="alertdialog" aria-labelledby="kayo-confirm-title">
                  <p id="kayo-confirm-title" className="kayo-confirm-title">Send this to the Oyinca team?</p>
                  <p className="kayo-confirm-text">They’ll see this conversation, any screenshots and your account status, and reply by email{userEmail ? ` to ${userEmail}` : ''}.</p>
                  <div className="kayo-confirm-actions">
                    <button type="button" className="btn-primary-gradient touch-target px-4" disabled={supportState === 'sending'} onClick={() => void contactSupport()}>
                      {supportState === 'sending' ? 'Sending…' : 'Send to support'}
                    </button>
                    <button type="button" className="kayo-quiet" onClick={() => setConfirmSupport(false)}>Cancel</button>
                  </div>
                </div>
              )}

              <form className="kayo-composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                {error && <p role="alert" className="kayo-error">{error}</p>}
                {attachments.length > 0 && (
                  <div className="kayo-pending">
                    {attachments.map((a) => (
                      <span key={a.id} className="kayo-pending-item">
                        {/* eslint-disable-next-line @next/next/no-img-element -- the user's own screenshot */}
                        <img src={a.url} alt="" aria-hidden="true" />
                        <span className="sr-only">Screenshot attached: {a.name}</span>
                        <button type="button" aria-label={`Remove screenshot ${a.name}`} onClick={() => removeAttachment(a.id)}><X className="h-3 w-3" /></button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="kayo-input-row">
                  <label className="sr-only" htmlFor="kayo-input">Message Kayo</label>
                  <textarea
                    id="kayo-input"
                    ref={inputRef}
                    rows={1}
                    value={text}
                    maxLength={2000}
                    placeholder="Ask Kayo a question"
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}
                  />
                  <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" id="kayo-file" onChange={(e) => void attach(e.target.files?.[0])} />
                  {voice.listen && (
                    <button type="button" className={`kayo-icon-btn ${listening ? 'kayo-listening' : ''}`} aria-label={listening ? 'Stop listening' : 'Speak your question'} aria-pressed={listening} title="Your browser’s speech service turns your voice into text. Nothing is recorded by Oyinca." disabled={sending} onClick={toggleListen}>
                      {listening ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                    </button>
                  )}
                  <button type="button" className="kayo-icon-btn" aria-label="Attach a screenshot" disabled={uploading || sending} onClick={() => fileRef.current?.click()}>
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                  </button>
                  <button type="submit" className="kayo-send" aria-label="Send" disabled={sending || uploading || (!text.trim() && attachments.length === 0)}>
                    <Send className="h-4 w-4" />
                  </button>
                </div>
                <p className="kayo-note">
                  Screenshots are deleted after 30 days.{remaining !== null && remaining <= 5 ? ` ${remaining} ${remaining === 1 ? 'message' : 'messages'} left in the next 24 hours.` : ''}
                </p>
              </form>
            </>
          )}
        </div>
      )}
    </>
  );
}
