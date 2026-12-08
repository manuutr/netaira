import { describe, expect, it } from 'vitest'
import { parsePing, parseTraceroute, pingFinding, probeKind, readProbe, traceFindings } from '../src/probe'

/**
 * Fixtures are modelled on the vendors' documented output (Cisco IOS/IOS-XE/IOS-XR/NX-OS command
 * references, Arista EOS and Juniper Junos manuals, Fortinet CLI reference), with lab addresses.
 */
const texts = (command: string, out: string): string[] => readProbe(command, out)?.findings.map((f) => f.text) ?? []

describe('probeKind', () => {
  it('knows ping and traceroute as typed on every platform', () => {
    expect(probeKind('ping 10.0.0.9')).toBe('ping')
    expect(probeKind('ping vrf MGMT 10.0.0.9 repeat 100')).toBe('ping')
    expect(probeKind('do ping 10.0.0.9')).toBe('ping')
    expect(probeKind('execute ping 10.0.0.9')).toBe('ping')
    expect(probeKind('ping6 2001:db8::1')).toBe('ping')
    expect(probeKind('traceroute 10.0.0.9')).toBe('traceroute')
    expect(probeKind('trace 10.0.0.9')).toBe('traceroute')
    expect(probeKind('traceroute vrf RED 10.0.0.9')).toBe('traceroute')
    expect(probeKind('execute traceroute 10.0.0.9')).toBe('traceroute')
    expect(probeKind('traceroute6 2001:db8::1')).toBe('traceroute')
  })

  it('leaves other commands alone', () => {
    expect(probeKind('execute ping-options repeat-count 10')).toBeNull()
    expect(probeKind('show ip route')).toBeNull()
    expect(probeKind('pinger')).toBeNull()
    expect(probeKind('show traceroute')).toBeNull()
  })
})

