# Benchmark results 2026-12-25-win-final-d-mem

Commit ``, win32 10.0.22631, Intel(R) Core(TM) i9-14900K × 32, 64 GB. Load average at the end: 0.00.

| Metric | Value | Target | |
|---|---:|---:|---|
| `memory.idle.gpu_mb` | 111 MB |  |  |
| `memory.idle.main_mb` | 164 MB |  |  |
| `memory.idle.renderer_mb` | 140 MB |  |  |
| `memory.idle.session_host_mb` | 75.6 MB |  |  |
| `memory.idle.total_mb` | 543 MB |  |  |
| `memory.save_all.frame_max_ms` | 6.7 ms | ≤ 50 | met |
| `memory.save_all.landed_ms` | 896 ms |  |  |
| `memory.save_all.long_task_ms` | 0.000 ms |  |  |
| `memory.save_all.longest_task_ms` | 0.000 ms |  |  |
| `memory.save_all.main_loop_max_ms` | 18.6 ms |  |  |
| `memory.tabs.gpu_mb` | 166 MB |  |  |
| `memory.tabs.main_mb` | 172 MB |  |  |
| `memory.tabs.per_tab_mb` | 32.0 MB |  |  |
| `memory.tabs.renderer_js_heap_mb` | 310 MB |  |  |
| `memory.tabs.renderer_mb` | 676 MB |  |  |
| `memory.tabs.session_host_mb` | 99.3 MB | ≤ 200 | met |
| `memory.tabs.total_mb` | 1188 MB | ≤ 1500 | met |
| `memory.tabs_gc.renderer_mb` | 401 MB |  |  |
| `memory.tabs_gc.total_mb` | 891 MB |  |  |
