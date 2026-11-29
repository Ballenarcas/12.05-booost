import { Apple, Check, Dumbbell, Layers } from 'lucide-react'
import { useId, type ComponentType } from 'react'
import { useT, type MessageKey } from '../../i18n'
import type { AppMode } from '../../types'

interface ModeOption {
  value: AppMode
  titleKey: MessageKey
  descKey: MessageKey
  Icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>
}

const MODE_OPTIONS: readonly ModeOption[] = [
  { value: 'both', titleKey: 'appMode.bothTitle', descKey: 'appMode.bothDesc', Icon: Layers },
  { value: 'workouts', titleKey: 'appMode.workoutsTitle', descKey: 'appMode.workoutsDesc', Icon: Dumbbell },
  { value: 'nutrition', titleKey: 'appMode.nutritionTitle', descKey: 'appMode.nutritionDesc', Icon: Apple },
]

interface AppModePickerProps {
  value: AppMode
  onChange: (mode: AppMode) => void
  name: string
  legend: string
  hint?: string
  disabled?: boolean
  hideLegend?: boolean
}

/** Accessible 3-option radio picker for choosing workouts, nutrition, or full BOOOST. */
export default function AppModePicker({
  value,
  onChange,
  name,
  legend,
  hint,
  disabled = false,
  hideLegend = false,
}: AppModePickerProps) {
  const t = useT()
  const baseId = useId()

  return (
    <fieldset className="app-mode-fieldset" disabled={disabled}>
      <legend className={hideLegend ? 'visually-hidden' : 'app-mode-legend'}>{legend}</legend>
      {hint && <p className="app-mode-hint">{hint}</p>}
      <div className="app-mode-options">
        {MODE_OPTIONS.map(({ value: optionValue, titleKey, descKey, Icon }) => {
          const id = `${baseId}-${optionValue}`
          const checked = value === optionValue
          return (
            <div className="app-mode-option" key={optionValue}>
              <input
                className="visually-hidden app-mode-radio"
                type="radio"
                id={id}
                name={name}
                value={optionValue}
                checked={checked}
                onChange={() => onChange(optionValue)}
              />
              <label className="app-mode-card" htmlFor={id}>
                <span className="app-mode-icon" aria-hidden="true">
                  <Icon size={18} aria-hidden />
                </span>
                <span className="app-mode-copy">
                  <span className="app-mode-title">{t(titleKey)}</span>
                  <span className="app-mode-desc">{t(descKey)}</span>
                </span>
                <span className="app-mode-check" aria-hidden="true">
                  <Check size={13} strokeWidth={3} aria-hidden="true" />
                </span>
              </label>
            </div>
          )
        })}
      </div>
    </fieldset>
  )
}
