import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Accounting platform',
  description: 'Client document collection for accounting practices',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}