// SERVER ONLY.
type SendArgs = {
  to: string
  subject: string
  text: string
  html: string
  fromName: string
  replyTo?: string | null
}

export async function sendEmail(a: SendArgs): Promise<{ status: 'sent' | 'preview'; id?: string }> {
  // Preview mode: nothing leaves your computer
  if (process.env.EMAIL_MODE !== 'send') return { status: 'preview' }

  const key = process.env.RESEND_API_KEY
  if (!key) throw new Error('RESEND_API_KEY is missing from .env.local.')

  const fromAddress = process.env.EMAIL_FROM || 'onboarding@resend.dev'
  const safeName = a.fromName.replace(/[<>"\r\n]/g, '').trim().slice(0, 60) || 'Your accountant'

  // Safety net for testing: send everything to yourself instead of the client
  const testTo = process.env.EMAIL_TEST_TO
  const to = testTo || a.to
  const subject = testTo ? `[TEST for ${a.to}] ${a.subject}` : a.subject

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: `${safeName} <${fromAddress}>`,
      to: [to],
      subject,
      text: a.text,
      html: a.html,
      ...(a.replyTo ? { reply_to: a.replyTo } : {}),
    }),
  })

  if (!res.ok) {
    const t = await res.text().catch(() => '')
    throw new Error(`Email provider error ${res.status}: ${t.slice(0, 200)}`)
  }
  const j = await res.json().catch(() => ({}))
  return { status: 'sent', id: j?.id }
}