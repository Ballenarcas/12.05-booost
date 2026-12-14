import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useT } from '../../i18n'

/** A photo shown full screen over a dimmed page: post photos and profile photos. */
export default function PhotoLightbox({ photo, onClose }: { photo: { src: string; alt: string } | null; onClose: () => void }) {
  const t = useT()
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (photo && !dialog.open) dialog.showModal()
    else if (!photo && dialog.open) dialog.close()
  }, [photo])

  if (!photo) return null
  return (
    <dialog
      ref={dialogRef}
      className="cm-lightbox"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose()
      }}
    >
      <button type="button" className="cm-lightbox-close" aria-label={t('common.close')} onClick={onClose}>
        <X size={20} aria-hidden="true" />
      </button>
      <img className="cm-lightbox-img" src={photo.src} alt={photo.alt} />
    </dialog>
  )
}
