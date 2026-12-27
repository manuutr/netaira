/** An error as a sentence, without what Electron and JavaScript put in front ("Error invoking remote method 'x': TypeError: …"). */
export function errorText(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}
