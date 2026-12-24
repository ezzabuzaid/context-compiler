import { Component, type ReactNode, Suspense } from 'react';

import { NotShownAlert } from './components/not-shown-alert.tsx';

type Props = { readonly children: ReactNode };
type State = { readonly failure: { readonly error: unknown } | null };

// Keeps the failure of one part of the shell to its own place. A class, because
// React has no other error boundary, neither kit has one, and the one of
// react-router shows no page below a layout that failed.
export class ShellPart extends Component<Props, State> {
  // React reads it from the class.
  static readonly getDerivedStateFromError = failed;

  override state: State = { failure: null };

  override render() {
    const { failure } = this.state;
    return failure === null ? (
      <Suspense>{this.props.children}</Suspense>
    ) : (
      // An Alert takes all the width it gets, and the page is beside it.
      <div className="w-full max-w-xs shrink-0 p-2 wrap-anywhere">
        <NotShownAlert
          title="This part could not be shown"
          error={failure.error}
        />
      </div>
    );
  }
}

function failed(error: unknown): State {
  return { failure: { error } };
}
