import { ChevronLeft } from 'lucide-react'
import { getCurrentUser } from '../services/api'
import { useLanguage, useT } from '../i18n'
import { SUPPORT_EMAIL } from '../utils/legal'
import { useGoBack } from '../utils/usePageNavigate'

type Section = { title: string; body: string[] }
type Doc = { title: string; updated: string; sections: Section[] }

const UPDATED = { es: 'Última actualización: 1 de diciembre de 2026', en: 'Last updated: 1 December 2026' }

const contact = (es: boolean) => SUPPORT_EMAIL
  ? (es ? `Escríbenos a ${SUPPORT_EMAIL}.` : `Write to us at ${SUPPORT_EMAIL}.`)
  : (es ? 'Contacta con el equipo de BOOOST.' : 'Contact the BOOOST team.')

function terms(es: boolean): Doc {
  return es ? {
    title: 'Términos y Condiciones',
    updated: UPDATED.es,
    sections: [
      { title: '1. Qué es BOOOST', body: ['BOOOST es una aplicación web para registrar entrenamientos, comidas e hidratación, con consejos generados por reglas y por inteligencia artificial. Es un proyecto académico en fase de demostración y puede cambiar o dejar de estar disponible en cualquier momento.'] },
      { title: '2. Aceptación', body: ['Al crear una cuenta aceptas estos términos y la Política de privacidad. Si no estás de acuerdo, no uses la aplicación.'] },
      { title: '3. Tu cuenta', body: ['Debes dar datos veraces y mantener tu contraseña en secreto. Eres responsable de lo que se haga con tu cuenta.', 'Si tienes menos de 14 años necesitas el consentimiento de tus padres o tutores para usar BOOOST.', 'Puedes borrar tu cuenta cuando quieras desde Perfil.'] },
      { title: '4. No es consejo médico', body: ['Las calorías, macros, rutinas, avisos de sobreentrenamiento y respuestas del entrenador IA son estimaciones orientativas. No sustituyen a un médico, nutricionista ni entrenador profesional.', 'Consulta a un profesional antes de cambiar tu dieta o tu entrenamiento, sobre todo si tienes una lesión, una enfermedad, estás embarazada o tomas medicación. Deja de entrenar si sientes dolor, mareo o falta de aire.'] },
      { title: '5. Inteligencia artificial', body: ['Algunas funciones envían datos a un proveedor de IA externo: el entrenador IA, los consejos, el plan del día y el escaneo de platos. La IA puede equivocarse: revisa siempre sus sugerencias antes de aplicarlas.', 'El uso de la IA tiene límites diarios.'] },
      { title: '6. Premium', body: ['El plan Premium es una simulación: no se cobra ningún pago. Sus funciones pueden cambiar o retirarse.'] },
      { title: '7. Comunidad', body: ['Lo que publicas en Comunidad (fotos, textos y comentarios) lo pueden ver otros miembros, o solo tus seguidores si tu perfil es privado. Conservas los derechos sobre tu contenido y nos permites mostrarlo dentro de la aplicación.', 'No publiques contenido ilegal, ofensivo, sexual, violento, engañoso ni datos de otras personas sin su permiso. Podemos retirar contenido o cerrar cuentas que incumplan estas normas.'] },
      { title: '8. Uso aceptable', body: ['No intentes acceder a cuentas ajenas, saturar el servicio, saltarte sus límites ni usarlo de forma automatizada.'] },
      { title: '9. Responsabilidad', body: ['BOOOST se ofrece tal cual, sin garantías de disponibilidad ni de exactitud. En la medida que permita la ley, no respondemos de lesiones, daños ni pérdidas de datos derivados de su uso.'] },
      { title: '10. Cambios y ley aplicable', body: ['Podemos actualizar estos términos; la fecha de arriba indica la última versión. Se rigen por la legislación española.', contact(true)] },
    ],
  } : {
    title: 'Terms and Conditions',
    updated: UPDATED.en,
    sections: [
      { title: '1. What BOOOST is', body: ['BOOOST is a web app to log workouts, meals and hydration, with tips from rules and from artificial intelligence. It is an academic project in a demo stage and may change or stop being available at any time.'] },
      { title: '2. Acceptance', body: ['By creating an account you accept these terms and the Privacy Policy. If you do not agree, do not use the app.'] },
      { title: '3. Your account', body: ['Give truthful details and keep your password secret. You are responsible for what is done with your account.', 'If you are under 14 you need your parents\' or guardians\' consent to use BOOOST.', 'You can delete your account at any time from Profile.'] },
      { title: '4. Not medical advice', body: ['Calories, macros, routines, overtraining alerts and AI coach answers are estimates for guidance only. They do not replace a doctor, dietitian or professional trainer.', 'Talk to a professional before changing your diet or training, especially if you have an injury or illness, are pregnant or take medication. Stop training if you feel pain, dizziness or shortness of breath.'] },
      { title: '5. Artificial intelligence', body: ['Some features send data to an outside AI provider: the AI coach, tips, today\'s plan and plate scanning. AI can be wrong: always review its suggestions before applying them.', 'AI use has daily limits.'] },
      { title: '6. Premium', body: ['The Premium plan is a simulation: no payment is taken. Its features may change or be withdrawn.'] },
      { title: '7. Community', body: ['What you post in Community (photos, text and comments) can be seen by other members, or only by your followers if your profile is private. You keep the rights to your content and let us show it inside the app.', 'Do not post illegal, offensive, sexual, violent or misleading content, or other people\'s data without their permission. We may remove content or close accounts that break these rules.'] },
      { title: '8. Acceptable use', body: ['Do not try to access other people\'s accounts, overload the service, get around its limits or use it in an automated way.'] },
      { title: '9. Liability', body: ['BOOOST is provided as is, with no guarantee of availability or accuracy. As far as the law allows, we are not liable for injuries, damages or data loss arising from its use.'] },
      { title: '10. Changes and governing law', body: ['We may update these terms; the date above shows the latest version. They are governed by Spanish law.', contact(false)] },
    ],
  }
}

