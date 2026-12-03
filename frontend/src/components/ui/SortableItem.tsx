import { Reorder, useDragControls } from 'framer-motion'
import type { PointerEvent, ReactNode } from 'react'

type Props<T> = {
  value: T
  as?: 'article' | 'div' | 'li'
  className?: string
  /** data-* attributes for CSS, such as data-open. */
  data?: Record<string, string | boolean>
  /** Gets the handler for the drag handle, so scrolling the page never starts a drag. */
  children: (startDrag: (event: PointerEvent) => void) => ReactNode
}

/**
 * One item of a Reorder.Group that moves only from its handle. Works with a finger as well as a
 * mouse, unlike the HTML drag-and-drop API, which phones do not fire.
 */
export default function SortableItem<T>({ value, as = 'div', className, data = {}, children }: Props<T>) {
  const dataAttributes = Object.fromEntries(Object.entries(data).map(([name, val]) => [`data-${name}`, String(val)]))
  const controls = useDragControls()
  return (
    <Reorder.Item
      as={as}
      value={value}
      className={className}
      // Animate position only: a size animation scales the card and stretches its text when it opens or closes.
      layout="position"
      dragListener={false}
      dragControls={controls}
      whileDrag={{ scale: 1.02, zIndex: 5 }}
      {...dataAttributes}
    >
      {children((event) => controls.start(event))}
    </Reorder.Item>
  )
}
