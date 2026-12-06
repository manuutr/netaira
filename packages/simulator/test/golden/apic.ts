/** apic golden fixtures (see harness.ts for the entry shape). Transcripts are synthetic, from docs/research/cli-cisco-apic.md. */
import type { GoldenEntry } from './harness.ts'

const DOC = 'docs/research/cli-cisco-apic.md'

export const apic: GoldenEntry[] = [
  { id: 'errors', platform: 'apic', doc: DOC, heading: '## Errors', mode: 'exact' },
  { id: 'moquery-tenant', platform: 'apic', doc: DOC, heading: '## moquery', block: 0, mode: 'exact' },
  { id: 'moquery-cep', platform: 'apic', doc: DOC, heading: '## moquery', block: 1, mode: 'exact' },
  { id: 'show-endpoints', platform: 'apic', doc: DOC, heading: '## show endpoints', mode: 'exact' },
  { id: 'fabric-membership', platform: 'apic', doc: DOC, heading: '## Read-only daily commands', block: 0, mode: 'exact' },
  { id: 'fnvread', platform: 'apic', doc: DOC, heading: '## Read-only daily commands', block: 1, mode: 'exact' },
  { id: 'show-version', platform: 'apic', doc: DOC, heading: '## Fingerprint', mode: 'exact' }
]