describe('traceroute: IOS and IOS-XE', () => {
  const rateLimited = `Type escape sequence to abort.
Tracing the route to 198.51.100.7
VRF info: (vrf in name/id, vrf out name/id)
  1 10.0.0.6 1 msec 1 msec 1 msec
  2 203.0.113.1 [MPLS: Label 24005 Exp 0] 4 msec 3 msec 3 msec
  3 203.0.113.22 5 msec * 6 msec
  4 198.51.100.65 7 msec
    198.51.100.69 8 msec
    198.51.100.65 7 msec
  5 198.51.100.7 9 msec 9 msec 10 msec`

  it('reads hops, MPLS labels and ECMP addresses', () => {
    const t = parseTraceroute(rateLimited)!
    expect(t.target).toBe('198.51.100.7')
    expect(t.hops.map((h) => h.n)).toEqual([1, 2, 3, 4, 5])
    expect(t.hops[1]!.probes.map((p) => p.rtt)).toEqual([4, 3, 3])
    expect(t.hops[2]!.probes).toEqual([{ addr: '203.0.113.22', rtt: 5 }, { timeout: true }, { addr: '203.0.113.22', rtt: 6 }])
    expect(t.hops[3]!.addrs).toEqual(['198.51.100.65', '198.51.100.69'])
    expect(t.hops[3]!.probes).toHaveLength(3)
  })

  it('names the rate-limited middle hop and the ECMP hop', () => {
    expect(texts('traceroute 198.51.100.7', rateLimited)).toEqual([
      "Hop 3 doesn't answer every probe, but later hops do: usually ICMP rate limiting on hop 3, not loss through it.",
      'Hop 4 answers from 198.51.100.65 and 198.51.100.69: equal-cost paths (ECMP).'
    ])
  })

  it('says nothing about a clean trace', () => {
    const clean = `Type escape sequence to abort.
Tracing the route to 10.0.0.9
VRF info: (vrf in name/id, vrf out name/id)
  1 10.0.12.2 1 msec 0 msec 1 msec
  2 10.0.0.9 1 msec 1 msec 1 msec`
    expect(readProbe('traceroute 10.0.0.9', clean)).toBeNull()
  })

  it('says where answers stop', () => {
    const stops = `Type escape sequence to abort.
Tracing the route to 192.0.2.50
VRF info: (vrf in name/id, vrf out name/id)
  1 10.0.12.2 1 msec 1 msec 1 msec
  2 10.0.23.3 2 msec 2 msec 1 msec
  3  *  *  *
  4  *  *  *
  5  *  *  * `
    expect(texts('traceroute 192.0.2.50', stops)).toEqual(['No answer after hop 2 (10.0.23.3).'])
    // Loss that runs to the end is not called rate limiting.
    expect(texts('traceroute 192.0.2.50', stops).join(' ')).not.toMatch(/rate limiting/)
  })

  it('calls a fully silent middle hop a filter, not loss', () => {
    const silent = `Tracing the route to 10.0.0.9
  1 10.0.12.2 1 msec 1 msec 1 msec
  2  *  *  *
  3 10.0.0.9 2 msec 2 msec 2 msec`
    expect(texts('trace 10.0.0.9', silent)).toEqual(["Hop 2 doesn't answer, but later hops do: it filters or rate-limits ICMP, and traffic passes through it."])
  })

  it('does not call loss rate limiting when the later hops lose probes too', () => {
    const lossy = `Tracing the route to 10.0.0.9
  1 10.0.12.2 1 msec 1 msec 1 msec
  2 10.0.23.3 2 msec * 2 msec
  3 10.0.0.9 * 3 msec *`
    expect(texts('traceroute 10.0.0.9', lossy).join(' ')).not.toMatch(/rate limiting/)
  })

  it('counts a destination that drops one probe itself (IOS rate-limits unreachables)', () => {
    const dest = `Tracing the route to 10.0.0.9
  1 10.0.12.2 1 msec 1 msec 1 msec
  2 10.0.23.3 * * 2 msec
  3 10.0.0.9 4 msec * 4 msec`
    expect(texts('traceroute 10.0.0.9', dest)).toEqual(["Hop 2 doesn't answer every probe, but later hops do: usually ICMP rate limiting on hop 2, not loss through it."])
  })

  it('says nothing when the last hop answers from another address than the target (a loopback)', () => {
    const loopback = `Tracing the route to 10.255.0.3
  1 10.0.0.10 1 msec 1 msec 1 msec
  2 10.0.0.26 2 msec 1 msec 2 msec`
    expect(readProbe('traceroute 10.255.0.3', loopback)).toBeNull()
  })

  it('a path that comes back through an address and then arrives is not a loop', () => {
    const back = `Tracing the route to 10.0.0.9
  1 10.0.12.2 1 msec 1 msec 1 msec
  2 10.0.23.3 2 msec 2 msec 2 msec
  3 10.0.12.2 3 msec 3 msec 3 msec
  4 10.0.0.9 4 msec 4 msec 4 msec`
    expect(readProbe('traceroute 10.0.0.9', back)).toBeNull()
  })

  it('compares IPv6 addresses without regard to case', () => {
    const v6 = `Tracing the route to 2001:DB8::9
  1 2001:DB8:0:12::2 1 msec 1 msec 1 msec
  2 2001:db8::9 2 msec 2 msec 2 msec`
    expect(parseTraceroute(v6)!.target).toBe('2001:db8::9')
    expect(readProbe('traceroute 2001:DB8::9', v6)).toBeNull()
  })

  it('reads host names and unreachable codes', () => {
    const acl = `Type escape sequence to abort.
Tracing the route to web.lab (10.20.0.80)
VRF info: (vrf in name/id, vrf out name/id)
  1 core-sw2.lab (10.0.0.10) 1 msec 1 msec 1 msec
  2 fw1.lab (10.0.0.14) !A  *  !A `
    const t = parseTraceroute(acl)!
    expect(t.target).toBe('10.20.0.80')
    expect(t.hops[0]!.addrs).toEqual(['10.0.0.10'])
    expect(texts('traceroute web.lab', acl)).toEqual(['Hop 2 (10.0.0.14) answers !A: administratively prohibited.'])
  })

  it('reads a routing loop as a loop, not as ECMP', () => {
    const loop = `Tracing the route to 10.99.0.1
  1 10.0.0.6 1 msec 1 msec 2 msec
  2 10.0.0.5 2 msec 2 msec 3 msec
  3 10.0.0.6 3 msec 3 msec 4 msec
  4 10.0.0.5 4 msec 4 msec 5 msec`
    const f = texts('traceroute 10.99.0.1', loop)
    expect(f).toEqual(['Routing loop: hops 1 to 4 repeat 10.0.0.6 and 10.0.0.5.'])
  })
})

