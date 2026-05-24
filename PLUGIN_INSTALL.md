# InbuiltMemory — Plugin install (VS Code & Cursor)

Publishable extensions bundle the Python pipeline, Node API bridge, and React dashboard. On first activation they install runtime dependencies into editor global storage (pip + npm).

## Requirements

- **Node.js** 18+
- **Python** 3.10+ (`python3` on PATH)
- **npm** (for extension build; end users only need Python + npm invoked by the extension)

## Build both plugins from source

```bash
git clone <your-repo-url> InbuiltMemory && cd InbuiltMemory
npm install
npm run package:extensions
```

Outputs:

| Editor | VSIX path |
|--------|-----------|
| VS Code | `packages/vscode-extension/inbuilt-memory-1.0.0.vsix` |
| Cursor | `packages/cursor-extension/inbuilt-memory-cursor-1.0.0.vsix` |

## Install for local testing

**VS Code**

```bash
chmod +x scripts/install-vscode-extension.sh
./scripts/install-vscode-extension.sh
```

**Cursor** (hooks enabled by default)

```bash
chmod +x scripts/install-cursor-extension.sh
./scripts/install-cursor-extension.sh
```

Then **Reload Window** and open a workspace folder.

## Manual install

```bash
code --install-extension packages/vscode-extension/inbuilt-memory-1.0.0.vsix
cursor --install-extension packages/cursor-extension/inbuilt-memory-cursor-1.0.0.vsix
```

## First run (automatic)

1. Creates `globalStorage/.../runtime/venv` and runs `pip install -e` on bundled Python package.
2. Copies bundled API and runs `npm install --omit=dev` for Express/chokidar.
3. **Cursor extension only:** installs `~/.cursor/hooks.json` for auto-capture.
4. Initializes `.inbuilt-memory/` in your workspace.
5. Starts Python API (`:9477`) and dashboard bridge (`:9478`).

Open dashboard: **Command Palette → `InbuiltMemory: Open Context Dashboard`**  
→ http://127.0.0.1:9478/dashboard

## GitHub release

Attach both `.vsix` files from `npm run package:extensions` to a release. Users install the VSIX matching their editor; no separate clone required.

## Monorepo development (unchanged)

```bash
./scripts/install.sh          # dev symlink + hooks
npm run dev:web               # Vite on :5173
.venv/bin/inbuilt-memory serve -w .
```

## Settings

| Setting | Default | Notes |
|---------|---------|--------|
| `inbuiltMemory.autoInstallHooks` | `false` (VS Code), `true` (Cursor) | Cursor user hooks |
| `inbuiltMemory.pythonPath` | `python3` | Used only to create the venv |
| `inbuiltMemory.apiPort` | `9477` | Python FastAPI |
| `inbuiltMemory.nodeApiPort` | `9478` | Full React UI |
