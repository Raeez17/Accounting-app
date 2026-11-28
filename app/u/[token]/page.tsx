import { Suspense } from 'react'
import UploadClient from './UploadClient'

export default function Page() {
  return (
    <Suspense fallback={<p className="p-10">Loading...</p>}>
      <UploadClient />
    </Suspense>
  )
}