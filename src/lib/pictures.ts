// Where pictures may come from. One list for the app's checks and the browser's (the
// Content-Security-Policy in next.config.ts). The database applies the same rule to everything
// it saves (safe_cover and safe_avatar); keep them in step.

const COVER_HOSTS = /^(images\.igdb\.com|shared\.steamstatic\.com|steamcdn-a\.akamaihd\.net|[a-z0-9-]+\.(akamai|fastly|cloudflare)\.steamstatic\.com)$/

/** The hosts above as Content-Security-Policy sources. */
export const PICTURE_SOURCES = [
  'https://images.igdb.com',
  'https://*.steamstatic.com',
  'https://steamcdn-a.akamaihd.net',
  'https://cdn.discordapp.com',
]

/** A cover from one of the game catalogs (or a sample cover when developing), else null. */
export function allowedCover(url: unknown): string | null {
  if (typeof url !== 'string' || !url || url.length > 500) return null
  if (/^\/dev-covers\/[a-z0-9-]+\.svg$/.test(url)) return url
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.username && !u.port && COVER_HOSTS.test(u.hostname) ? u.toString() : null
  } catch {
    return null
  }
}
