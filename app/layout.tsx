import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'

const inter = Inter({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: 'Zoltra Leads | Hitta lokala företagskunder och skriv personliga säljmejl',
  description: 'Zoltra Leads hjälper mindre företag att hitta lokala B2B-kunder och skriva personliga säljmejl till dem.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="sv" className="scroll-smooth">
      <body className={inter.className}>{children}</body>
    </html>
  )
}
