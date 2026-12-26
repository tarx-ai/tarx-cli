/** Governed computer host factory. Reuses the existing consent store, native
 * executor, task controller and receipts. Does not start a second loop.
 * Missing artifacts, scope, or driver/accessibility fail closed. */
import {lstat} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {createComputerHostConsent,issueNativeHostGrant,type NativeHostGrant} from './tarx-computer-consent.ts'
import {verifyComputerArtifacts,type ComputerArtifacts,type NativeAccountAccess,type NativeScope} from './tarx-computer-executor.ts'
import type {ComputerSubmission,PrepareBrowserTask} from './tarx-computer-task.ts'

export type ComputerApprovalReview = {
  request_id: string
  channel_id: string
  agent_id: string
  goal: string
}

export type ComputerApprovalDecision = (review: ComputerApprovalReview, signal: AbortSignal) => Promise<boolean>

export type GovernedComputerHost = {
  artifacts: ComputerArtifacts
  consent: ReturnType<typeof createComputerHostConsent>
  prepareBrowser: PrepareBrowserTask
  resolveAccountAccess?: NativeAccountAccess
  onCursorState?: (rendered: boolean) => void
}

export type ComputerApprovalGate = {
  decide: ComputerApprovalDecision
  waitForPending: () => Promise<ComputerApprovalReview>
  allow: () => void
  deny: () => void
}

export function createComputerApprovalGate(): ComputerApprovalGate {
  let pending: {review: ComputerApprovalReview; resolve: (allowed: boolean) => void} | null = null
  const waiters: Array<(review: ComputerApprovalReview) => void> = []
  const settle = (allowed: boolean) => {
    const current = pending
    pending = null
    current?.resolve(allowed)
  }
  return {
    decide: (review, signal) => new Promise<boolean>(resolve => {
      pending = {review, resolve}
      waiters.splice(0).forEach(waiter => waiter(review))
      const onAbort = () => { if (pending?.resolve === resolve) settle(false) }
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, {once: true})
    }),
    waitForPending: () => pending ? Promise.resolve(pending.review) : new Promise(resolve => waiters.push(resolve)),
    allow: () => settle(true),
    deny: () => settle(false),
  }
}

export async function computerDriverAvailable(artifacts?: ComputerArtifacts): Promise<boolean> {
  if (process.platform === 'win32') return false
  if (!artifacts) return false
  try {
    await verifyComputerArtifacts(artifacts)
    const adapter = await lstat(artifacts.adapter.path)
    return adapter.isFile() && !adapter.isSymbolicLink()
  } catch {
    return false
  }
}

async function loadArtifactsFromEnv(env: NodeJS.ProcessEnv): Promise<ComputerArtifacts | null> {
  const coreDirectory = env.TARX_COMPUTER_CORE_DIR
  const coreSource = env.TARX_COMPUTER_CORE_SOURCE
  const adapter = env.TARX_COMPUTER_ADAPTER
  const node = env.TARX_COMPUTER_NODE
  const filesRaw = env.TARX_COMPUTER_FILES
  if (!coreDirectory || !coreSource || !adapter || !node || !filesRaw) return null
  if (![coreDirectory, adapter, node].every(path => isAbsolute(path))) return null
  let files: Record<string, string>
  try { files = JSON.parse(filesRaw) } catch { return null }
  if (!files || typeof files !== 'object' || Array.isArray(files)) return null
  const {createHash} = await import('node:crypto')
  const {readFile, realpath} = await import('node:fs/promises')
  const hash = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex')
  try {
    return {
      coreSource,
      coreDirectory: await realpath(coreDirectory),
      files,
      node: {path: await realpath(node), sha256: await hash(node)},
      adapter: {path: await realpath(adapter), sha256: await hash(adapter)},
    }
  } catch {
    return null
  }
}

export async function createGovernedComputerHost(input: {
  artifacts?: ComputerArtifacts
  resolveScope?: (request: Readonly<ComputerSubmission>) => NativeScope | Promise<NativeScope>
  decideApproval?: ComputerApprovalDecision
  resolveAccountAccess?: NativeAccountAccess
  onCursorState?: (rendered: boolean) => void
  env?: NodeJS.ProcessEnv
  max_steps?: number
  timeout_ms?: number
  ttl_ms?: number
} = {}): Promise<GovernedComputerHost> {
  const env = input.env ?? process.env
  const artifacts = input.artifacts ?? await loadArtifactsFromEnv(env)
  if (!artifacts || !await computerDriverAvailable(artifacts)) throw Error('computer_driver_unavailable')
  if (typeof input.resolveScope !== 'function') throw Error('computer_driver_unavailable')
  const consent = createComputerHostConsent()
  const max_steps = input.max_steps ?? 2
  const timeout_ms = input.timeout_ms ?? 8000
  const ttl_ms = input.ttl_ms ?? 60_000
  const decide = input.decideApproval ?? (async () => false)
  const prepareBrowser: PrepareBrowserTask = async ({identity, request, paired, signal}) => {
    if (signal.aborted || !await paired()) return null
    let scope: NativeScope
    try { scope = structuredClone(await input.resolveScope!(Object.freeze({...request}))) }
    catch { return null }
    const review: ComputerApprovalReview = {request_id: request.request_id, channel_id: request.channel_id, agent_id: request.agent_id, goal: request.goal}
    let allowed = false
    try { allowed = await decide(review, signal) } catch { return null }
    if (!allowed || signal.aborted || !await paired()) return null
    const grant: NativeHostGrant = {
      artifacts,
      consent,
      request: {request_id: request.request_id, channel_id: request.channel_id, agent_id: request.agent_id, goal: request.goal, ...(request.context !== undefined ? {context: request.context} : {})},
      subject_id: identity.subject_id,
      install_id: identity.install_id,
      actions: scope.actions,
      scope,
      expires_at: Date.now() + ttl_ms,
      max_steps,
      timeout_ms,
      stillAuthorized: paired,
    }
    const session = await issueNativeHostGrant(grant)
    if (!session) return null
    return {session, release: () => consent.revoke(session.session_id)}
  }
  return {artifacts, consent, prepareBrowser, resolveAccountAccess: input.resolveAccountAccess, onCursorState: input.onCursorState}
}
