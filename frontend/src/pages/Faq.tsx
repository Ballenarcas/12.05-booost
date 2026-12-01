import { ChevronDown, ChevronLeft, Mail } from 'lucide-react'
import { useId, useState } from 'react'
import { usePageNavigate } from '../utils/usePageNavigate'
import { SUPPORT_EMAIL } from '../utils/legal'
import { useT, type MessageKey } from '../i18n'

const FAQ_ITEMS: { question: MessageKey; answer: MessageKey }[] = [
  { question: 'faq.q1', answer: 'faq.a1' },
  { question: 'faq.q2', answer: 'faq.a2' },
  { question: 'faq.q3', answer: 'faq.a3' },
  { question: 'faq.q4', answer: 'faq.a4' },
]

export default function Faq() {
  const t = useT()
  const navigate = usePageNavigate()
  const id = useId()
  const [openIndex, setOpenIndex] = useState<number | null>(null)

  return (
    <div className="screen hifi-theme faq-screen">
      <header className="active-workout-header">
        <button className="icon-button" type="button" onClick={() => navigate('/profile?settings=1', { direction: 'back' })} aria-label={t('faq.back')}>
          <ChevronLeft size={22} aria-hidden="true" />
        </button>
        <div className="workout-title">
          <h1>{t('faq.title')}</h1>
        </div>
      </header>

      <div className="faq-content">
        <ul className="faq-list">
          {FAQ_ITEMS.map((item, index) => {
            const open = openIndex === index
            const answerId = `${id}-answer-${index}`
            return (
              <li className="faq-card" key={item.question}>
                <h2 className="faq-question">
                  <button type="button" aria-expanded={open} aria-controls={answerId} onClick={() => setOpenIndex(open ? null : index)}>
                    <span>{t(item.question)}</span>
                    <ChevronDown size={18} aria-hidden="true" className={open ? 'is-open' : undefined} />
                  </button>
                </h2>
                <p className="faq-answer" id={answerId} hidden={!open}>{t(item.answer)}</p>
              </li>
            )
          })}
        </ul>

        {SUPPORT_EMAIL && (
          <section className="faq-support" aria-labelledby={`${id}-support`}>
            <h2 id={`${id}-support`}>{t('faq.moreHelp')}</h2>
            <p>{t('faq.supportMessage', { email: SUPPORT_EMAIL })}</p>
            <a className="secondary-action faq-contact" href={`mailto:${SUPPORT_EMAIL}`}>
              <Mail size={18} aria-hidden="true" /> {t('faq.contact')}
            </a>
          </section>
        )}
      </div>
    </div>
  )
}
