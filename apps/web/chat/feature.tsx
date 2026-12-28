import { Component, Suspense, type ReactNode } from 'react'

type Props = { children: ReactNode; loading?: ReactNode; unavailable?: ReactNode }
// A failed module download must not unmount the composer or release other
// panels. React caches the failed import. Leave a reload to the user.
export class Feature extends Component<Props> {
  state = { unavailable: false }
  static getDerivedStateFromError() {
    return { unavailable: true }
  }
  render() {
    if (this.state.unavailable)
      return (
        this.props.unavailable ?? (
          <p className="error" role="alert">
            此功能暂时无法加载。其他对话功能仍可使用。
          </p>
        )
      )
    return (
      <Suspense fallback={this.props.loading ?? <small role="status">正在加载…</small>}>
        {this.props.children}
      </Suspense>
    )
  }
}
