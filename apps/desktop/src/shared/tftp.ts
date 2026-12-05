/**
 * The TFTP server (docs/design/TFTP.md): types shared by main, the tftp-host process and the
 * renderer. Pure, no Node APIs.
 */

/** Time box choices, in minutes. */
export const TFTP_MINUTES = [5, 15, 30, 60] as const
export type TftpMinutes = (typeof TFTP_MINUTES)[number]
/** A run never lasts longer than this, extensions included (review B7). */
export const TFTP_MAX_TOTAL_MIN = 120
export const TFTP_EXTEND_MIN = 15
/** In-flight transfers may finish this long after the deadline (review OP3: hard cap, not extendable). */
export const TFTP_GRACE_MS = 30 * 60_000
/** Fixed caps (review: adjustable caps were cut). */
export const TFTP_FILE_BYTES = 256 * 1024 * 1024
export const TFTP_RUN_BYTES = 1024 * 1024 * 1024
/** Free disk space a receive must leave. */
export const TFTP_FREE_FLOOR = 1024 * 1024 * 1024
export const TFTP_MAX_ALLOW = 16

export interface TftpInterface {
  iface: string
  address: string
  /** `10.20.0.5/24`, when the OS gives a netmask. */
  cidr: string | null
  loopback: boolean
}

export interface TftpServedFile {
  name: string
  size: number
}

/** What the chosen folder serves (main lists it; the renderer never sees another path). */
export interface TftpFolderView {
  path: string
  files: TftpServedFile[]
  /** Entries that are not served (hidden, links, unsupported names, folders are not counted). */
  skipped: number
  /** Why the folder can't be used at all, when it can't. */
  refusal: string | null
  /** Checked but not listed yet (chooseFolder answers before the listing): ask folder() for the files. */
  reading?: boolean
  /** The listing could not be completed (Windows didn't say which files are hidden in time): nothing is served; folder() tries again. */
  retry?: boolean
}

/** The active tab's socket, when it is a direct connection (no jump host, not serial). */
export interface TftpPeer {
  local: string | null
  remote: string | null
}

export interface TftpStartRequest {
  iface: string
  address: string
  port: number
  allow: string[]
  receive: boolean
  minutes: TftpMinutes
  /** macOS only: the token main handed out after it saw EACCES for this bind (§ 4.4). */
  wildcardToken?: string
}

export type TftpBindError = 'EACCES' | 'EADDRINUSE' | 'EADDRNOTAVAIL' | 'other'

export type TftpStartResult =
  | { ok: true }
  | { ok: false; error: string; code?: TftpBindError | 'cancelled' | 'refused'; wildcardToken?: string }

export interface TftpTransferView {
  id: string
  dir: 'get' | 'put'
  client: string
  file: string
  bytes: number
  total?: number
  state: 'running' | 'done' | 'error' | 'cancelled' | 'timeout'
  error?: string
}

export interface TftpDrops {
  packets: number
  distinct: number
  overflow: boolean
  sources: { address: string; count: number }[]
}

export type TftpStatus =
  | { state: 'idle'; lastStop?: string }
  | {
      state: 'starting' | 'running' | 'winding-down'
      address: string
      port: number
      wildcard: boolean
      folder: string
      allow: string[]
      receive: boolean
      /** Milliseconds left until the deadline (or until the grace ends, when winding down), at `at`. */
      remainingMs: number
      /** performance.now()-free: the renderer counts down from when it received the status. */
      totalMinutes: number
      canExtend: boolean
      transfers: TftpTransferView[]
      drops: TftpDrops
      /** No request has arrived yet (the Windows firewall hint shows until one does). */
      quiet: boolean
    }

/** window.netaira.tftp: no call names a path (the folder is main's own). */
export interface TftpApi {
  interfaces(): Promise<TftpInterface[]>
  /** The active tab's direct addresses, when the calling window owns it. */
  peer(tabId: string): Promise<TftpPeer | null>
  folder(): Promise<TftpFolderView>
  chooseFolder(): Promise<TftpFolderView>
  start(req: TftpStartRequest): Promise<TftpStartResult>
  extend(): Promise<{ ok: boolean; error?: string }>
  stop(): Promise<void>
  status(): Promise<TftpStatus>
  onEvent(cb: (s: TftpStatus) => void): () => void
}

/** Main → tftp-host (validated with zod in the host). */
export type MainToTftpHost =
  | {
      t: 'start'
      bind: string
      port: number
      wildcard: boolean
      allow: string[]
      folder: { path: string; dev: string; ino: string }
      receive: boolean
      durationMs: number
      graceMs: number
    }
  | { t: 'extend'; durationMs: number }
  | { t: 'wind-down'; reason: string }
  | { t: 'stop'; reason: string }
  | { t: 'ping' }

/** tftp-host → main. */
export type TftpHostToMain =
  | { t: 'started'; port: number }
  | { t: 'bind-error'; code: TftpBindError; message: string }
  | { t: 'transfer'; id: string; dir: 'get' | 'put'; client: string; file: string; bytes: number; total?: number; state: TftpTransferView['state']; blksize: number; durationMs: number; error?: string; sha256?: string }
  | { t: 'refused'; client: string; dir: 'get' | 'put'; file: string; why: string }
  | { t: 'drops'; drops: TftpDrops; rateDrops: number }
  | { t: 'winding-down'; reason: string }
  | { t: 'folder-replaced' }
  | { t: 'stopped'; reason: string; drops: TftpDrops; rateDrops: number }

/** The device command to type, for the active tab's platform (shown with a Copy button). */
export function tftpExample(platform: string | undefined, address: string, port: number): string | null {
  const host = port === 69 ? address : `${address}:${port}`
  switch (platform) {
    case 'ios':
    case 'iosxe':
    case 'c9800':
      return port === 69 ? `copy tftp://${address}/<file> flash:` : null
    case 'nxos':
      return port === 69 ? `copy tftp://${address}/<file> bootflash: vrf management` : null
    case 'fortios':
      return port === 69 ? `execute restore image tftp <file> ${address}` : null
    case 'aoscx':
      return `copy tftp://${host}/<file> primary vrf mgmt`
    default:
      return null
  }
}
