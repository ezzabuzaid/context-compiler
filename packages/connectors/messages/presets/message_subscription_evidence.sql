-- message_subscription_evidence: One row per Messages message with English or Arabic billing, subscription or lifecycle terms in its subject, text or attachment metadata. Candidates include card alerts, offers, one-off purchases and cancellations, not proof of an active subscription. Built from the messages_messages, messages_message_attachments and messages_attachments views of marts. Does not filter direction or dates, or parse attachment bytes. A query, not a view: name it in a WITH clause, as in WITH message_subscription_evidence AS (<this file>) SELECT ... FROM message_subscription_evidence, so a read-only session can use it.
-- source: The connector name, messages.
-- record_id: messages_messages.guid; joins messages_message_attachments."messageGuid".
-- occurred_at: messages_messages.date, whose precise meaning Apple does not document; not a payment, expiry or renewal date extracted from the text.
-- date_kind: message; describes occurred_at.
-- correspondent: messages_messages.handle, whose participant role Apple does not document; NULL when absent. handle_service in context disambiguates it.
-- title: Stored message subject; NULL when absent, as for most SMS messages.
-- text: messages_messages.text, including the imported attributed-body fallback; NULL when unavailable. Does not include attachment bytes.
-- attachments: JSON array of guid, filename (the display transfer name), content_type and available_locally. For a copied file's text, join messages_attachments on guid, then messages_attachment_text on ref = "attachmentRef", which exists only when the import copies attachments; never open the original native filename.
-- matched_terms: JSON array of literal terms found case-insensitively for ASCII in the subject, text or attachment metadata. This explains retrieval, not status or confidence.
-- context: JSON object with handle_service, is_from_me and service, retaining direction and participant clues without inferring ownership.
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
  'messages' AS source,
  m.guid AS record_id,
  m.date AS occurred_at,
  'message' AS date_kind,
  m.handle AS correspondent,
  m.subject AS title,
  m.text,
  linked.attachments,
  found.matched_terms,
  jsonb_build_object(
    'handle_service', m."handleService",
    'is_from_me', m."isFromMe",
    'service', m.service
  ) AS context
FROM marts.messages_messages m
CROSS JOIN LATERAL (
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'guid', a.guid,
        'filename', a."transferName",
        'content_type', a."mimeType",
        'available_locally', a."availableLocally"
      )
      ORDER BY a.guid
    ),
    '[]'::jsonb
  ) AS attachments
  FROM marts.messages_message_attachments j
  JOIN marts.messages_attachments a ON a.guid = j."attachmentGuid"
  WHERE j."messageGuid" = m.guid
) linked
CROSS JOIN LATERAL (
  SELECT jsonb_agg(term) AS matched_terms
  FROM terms
  WHERE strpos(lower(concat_ws(E'\n', m.subject, m.text, linked.attachments::text)), term) > 0
) found
WHERE found.matched_terms IS NOT NULL
