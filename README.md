# InbuiltMemory

Helping utility for **Cursor** and **Visual Studio Code** that captures AI coding thread context and builds **Graphify-compatible** knowledge graphs for visualization and future enhancement passes.

## What it captures

| Context type | Description |
|---|---|
| User prompt | What you asked |
| Assistant response | What the AI answered |
| Files uploaded | Attachments and paths |
| Code generated | Snippets and saved files |
| Decisions made | Architectural choices |
| Constraints | Hard requirements |
| Enhancement requests | Follow-up asks |
| Accepted changes | What landed |
| Rejected changes | What was declined |
| Known issues | Open problems |
| Future improvements | Backlog items |

## Architecture

```
Editor (Cursor/VS Code)
    → capture commands / hooks
    → Python pipeline (inbuilt-memory)
        → graph.json + GRAPH_REPORT.md  (Graphify-compatible)
    → Node API (optional bridge)
    → React dashboard (force-graph visualization)
```

Optional: run `graphify extract` on exported corpus for semantic enrichment (`pip install graphifyy`).

## Quick install

```bash
git clone <repo> && cd InbuiltMemory
chmod +x scripts/install.sh && ./scripts/install.sh
```

### Per-project setup

```bash
.venv/bin/inbuilt-memory -w /path/to/your/project init
```

### Capture context (CLI)

```bash
.venv/bin/inbuilt-memory -w . add my-thread \
  --kind user_prompt \
  --content "Build auth middleware"

.venv/bin/inbuilt-memory -w . build my-thread
.venv/bin/inbuilt-memory -w . prompt my-thread   # copy into next Cursor thread
```

### VS Code / Cursor extensions (publishable plugins)

Build and install both editors:

```bash
npm install
npm run package:extensions
./scripts/install-vscode-extension.sh   # VS Code
./scripts/install-cursor-extension.sh   # Cursor (+ hooks)
```

See [PLUGIN_INSTALL.md](PLUGIN_INSTALL.md) for GitHub release and first-run dependency setup.

Commands (Command Palette → `InbuiltMemory`):

- **Initialize Workspace**
- **Capture User Prompt / Assistant Response**
- **Capture Selection As…** (right-click editor)
- **Build Knowledge Graph**
- **Copy Enhancement Prompt**
- **Open Context Dashboard**

### Dashboard

```bash
# Terminal 1 — Python API
.venv/bin/inbuilt-memory serve -w .

# Terminal 2 — Node bridge (optional)
INBUILT_MEMORY_WORKSPACE=. npm run dev -w @inbuilt-memory/api

# Terminal 3 — React UI
npm run dev:web
# → http://localhost:5173
```

### Cursor setup (auto-capture every new topic)

**Install hooks (required to see them in Settings):**

```bash
./scripts/install-cursor-hooks.sh
```

1. **Reload Window** — `Cmd+Shift+P` → `Developer: Reload Window`
2. Open **Cursor Settings → Hooks** — you should see **User** hooks (`sessionStart`, `beforeSubmitPrompt`, etc.)
3. **Trust this workspace** for project hooks: `Cmd+Shift+P` → `Workspaces: Manage Workspace Trust` → Trust `InbuiltMemory`
4. Extension: `~/.cursor/extensions/inbuilt-memory.inbuilt-memory-1.0.0`
5. Dashboard: http://127.0.0.1:9477/dashboard

**Hooks not showing?** See [HOOKS_TROUBLESHOOTING.md](HOOKS_TROUBLESHOOTING.md)

**What auto-captures on each new chat:**

| Event | Captured as |
|-------|-------------|
| New composer session | New thread ID |
| You send a message | User prompt + attachments |
| Agent replies | Assistant response |
| Agent edits a file | Code generated |
| Agent writes via tool | Accepted change |

Use `#decision:`, `#constraint:`, `#enhancement:`, etc. in prompts for the remaining types (see `.cursor/rules/inbuilt-memory.mdc`).

## Storage layout

```
.inbuilt-memory/
├── threads/{thread_id}.json    # raw events
└── graphs/{thread_id}/
    ├── graph.json              # Graphify-compatible node-link JSON
    ├── GRAPH_REPORT.md         # human-readable summary
    └── corpus/                 # markdown export for graphify extract
```

## Graphify integration

Deterministic graph building works **without** an LLM. For semantic enrichment:

```bash
pip install graphifyy
.venv/bin/inbuilt-memory build my-thread --graphify
```

This exports corpus markdown and merges `graphify extract` output when the CLI is available.

## Testing

```bash
# Python unit tests
cd python && ../.venv/bin/pytest -q

# Full E2E
npm run test:e2e
```

## License

MIT
