/** Single source of truth for browser origins accepted by the local bridge,
 * pairing claim, and paired listener. Production origins stay pinned.
 * Dev origins are an explicit local opt-in and stay off in production builds. */

export const PRODUCTION_BROWSER_ORIGINS = ['https://www.tarx.com', 'https://tarx.com'] as const

const DEFAULT_DEV_PORTS = [3000, 3001, 3002, 5173]
const PREVIEW_DEPLOY = /^https:\/\/tarx-agent-ux-[a-z0-9-]+\.vercel\.app$/
const PREVIEW_GIT = /^https:\/\/tarx-agent-ux-git-[a-z0-9-]+-tarx\.vercel\.app$/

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

function isDevLocalhostOrigin(origin: string, env: NodeJS.ProcessEnv): boolean {
  let url: URL
  try { url = new URL(origin) } catch { return false }
  if (url.protocol !== 'http:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return false
  if (url.hostname !== 'localhost') return false
  const port = url.port ? Number(url.port) : 80
  return localhostPorts(env).includes(port) && origin === 'http://localhost:' + port
}

function isTarxAgentUxPreview(origin: string): boolean {
  return PREVIEW_DEPLOY.test(origin) || PREVIEW_GIT.test(origin)
}

export function isAllowedBrowserOrigin(origin: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (typeof origin !== 'string' || !origin) return false
  if ((PRODUCTION_BROWSER_ORIGINS as readonly string[]).includes(origin)) return true
  if (!isDevOriginAllowlistEnabled(env)) return false
  return isDevLocalhostOrigin(origin, env) || isTarxAgentUxPreview(origin)
}

/** Helper is authoritative for production and optional dev origins. An injected
 * allowlist remains valid so existing fixtures can keep passing a Set. */
export function originAllowed(origin: unknown, allowedOrigins?: OriginAllowlist, env: NodeJS.ProcessEnv = process.env): boolean {
  if (typeof origin !== 'string' || !origin) return false
  if (isAllowedBrowserOrigin(origin, env)) return true
  return Boolean(allowedOrigins?.has(origin))
}

export function createBrowserOriginAllowlist(env: NodeJS.ProcessEnv = process.env): OriginAllowlist {
  return { has: (origin: string) => isAllowedBrowserOrigin(origin, env) }
}
