import { Suspense } from 'react'
import NavBar from '@/components/NavBar'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50">
      <Suspense fallback={<div className="h-14 bg-white border-b" />}>
        <NavBar />
      </Suspense>
      {children}
    </div>
  )
}