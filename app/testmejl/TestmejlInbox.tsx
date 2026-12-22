'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'

// Lokal testinkorg: visar verifierings- och lösenordsmejl som inte skickas i testläge.
// API:t svarar 404 utanför testläget, så sidan visar då bara en förklaring.

interface DevEmail { to: string; subject: string; text: string; sentAt: string }

const linkify = (text: string) =>
  text.split(/(https?:\/\/\S+)/g).map((part, i) =>
    /^https?:\/\//.test(part)
      ? <a key={i} href={part} className="text-blue-700 underline break-all">{part}</a>
      : <span key={i}>{part}</span>)

export default function TestmejlInbox() {
  const [emails, setEmails] = useState<DevEmail[] | null>(null)
  const [available, setAvailable] = useState(true)

  const load = () => {
    fetch('/api/dev/mejl', { cache: 'no-store' })
      .then(r => { if (!r.ok) { setAvailable(false); return null } return r.json() })
      .then(d => d && setEmails(d.emails))
      .catch(() => setAvailable(false))
  }
  useEffect(load, [])

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center">
        <Link href="/" className="font-semibold text-slate-900 text-sm hover:text-blue-600 transition-colors">← Tillbaka till Zoltra</Link>
      </header>
      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-10">
        <h1 className="text-xl font-bold text-slate-900 mb-1">Lokal testinkorg</h1>
        {!available ? (
          <p className="text-sm text-slate-600">Testinkorgen finns bara i lokalt testläge.</p>
        ) : (
          <>
            <div className="flex items-center justify-between mb-6">
              <p className="text-sm text-slate-600">Mejl som Zoltra skulle ha skickat. Inga riktiga mejl skickas i testläge.</p>
              <button type="button" onClick={load} className="text-sm text-blue-700 hover:underline">Uppdatera</button>
            </div>
            {emails?.length === 0 && <p className="text-sm text-slate-500">Inga mejl ännu.</p>}
            <ul className="space-y-3">
              {emails?.map(m => (
                <li key={m.sentAt + m.to} className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Till {m.to} · {new Date(m.sentAt).toLocaleTimeString('sv-SE')}</p>
                  <p className="text-sm font-semibold text-slate-900 mt-1">{m.subject}</p>
                  <p className="text-sm text-slate-700 mt-2 whitespace-pre-wrap">{linkify(m.text)}</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  )
}
