import { readFile, writeFile } from 'node:fs/promises'

/**
 * What a picture, video or spoken file remembers about being made.
 *
 * Until this existed, savePictures() wrote the image bytes and nothing else —
 * so a file on disk could say what it showed (the prompt is in its name) but
 * never which engine drew it, what it cost, or which conversation asked for it.
 * All of that was in hand at the moment of saving and thrown away.
 *
 * A JSON file beside the media rather than embedded metadata: EXIF cannot hold
 * this for a WAV or an MP4, writing it would mean a codec per format, and a
 * sidecar can be read by anything — including the web UI, which is dependency-
 * free Node and could not parse an EXIF block if it wanted to.
 *
 * Everything is optional. A sidecar is a bonus on top of a file that already
 * stands alone, so a half-written one must never make the media unreadable.
 */
export type MediaSidecar = {
  /** Schema version. Present so a later shape can be told from this one. */
  v: 1
  kind: 'picture' | 'video' | 'speech'
  /** What was asked for. Also in the filename, but truncated there. */
  prompt?: string
  /** Things asked to be left out, where the engine took them. */
  avoid?: string
  engine?: { id: string; label: string; free?: boolean }
  model?: { id?: string; label?: string }
  /** What this kind of call costs, in the engine's own words. */
  cost?: string
  /** The chat that asked, so a file can lead back to its conversation. */
  sessionId?: string
  /** ISO 8601. The file's mtime says the same thing until someone copies it. */
  madeAt: string
  /** Seconds, for video and speech. */
  seconds?: number
  /** The voice, for speech. */
  voice?: string
}

/** The sidecar that belongs to a media file: the same path plus `.json`. */
export function sidecarPathFor(mediaPath: string): string {
  return `${mediaPath}.json`
}

/**
 * Write one, and never fail the thing that made it.
 *
 * A picture that exists with no sidecar is a picture. A picture that failed to
 * save because its metadata could not be written is a bug, and this runs after
 * a call that may have cost real money — so every error here is swallowed on
 * purpose.
 */
export async function writeMediaSidecar(
  mediaPath: string,
  sidecar: MediaSidecar,
): Promise<void> {
  try {
    await writeFile(sidecarPathFor(mediaPath), JSON.stringify(sidecar, null, 2), 'utf8')
  } catch {
    // Read-only directory, full disk, a racing delete. The media is saved.
  }
}

/**
 * Read one back, or null.
 *
 * Null covers every way this can go wrong — absent, unreadable, truncated,
 * not an object — because all of them mean the same thing to a caller: this
 * file does not know where it came from.
 */
export async function readMediaSidecar(
  mediaPath: string,
): Promise<MediaSidecar | null> {
  try {
    const raw = await readFile(sidecarPathFor(mediaPath), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as MediaSidecar
  } catch {
    return null
  }
}
