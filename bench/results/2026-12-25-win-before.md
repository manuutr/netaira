# Benchmark results 2026-12-25-win-before

Commit ``, win32 10.0.22631, Intel(R) Core(TM) i9-14900K × 32, 64 GB. Load average at the end: 0.00.

| Metric | Value | Target | |
|---|---:|---:|---|
| `incident.dom.aira.background_mb_per_s` | 32.2 MB/s |  |  |
| `incident.dom.aira.dropped_frames_pct` | 10.3 % |  |  |
| `incident.dom.aira.frame_max_ms` | 62.5 ms |  |  |
| `incident.dom.aira.frame_p95_ms` | 29.1 ms | ≤ 20 | **missed** |
| `incident.dom.cpu4x.aira.background_mb_per_s` | 0.543 MB/s |  |  |
| `incident.dom.cpu4x.aira.dropped_frames_pct` | 88.8 % |  |  |
| `incident.dom.cpu4x.aira.frame_max_ms` | 667 ms |  |  |
| `incident.dom.cpu4x.aira.frame_p95_ms` | 483 ms |  |  |
| `incident.dom.cpu4x.key_max_ms` | 203 ms |  |  |
| `incident.dom.cpu4x.key_p50_ms` | 95.4 ms |  |  |
| `incident.dom.cpu4x.key_p95_ms` | 151 ms |  |  |
| `incident.dom.cpu4x.key_recv_p50_ms` | 69.7 ms |  |  |
| `incident.dom.cpu4x.new_tab.background_mb_per_s` | 1.7 MB/s |  |  |
| `incident.dom.cpu4x.new_tab.dropped_frames_pct` | 72.2 % |  |  |
| `incident.dom.cpu4x.new_tab.frame_max_ms` | 667 ms |  |  |
| `incident.dom.cpu4x.new_tab.frame_p95_ms` | 238 ms |  |  |
| `incident.dom.cpu4x.palette.background_mb_per_s` | 1.0 MB/s |  |  |
| `incident.dom.cpu4x.palette.dropped_frames_pct` | 78.3 % |  |  |
| `incident.dom.cpu4x.palette.frame_max_ms` | 375 ms |  |  |
| `incident.dom.cpu4x.palette.frame_p95_ms` | 296 ms |  |  |
| `incident.dom.cpu4x.settings.background_mb_per_s` | 1.1 MB/s |  |  |
| `incident.dom.cpu4x.settings.dropped_frames_pct` | 72.0 % |  |  |
| `incident.dom.cpu4x.settings.frame_max_ms` | 242 ms |  |  |
| `incident.dom.cpu4x.settings.frame_p95_ms` | 204 ms |  |  |
| `incident.dom.cpu4x.typing.background_mb_per_s` | 2.1 MB/s |  |  |
| `incident.dom.key_max_ms` | 67.9 ms |  |  |
| `incident.dom.key_p50_ms` | 39.2 ms |  |  |
| `incident.dom.key_p95_ms` | 61.6 ms | ≤ 50 | **missed** |
| `incident.dom.key_recv_p50_ms` | 29.7 ms |  |  |
| `incident.dom.new_tab.background_mb_per_s` | 31.9 MB/s |  |  |
| `incident.dom.new_tab.dropped_frames_pct` | 11.8 % |  |  |
| `incident.dom.new_tab.frame_max_ms` | 138 ms |  |  |
| `incident.dom.new_tab.frame_p95_ms` | 25.0 ms | ≤ 20 | **missed** |
| `incident.dom.palette.background_mb_per_s` | 34.8 MB/s |  |  |
| `incident.dom.palette.dropped_frames_pct` | 4.7 % |  |  |
| `incident.dom.palette.frame_max_ms` | 45.7 ms |  |  |
| `incident.dom.palette.frame_p95_ms` | 20.9 ms | ≤ 20 | **missed** |
| `incident.dom.settings.background_mb_per_s` | 33.7 MB/s |  |  |
| `incident.dom.settings.dropped_frames_pct` | 3.2 % |  |  |
| `incident.dom.settings.frame_max_ms` | 33.3 ms |  |  |
| `incident.dom.settings.frame_p95_ms` | 20.9 ms | ≤ 20 | **missed** |
| `incident.dom.total_mb` | 1535 MB | ≤ 1500 | **missed** |
| `incident.dom.typing.background_mb_per_s` | 37.4 MB/s |  |  |
| `incident.glass.aira.background_mb_per_s` | 18.2 MB/s |  |  |
| `incident.glass.aira.dropped_frames_pct` | 42.6 % |  |  |
| `incident.glass.aira.frame_max_ms` | 79.2 ms |  |  |
| `incident.glass.aira.frame_p95_ms` | 58.3 ms | ≤ 20 | **missed** |
| `incident.glass.cpu4x.aira.background_mb_per_s` | 0.258 MB/s |  |  |
| `incident.glass.cpu4x.aira.dropped_frames_pct` | 92.8 % |  |  |
| `incident.glass.cpu4x.aira.frame_max_ms` | 654 ms |  |  |
| `incident.glass.cpu4x.aira.frame_p95_ms` | 583 ms |  |  |
| `incident.glass.cpu4x.key_max_ms` | 3662 ms |  |  |
| `incident.glass.cpu4x.key_p50_ms` | 422 ms |  |  |
| `incident.glass.cpu4x.key_p95_ms` | 1896 ms |  |  |
| `incident.glass.cpu4x.key_recv_p50_ms` | 324 ms |  |  |
| `incident.glass.cpu4x.new_tab.background_mb_per_s` | 0.429 MB/s |  |  |
| `incident.glass.cpu4x.new_tab.dropped_frames_pct` | 91.9 % |  |  |
| `incident.glass.cpu4x.new_tab.frame_max_ms` | 804 ms |  |  |
| `incident.glass.cpu4x.new_tab.frame_p95_ms` | 521 ms |  |  |
| `incident.glass.cpu4x.palette.background_mb_per_s` | 0.376 MB/s |  |  |
| `incident.glass.cpu4x.palette.dropped_frames_pct` | 89.3 % |  |  |
| `incident.glass.cpu4x.palette.frame_max_ms` | 400 ms |  |  |
| `incident.glass.cpu4x.palette.frame_p95_ms` | 388 ms |  |  |
| `incident.glass.cpu4x.settings.background_mb_per_s` | 0.230 MB/s |  |  |
| `incident.glass.cpu4x.settings.dropped_frames_pct` | 90.9 % |  |  |
| `incident.glass.cpu4x.settings.frame_max_ms` | 396 ms |  |  |
| `incident.glass.cpu4x.settings.frame_p95_ms` | 392 ms |  |  |
| `incident.glass.cpu4x.typing.background_mb_per_s` | 0.307 MB/s |  |  |
| `incident.glass.key_max_ms` | 107 ms |  |  |
| `incident.glass.key_p50_ms` | 52.6 ms |  |  |
| `incident.glass.key_p95_ms` | 80.5 ms | ≤ 50 | **missed** |
| `incident.glass.key_recv_p50_ms` | 32.7 ms |  |  |
| `incident.glass.new_tab.background_mb_per_s` | 20.9 MB/s |  |  |
| `incident.glass.new_tab.dropped_frames_pct` | 30.5 % |  |  |
| `incident.glass.new_tab.frame_max_ms` | 104 ms |  |  |
| `incident.glass.new_tab.frame_p95_ms` | 50.0 ms | ≤ 20 | **missed** |
| `incident.glass.palette.background_mb_per_s` | 20.7 MB/s |  |  |
| `incident.glass.palette.dropped_frames_pct` | 25.9 % |  |  |
| `incident.glass.palette.frame_max_ms` | 62.4 ms |  |  |
| `incident.glass.palette.frame_p95_ms` | 33.3 ms | ≤ 20 | **missed** |
| `incident.glass.settings.background_mb_per_s` | 19.5 MB/s |  |  |
| `incident.glass.settings.dropped_frames_pct` | 33.7 % |  |  |
| `incident.glass.settings.frame_max_ms` | 113 ms |  |  |
| `incident.glass.settings.frame_p95_ms` | 37.6 ms | ≤ 20 | **missed** |
| `incident.glass.total_mb` | 1596 MB | ≤ 1500 | **missed** |
| `incident.glass.typing.background_mb_per_s` | 22.5 MB/s |  |  |
| `incident.no_glass.aira.background_mb_per_s` | 27.6 MB/s |  |  |
| `incident.no_glass.aira.dropped_frames_pct` | 19.2 % |  |  |
| `incident.no_glass.aira.frame_max_ms` | 66.7 ms |  |  |
| `incident.no_glass.aira.frame_p95_ms` | 33.3 ms | ≤ 20 | **missed** |
| `incident.no_glass.cpu4x.aira.background_mb_per_s` | 0.708 MB/s |  |  |
| `incident.no_glass.cpu4x.aira.dropped_frames_pct` | 87.4 % |  |  |
| `incident.no_glass.cpu4x.aira.frame_max_ms` | 567 ms |  |  |
| `incident.no_glass.cpu4x.aira.frame_p95_ms` | 429 ms |  |  |
| `incident.no_glass.cpu4x.key_max_ms` | 324 ms |  |  |
| `incident.no_glass.cpu4x.key_p50_ms` | 130 ms |  |  |
| `incident.no_glass.cpu4x.key_p95_ms` | 234 ms |  |  |
| `incident.no_glass.cpu4x.key_recv_p50_ms` | 108 ms |  |  |
| `incident.no_glass.cpu4x.new_tab.background_mb_per_s` | 1.6 MB/s |  |  |
| `incident.no_glass.cpu4x.new_tab.dropped_frames_pct` | 76.3 % |  |  |
| `incident.no_glass.cpu4x.new_tab.frame_max_ms` | 550 ms |  |  |
| `incident.no_glass.cpu4x.new_tab.frame_p95_ms` | 229 ms |  |  |
| `incident.no_glass.cpu4x.palette.background_mb_per_s` | 0.773 MB/s |  |  |
| `incident.no_glass.cpu4x.palette.dropped_frames_pct` | 80.5 % |  |  |
| `incident.no_glass.cpu4x.palette.frame_max_ms` | 354 ms |  |  |
| `incident.no_glass.cpu4x.palette.frame_p95_ms` | 304 ms |  |  |
| `incident.no_glass.cpu4x.settings.background_mb_per_s` | 1.1 MB/s |  |  |
| `incident.no_glass.cpu4x.settings.dropped_frames_pct` | 74.8 % |  |  |
| `incident.no_glass.cpu4x.settings.frame_max_ms` | 246 ms |  |  |
| `incident.no_glass.cpu4x.settings.frame_p95_ms` | 188 ms |  |  |
| `incident.no_glass.cpu4x.typing.background_mb_per_s` | 1.4 MB/s |  |  |
| `incident.no_glass.key_max_ms` | 80.2 ms |  |  |
| `incident.no_glass.key_p50_ms` | 43.6 ms |  |  |
| `incident.no_glass.key_p95_ms` | 71.3 ms | ≤ 50 | **missed** |
| `incident.no_glass.key_recv_p50_ms` | 31.2 ms |  |  |
| `incident.no_glass.new_tab.background_mb_per_s` | 26.8 MB/s |  |  |
| `incident.no_glass.new_tab.dropped_frames_pct` | 16.2 % |  |  |
| `incident.no_glass.new_tab.frame_max_ms` | 113 ms |  |  |
| `incident.no_glass.new_tab.frame_p95_ms` | 37.5 ms | ≤ 20 | **missed** |
| `incident.no_glass.palette.background_mb_per_s` | 27.5 MB/s |  |  |
| `incident.no_glass.palette.dropped_frames_pct` | 7.8 % |  |  |
| `incident.no_glass.palette.frame_max_ms` | 45.8 ms |  |  |
| `incident.no_glass.palette.frame_p95_ms` | 29.2 ms | ≤ 20 | **missed** |
| `incident.no_glass.settings.background_mb_per_s` | 28.2 MB/s |  |  |
| `incident.no_glass.settings.dropped_frames_pct` | 6.3 % |  |  |
| `incident.no_glass.settings.frame_max_ms` | 33.2 ms |  |  |
| `incident.no_glass.settings.frame_p95_ms` | 25.0 ms | ≤ 20 | **missed** |
| `incident.no_glass.total_mb` | 1459 MB | ≤ 1500 | met |
| `incident.no_glass.typing.background_mb_per_s` | 30.2 MB/s |  |  |
