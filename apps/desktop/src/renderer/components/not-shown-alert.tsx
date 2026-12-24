import { Alert, AlertDescription, AlertTitle, Button } from '@zukhruf/shadcn';

export function NotShownAlert({
  title,
  error,
}: {
  readonly title: string;
  readonly error: unknown;
}) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col items-start gap-2">
          <p>{Error.isError(error) ? error.message : String(error)}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              // An import that failed keeps its failure until a reload.
              window.location.reload();
            }}
          >
            Reload
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