function privacy(es: boolean): Doc {
  return es ? {
    title: 'Política de privacidad',
    updated: UPDATED.es,
    sections: [
      { title: '1. Responsable', body: ['El equipo del proyecto académico BOOOST trata tus datos según el Reglamento General de Protección de Datos (RGPD) y la Ley Orgánica 3/2018 (LOPDGDD).', contact(true)] },
      { title: '2. Qué datos guardamos', body: ['Cuenta: nombre, apellidos, email y contraseña cifrada.', 'Perfil físico: edad, sexo, peso, altura, objetivo y medidas corporales.', 'Actividad: entrenamientos, rutinas, comidas, hidratación, fatiga y molestias articulares que registres, y pasos y calorías activas si conectas Health Connect.', 'Entrenador IA: tus conversaciones con él.', 'Comunidad: nombre de usuario, foto de perfil, publicaciones, comentarios, «me gusta», seguidores y bloqueos.'] },
      { title: '3. Para qué los usamos', body: ['Para darte el servicio: calcular tu objetivo de calorías, mostrar tus estadísticas, proponer rutinas y consejos, y hacer funcionar la comunidad. La base legal es tu consentimiento y el uso del servicio que solicitas.', 'Algunos datos (calorías, macros, entrenos, fatiga) son datos de salud: solo los usamos para estas funciones y nunca para publicidad. No vendemos tus datos.'] },
      { title: '4. Con quién se comparten', body: ['Supabase, que aloja la base de datos y las fotos.', 'Un proveedor de IA externo, que recibe solo los datos necesarios para cada respuesta y la foto de un plato cuando lo escaneas. La foto del escaneo no se guarda.', 'Open Food Facts, que recibe el texto que buscas en el buscador de alimentos.', 'Resend, que envía el email para recuperar la contraseña.'] },
      { title: '5. Cuánto tiempo', body: ['Mientras tengas cuenta. Al borrarla se eliminan tus datos. Si desconectas Health Connect se borran los datos de actividad importados.'] },
      { title: '6. Tus derechos', body: ['Puedes acceder a tus datos, corregirlos, borrarlos, limitar u oponerte a su uso y pedir su portabilidad. Puedes editar tu perfil y borrar tu cuenta desde la aplicación; para lo demás, contacta con nosotros. También puedes reclamar ante la Agencia Española de Protección de Datos (aepd.es).'] },
      { title: '7. Seguridad', body: ['Las contraseñas se guardan cifradas, las conexiones van por HTTPS y solo el servidor de BOOOST accede a la base de datos. Ningún sistema es infalible, así que usa una contraseña que no uses en otros sitios.'] },
      { title: '8. Almacenamiento local', body: ['La aplicación guarda en tu navegador tu sesión, el idioma, el tema y el entreno en curso. No usamos cookies de publicidad ni de seguimiento.'] },
    ],
  } : {
    title: 'Privacy Policy',
    updated: UPDATED.en,
    sections: [
      { title: '1. Controller', body: ['The BOOOST academic project team processes your data under the General Data Protection Regulation (GDPR) and Spain\'s Organic Law 3/2018 (LOPDGDD).', contact(false)] },
      { title: '2. What we store', body: ['Account: first name, last name, email and hashed password.', 'Body profile: age, sex, weight, height, goal and body measurements.', 'Activity: the workouts, routines, meals, hydration, fatigue and joint pain you log, and steps and active calories if you connect Health Connect.', 'AI coach: your conversations with it.', 'Community: username, profile photo, posts, comments, likes, followers and blocks.'] },
      { title: '3. Why we use it', body: ['To provide the service: work out your calorie goal, show your statistics, suggest routines and tips, and run the community. The legal basis is your consent and your use of the service.', 'Some of this (calories, macros, workouts, fatigue) is health data: we use it only for these features and never for advertising. We do not sell your data.'] },
      { title: '4. Who it is shared with', body: ['Supabase, which hosts the database and photos.', 'An outside AI provider, which receives only the data each answer needs, and a plate photo when you scan one. Scan photos are not stored.', 'Open Food Facts, which receives the text you type in the food search.', 'Resend, which sends the password reset email.'] },
      { title: '5. How long', body: ['As long as you have an account. Deleting it removes your data. Disconnecting Health Connect deletes the imported activity data.'] },
      { title: '6. Your rights', body: ['You can access, correct and delete your data, restrict or object to its use, and ask for portability. You can edit your profile and delete your account in the app; for anything else, contact us. You can also complain to the Spanish Data Protection Agency (aepd.es).'] },
      { title: '7. Security', body: ['Passwords are stored hashed, connections use HTTPS and only the BOOOST server can reach the database. No system is perfect, so use a password you do not use anywhere else.'] },
      { title: '8. Local storage', body: ['The app keeps your session, language, theme and the workout in progress in your browser. We use no advertising or tracking cookies.'] },
    ],
  }
}

export default function Legal({ kind }: { kind: 'terms' | 'privacy' }) {
  const t = useT()
  const es = useLanguage() === 'es'
  const goBack = useGoBack(getCurrentUser()?.id ? '/profile' : '/welcome')
  const doc = kind === 'terms' ? terms(es) : privacy(es)

  return (
    <div className="screen hifi-theme faq-screen legal-screen">
      <header className="active-workout-header">
        <button className="icon-button" type="button" onClick={goBack} aria-label={t('common.back')}>
          <ChevronLeft size={22} aria-hidden="true" />
        </button>
        <div className="workout-title">
          <h1>{doc.title}</h1>
        </div>
      </header>
      <article className="faq-content legal-content">
        <p className="legal-updated">{doc.updated}</p>
        {doc.sections.map((section) => (
          <section key={section.title}>
            <h2>{section.title}</h2>
            {section.body.map((text) => <p key={text}>{text}</p>)}
          </section>
        ))}
      </article>
    </div>
  )
}
