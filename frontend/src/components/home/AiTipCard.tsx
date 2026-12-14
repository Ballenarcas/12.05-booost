import { CircleHelp } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { decideTip, fetchCurrentTip, undoTip, type AiTip } from '../../services/api'
import { useDialogBehavior } from '../../utils/useDialogBehavior'
import closeIcon from '../../assets/home/close.svg'
import { useT } from '../../i18n'
import { describeError } from '../../utils/errors.js'

const UNDO_WINDOW_MS = 8000
const SEEN_KEY = 'booost.aiTips.seen'

// Tip ids this device has already shown, so only a new tip rises as a sheet.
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
    // Private mode: the sheet may show again next visit, nothing breaks.
  }
}

export default function AiTipCard({ onApplied }: { onApplied: () => void }) {
  const t = useT()
  const [tip, setTip] = useState<AiTip | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [undoTipId, setUndoTipId] = useState<string | null>(null)
  const [showWhy, setShowWhy] = useState(false)
  const dialogRef = useDialogBehavior(showWhy, () => setShowWhy(false))
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetWhy, setSheetWhy] = useState(false)
  const sheetRef = useDialogBehavior(sheetOpen, closeSheet)

  useEffect(() => {
    let mounted = true
    fetchCurrentTip()
      .then((next) => {
        if (!mounted) return
        setTip(next)
        if (next && !seenTips().includes(next.id)) setSheetOpen(true)
      })
      .catch(() => undefined) // The dashboard stays usable and shows the encouragement message.
      .finally(() => mounted && setLoaded(true))
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    if (!undoTipId) return
    const timer = window.setTimeout(() => {
      setUndoTipId(null)
      setNotice(null)
    }, UNDO_WINDOW_MS)
    return () => window.clearTimeout(timer)
  }, [undoTipId])

  function closeSheet() {
    if (tip) markSeen(tip.id)
    setSheetOpen(false)
    setSheetWhy(false)
  }

  async function acceptFromSheet() {
    closeSheet()
    await decide('accepted')
  }

  async function decide(status: 'accepted' | 'dismissed') {
    if (!tip || busy) return
    setBusy(true)
    setNotice(null)
    setUndoTipId(null)
    try {
      const result = await decideTip(tip.id, status)
      // The next tip appears in the card right away, so it is not news later.
      if (result.tip) markSeen(result.tip.id)
      setTip(result.tip)
      setNotice(result.confirmation ?? result.notice)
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

  return (
    <>
      <section className="hifi-card ai-insight" aria-labelledby="ai-insight-label" aria-live="polite" aria-busy={!loaded}>
        <div className="ai-insight-top">
          <h2 className="hifi-card-label" id="ai-insight-label">{t('tip.title')}</h2>
          {tip && (
            <button type="button" className="ai-insight-close" aria-label={t('tip.dismiss')} disabled={busy} onClick={() => decide('dismissed')}>
              <img src={closeIcon} alt="" width={14} height={14} />
            </button>
          )}
        </div>
        <p className="ai-insight-message" key={tip?.id ?? (loaded ? 'done' : 'loading')}>{tip ? tip.message : loaded ? t('tip.encouragement') : t('tip.thinking')}</p>
        {notice && (
          <div className="ai-tip-notice" role="status">
            <p>{notice}</p>
            {undoTipId && <button type="button" className="hifi-pill" disabled={busy} onClick={undo}>{t('tip.undo')}</button>}
          </div>
        )}
        {tip && (
          <div className="ai-insight-actions">
            <button type="button" className="ai-insight-why" aria-label={t('tip.why')} onClick={() => setShowWhy(true)}>
              <CircleHelp size={18} aria-hidden="true" />
            </button>
            <button type="button" className="hifi-pill is-big" disabled={busy} onClick={() => decide('accepted')}>{t('tip.accept')}</button>
          </div>
        )}
      </section>

      {sheetOpen && tip && createPortal(
        <div className="modal-backdrop is-bottom" onClick={closeSheet}>
          <div
            className="date-sheet ai-tip-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-tip-sheet-title"
            tabIndex={-1}
            ref={sheetRef}
            onClick={(event) => event.stopPropagation()}
          >
            <span className="rest-sheet-grabber" aria-hidden="true" />
            <h2 className="hifi-card-label" id="ai-tip-sheet-title">{t('tip.title')}</h2>
            <p className="ai-insight-message">{tip.message}</p>
            {sheetWhy
              ? <p className="ai-tip-sheet-why">{tip.reasoning}</p>
              : <button type="button" className="text-action ai-tip-sheet-why-toggle" onClick={() => setSheetWhy(true)}>{t('tip.why')}</button>}
            <div className="ai-tip-sheet-actions">
              <button type="button" className="primary-button" disabled={busy} onClick={() => void acceptFromSheet()}>{t('tip.accept')}</button>
              <button type="button" className="text-action" onClick={closeSheet}>{t('tip.later')}</button>
            </div>
          </div>
        </div>,
        // On <body>: Home's animated cards would otherwise hold the fixed sheet mid-screen.
        document.body,
      )}

      {showWhy && tip && (
        <div className="ai-tip-backdrop" onClick={() => setShowWhy(false)}>
          <div
            className="ai-tip-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-tip-why-title"
            tabIndex={-1}
            ref={dialogRef}
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="ai-tip-why-title">{t('tip.why')}</h3>
            <p>{tip.reasoning}</p>
            <button type="button" className="primary-button" onClick={() => setShowWhy(false)}>{t('tip.gotIt')}</button>
          </div>
        </div>
      )}
    </>
  )
}
