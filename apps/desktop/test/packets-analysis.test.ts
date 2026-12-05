import type { DissectSession } from '@goodtools/wiregasm'
import { describe, expect, it } from 'vitest'
import { fields, indexFrames, pageOf, type Trace } from '../src/main/packets/analysis'
import { PAGE_SIZE } from '@shared/packets'

/** The trace view built from decoder rows (src/main/packets/analysis.ts), with a stand-in decoder. */

type Row = Partial<Record<(typeof fields)[number], string>>

/** A DissectSession that serves `rows` the way wiregasm does: pages of frames whose columns follow `fields`. */
function session(rows: Row[], o: { stall?: boolean } = {}) {
  const live = { pages: 0, columns: 0 }
  const s = {
    getFrames(_filter: string, skip: number, limit: number) {
      const page = o.stall ? [] : rows.slice(skip, skip + limit)
      live.pages++
      return {
        matched: rows.length,
        frames: {
          size: () => page.length,
          get: (i: number) => {
            live.columns++
            return { columns: { get: (n: number) => page[i]![fields[n]!] ?? '', delete: () => void live.columns-- } }
          },
          delete: () => void live.pages--
        }
      }
    }
  }
  return { s: s as unknown as DissectSession, live }
}

let n = 0
const frame = (r: Row): Row => ({ 'frame.number': String(++n), 'frame.time_relative': '0.000', 'frame.len': '60', 'frame.protocols': 'eth:ethertype:ip:tcp', ...r })
const tcp = (stream: string, r: Row = {}): Row =>
  frame({ 'ip.src': '10.0.0.1', 'ip.dst': '10.0.0.2', 'tcp.srcport': '50000', 'tcp.dstport': '22', 'tcp.stream': stream, ...r })

const trace = (rows: Row[], filter = ''): Trace => ({ id: 't1', name: 'cap.pcap', bytes: Buffer.alloc(10), inspected: rows.length, filter, data: indexFrames(session(rows).s, filter) })

describe('packet rows', () => {
  it('names the top protocol layer, skipping data, ethertype and Wireshark pseudo-layers', () => {
    const rows = [
      frame({ 'frame.protocols': 'eth:ethertype:ip:tcp:tls' }),
      frame({ 'frame.protocols': 'eth:ethertype:ip:udp:data' }),
      frame({ 'frame.protocols': 'eth:ethertype:ip:tcp:_ws.malformed' }),
      frame({ 'frame.protocols': '' })
    ]
    expect(pageOf(trace(rows), 0).rows.map((r) => r.protocol)).toEqual(['TLS', 'UDP', 'TCP', 'Unknown'])
  })

  it('spells out TCP flags, sequence numbers and ACK RTT', () => {
    const row = pageOf(trace([tcp('0', { 'tcp.flags': '0x0012', 'tcp.seq': '0', 'tcp.ack': '1', 'tcp.analysis.ack_rtt': '0.0123' })]), 0).rows[0]!
    expect(row.detail).toBe('50000 → 22 · SYN ACK · Seq 0 · Ack 1 · ACK RTT 12.30 ms')
    expect(row.source).toBe('10.0.0.1')
    expect(row.destination).toBe('10.0.0.2')
  })

  it('names DNS response codes, and leaves an unknown one as a number', () => {
    const rows = [
      frame({ 'frame.protocols': 'eth:ip:udp:dns', 'dns.flags.rcode': '3' }),
      frame({ 'frame.protocols': 'eth:ip:udp:dns', 'dns.flags.rcode': '23' })
    ]
    const [a, b] = pageOf(trace(rows), 0).rows
    expect(a!.detail).toBe('DNS response code 3 (NXDOMAIN)')
    expect(b!.detail).toBe('DNS response code 23')
  })

  it('falls back from IP to ARP to Ethernet addresses, then to a dash', () => {
    const rows = [
      frame({ 'frame.protocols': 'eth:arp', 'arp.src.proto_ipv4': '10.0.0.9', 'arp.dst.proto_ipv4': '10.0.0.1' }),
      frame({ 'frame.protocols': 'eth:lldp', 'eth.src': 'aa:bb:cc:00:00:01', 'eth.dst': '01:80:c2:00:00:0e' }),
      frame({ 'frame.protocols': 'eth' })
    ]
    expect(pageOf(trace(rows), 0).rows.map((r) => [r.source, r.destination])).toEqual([
      ['10.0.0.9', '10.0.0.1'],
      ['aa:bb:cc:00:00:01', '01:80:c2:00:00:0e'],
      ['—', '—']
    ])
  })

  it('carries only the listed header fields that have a value', () => {
    const row = pageOf(trace([tcp('0', { 'ip.ttl': '64', 'tcp.window_size': '512' })]), 0).rows[0]!
    expect(row.headers).toEqual([
      { name: 'ip.ttl', value: '64' },
      { name: 'tcp.stream', value: '0' },
      { name: 'tcp.window_size', value: '512' }
    ])
  })
})

