# Benchmark results 2026-12-25-win-before-final-mem

Commit ``, win32 10.0.22631, Intel(R) Core(TM) i9-14900K × 32, 64 GB. Load average at the end: 0.00.

| Metric | Value | Target | |
|---|---:|---:|---|
| `memory.idle.gpu_mb` | 111 MB |  |  |
| `memory.idle.main_mb` | 164 MB |  |  |
| `memory.idle.renderer_mb` | 140 MB |  |  |
| `memory.idle.session_host_mb` | 75.3 MB |  |  |
| `memory.idle.total_mb` | 544 MB |  |  |
| `memory.save_all.frame_max_ms` | 40.7 ms | ≤ 50 | met |
| `memory.save_all.landed_ms` | 648 ms |  |  |
| `memory.save_all.long_task_ms` | 0.000 ms |  |  |
| `memory.save_all.longest_task_ms` | 0.000 ms |  |  |
| `memory.save_all.main_loop_max_ms` | 18.7 ms |  |  |
| `memory.tabs.gpu_mb` | 191 MB |  |  |
| `memory.tabs.main_mb` | 171 MB |  |  |
| `memory.tabs.per_tab_mb` | 48.7 MB |  |  |
| `memory.tabs.renderer_js_heap_mb` | 548 MB |  |  |
| `memory.tabs.renderer_mb` | 979 MB |  |  |
| `memory.tabs.session_host_mb` | 105 MB | ≤ 200 | met |
| `memory.tabs.total_mb` | 1518 MB | ≤ 1500 | **missed** |
| `memory.tabs_gc.renderer_mb` | 850 MB |  |  |
| `memory.tabs_gc.total_mb` | 1360 MB |  |  |
