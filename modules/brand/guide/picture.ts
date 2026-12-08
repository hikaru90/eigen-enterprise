/**
 * A picked picture made small in the browser: at most `max` pixels, always drawn onto a canvas (an
 * SVG becomes pixels too), so nothing a file carries besides its picture is ever stored.
 */
export async function smallPicture(file: File, max = 1200): Promise<{ mime: string; dataB64: string }> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const width = image.naturalWidth || max
    const height = image.naturalHeight || max
    const scale = Math.min(1, max / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This browser cannot resize pictures')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    // Safari has no WebP encoder and answers with PNG: the data URL says which one it is.
    const [head, dataB64] = canvas.toDataURL('image/webp', 0.85).split(',')
    return { mime: head!.slice('data:'.length, head!.indexOf(';')), dataB64: dataB64! }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export const pictureUrl = (id: string): string => `/api/brand/guide/pictures/${id}`
