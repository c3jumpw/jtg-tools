-- Made-up people and assistants for sql/058's checks. Never the live project.
insert into core.people (id, email, full_name) values
  ('00000000-0000-4000-8000-000000000002', 'dana@example.com', 'Dana Ortiz'),
  ('00000000-0000-4000-8000-000000000003', 'lee@example.com', 'Lee Park') on conflict do nothing;
insert into core.tool_access (person_id, tool, role) values
  ('00000000-0000-4000-8000-000000000001', 'frontrow', 'super_admin'), ('00000000-0000-4000-8000-000000000002', 'frontrow', 'manager') on conflict do nothing;
select core.agent_register('ea', 'Sloane', 'Operations', 'mk', 'active') is not null as made;
select core.agent_register('tech', 'Theo', 'Tech', 'ea', 'active') is not null as made;
select core.agent_register('relay', 'Pam', 'Relay', 'mk', 'active', 'grok') is not null as made;
insert into frontrow.organizations (slug, name) values ('demo', 'Demo Org') on conflict do nothing;
insert into frontrow.companies (name, organization_id) select 'Small Oaks Cafe', id from frontrow.organizations where slug = 'demo';
