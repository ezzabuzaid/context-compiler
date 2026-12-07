# Subscription evidence presets

Mail's `mail_subscription_evidence`, Messages' `message_subscription_evidence` and Notes' `note_subscription_evidence` retrieve candidates using literal English and Arabic billing and lifecycle terms. Each is a plain `SELECT` over the connector's views in `marts` of the Postgres warehouse, and each has the same columns: `source`, `record_id` (text), `occurred_at`, `date_kind`, `correspondent`, `title`, `text`, `attachments`, `matched_terms` and `context`, the last three `jsonb`. Mail's reads the `mail_full_messages` preset, so a reader names that preset first. Notes includes stored attachment OCR, summaries, handwriting and transcripts; Messages retains the handle's service and direction. Dates retain their source meaning: received mail, a Messages timestamp, or a note's modification time. None is an inferred renewal date. Attachment metadata retains identifiers for reading a copied file's text in `<connector>_attachment_text`, and works in imports without `attachmentRef`.

These presets retain offers, trials, cancellations, expired plans, outgoing records and one-off payments. They do not decide whether a subscription is active, merge plans or accounts, convert currencies, extract prices, parse PDF bytes or promise exhaustive recall. `matched_terms` explains why a record was retrieved, not confidence in a subscription. Reconcile the records before answering what is currently paid; retain sync and extraction coverage alongside that answer. There is no stored `subscriptions` dataset.

`agent_reader` sessions are read-only, so a preset cannot become a temporary view. A reader inlines each preset as a common table expression (dbt calls this an ephemeral model), all in one `WITH` clause. Every connector's views carry its name, such as `messages_attachments` and `notes_attachments`, so the presets of different connectors never read each other's views. In `psql`, from the checkout root:

```sql
\set mail_full_messages `cat packages/connectors/mail/presets/mail_full_messages.sql`
\set mail_evidence `cat packages/connectors/mail/presets/mail_subscription_evidence.sql`
\set message_evidence `cat packages/connectors/messages/presets/message_subscription_evidence.sql`
\set note_evidence `cat packages/connectors/notes/presets/note_subscription_evidence.sql`
WITH
  mail_full_messages AS (:mail_full_messages),
  mail_subscription_evidence AS (:mail_evidence),
  message_subscription_evidence AS (:message_evidence),
  note_subscription_evidence AS (:note_evidence)
SELECT * FROM mail_subscription_evidence
UNION ALL SELECT * FROM message_subscription_evidence
UNION ALL SELECT * FROM note_subscription_evidence
ORDER BY occurred_at DESC, source, record_id;
```

Adding these SQL files requires no registry entry or warehouse change. The cross-connector acceptance test in `subscription-presets.test.ts` runs the three presets in one statement on a read-only session of a real Postgres, over fixture views typed as elt-postgresql loads them, and checks namespace separation, multilingual and attachment-only candidates, lifecycle records and date meaning. `mail-presets.test.ts` runs Mail's two presets over a real Mail import. Their fixtures contain no personal data.
