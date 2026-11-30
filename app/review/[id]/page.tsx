import { Suspense } from 'react'
import ReviewClient from './ReviewClient'

export default function Page() {
  return (
    <Suspense fallback={<p className="p-10">Loading...</p>}>
      <ReviewClient />
    </Suspense>
  )
}