describe('traceroute: IOS-XR', () => {
  it('reads the XR layout with its time stamp', () => {
    const xr = `Mon Dec  8 10:12:31.456 UTC

Type escape sequence to abort.
Tracing the route to 10.0.0.9

 1  10.0.12.2 3 msec  2 msec  2 msec
 2  10.0.23.3 [MPLS: Label 16001 Exp 0] 4 msec  *  4 msec
 3  10.0.0.9 5 msec  5 msec  5 msec`
    expect(texts('traceroute 10.0.0.9', xr)).toEqual(["Hop 2 doesn't answer every probe, but later hops do: usually ICMP rate limiting on hop 2, not loss through it."])
  })
})

describe('traceroute: NX-OS, EOS, Junos, FortiOS', () => {
  it('NX-OS: ECMP on one line and a rate-limited hop', () => {
    const nxos = `traceroute to 10.0.0.9 (10.0.0.9), 30 hops max, 40 byte packets
 1  10.0.12.2 (10.0.12.2)  0.882 ms  0.651 ms  0.598 ms
 2  10.0.23.3 (10.0.23.3)  1.02 ms * 0.97 ms
 3  10.1.3.1 (10.1.3.1)  1.2 ms 10.1.3.5 (10.1.3.5)  1.4 ms  1.3 ms
 4  10.0.0.9 (10.0.0.9)  1.6 ms  1.5 ms  1.5 ms`
    const t = parseTraceroute(nxos)!
    expect(t.hops[2]!.probes.map((p) => p.addr)).toEqual(['10.1.3.1', '10.1.3.5', '10.1.3.5'])
    expect(texts('traceroute 10.0.0.9', nxos)).toEqual([
      "Hop 2 doesn't answer every probe, but later hops do: usually ICMP rate limiting on hop 2, not loss through it.",
      'Hop 3 answers from 10.1.3.1 and 10.1.3.5: equal-cost paths (ECMP).'
    ])
  })

  it('EOS (Linux traceroute): host names, and !H after the time', () => {
    const eos = `traceroute to 10.30.0.7 (10.30.0.7), 30 hops max, 60 byte packets
 1  core-sw1.lab (10.0.0.1)  0.412 ms  0.388 ms  0.372 ms
 2  10.0.0.6 (10.0.0.6)  0.901 ms  0.877 ms  0.850 ms
 3  10.0.0.6 (10.0.0.6)  3001.2 ms !H  3001.4 ms !H  3001.1 ms !H`
    expect(texts('traceroute 10.30.0.7', eos)).toEqual(['Hop 3 (10.0.0.6) answers !H: host unreachable.'])
  })

  it('Junos: MPLS label lines are not hops, and ECMP on indented lines', () => {
    const junos = `traceroute to 10.0.0.9 (10.0.0.9), 30 hops max, 52 byte packets
 1  10.0.12.2 (10.0.12.2)  0.845 ms  0.553 ms  0.512 ms
 2  10.0.23.3 (10.0.23.3)  1.121 ms  0.998 ms  1.010 ms
     MPLS Label=299808 CoS=0 TTL=1 S=1
 3  10.1.3.1 (10.1.3.1)  1.314 ms
    10.1.3.5 (10.1.3.5)  1.402 ms  1.388 ms
 4  10.0.0.9 (10.0.0.9)  1.611 ms  1.522 ms  1.507 ms`
    const t = parseTraceroute(junos)!
    expect(t.hops).toHaveLength(4)
    expect(t.hops[2]!.addrs).toEqual(['10.1.3.1', '10.1.3.5'])
    expect(texts('traceroute 10.0.0.9 no-resolve', junos)).toEqual(['Hop 3 answers from 10.1.3.1 and 10.1.3.5: equal-cost paths (ECMP).'])
  })

  it('FortiOS: execute traceroute with a silent hop and a stop', () => {
    const forti = `traceroute to 192.0.2.80 (192.0.2.80), 32 hops max, 3 probe packets per hop, 84 byte packets
 1  10.0.2.2  0.391 ms  0.236 ms  0.225 ms
 2  203.0.113.9  1.120 ms  0.910 ms  0.880 ms
 3  * * *
 4  * * *`
    expect(texts('execute traceroute 192.0.2.80', forti)).toEqual(['No answer after hop 2 (203.0.113.9).'])
  })
})

