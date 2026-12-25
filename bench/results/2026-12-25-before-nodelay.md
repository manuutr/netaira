# Benchmark results 2026-12-25-before-nodelay

Commit `403e7baf` (uncommitted changes), linux 6.18.58.1-microsoft-standard-WSL2, Intel(R) Core(TM) i9-14900K × 32, 31 GB. Load average at the end: 2.38.

| Metric | Value | Target | |
|---|---:|---:|---|
| `latency.dom.flood_other_tab_max_ms` | 75.5 ms |  |  |
| `latency.dom.flood_other_tab_p50_ms` | 38.6 ms |  |  |
| `latency.dom.flood_other_tab_p95_ms` | 56.7 ms | ≤ 50 | **missed** |
| `latency.dom.flood_other_tab_recv_p50_ms` | 23.8 ms |  |  |
| `latency.dom.idle_max_ms` | 28.0 ms |  |  |
| `latency.dom.idle_p50_ms` | 26.1 ms |  |  |
| `latency.dom.idle_p95_ms` | 27.4 ms | ≤ 50 | met |
| `latency.dom.idle_parsed_p50_ms` | 10.7 ms |  |  |
| `latency.dom.idle_recv_p50_ms` | 10.3 ms |  |  |
| `latency.webgl.flood_other_tab_max_ms` | 75.6 ms |  |  |
| `latency.webgl.flood_other_tab_p50_ms` | 43.7 ms |  |  |
| `latency.webgl.flood_other_tab_p95_ms` | 68.4 ms | ≤ 50 | **missed** |
| `latency.webgl.flood_other_tab_recv_p50_ms` | 26.0 ms |  |  |
| `latency.webgl.idle_max_ms` | 27.5 ms |  |  |
| `latency.webgl.idle_p50_ms` | 26.0 ms |  |  |
| `latency.webgl.idle_p95_ms` | 27.1 ms | ≤ 50 | met |
| `latency.webgl.idle_parsed_p50_ms` | 10.0 ms |  |  |
| `latency.webgl.idle_recv_p50_ms` | 9.6 ms |  |  |
