import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * 视图级异常边界：防止单个子视图运行期异常拖垮整窗白屏，
 * 展示清晰中文提示并提供一键恢复入口。
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[VibeOne ErrorBoundary]", error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="flex h-full w-full flex-1 items-center justify-center bg-background p-6">
        <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-surface p-5 text-center shadow-sm">
          <AlertTriangle className="mx-auto h-7 w-7 text-amber-500" />
          <h3 className="text-[14px] font-semibold text-foreground">
            当前视图渲染遇到异常
          </h3>
          <p className="rounded-lg bg-background-subtle px-3 py-2 text-left font-mono text-[11px] leading-relaxed text-muted-foreground break-all">
            {this.state.error.message || String(this.state.error)}
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                this.setState({ error: null });
                this.props.onReset?.();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-4 text-[12px] font-medium text-background hover:opacity-90 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重新加载视图
            </button>
          </div>
        </div>
      </div>
    );
  }
}
