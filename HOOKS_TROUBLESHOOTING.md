# InbuiltMemory — Cursor Hooks Troubleshooting

## Hooks not visible in Settings → Hooks

### 1. Install user-level hooks

Project hooks only appear when the folder is open **and trusted**. User hooks always register globally:

```bash
./scripts/install-cursor-hooks.sh
```

Then **Reload Window** (`Cmd+Shift+P` → `Developer: Reload Window`).

You should see entries under **User** in Settings → Hooks.

### 2. Trust the workspace (for project hooks)

`Cmd+Shift+P` → **Workspaces: Manage Workspace Trust** → Trust **InbuiltMemory**.

Project hooks live at `.cursor/hooks.json` and only load in trusted workspaces.

### 3. Open the correct folder

Open `/Volumes/WD_BLACK/StartUp/InbuiltMemory` as the workspace root (not a parent folder).

### 4. Check the Hooks output channel

**View → Output** → select **Hooks** from the dropdown. Look for parse errors or “command not found”.

### 5. Check the hook log

```bash
cat ~/.cursor/hooks/inbuilt-memory.log
```

### 6. Cursor version

Hooks require a recent Cursor build with the Hooks feature (Settings → Hooks tab must exist).

## Verify hooks fire

Send any message in a new chat, then:

```bash
ls .inbuilt-memory/threads/
```

A new `{conversation-id}.json` file should appear within a few seconds.
