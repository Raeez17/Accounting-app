import { Suspense } from 'react'
import NavBar from '@/components/NavBar'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-shell min-h-screen">
      <Suspense fallback={<div className="h-14 bg-white border-b" />}>
        <NavBar />
      </Suspense>
      <div className="app-content">{children}</div>
    </div>
  )
}