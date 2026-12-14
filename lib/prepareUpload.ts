import { ALLOWED_TYPES, MAX_UPLOAD_BYTES } from '@/lib/uploadRules'

const MAX_PIXELS = 8_000_000
const MAX_EDGE = 4096
const RESIZE_ABOVE = 2.5 * 1024 * 1024

const isHeic = (f: File) => /^image\/hei[cf]$/i.test(f.type) || /\.(heic|heif)$/i.test(f.name)

function typeFromName(name: string): string {
  const n = name.toLowerCase()
  if (n.endsWith('.pdf')) return 'application/pdf'
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg'
  if (n.endsWith('.png')) return 'image/png'
  if (n.endsWith('.webp')) return 'image/webp'
  return ''
}

async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return await createImageBitmap(file) // older browsers
  }
}

async function toJpeg(file: File, heic: boolean): Promise<File> {
  let bitmap: ImageBitmap
  try {
    bitmap = await decode(file)
  } catch {
    throw new Error(
      heic
        ? 'This is a HEIC photo, which this browser cannot open. Please try again from your phone, or send a JPG or PDF instead.'
        : 'This photo could not be read. Please try another file.'
    )
  }

  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)), MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This photo could not be prepared. Please try another file.')
  ctx.fillStyle = '#ffffff' // so transparent PNGs do not turn black
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close?.()

  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85))
  if (!blob) throw new Error('This photo could not be prepared. Please try another file.')
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
}

// Returns the file to upload, or throws an error with a message that is safe to show a client.
export async function prepareFile(file: File): Promise<File> {
  const heic = isHeic(file)
  let out = file

  if (!heic) {
    const type = ALLOWED_TYPES.includes(file.type) ? file.type : typeFromName(file.name)
    if (!ALLOWED_TYPES.includes(type)) throw new Error('Please send a PDF or a photo (JPG or PNG).')
    if (type !== file.type) out = new File([file], file.name, { type })
  }

  const isImage = heic || out.type.startsWith('image/')
  if (isImage && (heic || out.size > RESIZE_ABOVE)) {
    const converted = await toJpeg(out, heic)
    // Keep the original if resizing did not help and it is small enough
    out = !heic && converted.size >= out.size && out.size <= MAX_UPLOAD_BYTES ? out : converted
  }

  if (out.size === 0) throw new Error('That file is empty.')
  if (out.size > MAX_UPLOAD_BYTES) throw new Error('That file is larger than 15 MB. Please send a smaller one.')
  return out
}