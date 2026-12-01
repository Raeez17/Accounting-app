import { Suspense } from 'react'
import ClientWorkspace from './ClientWorkspace'

export default function Page() {
  return (
    <Suspense fallback={<p className="p-10">Loading...</p>}>
      <ClientWorkspace />
    </Suspense>
  )
}