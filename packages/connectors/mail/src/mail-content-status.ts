import { type PostgresDestination, View } from '@eltjs/elt-postgresql';

// Availability in the selected local copy, not a cloud inbox watermark. view
// names each relation as the connector publishes it.
export function mailContentStatus(
  into: PostgresDestination,
  view: (stream: string) => string,
): View {
  const messages = view('messages');
  const messageFiles = view('messageFiles');
  const messageParts = view('messageParts');
  const attachments = view('attachments');
  return new View({
    into,
    name: view('contentStatus'),
    description:
      'One row describing content in this imported Mail selection. latest_received_at is an observed message date, not proof of cloud freshness. Counts reflect the currently imported streams; consult stream_status when a pass is partial. A missing text body can also be a message with no readable text, such as encrypted content.',
    columns: {
      message_count: 'Number of message index rows in this import.',
      latest_received_at: `Latest ${messages}.dateReceived in this import, as a UTC timestamp; NULL for an empty import or messages without a received date. This does not establish when Mail last checked its server.`,
      missing_message_files: `Messages with no imported ${messageFiles} row whose availableLocally is true. Their full message file was unavailable on this Mac at extraction.`,
      missing_text_bodies: `Messages without a nonempty, nonattachment text/plain or text/html part in ${messageParts}. Includes messages not downloaded and messages with no readable text part.`,
      attachment_count:
        'Number of attachments belonging to messages in this imported selection.',
      unavailable_attachments:
        'Attachments whose availableLocally is not true: their bytes were unavailable on this Mac. This is independent of whether attachment copying is enabled.',
    },
    sql: `WITH message_totals AS (
    SELECT count(*) AS message_count, max(m."dateReceived") AS latest_received_at,
      count(*) FILTER (WHERE m.id NOT IN (
        SELECT "messageId" FROM ${messageFiles} WHERE "availableLocally"
      )) AS missing_message_files,
      count(*) FILTER (WHERE m.id NOT IN (
        SELECT "messageId" FROM ${messageParts}
        WHERE "contentType" IN ('text/plain', 'text/html')
          AND NOT coalesce("isAttachment", false) AND octet_length(text) > 0
      )) AS missing_text_bodies
    FROM ${messages} m
  ), attachment_totals AS (
    SELECT count(*) AS attachment_count,
      count(*) FILTER (WHERE NOT coalesce(a."availableLocally", false)) AS unavailable_attachments
    FROM ${attachments} a JOIN ${messages} m ON m.id = a."messageId"
  )
  SELECT * FROM message_totals CROSS JOIN attachment_totals`,
  });
}
