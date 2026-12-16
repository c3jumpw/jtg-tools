/* The assistants' files (lib/agent-files.js): listing, the two-step upload
 * straight to Storage, and opening a version. Fake database and Storage; all
 * data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
const { listAgentFiles, startUpload, finishUpload, openVersion, clientSlug, safeBase, objectPath, MAX_BYTES } = await import('../lib/agent-files.js');

const A = { id: 'a0000000-0000-4000-8000-000000000001', code: 'helper', name: 'Juno', title: 'Assistant', status: 'active', client: null };
const OLD = { id: 'a0000000-0000-4000-8000-000000000002', code: 'old', name: 'Gone', title: '', status: 'retired', client: null };
const F = { id: 'f0000000-0000-4000-8000-000000000001', agent_id: A.id, client: 'Sample Co', title: 'Flyer', kind: 'deliverable', current_version: 1, updated_at: '2026-12-01T00:00:00Z' };

const manager = { email: 'm@mkc.test', personId: 'p0000000-0000-4000-8000-000000000001', role: 'manager', fullName: 'Morgan Lee' };
const am = { ...manager, role: 'account_manager' };

function fakes({ versions = [], stored = null } = {}) {
  const calls = [];
  const db = {
    async select(schema, table, query) {
      calls.push(['select', table, query]);
      if (table === 'agents') {
        const code = (query.match(/code=eq\.([a-z0-9_]+)/) || [])[1];
        return [A, OLD].filter((a) => (code ? a.code === code : a.status !== 'retired'));
      }
      if (table === 'agent_files') return [F];
      if (table === 'agent_file_versions') {
        const id = (query.match(/(?:^|&)id=eq\.(\d+)/) || [])[1];
        const path = (query.match(/storage_path=eq\.([^&]+)/) || [])[1];
        if (id) return versions.filter((v) => String(v.id) === id);
        if (path) return versions.filter((v) => v.storage_path === decodeURIComponent(path));
        return versions;
      }
      return [];
    },
    async insert(schema, table, rows) { calls.push(['insert', table, rows]); return rows; },
    async rpc(schema, fn, args) { calls.push(['rpc', fn, args]); return [{ file_id: F.id, version: 2 }]; }
  };
  const storage = async (path, init) => {
    calls.push(['storage', path, init.method, init.body ? JSON.parse(init.body) : null]);
    const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
    if (path.startsWith('/object/upload/sign/')) return ok({ url: `${path}?token=up-token` });
    if (path.startsWith('/object/list/')) return ok(stored ? [stored] : []);
    if (path.startsWith('/object/sign/')) return ok({ signedURL: `${path}?token=read-token` });
    if (init.method === 'DELETE') return ok([]);
    return new Response('{}', { status: 404 });
  };
  return { db, storage, calls };
}

test('names: client slugs, safe file names and the storage path', () => {
  assert.equal(clientSlug('AmChar GA'), 'amchar-ga');
  assert.equal(clientSlug(''), 'mkc');
  assert.equal(clientSlug('  Café & Co.  '), 'cafe-co');
  assert.equal(safeBase('Q1 Flyer (final).PNG'), 'q1-flyer-final');
  assert.equal(safeBase('../../etc/passwd'), 'etc-passwd');
  assert.equal(safeBase('.pdf'), 'file');
  assert.equal(objectPath('helper', 'Sample Co', 'Spring Flyer.png', 'image/png', '00000000-0000-4000-8000-000000000009'),
    'agents/helper/sample-co/00000000-0000-4000-8000-000000000009-spring-flyer.png');
});

test('only managers and super admins see the assistants’ files', async () => {
  const f = fakes();
  await assert.rejects(listAgentFiles(am, f), (e) => e instanceof Response && e.status === 403);
  await assert.rejects(startUpload(am, {}, f), (e) => e instanceof Response && e.status === 403);
  await assert.rejects(openVersion(am, '1', f), (e) => e instanceof Response && e.status === 403);
});

test('the list: active assistants with their files and versions, newest first', async () => {
  const f = fakes({ versions: [
    { id: 7, file_id: F.id, version: 2, storage_path: 'agents/helper/sample-co/x-flyer.pdf', link: null, note: 'print', created_at: '2026-12-02T00:00:00Z' },
    { id: 6, file_id: F.id, version: 1, storage_path: null, link: 'https://example.com/a', note: '', created_at: '2026-12-01T00:00:00Z' }
  ] });
  const out = await listAgentFiles(manager, f);
  assert.deepEqual(out.agents.map((a) => a.code), ['helper']);
  const file = out.agents[0].files[0];
  assert.equal(file.title, 'Flyer');
  assert.deepEqual(file.versions.map((v) => [v.version, v.source, v.type]), [[2, 'stored', 'pdf'], [1, 'link', null]]);
  assert.ok(!JSON.stringify(out).includes('agents/helper'), 'storage paths stay on the server');
  assert.equal(out.maxBytes, MAX_BYTES);
});

test('start: checks type and size, then hands out a one-time upload address under the assistant', async () => {
  const f = fakes();
  const base = { code: 'helper', title: 'Spring flyer', kind: 'deliverable', client: 'Sample Co', name: 'Spring Flyer.png', type: 'image/png', size: 2048 };
  await assert.rejects(startUpload(manager, { ...base, type: 'text/html' }, f), (e) => e.status === 400);
  await assert.rejects(startUpload(manager, { ...base, size: MAX_BYTES + 1 }, f), (e) => e.status === 400);
  await assert.rejects(startUpload(manager, { ...base, size: 0 }, f), (e) => e.status === 400);
  await assert.rejects(startUpload(manager, { ...base, kind: 'secret' }, f), (e) => e.status === 400);
  await assert.rejects(startUpload(manager, { ...base, title: '' }, f), (e) => e.status === 400);
  await assert.rejects(startUpload(manager, { ...base, code: 'old' }, f), (e) => e.status === 400);
  await assert.rejects(startUpload(manager, { ...base, code: 'nobody' }, f), (e) => e.status === 400);
  const out = await startUpload(manager, base, f);
  assert.match(out.path, /^agents\/helper\/sample-co\/[0-9a-f-]{36}-spring-flyer\.png$/);
  assert.equal(out.contentType, 'image/png');
  assert.equal(out.uploadUrl, `https://fake.supabase.test/storage/v1/object/upload/sign/agent-files/${out.path}?token=up-token`);
  assert.equal(f.calls.filter((c) => c[0] === 'rpc').length, 0, 'nothing is recorded before the file is stored');
});

test('finish: records a stored file as the next version, with who uploaded it', async () => {
  const path = 'agents/helper/sample-co/00000000-0000-4000-8000-000000000009-spring-flyer.png';
  const f = fakes({ stored: { name: '00000000-0000-4000-8000-000000000009-spring-flyer.png', metadata: { size: 2048, mimetype: 'image/png' } } });
  const out = await finishUpload(manager, { code: 'helper', title: 'Spring flyer', kind: 'deliverable', client: 'Sample Co', note: 'for print', path }, f);
  assert.deepEqual(out, { file_id: F.id, version: 2 });
  const list = f.calls.find((c) => c[0] === 'storage' && c[1] === '/object/list/agent-files');
  assert.deepEqual(list[3], { prefix: 'agents/helper/sample-co', search: '00000000-0000-4000-8000-000000000009-spring-flyer.png', limit: 5, offset: 0 });
  const [, fn, args] = f.calls.find((c) => c[0] === 'rpc');
  assert.equal(fn, 'agent_save_file');
  assert.deepEqual(args, { p_code: 'helper', p_title: 'Spring flyer', p_kind: 'deliverable', p_body: null, p_client: 'Sample Co', p_link: null, p_note: 'Uploaded by Morgan Lee: for print', p_chat_url: null, p_storage_path: path });
  const audit = f.calls.find((c) => c[0] === 'insert' && c[1] === 'audit_log');
  assert.equal(audit[2][0].action, 'agent_file.upload');
  assert.equal(audit[2][0].actor_person_id, manager.personId);
});

test('finish: refuses a path for another assistant or client, a missing file, and a wrong type', async () => {
  const path = 'agents/helper/sample-co/00000000-0000-4000-8000-000000000009-spring-flyer.png';
  const meta = { code: 'helper', title: 'Spring flyer', kind: 'deliverable', client: 'Sample Co' };
  const f1 = fakes();
  await assert.rejects(finishUpload(manager, { ...meta, client: 'Other Co', path }, f1), (e) => e.status === 400);
  await assert.rejects(finishUpload(manager, { ...meta, path: 'agents/helper/sample-co/../../x.png' }, f1), (e) => e.status === 400);
  await assert.rejects(finishUpload(manager, { ...meta, path }, f1), (e) => e.status === 400, 'not in storage');
  const f2 = fakes({ stored: { name: path.split('/').pop(), metadata: { size: 100, mimetype: 'text/html' } } });
  await assert.rejects(finishUpload(manager, { ...meta, path }, f2), (e) => e.status === 400);
  assert.ok(f2.calls.some((c) => c[0] === 'storage' && c[2] === 'DELETE' && c[3].prefixes[0] === path), 'a wrong file is removed');
  assert.equal(f2.calls.filter((c) => c[0] === 'rpc').length, 0);
});

test('finish twice: the second answers what was saved and records nothing new', async () => {
  const path = 'agents/helper/sample-co/00000000-0000-4000-8000-000000000009-spring-flyer.png';
  const f = fakes({ versions: [{ id: 9, file_id: F.id, version: 2, storage_path: path }] });
  const out = await finishUpload(manager, { code: 'helper', title: 'Spring flyer', kind: 'deliverable', client: 'Sample Co', path }, f);
  assert.deepEqual(out, { file_id: F.id, version: 2, already: true });
  assert.equal(f.calls.filter((c) => c[0] === 'rpc').length, 0);
});

test('open: a short signed link for a stored file, the saved link, or the text', async () => {
  const f = fakes({ versions: [
    { id: 1, file_id: F.id, version: 1, body: null, storage_path: 'agents/helper/mkc/x-a.pdf', link: null },
    { id: 2, file_id: F.id, version: 2, body: null, storage_path: null, link: 'https://example.com/b' },
    { id: 3, file_id: F.id, version: 3, body: 'Plan text', storage_path: null, link: null }
  ] });
  assert.deepEqual(await openVersion(manager, '1', f), { url: 'https://fake.supabase.test/storage/v1/object/sign/agent-files/agents/helper/mkc/x-a.pdf?token=read-token' });
  assert.equal(f.calls.find((c) => c[1].startsWith('/object/sign/'))[3].expiresIn, 300);
  assert.deepEqual(await openVersion(manager, '2', f), { url: 'https://example.com/b' });
  assert.deepEqual(await openVersion(manager, '3', f), { body: 'Plan text' });
  await assert.rejects(openVersion(manager, '99', f), (e) => e.status === 404);
  await assert.rejects(openVersion(manager, 'x;drop', f), (e) => e.status === 404);
});
