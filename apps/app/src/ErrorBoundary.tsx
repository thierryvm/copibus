import { Component, type ErrorInfo, type ReactNode } from "react";

interface State {
  failed: boolean;
}

/**
 * Last line of defence: a rendering error must never leave a blank or
 * half-drawn timetable that a driver could trust.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // No personal data reaches this point: only the error and component stack.
    console.error(error, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className="card alert" role="alert">
          <p>
            <strong>Erreur d'affichage.</strong> Ne t'y fie pas : ferme puis rouvre l'application.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}
