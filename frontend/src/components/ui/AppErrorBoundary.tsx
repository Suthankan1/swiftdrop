import { Component } from 'react'
import type { ReactNode } from 'react'

interface AppErrorBoundaryProps {
  children: ReactNode
  fallback?: ReactNode
  resetKey?: string
}

interface ErrorState {
  failed: boolean
  resetKey?: string
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, ErrorState> {
  state: ErrorState = { failed: false, resetKey: this.props.resetKey }

  static getDerivedStateFromError() { return { failed: true } }

  static getDerivedStateFromProps(props: AppErrorBoundaryProps, state: ErrorState) {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey }
  }

  render() {
    if (this.state.failed) {
      if (this.props.fallback) return this.props.fallback
      return (
        <main className="page-container" id="main-content">
          <section className="state-panel" role="alert">
            <h1>We couldn’t display this page</h1>
            <p>Please return home and try again.</p>
            <a href="/" className="button button-primary">Return home</a>
          </section>
        </main>
      )
    }
    return this.props.children
  }
}
