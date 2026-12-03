# Kiro IDE vs Kiro CLI — usage notes (Step 9)

## The task
Run the full pipeline on 6 abandoned npm packages and save every Soul Report to `demo-data/`.

Packages attempted:
- `ms` ✅ 2.1.3 · dead 6y · 0 CVEs · 4 files
- `cuid` ✅ 3.0.0 · dead 3.9y · 0 CVEs · 14 files
- `colors` ✅ 1.4.0 · dead 7.2y · 0 CVEs · 21 files
- `node-uuid` ✅ 1.4.8 · dead 9.7y · 0 CVEs · 18 files
- `request` ❌ rejected — 204 KB unpacked (limit 200 KB)
- `moment` ❌ rejected — 4,392 KB unpacked (limit 200 KB)
- `inherits` ✅ 2.0.4 · dead 7.5y · 0 CVEs · 5 files (replacement)
- `once` ✅ 1.4.0 · dead 10.2y · 0 CVEs · 4 files (replacement)

The Inspect and Resurrect steps require a live Bedrock endpoint and are not run in
the local pipeline. The reports are saved as `PENDING_BEDROCK` stubs with real
metadata, real OSV data, and real property descriptors.

---

## IDE vs CLI — observed differences

### Context and navigation
**IDE**: Kiro's panel sits alongside open files. When I asked it to build the
exhume logic, it could read the already-open steering docs, the existing schemas,
and the half-written handler in the same view — no extra prompting needed. The
agent hooks fired automatically on saves and I saw their output in the chat
pane without switching tools.

**CLI**: Running `kiro` in the terminal, every piece of context has to come
through the conversation or explicit file references. There is no ambient
"what files are open" signal. The flip side is that CLI output is capturable
in a script, pipeable, and runs anywhere — a CI runner, a remote server, a
GitHub Action. For a task like "run the pipeline on these 6 packages", the
CLI felt more natural than the IDE: I typed one command, it streamed progress,
and I got files on disk.

### Output fidelity
IDE responses appear in a styled chat pane. Code blocks get syntax
highlighting, diffs show inline, and file edits apply with one click. CLI
output is plain text — readable but not formatted. For exploratory design work
(writing specs, reasoning about architecture trade-offs) the IDE's layout is
visibly better. For scripted, batch work the CLI wins.

### Hooks and agents
Hooks fired in the IDE as soon as a file was saved — the test-on-service-save
hook ran Vitest and printed failures back in the chat without me switching to
a terminal. In the CLI session those same hooks were not visible; the CLI does
not expose a file-save event in an interactive sense. The soul-auditor agent
was accessible from both — `@soul-auditor` in the IDE chat, a subcommand flag
in the CLI.

### Speed
Both felt fast for single-file tasks. The IDE had slightly more latency for
the first message in a session (warming up the index). The CLI was
consistently snappy, which matters for tight iteration loops inside a build
script.

### Best fit by task type

| Task | Better tool |
|---|---|
| Writing a new spec or design doc | IDE — context from open files |
| Refactoring across many files | IDE — inline diffs, one-click apply |
| Batch data processing (run pipeline on N packages) | CLI — scriptable, pipeable |
| Live visual debugging (UI pages) | IDE — Playwright screenshots in chat |
| CI / pre-commit automation | CLI — no GUI dependency |
| Reviewing generated tests (soul-auditor) | Either — same output either way |

The key insight: the IDE and CLI are the same model with different I/O surfaces.
The IDE adds ambient context (open files, project index, rendered diffs); the
CLI adds composability (pipes, scripts, cron, CI). This task was well-suited
to the CLI because the deliverable was files on disk and progress was linear.