describe('ping: IOS family', () => {
  const lossy = `Type escape sequence to abort.
Sending 5, 100-byte ICMP Echos to 10.0.0.9, timeout is 2 seconds:
!.!!.
Success rate is 60 percent (3/5), round-trip min/avg/max = 1/2/4 ms`

  it('reads the stream aloud', () => {
    const p = parsePing(lossy)!
    expect(p).toMatchObject({ target: '10.0.0.9', sent: 5, received: 3, min: 1, avg: 2, max: 4, stream: '!.!!.', lost: [1, 4] })
    expect(texts('ping 10.0.0.9', lossy)).toEqual(['3 of 5 replies (60%); the 2nd and 5th timed out · min/avg/max 1/2/4 ms.'])
    expect(readProbe('ping 10.0.0.9', lossy)!.findings[0]!.tone).toBe('warn')
  })

  it('a clean ping, the ARP first echo, unreachable and total loss', () => {
    const ok = 'Sending 5, 100-byte ICMP Echos to 10.0.0.9, timeout is 2 seconds:\n!!!!!\nSuccess rate is 100 percent (5/5), round-trip min/avg/max = 1/1/2 ms'
    expect(texts('ping 10.0.0.9', ok)).toEqual(['5 of 5 replies (100%) · min/avg/max 1/1/2 ms.'])
    expect(readProbe('ping 10.0.0.9', ok)!.findings[0]!.tone).toBe('ok')
    const arp = 'Sending 5, 100-byte ICMP Echos to 10.10.10.57, timeout is 2 seconds:\n.!!!!\nSuccess rate is 80 percent (4/5), round-trip min/avg/max = 1/1/1 ms'
    expect(texts('ping 10.10.10.57', arp)).toEqual(['4 of 5 replies (80%); the 1st timed out, usual while ARP resolves · min/avg/max 1/1/1 ms.'])
    const unreach = 'Sending 5, 100-byte ICMP Echos to 10.9.9.9, timeout is 2 seconds:\n!!UUU\nSuccess rate is 40 percent (2/5), round-trip min/avg/max = 1/1/1 ms'
    expect(texts('ping 10.9.9.9', unreach)).toEqual(['2 of 5 replies (40%); the 3rd to 5th came back unreachable (U) · min/avg/max 1/1/1 ms.'])
    const none = 'Sending 5, 100-byte ICMP Echos to 192.0.2.1, timeout is 2 seconds:\n.....\nSuccess rate is 0 percent (0/5)'
    expect(texts('ping 192.0.2.1', none)).toEqual(['No replies (0 of 5).'])
    expect(readProbe('ping 192.0.2.1', none)!.findings[0]!.tone).toBe('danger')
  })

  it('joins a long stream across lines and gives counts when the loss is scattered', () => {
    const stream = '!.'.repeat(50)
    const out = `Sending 100, 100-byte ICMP Echos to 10.0.0.9, timeout is 2 seconds:\n${stream.slice(0, 70)}\n${stream.slice(70)}\nSuccess rate is 50 percent (50/100), round-trip min/avg/max = 1/1/3 ms`
    const p = parsePing(out)!
    expect(p.stream).toHaveLength(100)
    expect(pingFinding(p).text).toBe('50 of 100 replies (50%); 50 timed out · min/avg/max 1/1/3 ms.')
  })

  it('IOS-XR and ASA print the same stream', () => {
    const xr = `Mon Dec  8 10:12:31.456 UTC
Type escape sequence to abort.
Sending 5, 100-byte ICMP Echos to 10.0.0.9 timeout is 2 seconds:
!!!!.
Success rate is 80 percent (4/5), round-trip min/avg/max = 1/2/3 ms`
    expect(texts('ping 10.0.0.9', xr)).toEqual(['4 of 5 replies (80%); the 5th timed out · min/avg/max 1/2/3 ms.'])
    const asa = `Type escape sequence to abort.
Sending 5, 100-byte ICMP Echos to 203.0.113.1, timeout is 2 seconds:
!!!!!
Success rate is 100 percent (5/5), round-trip min/avg/max = 1/1/1 ms`
    expect(texts('ping outside 203.0.113.1', asa)).toEqual(['5 of 5 replies (100%) · min/avg/max 1/1/1 ms.'])
  })
})

