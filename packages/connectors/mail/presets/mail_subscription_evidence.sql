-- mail_subscription_evidence: One row per Mail message with English or Arabic billing, subscription or lifecycle terms in its subject, body or attachment metadata. These are candidates, including offers, one-off purchases and cancellations, not proof of an active subscription. Missing bodies and unparsed attachment bytes limit recall; no date, sender or deleted filter is imposed. A query over the mail_full_messages preset, not a view: name both in one WITH clause, mail_full_messages first, as in WITH mail_full_messages AS (<mail_full_messages.sql>), mail_subscription_evidence AS (<this file>) SELECT ... FROM mail_subscription_evidence, so a read-only session can use it.
-- source: The connector name, mail.
-- record_id: Mail's local message identifier as text, as the other subscription evidence presets give theirs, so all three combine with UNION ALL; joins mail_messages.id and mail_attachments."messageId".
-- occurred_at: Mail's received_at, not a payment, expiry or renewal date.
-- date_kind: received; describes occurred_at.
-- correspondent: Sender email address; NULL when absent.
-- title: Message subject, including its reply or forward prefix; NULL when absent.
-- text: mail_full_messages.body with body_html appended when it holds another representation, so HTML-only details remain available with their matches; NULL when neither format is available. Does not include attachment bytes.
-- attachments: JSON attachment metadata from mail_full_messages, including part_id and available_locally. For a copied file's text, join mail_attachments on "messageId" and "partId", then mail_attachment_text on ref = "attachmentRef"; imports without copies have no "attachmentRef" column.
-- matched_terms: JSON array of literal terms found case-insensitively for ASCII in the subject, text or attachment metadata. This explains retrieval, not status or confidence.
-- context: JSON object with mailbox_url, conversation_id, Message-ID, recipients and the stored deleted marker. Retains account, duplicate and direction clues without inferring ownership.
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
  'mail' AS source,
  m.id::text AS record_id,
  m.received_at AS occurred_at,
  'received' AS date_kind,
  m.sender AS correspondent,
  m.subject AS title,
  CASE WHEN m.body_html IS NOT NULL AND m.body_html <> m.body
    THEN m.body || E'\n' || m.body_html ELSE m.body END AS text,
  m.attachments,
  found.matched_terms,
  jsonb_build_object(
    'mailbox_url', m.mailbox_url,
    'conversation_id', m.conversation_id,
    'message_id_header', m.message_id_header,
    'recipients', m.recipients,
    'deleted', m.deleted
  ) AS context
FROM mail_full_messages m
CROSS JOIN LATERAL (
  SELECT jsonb_agg(term) AS matched_terms
  FROM terms
  WHERE strpos(lower(concat_ws(E'\n', m.subject, m.body, m.body_html, m.attachments::text)), term) > 0
) found
WHERE found.matched_terms IS NOT NULL
