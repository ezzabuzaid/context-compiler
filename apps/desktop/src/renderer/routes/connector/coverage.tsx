import { useKnownConnector, useVoiceNotes } from '../../feed-store.ts';

export function Coverage({ connector }: { readonly connector: string }) {
  const known = useKnownConnector(connector);
  const voiceNotes = useVoiceNotes();
  if (known === undefined) return null;
  const withoutVoiceNotes =
    voiceNotes.kind === 'off' && voiceNotes.connectors.includes(connector);
  if (known.excludes.length === 0 && !withoutVoiceNotes) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium">Does not include</h3>
      <ul className="list-disc ps-5">
        {known.excludes.map((excluded) => (
          <li key={excluded}>{excluded}</li>
        ))}
        {withoutVoiceNotes && (
          <li>Voice note text: Voice notes is off in Setup</li>
        )}
      </ul>
    </section>
  );
}
