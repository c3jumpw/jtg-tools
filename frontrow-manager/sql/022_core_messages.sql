-- 022: MKC Core — Message: templates, sent and scheduled messages, booking links.
--
-- Applied with the Message build (Dec 15, 2026), on MK's go-ahead to retire
-- the MKC CRM and fold its features into Core. Additive only.
--
-- core.message_templates: the messages reps send from a Sales record. Seeded
-- with the CRM's 24 message templates (CRM_ACTIONS in mkc-crm/index.html),
-- same ids, groups, labels and {{fields}}. Super admins edit them in
-- Templates & Prompts. kind: 'lead' (Leads and Contacts) or 'deal' (Pipeline).
--
-- core.messages: every message sent or scheduled from a record. A scheduled
-- one is sent by the timer (sql/023, every 5 minutes) once send_at passes.
-- Each sent message is also logged on the record as an activity line.
--
-- core.person_profiles gains the three booking links the CRM kept in the
-- Team Directory ({{introCallLink}}, {{discoveryCallLink}}, {{walkthroughCallLink}}).

create table if not exists core.message_templates (
  id          text primary key check (id ~ '^[a-z0-9_]{3,60}$'),
  kind        text not null check (kind in ('lead', 'deal')),
  group_name  text not null default 'Other' check (char_length(group_name) between 1 and 60),
  label       text not null check (char_length(label) between 1 and 80),
  body        text not null check (char_length(body) between 1 and 1600),
  sort        integer not null default 0,
  active      boolean not null default true,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references core.people (id) on delete set null
);
comment on table core.message_templates is
  'Messages reps send from a Sales record (Message button). Seeded from the MKC CRM''s templates; super admins edit them in Templates & Prompts.';
alter table core.message_templates enable row level security;
revoke all on core.message_templates from public, anon, authenticated;
grant select, insert, update, delete on core.message_templates to service_role;

create table if not exists core.messages (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid references core.tasks (id) on delete set null,
  clickup_id   text not null,
  person_id    uuid references core.people (id) on delete set null,
  sender_name  text not null default '' check (char_length(sender_name) <= 120),
  channel      text not null check (channel in ('text', 'email')),
  to_addr      text not null check (char_length(to_addr) between 3 and 200),
  from_addr    text not null default '' check (char_length(from_addr) <= 200),
  subject      text not null default '' check (char_length(subject) <= 200),
  body         text not null check (char_length(body) between 1 and 1600),
  template_id  text,
  label        text not null default '' check (char_length(label) <= 80),
  status       text not null default 'scheduled' check (status in ('scheduled', 'sending', 'sent', 'failed', 'cancelled')),
  send_at      timestamptz not null default now(),
  sent_at      timestamptz,
  error        text check (error is null or char_length(error) <= 400),
  created_at   timestamptz not null default now()
);
create index if not exists messages_due_idx on core.messages (send_at) where status = 'scheduled';
create index if not exists messages_record_idx on core.messages (clickup_id, created_at desc);
comment on table core.messages is
  'Messages sent or scheduled from a Sales record: texts through Quo from the sender''s line, emails through Resend.';
alter table core.messages enable row level security;
revoke all on core.messages from public, anon, authenticated;
grant select, insert, update, delete on core.messages to service_role;

alter table core.person_profiles add column if not exists intro_call_link text check (intro_call_link is null or intro_call_link ~ '^https://');
alter table core.person_profiles add column if not exists discovery_call_link text check (discovery_call_link is null or discovery_call_link ~ '^https://');
alter table core.person_profiles add column if not exists walkthrough_call_link text check (walkthrough_call_link is null or walkthrough_call_link ~ '^https://');

