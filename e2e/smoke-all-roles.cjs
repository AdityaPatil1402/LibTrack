const { chromium } = require('playwright');
const B = 'http://localhost:5173';
const accounts = [['demo_student', 'Student@12345', 'STUDENT'], ['demo_librarian', 'Librarian@12345', 'LIBRARIAN'], ['demo_admin', 'Admin@12345', 'ADMIN']];
const problems = [];
(async () => {
  const browser = await chromium.launch();
  for (const [user, pw, role] of accounts) {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
    const page = await ctx.newPage();
    const tag = (m) => problems.push(`[${role}] ${m}`);
    page.on('console', (m) => m.type() === 'error' && !/401/.test(m.text()) && tag('console: ' + m.text().slice(0, 160)));
    page.on('pageerror', (e) => tag('pageerror: ' + e.message.slice(0, 160)));
    page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/') && !(r.status() === 401 && r.url().includes('/auth/me'))) tag(`HTTP ${r.status()} ${r.url().replace(B, '')}`); });
    await page.goto(B + '/login');
    await page.fill('input[name=identifier], #identifier', user);
    await page.fill('input[type=password]', pw);
    await page.click('button[type=submit]');
    await page.waitForURL('**/dashboard'); await page.waitForSelector('aside a');
    const links = await page.$$eval('aside a, nav a', (as) => [...new Set(as.map((a) => a.getAttribute('href')).filter((h) => h && h.startsWith('/')))]);
    console.log(role, 'nav:', links.join(' '));
    for (const href of links) {
      await page.goto(B + href); await page.waitForTimeout(700);
      const text = await page.innerText('main').catch(() => '');
      if (/something went wrong|cannot read|undefined/i.test(text)) tag(`page ${href} shows error text`);
      await page.screenshot({ path: `/tmp/shots/${role}${href.replace(/\//g, '_')}.png` });
    }
    // wrong-role route redirects to dashboard
    await page.goto(B + (role === 'STUDENT' ? '/admin/users' : '/my-books')); await page.waitForTimeout(500);
    if (!page.url().endsWith('/dashboard')) tag('role guard did not redirect: ' + page.url());
    await ctx.close();
  }
  await browser.close();
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'NO PROBLEMS');
})();