describe('signals', () => {
  it('counts each kind of trouble with its first frame and a Wireshark filter to see it', () => {
    n = 0
    const rows = [
      tcp('0'),
      tcp('0', { 'tcp.analysis.retransmission': '1' }),
      tcp('0', { 'tcp.analysis.fast_retransmission': '1' }),
      tcp('1', { 'tcp.flags.reset': 'True' }),
      tcp('1', { 'tcp.analysis.zero_window': '1' }),
      frame({ 'frame.protocols': 'eth:ip:icmp', 'icmp.type': '3', 'icmp.code': '1' }),
      frame({ 'frame.protocols': 'eth:ipv6:icmpv6', 'icmpv6.type': '1' }),
      frame({ 'frame.protocols': 'eth:ip:udp:dns', 'dns.flags.rcode': '2' })
    ]
    const t = trace(rows)
    expect(t.data.signals).toEqual([
      { label: 'TCP retransmission', filter: expect.stringContaining('tcp.analysis.retransmission'), count: 2, firstFrame: 2 },
      { label: 'TCP zero window', filter: 'tcp.analysis.zero_window', count: 1, firstFrame: 5 },
      { label: 'TCP reset', filter: 'tcp.flags.reset == 1', count: 1, firstFrame: 4 },
      { label: 'DNS error', filter: 'dns.flags.rcode > 0', count: 1, firstFrame: 8 },
      { label: 'Destination unreachable', filter: 'icmp.type == 3 || icmpv6.type == 1', count: 2, firstFrame: 6 }
    ])
    expect(pageOf(t, 0).rows[3]!.signals).toEqual(['TCP reset'])
    expect(pageOf(t, 0).rows[0]!.signals).toEqual([])
  })

  it('keeps at most three example rows per signal', () => {
    const rows = Array.from({ length: 10 }, () => tcp('0', { 'tcp.analysis.retransmission': '1' }))
    const t = trace(rows)
    expect(t.data.signals[0]!.count).toBe(10)
    expect(t.data.examples).toHaveLength(3)
  })

  it('does not count a reset flag of 0 or a DNS rcode of 0', () => {
    const t = trace([tcp('0', { 'tcp.flags.reset': '0' }), frame({ 'dns.flags.rcode': '0' })])
    expect(t.data.signals).toEqual([])
  })
})

describe('conversations and protocols', () => {
  it('groups frames by Wireshark stream id, sums bytes, brackets IPv6 and ranks by bytes', () => {
    const rows = [
      tcp('0', { 'frame.len': '100' }),
      tcp('0', { 'frame.len': '100', 'ip.src': '10.0.0.2', 'ip.dst': '10.0.0.1', 'tcp.srcport': '22', 'tcp.dstport': '50000' }),
      frame({ 'frame.len': '1500', 'frame.protocols': 'eth:ipv6:udp', 'ipv6.src': '2001:db8::1', 'ipv6.dst': '2001:db8::2', 'udp.srcport': '5353', 'udp.dstport': '53', 'udp.stream': '7' })
    ]
    const t = trace(rows)
    expect(t.data.conversations).toEqual([
      { filter: 'udp.stream == 7', endpoints: '[2001:db8::1]:5353 ↔ [2001:db8::2]:53', frames: 1, bytes: 1500, firstFrame: expect.any(Number) },
      { filter: 'tcp.stream == 0', endpoints: '10.0.0.1:50000 ↔ 10.0.0.2:22', frames: 2, bytes: 200, firstFrame: expect.any(Number) }
    ])
    expect(t.data.protocols).toEqual([
      { name: 'TCP', count: 2 },
      { name: 'UDP', count: 1 }
    ])
  })

  it('shows the ten largest conversations only', () => {
    const rows = Array.from({ length: 15 }, (_, i) => tcp(String(i), { 'frame.len': String(100 + i) }))
    const c = trace(rows).data.conversations
    expect(c).toHaveLength(10)
    expect(c[0]!.bytes).toBe(114)
    expect(c.at(-1)!.bytes).toBe(105)
  })
})

describe('pages', () => {
  it(`stores rows in compressed pages of ${PAGE_SIZE} and serves any page, clamping past the end`, () => {
    const rows = Array.from({ length: PAGE_SIZE * 2 + 5 }, (_, i) => tcp('0', { 'frame.number': String(i + 1) }))
    const t = trace(rows, 'tcp')
    expect(t.data.matched).toBe(rows.length)
    expect(t.data.pages).toHaveLength(3)
    expect(pageOf(t, 1).rows[0]!.frame).toBe(PAGE_SIZE + 1)
    const last = pageOf(t, 99)
    expect(last.page).toBe(2)
    expect(last.rows.map((r) => r.frame)).toEqual([201, 202, 203, 204, 205])
    expect(last).toMatchObject({ id: 't1', name: 'cap.pcap', bytes: 10, filter: 'tcp', matched: rows.length })
  })

  it('an empty result has no pages and no rows', () => {
    const t = trace([])
    expect(t.data.pages).toEqual([])
    expect(pageOf(t, 0)).toMatchObject({ page: 0, rows: [], matched: 0 })
  })

  it('refuses a decoder page that comes back empty before the end, and frees every page and column it read', () => {
    const rows = Array.from({ length: 600 }, () => tcp('0'))
    const stalled = session(rows, { stall: true })
    expect(() => indexFrames(stalled.s, '')).toThrow(/incomplete page/)
    expect(stalled.live.pages).toBe(0)
    const ok = session(rows)
    indexFrames(ok.s, '')
    expect(ok.live).toEqual({ pages: 0, columns: 0 })
  })
})