describe('ping: NX-OS, EOS, Junos, FortiOS', () => {
  it('NX-OS: positions from the echo numbers (0-based)', () => {
    const nxos = `PING 10.0.0.9 (10.0.0.9): 56 data bytes
64 bytes from 10.0.0.9: icmp_seq=0 ttl=254 time=1.2 ms
Request 1 timed out
64 bytes from 10.0.0.9: icmp_seq=2 ttl=254 time=1.1 ms
64 bytes from 10.0.0.9: icmp_seq=3 ttl=254 time=1.0 ms
64 bytes from 10.0.0.9: icmp_seq=4 ttl=254 time=1.5 ms

--- 10.0.0.9 ping statistics ---
5 packets transmitted, 4 packets received, 20.00% packet loss
round-trip min/avg/max = 1.0/1.2/1.5 ms`
    expect(texts('ping 10.0.0.9', nxos)).toEqual(['4 of 5 replies (80%); the 2nd timed out · min/avg/max 1/1.2/1.5 ms.'])
  })

  it('EOS (iputils): counts from 1 and reads min/avg/max/mdev', () => {
    const eos = `PING 10.0.0.9 (10.0.0.9) 72(100) bytes of data.
80 bytes from 10.0.0.9: icmp_seq=1 ttl=64 time=0.112 ms
80 bytes from 10.0.0.9: icmp_seq=2 ttl=64 time=0.075 ms
80 bytes from 10.0.0.9: icmp_seq=3 ttl=64 time=0.071 ms
80 bytes from 10.0.0.9: icmp_seq=4 ttl=64 time=0.069 ms

--- 10.0.0.9 ping statistics ---
5 packets transmitted, 4 received, 20% packet loss, time 4ms
rtt min/avg/max/mdev = 0.069/0.081/0.112/0.017 ms, ipg/ewma 1.012/0.097 ms`
    expect(texts('ping 10.0.0.9', eos)).toEqual(['4 of 5 replies (80%); the 5th timed out · min/avg/max 0.07/0.08/0.11 ms.'])
  })

  it('Junos and FortiOS summaries', () => {
    const junos = `PING 10.0.0.9 (10.0.0.9): 56 data bytes
64 bytes from 10.0.0.9: icmp_seq=0 ttl=64 time=1.101 ms
64 bytes from 10.0.0.9: icmp_seq=1 ttl=64 time=0.998 ms
64 bytes from 10.0.0.9: icmp_seq=2 ttl=64 time=1.012 ms
64 bytes from 10.0.0.9: icmp_seq=3 ttl=64 time=1.004 ms
64 bytes from 10.0.0.9: icmp_seq=4 ttl=64 time=1.020 ms

--- 10.0.0.9 ping statistics ---
5 packets transmitted, 5 packets received, 0% packet loss
round-trip min/avg/max/stddev = 0.998/1.027/1.101/0.038 ms`
    expect(texts('ping 10.0.0.9 count 5', junos)).toEqual(['5 of 5 replies (100%) · min/avg/max 1/1.03/1.1 ms.'])
    const forti = `PING 8.8.8.8 (8.8.8.8): 56 data bytes
64 bytes from 8.8.8.8: icmp_seq=0 ttl=117 time=4.2 ms
64 bytes from 8.8.8.8: icmp_seq=2 ttl=117 time=4.0 ms

--- 8.8.8.8 ping statistics ---
3 packets transmitted, 2 packets received, 33% packet loss
round-trip min/avg/max = 4.0/4.1/4.2 ms`
    expect(texts('execute ping 8.8.8.8', forti)).toEqual(['2 of 3 replies (67%); the 2nd timed out · min/avg/max 4/4.1/4.2 ms.'])
  })

  it('returns null for output that is not a ping', () => {
    expect(readProbe('ping 10.0.0.9', '% Unrecognized host or address, or protocol not running.')).toBeNull()
    expect(readProbe('traceroute 10.0.0.9', 'Translating "x"\n% Unrecognized host or address.')).toBeNull()
  })
})

describe('bounds', () => {
  it('reads a capped amount of a very long output quickly', () => {
    const huge = 'Sending 100000, 100-byte ICMP Echos to 10.0.0.9, timeout is 2 seconds:\n' + ('!'.repeat(70) + '\n').repeat(20_000)
    const t0 = performance.now()
    const r = readProbe('ping 10.0.0.9 repeat 100000', huge)
    expect(performance.now() - t0).toBeLessThan(500)
    expect(r?.kind).toBe('ping')
  })

  it('traceFindings on an empty trace says no hop answers', () => {
    expect(traceFindings({ hops: [{ n: 1, probes: [{ timeout: true }], addrs: [] }] }).map((f) => f.text)).toEqual(['No hop answers.'])
  })
})
