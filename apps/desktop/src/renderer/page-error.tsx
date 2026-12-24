import { isRouteErrorResponse, useRouteError } from 'react-router';

import { NotShownAlert } from './components/not-shown-alert.tsx';

export function PageError() {
  const error = useRouteError();
  return (
    <div className="p-6">
      <NotShownAlert
        title="This page could not be shown"
        error={isRouteErrorResponse(error) ? error.statusText : error}
      />
    </div>
  );
}
