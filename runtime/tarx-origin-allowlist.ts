/** Single source of truth for browser origins accepted by the local bridge,
 * pairing claim, and paired listener. Production origins stay pinned.
 * Dev origins are an explicit local opt-in and stay off in production builds. */

export const PRODUCTION_BROWSER_ORIGINS = ['https://www.tarx.com', 'https://tarx.com'] as const

const DEFAULT_DEV_PORTS = [3000, 3001, 3002, 5173]
const PREVIEW_GIT = /^https:\/\/tarx-agent-ux-git-([a-z0-9-]{1,80})-tarx\.vercel\.app$/
const PREVIEW_DEPLOY = /^https:\/\/tarx-agent-ux-([a-z0-9-]{1,80})\.vercel\.app$/
const SAFE_SLUG = /^[a-z0-9-]+$/

export type OriginAllowlist = { has(origin: string): boolean }

export function isProductionBuild(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' || env.TARX_BUILD_ENV === 'production'
}

export function isDevOriginAllowlistEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TARX_DEV_ALLOW_ORIGINS === '1' && !isProductionBuild(env)
}

function localhostPorts(env: NodeJS.ProcessEnv): number[] {
  const raw = env.TARX_DEV_LOCALHOST_PORTS
  const parts = (raw && raw.trim() ? raw : DEFAULT_DEV_PORTS.join(',')).split(',')
  const ports: number[] = []
  for (const part of parts) {
    const n = Number(part.trim())
    if (Number.isInteger(n) && n >= 1 && n <= 65535) ports.push(n)
  }
  return ports.length ? ports : [...DEFAULT_DEV_PORTS]
}

function canonicalLocalhostOrigin(origin: string, env: NodeJS.ProcessEnv): string | null {
  let url: URL
  try { url = new URL(origin) } catch { return null }
  if (url.protocol !== 'http:' || url.username || url.password || url.search || url.hash) return null
  if (url.hostname !== 'localhost') return null
  if (url.pathname !== '/' && url.pathname !== '') return null
  const port = url.port === '' ? 80 : Number(url.port)
  if (!Number.isInteger(port) || !localhostPorts(env).includes(port)) return null
  const canonical = 'http://localhost:' + String(port)
  return origin === canonical ? canonical : null
}

function canonicalPreviewOrigin(origin: string): string | null {
  const git = PREVIEW_GIT.exec(origin)
  if (git) {
    const slug = git[1]
    if (!SAFE_SLUG.test(slug)) return null
    const canonical = 'https://tarx-agent-ux-git-' + slug + '-tarx.vercel.app'
    return origin === canonical ? canonical : null
  }
  const deploy = PREVIEW_DEPLOY.exec(origin)
  if (!deploy) return null
  const slug = deploy[1]
  if (!SAFE_SLUG.test(slug)) return null
  const canonical = 'https://tarx-agent-ux-' + slug + '.vercel.app'
  return origin === canonical ? canonical : null
}

/** Reconstruct an allowlisted origin from validated components. Never returns
 * the caller-supplied string; production values come from the static list. */
export function canonicalBrowserOrigin(origin: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (typeof origin !== 'string' || !origin) return null
  for (const allowed of PRODUCTION_BROWSER_ORIGINS) {
    if (origin === allowed) return allowed
  }
  if (!isDevOriginAllowlistEnabled(env)) return null
  return canonicalLocalhostOrigin(origin, env) ?? canonicalPreviewOrigin(origin)
}

export function isAllowedBrowserOrigin(origin: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return canonicalBrowserOrigin(origin, env) !== null
}

function canonicalFromAllowlist(origin: string, allowedOrigins?: OriginAllowlist): string | null {
  if (!allowedOrigins) return null
  if (allowedOrigins instanceof Set) {
    for (const allowed of allowedOrigins) {
      if (typeof allowed === 'string' && origin === allowed) return allowed
    }
    return null
  }
  return null
}

function enumeratedDevOrigins(env: NodeJS.ProcessEnv): string[] {
  if (!isDevOriginAllowlistEnabled(env)) return []
  return localhostPorts(env).map(port => 'http://localhost:' + String(port))
}

/** CORS may only echo a constant or a localhost origin rebuilt from a trusted
 * port number. Preview hosts stay authorized for pairing, but credentialed CORS
 * reflects only these reconstructed values. */
export function credentialedCorsOrigin(origin: unknown, env: NodeJS.ProcessEnv = process.env): string | null {
  if (typeof origin !== 'string' || !origin) return null
  if (origin === 'https://www.tarx.com') return 'https://www.tarx.com'
  if (origin === 'https://tarx.com') return 'https://tarx.com'
  for (const allowed of enumeratedDevOrigins(env)) {
    if (origin === allowed) return allowed
  }
  return null
}

/** Helper is authoritative for production and optional dev origins. An injected
 * Set remains valid so existing fixtures can keep passing stored origin strings. */
export function canonicalAllowedOrigin(origin: unknown, allowedOrigins?: OriginAllowlist, env: NodeJS.ProcessEnv = process.env): string | null {
  if (typeof origin !== 'string' || !origin) return null
  return canonicalBrowserOrigin(origin, env) ?? canonicalFromAllowlist(origin, allowedOrigins)
}

export function originAllowed(origin: unknown, allowedOrigins?: OriginAllowlist, env: NodeJS.ProcessEnv = process.env): boolean {
  return canonicalAllowedOrigin(origin, allowedOrigins, env) !== null
}

export function createBrowserOriginAllowlist(env: NodeJS.ProcessEnv = process.env): OriginAllowlist {
  return { has: (origin: string) => isAllowedBrowserOrigin(origin, env) }
}
