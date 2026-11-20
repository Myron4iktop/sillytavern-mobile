# Later

- **Faster on-device engine.** llama-server comes ready-made from Termux, built without CPU tuning (no -march / GGML_CPU_ALL_VARIANTS), so it probably skips the dot-product/int8 (i8mm) instructions newer phones have. Build llama.cpp in CI with the Android NDK and `-DGGML_BACKEND_DL=ON -DGGML_CPU_ALL_VARIANTS=ON` so it picks the best CPU variant on each phone at startup. Compare tokens/s against PocketPal (~30 t/s for LFM3-1.7B Q4_K_M on a OnePlus 15).
