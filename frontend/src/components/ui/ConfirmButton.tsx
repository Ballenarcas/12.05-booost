import { useEffect, useState, type ReactNode } from 'react'
import { useT } from '../../i18n'

const ARMED_MS = 4000

/** A button for actions with no undo: the first tap asks, a second one within 4 s does it. */
export default function ConfirmButton({ onConfirm, confirm = true, className, disabled, children }: {
  onConfirm: () => void
  /** false: act on the first tap, like a plain button. */
  confirm?: boolean
  className: string
  disabled?: boolean
  children: ReactNode
}) {
  const t = useT()
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    if (!armed) return
    const timer = window.setTimeout(() => setArmed(false), ARMED_MS)
    return () => window.clearTimeout(timer)
  }, [armed])

  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      aria-live="polite"
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (confirm && !armed) return setArmed(true)
        setArmed(false)
        onConfirm()
      }}
    >
      {armed ? t('common.confirm') : children}
    </button>
  )
}
