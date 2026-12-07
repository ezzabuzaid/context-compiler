-- mail_full_messages: One row per message in Mail's index, with what a reader of it sees: dates, mailbox, sender, recipients, subject, Message-ID, body and attachments. Built from the mail_messages, mail_addresses, mail_subjects, mail_mailboxes, mail_recipients, mail_message_global_data, mail_message_parts and mail_attachments views of marts. A query, not a view: name it in a WITH clause, as in WITH mail_full_messages AS (<this file>) SELECT ... FROM mail_full_messages, so a read-only session can use it.
-- id: Mail's local message identifier (mail_messages.id); mail_message_parts."messageId" and mail_attachments."messageId" refer to it.
-- received_at: When Mail received the message.
-- sent_at: When the message was sent; NULL when the index has no date.
-- mailbox: The mailbox holding the message (mail_mailboxes.id).
-- mailbox_url: That mailbox's URL: its host is the account identifier, its path the mailbox path, percent-encoded.
-- conversation_id: Mail's conversation identifier; messages of one thread share it.
-- read: 1 when the message is marked read, 0 when unread.
-- flagged: 1 when the message is flagged, 0 otherwise.
-- deleted: Mail's deleted marker as stored; Apple does not document it, and it was 0 on every message of a live store on 2026-10-05.
-- sender: The sender's email address.
-- sender_name: The sender's display name; NULL when the message gives none.
-- recipients: JSON array of the To and Cc recipients in Mail's order: address, name (NULL when none is given), and kind 'to' or 'cc' (Mail's codes 0 and 1, matched against the To and Cc headers on 2026-10-05), or Mail's code as text for any other recipient.
-- subject: The subject as Mail shows it, with its reply or forward prefix such as 'Re: '; NULL when the message has none.
-- message_id_header: The Message-ID header, such as <id@example.com>; it identifies the message across mailboxes, accounts and other copies.
-- body_text: Nonattachment text/plain parts joined in "partId" order; NULL when none is available. This can omit information present in body_html, so search and inspect both formats.
-- body_html: Nonattachment text/html parts joined in "partId" order, retaining raw HTML; NULL when none is available. Tables and item details can exist here even when body_text is present.
-- attachments: JSON array of the message's attachments in "partId" order: part_id, filename, content_type, declared_bytes and available_locally (false when its file is missing on this Mac). For a copied file, join mail_attachments on "messageId" and "partId" and read "attachmentRef", which exists only when the import copies attachments.
-- body: A convenience representation: body_text when present, otherwise body_html. It does not combine the formats; inspect both for complete content. NULL when neither is available. Forwarded messages remain attachments.
--
-- body and attachments are read per message through the ("messageId",
-- "partId") key, so a query computes them only for the rows it keeps.
-- Recipients have no key on message, so they are grouped once.
WITH
  recipient_lists AS (
    SELECT
      r.message,
      jsonb_agg(
        jsonb_build_object(
          'address', a.address,
          'name', nullif(a.comment, ''),
          'kind', CASE r.type WHEN 0 THEN 'to' WHEN 1 THEN 'cc' ELSE r.type::text END
        )
        ORDER BY r.type, r.position
      ) AS recipients
    FROM marts.mail_recipients r
    LEFT JOIN marts.mail_addresses a ON a.id = r.address
    GROUP BY r.message
  ),
  content AS (
    SELECT
      m.id,
      m."dateReceived" AS received_at,
      m."dateSent" AS sent_at,
      m.mailbox,
      x.url AS mailbox_url,
      m."conversationId" AS conversation_id,
      m.read,
      m.flagged,
      m.deleted,
      a.address AS sender,
      nullif(a.comment, '') AS sender_name,
      coalesce(r.recipients, '[]'::jsonb) AS recipients,
      nullif(coalesce(m."subjectPrefix", '') || coalesce(s.subject, ''), '') AS subject,
      g."messageIdHeader" AS message_id_header,
      (
        SELECT string_agg(p.text, E'\n' ORDER BY p."partId")
        FROM marts.mail_message_parts p
        WHERE p."messageId" = m.id AND p."contentType" = 'text/plain' AND NOT coalesce(p."isAttachment", false)
      ) AS body_text,
      (
        SELECT string_agg(p.text, E'\n' ORDER BY p."partId")
        FROM marts.mail_message_parts p
        WHERE p."messageId" = m.id AND p."contentType" = 'text/html' AND NOT coalesce(p."isAttachment", false)
      ) AS body_html,
      coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'part_id', f."partId",
              'filename', f.filename,
              'content_type', f."contentType",
              'declared_bytes', f."declaredBytes",
              'available_locally', f."availableLocally"
            )
            ORDER BY f."partId"
          )
          FROM marts.mail_attachments f
          WHERE f."messageId" = m.id
        ),
        '[]'::jsonb
      ) AS attachments
    FROM marts.mail_messages m
    LEFT JOIN marts.mail_mailboxes x ON x.id = m.mailbox
    LEFT JOIN marts.mail_addresses a ON a.id = m.sender
    LEFT JOIN marts.mail_subjects s ON s.id = m.subject
    LEFT JOIN marts.mail_message_global_data g ON g.id = m."globalMessageId"
    LEFT JOIN recipient_lists r ON r.message = m.id
  )
SELECT content.*, coalesce(body_text, body_html) AS body FROM content