insert into core.message_templates (id, kind, group_name, label, body, sort) values
  ('invite_intro_call', 'lead', 'Appointments', 'Invite to Intro Call', 'Hi {{firstName}}, it''s {{senderFirstName}}. We help business owners turn their expertise into a brand that actually brings in clients — {{recentOptIn}} is exactly the kind of thing that tells me you''re already thinking that way. I''d love to grab 20 minutes for a quick intro call to see where you''re at and whether we''re a fit; either way you''ll walk away with a clearer next step. Here''s my calendar: {{introCallLink}}', 10),
  ('attempt_warm_1', 'lead', 'Follow-Up', 'Attempt Warm Outreach', 'Hi {{firstName}}, it''s {{senderFirstName}} again — following up on {{recentOptIn}}. Still a good time to connect for a quick call this week?', 20),
  ('attempt_warm_2', 'lead', 'Follow-Up', 'Attempt Warm Outreach 2nd', 'Hey {{firstName}} — circling back one more time. No pressure at all, just didn''t want this to slip through the cracks. Worth a quick call, or should I check back another time?', 30),
  ('attempt_cold_1', 'lead', 'Follow-Up', 'Attempt Cold Outreach', 'Hi {{firstName}}, {{senderFirstName}} here — came across you through {{leadSource}} and wanted to reach out directly. Open to a quick conversation about where your business is headed this year?', 40),
  ('attempt_cold_2', 'lead', 'Follow-Up', 'Attempt Cold Outreach 2nd', 'Hi {{firstName}} — following up on my last note. Totally understand if the timing''s off, just wanted to give this one more shot before I leave it alone. Worth 10 minutes?', 50),
  ('attempt_cold_3', 'lead', 'Follow-Up', 'Attempt Cold Outreach 3rd', 'Hey {{firstName}} — last check-in from me on this. If now''s genuinely not the time, no worries at all, just let me know and I''ll step back. If it is, I''m happy to find 10 minutes whenever works.', 60),
  ('followup_missed_call', 'lead', 'Follow-Up', 'Follow Up — Missed Call', 'Hi {{firstName}}, sorry we missed each other on the phone! What''s the best time to try again — or happy to switch to text/email if that''s easier for you.', 70),
  ('followup_missed_appt', 'lead', 'Follow-Up', 'Follow Up — Missed Appointment', 'Hi {{firstName}}, looks like we missed our scheduled time — totally happens. Want to grab a new slot? Here''s my calendar: {{introCallLink}}', 80),
  ('nurture_insight', 'lead', 'Nurture', 'Nurture — Share an Insight', 'Hi {{firstName}} — no ask here, just something I thought you''d find useful: [insert the specific insight/article/idea]. Let me know if it''s helpful.', 90),
  ('nurture_testimonial', 'lead', 'Nurture', 'Nurture — Share a Testimonial', 'Hi {{firstName}} — thought of you when I saw this: [insert client story/result relevant to their situation]. Happy to share more if it''s useful.', 100),
  ('nurture_checkin', 'lead', 'Nurture', 'Nurture — Simple Check-In', 'Hey {{firstName}}, just checking in — no agenda, just wanted to see how things have been going on your end.', 110),
  ('disruptor_1_lead', 'lead', 'Reactivation', 'Send Disruptor Message 1', 'Hi {{firstName}} — it''s been a while! Still thinking about [the thing they were exploring]? Happy to pick the conversation back up whenever''s good for you.', 120),
  ('disruptor_2_lead', 'lead', 'Reactivation', 'Send Disruptor Message 2', 'Hi {{firstName}} — honest question: have you given up on [the goal they came to us for]? No wrong answer either way — if it''s a no for now, I''ll stop reaching out. If it''s still a yes, I''d love to help you pick it back up.', 130),
  ('invite_discovery_call', 'deal', 'Appointments', 'Invite to Discovery Call', 'Hi {{firstName}}, it''s {{senderFirstName}} — let''s find some time for a discovery call so I can get a clear picture of what you''re working with and where we can actually help. Here''s my calendar: {{discoveryCallLink}}', 140),
  ('invite_walkthrough_call', 'deal', 'Appointments', 'Invite to Walkthrough Call', 'Hi {{firstName}}, it''s {{senderFirstName}} — ready to walk you through exactly how this would work for you, step by step. Grab a time here: {{walkthroughCallLink}}', 150),
  ('post_discovery', 'deal', 'Presentation Follow-Up', 'Send Post Discovery Message', 'Hi {{firstName}}, great talking through where things stand today. Based on what you shared, the real opportunity is [insight about their situation] — and the way we''d approach it is [method, high-level]. Next step on my end is putting together exactly how that looks for you — talk soon.', 160),
  ('post_walkthrough', 'deal', 'Presentation Follow-Up', 'Send Post Walkthrough Message', 'Hi {{firstName}}, thanks for walking through this with me. To recap: [insight] means [method] is the right path, and here''s how we''d put that into action for you: [solution summary]. I''ll follow up on {{nextActionDate}} — in the meantime, here''s everything in one place: {{nextActionLink}}', 170),
  ('post_offer', 'deal', 'Presentation Follow-Up', 'Send Post Offer Message', 'Hi {{firstName}}, here''s a recap of what we discussed: the {{plan}} plan at {{opportunity}}, built around [the specific outcome they want]. Full details here: {{nextActionLink}} — happy to answer anything before you decide.', 180),
  ('reminder_1', 'deal', 'Sales Follow-Up', 'Send Reminder 1', 'Hi {{firstName}}, just a friendly nudge on the proposal I sent over — any questions on my end I can answer? Here it is again for easy reference: {{nextActionLink}}', 190),
  ('reminder_2', 'deal', 'Sales Follow-Up', 'Send Reminder 2', 'Hey {{firstName}} — checking back in. No pressure, just want to make sure this didn''t get buried. Where are you at on this?', 200),
  ('reminder_3', 'deal', 'Sales Follow-Up', 'Send Reminder 3', 'Hi {{firstName}} — last check-in from me on this one for now. If timing''s off, totally understand — just let me know either way so I know where to leave things.', 210),
  ('deposit_link', 'deal', 'Sales Follow-Up', 'Send Deposit Link', 'Hi {{firstName}}, excited to get this moving! Here''s the link to lock in your spot with a deposit: {{nextActionLink}} — aiming to have this wrapped up by {{nextActionDate}}. Let me know once it''s through.', 220),
  ('disruptor_1_deal', 'deal', 'Reactivation', 'Send Disruptor Message 1', 'Hi {{firstName}} — it''s been quiet on this one. Still interested in moving forward, or has priorities shifted? Either way, good to know.', 230),
  ('disruptor_2_deal', 'deal', 'Reactivation', 'Send Disruptor Message 2', 'Hi {{firstName}} — honest question: have you given up on this? No wrong answer — if it''s a no for now, I''ll close this out on my end. If it''s still a yes, let''s pick it back up.', 240)
on conflict (id) do nothing;
