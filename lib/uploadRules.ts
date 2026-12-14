// Shared by the browser and the server.
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024
export const ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
export const EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

// Works out what a file really is from its first bytes, ignoring its name and declared type.
export function sniff(b: Uint8Array): string | null {
  const ascii = (from: number, len: number) => String.fromCharCode(...Array.from(b.slice(from, from + len)))

  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (
    b.length >= 8 &&
    b[0] === 0x89 && ascii(1, 3) === 'PNG' &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) return 'image/png'
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp'
  // The PDF header may be preceded by up to 1024 bytes
  if (ascii(0, Math.min(b.length, 1024)).includes('%PDF-')) return 'application/pdf'
  if (b.length >= 12 && ascii(4, 4) === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(ascii(8, 4))) {
    return 'image/heic'
  }
  return null
}