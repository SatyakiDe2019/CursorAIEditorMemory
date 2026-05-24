"""FastAPI server bridging Python graph pipeline to Node/React UI."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel, Field

from inbuilt_memory.models import ContextEvent, ContextKind, ThreadContext
from inbuilt_memory.pipeline import ContextPipeline
from inbuilt_memory.versioning import VersionStore

app = FastAPI(title="InbuiltMemory API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_workspace: Path | None = None


def get_pipeline() -> ContextPipeline:
    if _workspace is None:
        raise HTTPException(503, "Workspace not configured")
    return ContextPipeline(_workspace)


class ConfigureBody(BaseModel):
    workspace: str


class EventBody(BaseModel):
    thread_id: str
    kind: ContextKind
    content: str
    metadata: dict = Field(default_factory=dict)
    related_ids: list[str] = Field(default_factory=list)


class BatchBody(BaseModel):
    thread: ThreadContext


@app.post("/configure")
def configure(body: ConfigureBody) -> dict:
    global _workspace
    _workspace = Path(body.workspace).resolve()
    return {"workspace": str(_workspace)}


@app.get("/health")
def health() -> dict:
    return {"ok": True, "workspace": str(_workspace) if _workspace else None}


@app.get("/threads")
def list_threads() -> list[str]:
    p = get_pipeline()
    return [
      f.stem
      for f in p.threads_dir.glob("*.json")
      if not f.name.startswith("._")
    ]


@app.get("/threads/{thread_id}")
def get_thread(thread_id: str) -> ThreadContext:
    return get_pipeline().load_thread(thread_id)


@app.post("/threads/{thread_id}/events")
def add_event(thread_id: str, body: EventBody) -> ThreadContext:
    pipe = get_pipeline()
    event = ContextEvent(
        kind=body.kind,
        content=body.content,
        metadata=body.metadata,
        related_ids=body.related_ids,
    )
    thread = pipe.ingest_event(thread_id, event)
    pipe.build_graph(thread_id)
    return thread


@app.put("/threads/{thread_id}")
def upsert_thread(thread_id: str, body: BatchBody) -> ThreadContext:
    pipe = get_pipeline()
    thread = body.thread
    thread.thread_id = thread_id
    pipe.save_thread(thread)
    pipe.build_graph(thread_id)
    return thread


@app.post("/threads/{thread_id}/build")
def build_graph(thread_id: str, use_graphify: bool = False) -> dict:
    path = get_pipeline().build_graph(thread_id, use_graphify=use_graphify)
    return {"graph_path": str(path)}


@app.get("/threads/{thread_id}/graph")
def get_graph(thread_id: str) -> dict:
    import json

    pipe = get_pipeline()
    path = pipe.graph_dir(thread_id) / "graph.json"
    changed = pipe.backfill_user_prompts_from_transcript(thread_id)
    if changed or not path.exists():
        pipe.build_graph(thread_id)
    if not path.exists():
        raise HTTPException(404, "Graph not found")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/threads/{thread_id}/enhancement-prompt")
def enhancement_prompt(thread_id: str) -> dict:
    text = get_pipeline().enhancement_prompt(thread_id)
    return {"prompt": text}


@app.get("/threads/{thread_id}/versions")
def list_versions(thread_id: str) -> dict:
    store = VersionStore(get_pipeline().root)
    return {"versions": store.list_versions(thread_id)}


@app.get("/threads/{thread_id}/versions/{version_id}/file")
def get_version_file(thread_id: str, version_id: str, path: str) -> dict:
    store = VersionStore(get_pipeline().root)
    try:
        content = store.read_file(thread_id, version_id, path)
    except FileNotFoundError as e:
        raise HTTPException(404, str(e)) from e
    return {"file": path, "version_id": version_id, "content": content}


@app.get("/threads/{thread_id}/versions/compare")
def compare_versions(
    thread_id: str,
    a: str,
    b: str,
    file: str,
) -> dict:
    store = VersionStore(get_pipeline().root)
    try:
        return store.compare(thread_id, a, b, file)
    except FileNotFoundError as e:
        raise HTTPException(404, str(e)) from e


@app.get("/threads/{thread_id}/report")
def report(thread_id: str):
    path = get_pipeline().graph_dir(thread_id) / "GRAPH_REPORT.md"
    if not path.exists():
        get_pipeline().build_graph(thread_id)
    if not path.exists():
        raise HTTPException(404, "Report not found")
    return FileResponse(path, media_type="text/markdown")


@app.get("/dashboard", response_class=HTMLResponse)
def dashboard() -> str:
    path = Path(__file__).parent / "dashboard.html"
    return path.read_text(encoding="utf-8")


_DASHBOARD_HTML = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>InbuiltMemory</title>
<style>
body{font-family:system-ui;background:#0f172a;color:#e2e8f0;margin:0;padding:1rem}
select,button{margin:0.25rem;padding:0.4rem;background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:6px}
#graph{margin-top:1rem}
.node{padding:0.5rem;margin:0.25rem;background:#1e293b;border-radius:6px;font-size:0.85rem}
pre{background:#020617;padding:1rem;border-radius:8px;max-height:30vh;overflow:auto;font-size:0.75rem}
</style></head><body>
<h1>InbuiltMemory Dashboard</h1>
<p>Auto-capture via Cursor hooks. Select a thread:</p>
<select id="threads"></select>
<button onclick="load()">Refresh</button>
<div id="summary"></div>
<div id="graph"></div>
<h2>Enhancement prompt</h2>
<pre id="prompt"></pre>
<script>
async function load(){
  const threads=await fetch('/threads').then(r=>r.json());
  const sel=document.getElementById('threads');
  if(!sel.options.length) threads.forEach(t=>{const o=document.createElement('option');o.value=t;o.textContent=t.slice(0,16)+'…';sel.appendChild(o);});
  const id=sel.value||threads[0];
  if(!id) return;
  const g=await fetch('/threads/'+id+'/graph').then(r=>r.json());
  document.getElementById('summary').innerHTML=Object.entries(g.summary||{}).filter(([,v])=>v>0).map(([k,v])=>'<span>'+k+': <b>'+v+'</b></span> ').join('');
  document.getElementById('graph').innerHTML=(g.nodes||[]).map(n=>'<div class="node"><b>'+(n.node_type||'')+'</b>: '+(n.label||n.id)+'</div>').join('');
  const p=await fetch('/threads/'+id+'/enhancement-prompt').then(r=>r.json());
  document.getElementById('prompt').textContent=p.prompt||'';
}
load(); setInterval(load,5000);
</script></body></html>"""


def run_server(workspace: str, host: str = "127.0.0.1", port: int = 9477) -> None:
    import uvicorn

    global _workspace
    _workspace = Path(workspace).resolve()
    uvicorn.run(app, host=host, port=port, log_level="info")
