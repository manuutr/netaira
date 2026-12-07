/**
 * Log file names (SecureCRT-style tokens), pure so the Settings field can preview the exact name
 * the session host writes (engineer-native P2-14). session-host/logger.ts resolves it under the
 * log folder.
 */

export interface LogContext {
  session: string
  host: string
  port: number
  user: string
}

export const DEFAULT_LOG_TEMPLATE = '%S_%Y-%M-%D_%h-%m-%s.log'

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const safe = (s: string) => s.replace(/[^\w.@-]+/g, '_').slice(0, 60) || 'session'

const TOKENS = new Set(['S', 'H', 'P', 'U', 'Y', 'M', 'D', 'h', 'm', 's', 't', '%'])

/** Tokens the template uses that Netaira does not know ("%Q"), in order, each once (round 5, D07). */
export function unknownTokens(template: string): string[] {
  const out: string[] = []
  for (const m of template.matchAll(/%(.)/g)) if (!TOKENS.has(m[1]!) && !out.includes('%' + m[1])) out.push('%' + m[1])
  return out
}

/** Expand a log-name template. Pure, exported for tests. */
export function expandTemplate(template: string, ctx: LogContext, d: Date): string {
  const map: Record<string, string> = {
    S: safe(ctx.session),
    H: safe(ctx.host),
    P: String(ctx.port),
    U: safe(ctx.user),
    Y: String(d.getFullYear()),
    M: pad(d.getMonth() + 1),
    D: pad(d.getDate()),
    h: pad(d.getHours()),
    m: pad(d.getMinutes()),
    s: pad(d.getSeconds()),
    t: String(d.getTime()),
    '%': '%'
  }
  return template.replace(/%(.)/g, (whole, k: string) => map[k] ?? whole)
}

/**
 * The file name a template gives, relative to the log folder, with "/" between subfolders: no
 * empty, "." or ".." parts, no characters Windows refuses, no hidden files, always ".log".
 */
export function logFileName(template: string, ctx: LogContext, d: Date): string {
  let name = expandTemplate(template || DEFAULT_LOG_TEMPLATE, ctx, d).replace(/\\/g, '/')
  name = name
    .split('/')
    .filter((p) => p && p !== '.' && p !== '..')
    // No hidden files or folders (".bashrc", ".ssh/…"): logs are plain, visible files.
    .map((p) => p.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/^\.+/, '_'))
    .join('/')
  if (!name) name = expandTemplate(DEFAULT_LOG_TEMPLATE, ctx, d)
  // Always a .log file, so a template can never name a script, key or config file.
  if (!/\.log$/i.test(name)) name += '.log'
  return name
}
