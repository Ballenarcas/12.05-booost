import { CircleHelp } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { decideTip, fetchCurrentTip, undoTip, type AiTip } from '../../services/api'
import closeIcon from '../../assets/home/close.svg'
import { useT, type MessageKey } from '../../i18n'
import { describeError } from '../../utils/errors.js'

// What accepting does, by tip kind: two change today's plan or goal, the rest are a promise to do it.
const ACCEPT_LABEL: Record<string, MessageKey> = { add_set: 'tip.acceptSet', workout_done_kcal: 'tip.acceptKcal' }
const UNDO_WINDOW_MS = 8000
const SEEN_KEY = 'booost.aiTips.seen'
// A new tip waits a beat after Home appears, so the drawer is seen rising rather than already open.
const AUTO_OPEN_DELAY_MS = 450

// Tip ids this device has already shown, so only a new tip opens the drawer on its own.
function seenTips(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function markSeen(id: string) {
  const ids = seenTips().filter((seen) => seen !== id)
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...ids, id].slice(-30)))
  } catch {
    // Private mode: the drawer may open again next visit, nothing breaks.
  }
}

/**
 * The AI tip as a drawer tucked behind the dock on Home: folded, only its title peeks out;
 * a new tip unfolds it on its own, and ✕ or the title fold it back down.
 */
export default function AiTipCard({ onApplied }: { onApplied: () => void }) {
  const t = useT()
  const bodyId = useId()
  const [tip, setTip] = useState<AiTip | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [undoTipId, setUndoTipId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [showWhy, setShowWhy] = useState(false)
  // False for the first frame, so the drawer slides in from below the dock instead of appearing.
  const [entered, setEntered] = useState(false)
  // The folded ✕ sits where the open ✕ was: a double tap must fold, not also discard the tip.
  const foldedAt = useRef(0)

  useEffect(() => {
    let mounted = true
    let timer = 0
    fetchCurrentTip()
      .then((next) => {
        if (!mounted) return
        setTip(next)
        if (next && !seenTips().includes(next.id)) timer = window.setTimeout(() => setOpen(true), AUTO_OPEN_DELAY_MS)
      })
      .catch(() => undefined) // Home stays usable without a tip.
    return () => {
      mounted = false
      window.clearTimeout(timer)
    }
  }, [])

  // Seen as soon as it is on screen, however it got there: each tip opens on its own only once.
  useEffect(() => {
    if (open && tip) markSeen(tip.id)
  }, [open, tip])

  const visible = Boolean(tip || notice)
  useEffect(() => {
    if (!visible) return
    const frame = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(frame)
  }, [visible])

  // Every notice clears itself, so a drawer left with no tip goes away instead of lingering.
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => {
      setUndoTipId(null)
      setNotice(null)
    }, UNDO_WINDOW_MS)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') fold()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  })

  function fold() {
    foldedAt.current = Date.now()
    setOpen(false)
    setShowWhy(false)
  }

  async function decide(status: 'accepted' | 'dismissed') {
    if (!tip || busy) return
    setBusy(true)
    setNotice(null)
    setUndoTipId(null)
    setShowWhy(false)
    try {
      const result = await decideTip(tip.id, status)
      // Open, the next tip is read right away; folded (discarded from the tab), it rises as news.
      if (result.tip) setOpen(true)
      setTip(result.tip)
      if (open || result.tip) setNotice(result.confirmation ?? result.notice)
      if (status === 'accepted' && result.applied) {
        setUndoTipId(tip.id)
        onApplied()
      }
    } catch (error) {
      setNotice(describeError(error, t('tip.errorUpdate')))
    } finally {
      setBusy(false)
    }
  }

  async function undo() {
    if (!undoTipId || busy) return
    setBusy(true)
    try {
      const result = await undoTip(undoTipId)
      setTip(result.tip)
      setNotice(result.notice)
      setUndoTipId(null)
      if (result.applied) onApplied()
    } catch (error) {
      setNotice(describeError(error, t('tip.errorUndo')))
    } finally {
      setBusy(false)
    }
  }

  if (!visible) return null

  const state = !entered ? 'is-hidden' : open ? 'is-open' : 'is-folded'
  return createPortal(
    // On <body>: Home's animated cards would otherwise hold this fixed drawer in place mid-page.
    <section className={`ai-drawer hifi-theme ${state}`} aria-label={t('tip.title')}>
      <div className="ai-drawer-head">
        <button
          type="button"
          className="ai-drawer-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => (open ? fold() : setOpen(true))}
        >
          <span className="hifi-card-label">{t('tip.title')}</span>
        </button>
        {open ? (
          <button type="button" className="ai-insight-close" aria-label={t('tip.collapse')} onClick={fold}>
            <img src={closeIcon} alt="" width={14} height={14} />
          </button>
        ) : tip && (
          <button
            type="button"
            className="ai-insight-close"
            aria-label={t('tip.dismiss')}
            disabled={busy}
            onClick={() => Date.now() - foldedAt.current > 700 && void decide('dismissed')}
          >
            <img src={closeIcon} alt="" width={14} height={14} />
          </button>
        )}
      </div>

      {/* inert while folded, so the hidden text and buttons stay out of reach of Tab and screen readers. */}
      <div className="ai-drawer-body" id={bodyId} inert={!open} aria-live="polite">
        {tip && <p className="ai-insight-message" key={tip.id}>{tip.message}</p>}
        {tip && showWhy && <p className="ai-drawer-why">{tip.reasoning}</p>}
        {notice && (
          <div className="ai-tip-notice" role="status">
            <p>{notice}</p>
            {undoTipId && <button type="button" className="hifi-pill" disabled={busy} onClick={undo}>{t('tip.undo')}</button>}
          </div>
        )}
        {tip && (
          <div className="ai-insight-actions">
            <button type="button" className="ai-insight-why" aria-expanded={showWhy} onClick={() => setShowWhy((value) => !value)}>
              <CircleHelp size={18} aria-hidden="true" /> {t('tip.whyShort')}
            </button>
            <button type="button" className="hifi-pill is-big" disabled={busy} onClick={() => void decide('accepted')}>{t(ACCEPT_LABEL[tip.kind] ?? 'tip.acceptTodo')}</button>
          </div>
        )}
      </div>
    </section>,
    document.body,
  )
}
