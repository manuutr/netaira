# Benchmark results 2026-12-24-before-raw

Commit `d827ea0d`, linux 6.18.58.1-microsoft-standard-WSL2, Intel(R) Core(TM) i9-14900K × 32, 31 GB. Load average at the end: 1.82.

Renderer actually used: scroll.webgl = webgl, scroll.dom = dom, throughput.webgl = webgl, throughput.dom = dom.

| Metric | Value | Target | |
|---|---:|---:|---|
| `flood.dom.ansi.dropped_frames_pct` | 17.9 % |  |  |
| `flood.dom.ansi.frame_p50_ms` | 16.7 ms |  |  |
| `flood.dom.ansi.frame_p95_ms` | 33.4 ms |  |  |
| `flood.dom.ansi.frame_p99_ms` | 33.4 ms |  |  |
| `flood.dom.ansi.long_animation_frames` | 0.000 count |  |  |
| `flood.dom.ansi.long_task_ms` | 0.000 ms |  |  |
| `flood.dom.ansi.long_tasks` | 0.000 count |  |  |
| `flood.dom.ansi.mb_per_s` | 30.0 MB/s |  |  |
| `flood.dom.debug.dropped_frames_pct` | 0.000 % |  |  |
| `flood.dom.debug.frame_p50_ms` | 16.7 ms |  |  |
| `flood.dom.debug.frame_p95_ms` | 16.7 ms |  |  |
| `flood.dom.debug.frame_p99_ms` | 16.7 ms |  |  |
| `flood.dom.debug.long_animation_frames` | 0.000 count |  |  |
| `flood.dom.debug.long_task_ms` | 0.000 ms |  |  |
| `flood.dom.debug.long_tasks` | 0.000 count |  |  |
| `flood.dom.debug.mb_per_s` | 43.8 MB/s |  |  |
| `flood.dom.plain.dropped_frames_pct` | 0.000 % |  |  |
| `flood.dom.plain.frame_p50_ms` | 16.7 ms |  |  |
| `flood.dom.plain.frame_p95_ms` | 16.7 ms |  |  |
| `flood.dom.plain.frame_p99_ms` | 16.8 ms |  |  |
| `flood.dom.plain.long_animation_frames` | 0.000 count |  |  |
| `flood.dom.plain.long_task_ms` | 0.000 ms |  |  |
| `flood.dom.plain.long_tasks` | 0.000 count |  |  |
| `flood.dom.plain.mb_per_s` | 38.5 MB/s | ≥ 10 | met |
| `flood.webgl.ansi.dropped_frames_pct` | 8.3 % |  |  |
| `flood.webgl.ansi.frame_p50_ms` | 16.7 ms |  |  |
| `flood.webgl.ansi.frame_p95_ms` | 33.4 ms | ≤ 33.4 | met |
| `flood.webgl.ansi.frame_p99_ms` | 33.5 ms |  |  |
| `flood.webgl.ansi.long_animation_frames` | 0.000 count |  |  |
| `flood.webgl.ansi.long_task_ms` | 0.000 ms |  |  |
| `flood.webgl.ansi.long_tasks` | 0.000 count |  |  |
| `flood.webgl.ansi.mb_per_s` | 37.4 MB/s | ≥ 10 | met |
| `flood.webgl.debug.dropped_frames_pct` | 0.000 % |  |  |
| `flood.webgl.debug.frame_p50_ms` | 16.7 ms |  |  |
| `flood.webgl.debug.frame_p95_ms` | 16.7 ms |  |  |
| `flood.webgl.debug.frame_p99_ms` | 16.7 ms |  |  |
| `flood.webgl.debug.long_animation_frames` | 0.000 count |  |  |
| `flood.webgl.debug.long_task_ms` | 0.000 ms |  |  |
| `flood.webgl.debug.long_tasks` | 0.000 count |  |  |
| `flood.webgl.debug.mb_per_s` | 45.7 MB/s |  |  |
| `flood.webgl.plain.dropped_frames_pct` | 0.000 % |  |  |
| `flood.webgl.plain.frame_p50_ms` | 16.7 ms |  |  |
| `flood.webgl.plain.frame_p95_ms` | 16.7 ms | ≤ 33.4 | met |
| `flood.webgl.plain.frame_p99_ms` | 16.8 ms |  |  |
| `flood.webgl.plain.long_animation_frames` | 0.000 count |  |  |
| `flood.webgl.plain.long_task_ms` | 0.000 ms |  |  |
| `flood.webgl.plain.long_tasks` | 0.000 count | ≤ 0 | met |
| `flood.webgl.plain.mb_per_s` | 38.6 MB/s | ≥ 20 | met |
| `hot.clean_terminal_text_1mb_ms` | 16.0 ms | ≤ 50 | met |
| `hot.clean_terminal_text_plain_1mb_ms` | 1.2 ms |  |  |
| `hot.guard_classify_eos_us_per_cmd` | 4.0 µs |  |  |
| `hot.guard_classify_us_per_cmd` | 4.4 µs | ≤ 50 | met |
| `hot.redact_1mb_ms` | 11.9 ms | ≤ 50 | met |
| `hot.textfsm.eos_show_interfaces_status_cold_ms` | 2.9 ms |  |  |
| `hot.textfsm.eos_show_interfaces_status_ms` | 0.028 ms |  |  |
| `hot.textfsm.ios_show_interfaces_cold_ms` | 2.5 ms |  |  |
| `hot.textfsm.ios_show_interfaces_ms` | 0.475 ms |  |  |
| `hot.textfsm.ios_show_ip_int_brief_4000_ms` | 3.0 ms |  |  |
| `hot.textfsm.ios_show_ip_interface_brief_cold_ms` | 0.464 ms |  |  |
| `hot.textfsm.ios_show_ip_interface_brief_ms` | 0.034 ms |  |  |
| `hot.textfsm.ios_show_ip_route_cold_ms` | 2.5 ms |  |  |
| `hot.textfsm.ios_show_ip_route_ms` | 0.055 ms |  |  |
| `hot.textfsm.ios_show_running-config_ms` | -1.0 ms |  |  |
| `hot.textfsm.ios_show_version_cold_ms` | 14.2 ms |  |  |
| `hot.textfsm.ios_show_version_ms` | 0.073 ms |  |  |
| `latency.dom.flood_other_tab_max_ms` | 79.8 ms |  |  |
| `latency.dom.flood_other_tab_p50_ms` | 39.5 ms |  |  |
| `latency.dom.flood_other_tab_p95_ms` | 67.5 ms |  |  |
| `latency.dom.flood_other_tab_recv_p50_ms` | 26.5 ms |  |  |
| `latency.dom.idle_max_ms` | 60.3 ms |  |  |
| `latency.dom.idle_p50_ms` | 26.5 ms |  |  |
| `latency.dom.idle_p95_ms` | 28.5 ms | ≤ 50 | met |
| `latency.dom.idle_parsed_p50_ms` | 11.1 ms |  |  |
| `latency.dom.idle_recv_p50_ms` | 10.8 ms |  |  |
| `latency.webgl.flood_other_tab_max_ms` | 87.5 ms |  |  |
| `latency.webgl.flood_other_tab_p50_ms` | 44.5 ms |  |  |
| `latency.webgl.flood_other_tab_p95_ms` | 79.0 ms | ≤ 50 | **missed** |
| `latency.webgl.flood_other_tab_recv_p50_ms` | 30.4 ms |  |  |
| `latency.webgl.idle_max_ms` | 53.3 ms |  |  |
| `latency.webgl.idle_p50_ms` | 26.6 ms |  |  |
| `latency.webgl.idle_p95_ms` | 28.1 ms | ≤ 50 | met |
| `latency.webgl.idle_parsed_p50_ms` | 10.8 ms |  |  |
| `latency.webgl.idle_recv_p50_ms` | 10.3 ms |  |  |
| `memory.idle.gpu_mb` | 112 MB |  |  |
| `memory.idle.main_mb` | 245 MB |  |  |
| `memory.idle.renderer_mb` | 201 MB |  |  |
| `memory.idle.session_host_mb` | 129 MB |  |  |
| `memory.idle.total_mb` | 779 MB |  |  |
| `memory.save_all.frame_max_ms` | 83.4 ms | ≤ 50 | **missed** |
| `memory.save_all.long_task_ms` | 1025 ms |  |  |
| `memory.save_all.longest_task_ms` | 88.0 ms |  |  |
| `memory.save_all.main_loop_max_ms` | 8.7 ms |  |  |
| `memory.tabs.gpu_mb` | 338 MB |  |  |
| `memory.tabs.main_mb` | 230 MB |  |  |
| `memory.tabs.per_tab_mb` | 61.9 MB |  |  |
| `memory.tabs.renderer_js_heap_mb` | 635 MB |  |  |
| `memory.tabs.renderer_mb` | 1210 MB |  |  |
| `memory.tabs.session_host_mb` | 147 MB | ≤ 200 | met |
| `memory.tabs.total_mb` | 2017 MB | ≤ 1500 | **missed** |
| `scroll.dom.fill_mb_per_s` | 13.8 MB/s |  |  |
| `scroll.dom.fling.dropped_frames_pct` | 3.2 % |  |  |
| `scroll.dom.fling.frame_p50_ms` | 16.7 ms |  |  |
| `scroll.dom.fling.frame_p95_ms` | 16.8 ms | ≤ 33.4 | met |
| `scroll.dom.fling.frame_p99_ms` | 16.8 ms |  |  |
| `scroll.dom.fling.long_animation_frames` | 1.0 count |  |  |
| `scroll.dom.fling.long_task_ms` | 236 ms |  |  |
| `scroll.dom.fling.long_tasks` | 1.0 count |  |  |
| `scroll.dom.jump.dropped_frames_pct` | 0.000 % |  |  |
| `scroll.dom.jump.frame_p50_ms` | 16.7 ms |  |  |
| `scroll.dom.jump.frame_p95_ms` | 16.8 ms |  |  |
| `scroll.dom.jump.frame_p99_ms` | 16.8 ms |  |  |
| `scroll.dom.jump.long_animation_frames` | 0.000 count |  |  |
| `scroll.dom.jump.long_task_ms` | 0.000 ms |  |  |
| `scroll.dom.jump.long_tasks` | 0.000 count |  |  |
| `scroll.webgl.fill_mb_per_s` | 12.9 MB/s |  |  |
| `scroll.webgl.fling.dropped_frames_pct` | 3.2 % |  |  |
| `scroll.webgl.fling.frame_p50_ms` | 16.7 ms |  |  |
| `scroll.webgl.fling.frame_p95_ms` | 16.8 ms | ≤ 20 | met |
| `scroll.webgl.fling.frame_p99_ms` | 16.8 ms |  |  |
| `scroll.webgl.fling.long_animation_frames` | 1.0 count |  |  |
| `scroll.webgl.fling.long_task_ms` | 235 ms |  |  |
| `scroll.webgl.fling.long_tasks` | 1.0 count |  |  |
| `scroll.webgl.jump.dropped_frames_pct` | 0.000 % |  |  |
| `scroll.webgl.jump.frame_p50_ms` | 16.7 ms |  |  |
| `scroll.webgl.jump.frame_p95_ms` | 16.8 ms | ≤ 20 | met |
| `scroll.webgl.jump.frame_p99_ms` | 16.8 ms |  |  |
| `scroll.webgl.jump.long_animation_frames` | 0.000 count |  |  |
| `scroll.webgl.jump.long_task_ms` | 0.000 ms |  |  |
| `scroll.webgl.jump.long_tasks` | 0.000 count |  |  |
| `startup.dev.first_launch.first_paint_ms` | 513 ms |  |  |
| `startup.dev.first_launch.main_createWindow_ms` | 292 ms |  |  |
| `startup.dev.first_launch.main_readyToShow_ms` | 503 ms |  |  |
| `startup.dev.first_launch.main_spawn_ms` | 13.9 ms |  |  |
| `startup.dev.first_launch.main_whenReady_ms` | 245 ms |  |  |
| `startup.dev.first_launch.palette_median_ms` | 708 ms |  |  |
| `startup.dev.first_launch.palette_ms` | 682 ms |  |  |
| `startup.dev.first_launch.ready_ms` | 627 ms |  |  |
| `startup.dev.returning.first_paint_ms` | 619 ms |  |  |
| `startup.dev.returning.main_createWindow_ms` | 257 ms |  |  |
| `startup.dev.returning.main_readyToShow_ms` | 458 ms |  |  |
| `startup.dev.returning.main_spawn_ms` | 14.1 ms |  |  |
| `startup.dev.returning.main_whenReady_ms` | 242 ms |  |  |
| `startup.dev.returning.palette_median_ms` | 716 ms |  |  |
| `startup.dev.returning.palette_ms` | 698 ms |  |  |
| `startup.dev.returning.ready_ms` | 644 ms |  |  |
| `startup.packaged.first_launch.first_paint_ms` | 493 ms |  |  |
| `startup.packaged.first_launch.main_createWindow_ms` | 301 ms |  |  |
| `startup.packaged.first_launch.main_readyToShow_ms` | 498 ms |  |  |
| `startup.packaged.first_launch.main_spawn_ms` | 14.9 ms |  |  |
| `startup.packaged.first_launch.main_whenReady_ms` | 246 ms |  |  |
| `startup.packaged.first_launch.palette_median_ms` | 744 ms |  |  |
| `startup.packaged.first_launch.palette_ms` | 727 ms | ≤ 1500 | met |
| `startup.packaged.first_launch.ready_ms` | 637 ms |  |  |
| `startup.packaged.returning.first_paint_ms` | 452 ms | ≤ 1000 | met |
| `startup.packaged.returning.main_createWindow_ms` | 274 ms |  |  |
| `startup.packaged.returning.main_readyToShow_ms` | 471 ms |  |  |
| `startup.packaged.returning.main_spawn_ms` | 15.6 ms |  |  |
| `startup.packaged.returning.main_whenReady_ms` | 247 ms |  |  |
| `startup.packaged.returning.palette_median_ms` | 763 ms |  |  |
| `startup.packaged.returning.palette_ms` | 736 ms | ≤ 1500 | met |
| `startup.packaged.returning.ready_ms` | 647 ms |  |  |
