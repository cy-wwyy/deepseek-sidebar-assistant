import { Component, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { hasError: boolean };

/** 渲染层兜底，避免单条异常消息导致整个面板白屏。 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  override componentDidCatch(error: unknown): void {
    console.error('UI render error', error);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="ds-loading" role="alert">
          页面渲染出错，请关闭并重新打开（或刷新当前网页）后重试。
        </div>
      );
    }
    return this.props.children;
  }
}
