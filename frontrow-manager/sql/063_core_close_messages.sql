-- MKC Core: the messages a closed deal starts from (MK, Jan 1, 2027).
--
-- When a deal is closed, MKC Core offers a message to the client. These are
-- its first drafts, in Templates & Prompts under Pipeline -> Deal Closed, where
-- super admins edit them or switch them off. {{closeReason}} is the reason
-- picked in the pop-up, and goes away when there isn't one.
--
-- Only adds rows: nothing is sent, and no table, function or trigger changes.
-- Safe to run twice: a template someone has edited is left as it is.
-- Which statuses offer a message is frontrow.settings 'status_messages'
-- (lib/status-messages.js); with no row, won and lost offer one.

insert into core.message_templates (id, kind, group_name, label, body, sort) values
  ('deal_won_start', 'deal', 'Deal Closed', 'Deal Won: We’re Starting',
   'Hi {{firstName}}, it’s {{senderFirstName}}. We’re all set, and I’m glad to be working with you. {{closeReason}} I’ll be in touch with the next steps. If anything comes up before then, just reply here.', 250),
  ('deal_won_done', 'deal', 'Deal Closed', 'Deal Won: The Work Is Finished',
   'Hi {{firstName}}, it’s {{senderFirstName}}. Your project is finished and closed out on our side. {{closeReason}} Thank you for trusting us with it. If you need anything else, just reply here.', 260),
  ('deal_lost', 'deal', 'Deal Closed', 'Deal Lost: Leave the Door Open',
   'Hi {{firstName}}, it’s {{senderFirstName}}. I’m closing this out on my end for now. {{closeReason}} Thank you for your time. If you’d like to pick it back up, just reply here.', 270),
  ('deal_void', 'deal', 'Deal Closed', 'Deal Voided',
   'Hi {{firstName}}, it’s {{senderFirstName}}. A quick note that I’ve closed out your project on my end. {{closeReason}} There’s nothing you need to do. If you have any questions, just reply here.', 280)
on conflict (id) do nothing;

-- To undo:
--   delete from core.message_templates where id in ('deal_won_start', 'deal_won_done', 'deal_lost', 'deal_void');
--   delete from frontrow.settings where key = 'status_messages';
