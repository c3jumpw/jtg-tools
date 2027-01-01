-- MKC Core: the messages a status change can start from (MK, Jan 1, 2027).
--
-- When a deal is closed, MKC Core offers a message to the client. These are
-- its first drafts, in Templates & Prompts under Pipeline, where super admins
-- edit them or switch them off. Won, lost, not a fit, call booked and proposal
-- follow the stage messages MK wrote in April, as Reese tidied them on Dec 28.
-- {{closeReason}} is the reason picked in the pop-up, and goes away when there
-- isn't one.
--
-- Only adds rows: nothing is sent, and no table, function or trigger changes.
-- Safe to run twice: a template someone has edited is left as it is.
-- Which statuses offer a message is frontrow.settings 'status_messages'
-- (lib/status-messages.js); with no row, only won and lost offer one.

insert into core.message_templates (id, kind, group_name, label, body, sort) values
  ('deal_call_booked', 'deal', 'Appointments', 'Call Is Booked',
   'Hi {{firstName}}, it’s {{senderFirstName}}. You’re booked, and I’m looking forward to it. Before we talk, think of the one thing in your business that takes the most of your time. We’ll start there. If the time stops working, just reply here.', 145),
  ('deal_proposal_coming', 'deal', 'Presentation Follow-Up', 'Your Proposal Is Being Written',
   'Hi {{firstName}}, it’s {{senderFirstName}}. I’m putting your proposal together now, and you’ll have it by {{nextActionDate}}. If anything changed since we talked, tell me today and I’ll work it in.', 175),
  ('deal_won_start', 'deal', 'Deal Closed', 'Deal Won: Welcome',
   '{{firstName}}, it’s official. Welcome! This is {{senderFirstName}}, and I’m glad we’re doing this. {{closeReason}} Next, I’ll send you a short list of what we need from you to begin. If you have a question before then, just reply here.', 250),
  ('deal_won_done', 'deal', 'Deal Closed', 'Deal Won: The Work Is Finished',
   'Hi {{firstName}}, it’s {{senderFirstName}}. Your project is finished and closed out on our side. {{closeReason}} Thank you for trusting us with it. If you need anything else, just reply here.', 260),
  ('deal_lost', 'deal', 'Deal Closed', 'Deal Lost: The Door Is Open',
   '{{firstName}}, this is {{senderFirstName}}. No hard feelings at all. {{closeReason}} I appreciate you taking the time to look at this with us. Whenever the timing is right, the door is open. I wish you the best.', 270),
  ('deal_void', 'deal', 'Deal Closed', 'Deal Voided',
   'Hi {{firstName}}, it’s {{senderFirstName}}. A quick note that I’ve closed out your project on my end. {{closeReason}} There’s nothing you need to do. If you have any questions, just reply here.', 280),
  ('deal_not_fit', 'deal', 'Deal Closed', 'Not the Right Fit Now',
   '{{firstName}}, this is {{senderFirstName}}. It was great connecting. I don’t think what we offer is the right fit for you at this stage, and I’d rather say so than waste your time. If things change, I’d love to talk again.', 290)
on conflict (id) do nothing;

-- To undo:
--   delete from core.message_templates where id in ('deal_call_booked', 'deal_proposal_coming',
--     'deal_won_start', 'deal_won_done', 'deal_lost', 'deal_void', 'deal_not_fit');
--   delete from frontrow.settings where key = 'status_messages';
