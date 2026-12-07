-- note_subscription_evidence: One row per Notes note with English or Arabic billing, subscription or lifecycle terms in its title, body or attachment metadata, including stored OCR and transcripts. Candidates may be plans, old trackers, offers or cancellations, not proof of an active subscription. Built from the notes_notes and notes_attachments views of marts. Locked titles and Recently Deleted notes remain candidates; unavailable text and unparsed file bytes limit recall. A query, not a view: name it in a WITH clause, as in WITH note_subscription_evidence AS (<this file>) SELECT ... FROM note_subscription_evidence, so a read-only session can use it.
-- source: The connector name, notes.
-- record_id: notes_notes.id; joins notes_attachments."noteId".
-- occurred_at: notes_notes."modifiedAt"; a note edit time, not a payment, expiry or renewal date.
-- date_kind: modified; describes occurred_at.
-- correspondent: NULL; Notes supplies no sender.
-- title: Note title, which can be readable even when its body is locked; NULL when absent.
-- text: Markdown body, falling back to plain text, followed by labeled attachment summaries, stored OCR, handwriting and transcripts. NULL when none is readable. Does not parse file bytes.
-- attachments: JSON array of id, filename, type and available_locally. For a copied file's text, join notes_attachments on id, then notes_attachment_text on ref = "attachmentRef", which exists only when the import copies attachments; metadata does not prove a copy exists.
-- matched_terms: JSON array of literal terms found case-insensitively for ASCII in the title, text or attachment metadata. This explains retrieval, not status or confidence.
-- context: JSON object with account_id, folder_id and locked, retaining location and readability clues without inferring ownership.
WITH
  terms(term) AS (
    VALUES
      ('subscription'), ('subscribed'), ('renew'), ('recurring'),
      ('billing'), ('invoice'), ('receipt'), ('membership'),
      ('monthly'), ('annual'), ('charged'), ('payment'),
      ('trial'), ('premium'), ('cancel'), ('expir'), ('upgrade'), ('downgrade'),
      ('اشتراك'), ('إشتراك'), ('تجديد'), ('فاتور'), ('إيصال'),
      ('شهري'), ('سنوي'), ('عضوي'), ('خصم'), ('دفع'), ('شراء'),
      ('مدفوع'), ('تجريبي'), ('إلغاء'), ('الغاء'), ('انتهاء')
  )
SELECT
  'notes' AS source,
  n.id AS record_id,
  n."modifiedAt" AS occurred_at,
  'modified' AS date_kind,
  NULL::text AS correspondent,
  n.title,
  body.text,
  linked.attachments,
  found.matched_terms,
  jsonb_build_object(
    'account_id', n."accountId",
    'folder_id', n."folderId",
    'locked', n.locked
  ) AS context
FROM marts.notes_notes n
CROSS JOIN LATERAL (
  SELECT
    string_agg(
      '[Attachment ' || a.id || ']' || E'\n' || concat_ws(E'\n', a.summary, a."ocrText", a."handwritingText", a.transcript),
      E'\n' ORDER BY a.id
    ) FILTER (WHERE coalesce(a.summary, a."ocrText", a."handwritingText", a.transcript) IS NOT NULL) AS readings,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'filename', a.filename,
          'type', a.type,
          'available_locally', a."availableLocally"
        )
        ORDER BY a.id
      ),
      '[]'::jsonb
    ) AS attachments
  FROM marts.notes_attachments a
  WHERE a."noteId" = n.id
) linked
CROSS JOIN LATERAL (
  SELECT nullif(concat_ws(E'\n', coalesce(n.markdown, n.text), linked.readings), '') AS text
) body
CROSS JOIN LATERAL (
  SELECT jsonb_agg(term) AS matched_terms
  FROM terms
  WHERE strpos(lower(concat_ws(E'\n', n.title, body.text, linked.attachments::text)), term) > 0
) found
WHERE found.matched_terms IS NOT NULL
