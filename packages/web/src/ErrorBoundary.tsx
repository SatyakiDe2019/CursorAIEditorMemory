import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { error: Error | null };

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[InbuiltMemory]", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="app" style={{ padding: "2rem" }}>
          <h1 style={{ color: "#f87171" }}>Dashboard failed to load</h1>
          <pre style={{ color: "#e2e8f0", whiteSpace: "pre-wrap" }}>
            {this.state.error.message}
          </pre>
          <p style={{ color: "#94a3b8" }}>
            Try: <code>npm run dev:api</code> and <code>npm run dev:web</code> from the
            repo root. If installs fail on the external drive, move the project to an
            internal SSD and run <code>npm install</code>.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}
