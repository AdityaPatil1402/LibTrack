const { chromium } = require('playwright');
const B = 'http://localhost:5173';
const out = [];
const ok = (n, c) => out.push(`${c ? 'PASS' : 'FAIL'} ${n}`);
async function login(b, u, p) {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } }); const page = await ctx.newPage();
  page.on('pageerror', (e) => out.push('PAGEERROR ' + e.message.slice(0, 150)));
  page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/') && r.status() !== 401) out.push(`HTTP ${r.status()} ${r.url().replace(B, '')}`); });
  await page.goto(B + '/login'); await page.fill('input[name=identifier]', u); await page.fill('input[type=password]', p);
  await page.click('button[type=submit]'); await page.waitForSelector('aside a'); return { ctx, page };
}
const dlg = (page) => page.locator('[role=dialog], .dialog').last();
(async () => {
  const b = await chromium.launch();
  const ts = Date.now().toString(36);
  // ---- Admin: catalogue
  const a = await login(b, 'demo_admin', 'Admin@12345');
  await a.page.goto(B + '/admin/catalogue'); await a.page.getByRole('button', { name: 'New title' }).click();
  await a.page.fill('#f-title', `ZZT UI Title ${ts}`); await a.page.fill('#f-authorName', 'ZZ Test Author'); await a.page.fill('#f-description', 'Created from the browser test.');
  await a.page.getByRole('button', { name: 'Create title' }).click();
  await a.page.waitForSelector('.banner-success'); ok('admin creates title', (await a.page.innerText('.banner-success')).includes('Title created'));
  await a.page.fill('.toolbar-search', `ZZT UI Title ${ts}`); await a.page.waitForSelector(`text=ZZT UI Title ${ts}`);
  await a.page.getByRole('button', { name: 'Archive' }).first().click(); await a.page.fill('#f-reason', 'ui test'); await a.page.getByRole('button', { name: 'Archive' }).last().click();
  await a.page.waitForSelector('.banner-success'); await a.page.waitForSelector('text=Restore'); ok('admin archives title', true);
  await a.page.getByRole('button', { name: 'Restore' }).first().click(); await a.page.fill('#f-reason', 'ui test'); await a.page.getByRole('button', { name: 'Restore' }).last().click();
  await a.page.waitForSelector('text=Archive'); ok('admin restores title', true);
  // ---- Admin: settings change and restore
  await a.page.goto(B + '/admin/settings'); await a.page.waitForSelector('#fine_per_day_inr');
  const orig = await a.page.inputValue('#fine_per_day_inr');
  await a.page.fill('#fine_per_day_inr', '3'); await a.page.fill('#reason', 'ui test'); await a.page.getByRole('button', { name: 'Save changes' }).click();
  await a.page.waitForSelector('.banner-success'); ok('admin saves setting', true);
  await a.page.fill('#fine_per_day_inr', orig); await a.page.fill('#reason', 'ui restore'); await a.page.getByRole('button', { name: 'Save changes' }).click(); await a.page.waitForSelector('.banner-success');
  await a.page.fill('#fine_per_day_inr', '500'); await a.page.fill('#reason', 'x'); await a.page.getByRole('button', { name: 'Save changes' }).click(); await a.page.waitForSelector('.field-msg.error');
  ok('settings out-of-range shows error', true);
  // ---- Librarian: add copy
  const l = await login(b, 'demo_librarian', 'Librarian@12345');
  await l.page.goto(B + `/staff/inventory?q=ZZT UI Title ${ts}`); await l.page.waitForSelector(`text=ZZT UI Title ${ts}`);
  await l.page.getByRole('button', { name: 'Add copy' }).first().click(); await l.page.getByRole('button', { name: 'Add copy' }).last().click();
  await l.page.waitForSelector('.banner-success'); ok('librarian adds copy', /Copy ZZT.*001 added/.test(await l.page.innerText('.banner-success')));
  // ---- Student issues + returns it; librarian inspects
  const s = await login(b, 'demo_student', 'Student@12345');
  const books = await s.page.evaluate(async (t) => (await (await fetch(`/api/catalogue/books?q=${encodeURIComponent(t)}`)).json()), `ZZT UI Title ${ts}`);
  ok('student sees new title in catalogue', books.items?.length === 1);
  const csrf = (await (await s.page.request.get(B + '/api/auth/csrf')).json()).csrfToken;
  const issue = await s.page.request.post(B + '/api/issues', { data: { bookId: books.items[0].id }, headers: { 'x-csrf-token': csrf } });
  ok('student issues it', issue.status() === 201);
  const iid = (await issue.json()).issue.id;
  ok('student returns it', (await s.page.request.post(B + `/api/issues/${iid}/return`, { headers: { 'x-csrf-token': csrf } })).status() === 200);
  await l.page.goto(B + '/staff/inspections'); await l.page.waitForSelector(`text=ZZT UI Title ${ts}`);
  ok('returned copy in inspection queue with member', (await l.page.innerText('main')).includes('Demo Student'));
  await l.page.locator('tr', { hasText: `ZZT UI Title ${ts}` }).getByRole('button', { name: 'Inspect' }).click(); await l.page.fill('#f-reason', 'Checked, fine'); await l.page.getByRole('button', { name: 'Record inspection' }).click();
  await l.page.waitForSelector('.banner-success'); ok('librarian inspects', (await l.page.innerText('.banner-success')).includes('now available'));
  ok('student can borrow again', (await s.page.request.post(B + '/api/issues', { data: { bookId: books.items[0].id }, headers: { 'x-csrf-token': csrf } })).status() === 201);
  await l.page.goto(B + '/staff/circulation'); await l.page.fill('.toolbar-search', 'demo_student'); await l.page.waitForSelector('text=Details');
  await l.page.getByRole('button', { name: 'Details' }).first().click(); await l.page.waitForSelector('text=Loan history'); ok('loan details open', true);
  // ---- Admin users: deactivate/reactivate, role guard
  await a.page.goto(B + '/admin/users'); await a.page.fill('.toolbar-search', 'demo_librarian'); await a.page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
  await a.page.getByRole('button', { name: 'Manage' }).first().click(); await a.page.waitForTimeout(1500); console.log('SHEET BUTTONS', await a.page.locator('.sheet button').allInnerTexts()); await a.page.waitForSelector('text=Revoke librarian access'); ok('admin sees revoke-librarian action', true);
  await a.page.getByRole('button', { name: 'Deactivate account' }).click(); await a.page.fill('#f-reason', 'ui test'); await a.page.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await a.page.waitForSelector('text=Reactivate account');
  await l.page.goto(B + '/staff/inventory'); await l.page.waitForURL('**/login**', { timeout: 8000 }).then(() => ok('deactivated librarian is signed out', true)).catch(() => ok('deactivated librarian is signed out', false));
  await a.page.getByRole('button', { name: 'Reactivate account' }).click(); await a.page.fill('#f-reason', 'ui test'); await a.page.getByRole('button', { name: 'Reactivate', exact: true }).click();
  await a.page.waitForSelector('text=Deactivate account'); ok('admin reactivates', true);
  await a.page.screenshot({ path: '/tmp/shots/flow_users.png' });
  await b.close(); console.log(out.join('\n'));
})().catch((e) => { console.log(out.join('\n')); console.log('SCRIPT ERROR', e.message.slice(0, 400)); process.exit(1); });
