# Demo video

A narrated, captioned walkthrough of the live demo site, built from this folder.
Every number and result it shows comes from the committed reports in `demo-data/reports/`.

| File | What it is |
| --- | --- |
| `script.json` | The narration, one entry per scene, and how a few words are pronounced |
| `scenes.html` | The animated cards (title, the ritual, Kiro, outro) |
| `render.mjs` | Renders every frame, scene by scene, timed to the voice |
| `timeline.json` | Frame rate, lead-in and hold, shared by the renderer and the assembler |

## Build it

```bash
npm run video:voice                      # Gemini TTS, one clip per scene (needs GEMINI_API_KEY in .env)
cd apps/web && npm run build && cd ../..   # the static site, without a base path
CHROMIUM_PATH=/opt/pw-browsers/chromium npm run video:render
npm run video:assemble                   # → video/out/necromancer-demo.mp4 and .srt
```

- **Voice:** `gemini-2.5-flash-preview-tts`, voice Charon, on the free tier. Clips are
  cached in `video/.cache/voice/` by model, voice, style and text, so re-runs make no calls.
- **Every clip is checked:** a second model transcribes it and the transcript must match
  the script (word similarity of at least 0.85), because a TTS model can misread. In our
  first test, `gemini-3.8-flash-tts` read the style direction aloud; this check catches that.
- **Captions** are timed from the pauses in each clip, burned into the MP4, and also
  written as `necromancer-demo.srt` for upload.
- `render.mjs <scene> ... --preview=2,8` writes single PNG frames to check a scene.
  `VIDEO_PORT` lets several renderers run in parallel on different scenes.

Generated files (`.cache/`, `frames/`, `out/`) are gitignored.
