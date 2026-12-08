# Render performance

## 2026-12-08: office PC (integrated GPU)

These numbers are from the owner's **office PC**, which has an integrated GPU. They are not from the RX 9070 machine the spec targets.

| What | Value |
|---|---|
| WebGL renderer (headless Chromium 159, ANGLE D3D11) | `ANGLE (Intel, Intel(R) Graphics (0x00007D45) Direct3D11 vs_5_0 ps_5_0, D3D11)` |
| Chromium flags | `--enable-gpu --use-angle=d3d11 --ignore-gpu-blocklist` (`headless: true`) |
| Without those flags | SwiftShader (software) |
| Smoke example | `examples/duck-pond`: 8 s, 1080×1920, 30 fps, HDRI + bloom + captions, 2 objects |
| Preview, 2 frames (includes browser start) | 4.2 s |
| Full render, 240 frames (includes browser start and encode) | 24.1 s on the first run, 20.0 s on a re-run after the review fixes; about 10-12 frames/s, about 2.5-3× real time |
| Output | H.264 High, yuv420p, 30/1, AAC silent track, 8.000 s |

At this rate a 60 s Short takes about 3 minutes on this PC.

The time per frame goes mostly to the PNG round trip: the browser runs `canvas.toDataURL('image/png')`, the PNG travels to Node as base64, and ffmpeg decodes it again. The GPU draw is a small part. If speed matters later, the first thing to try is capturing raw RGBA or JPEG instead.
