// Set ADMIN_QA_BASE for a running preview. Supply credentials via stdin JSON, never CLI arguments.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { email, password } = JSON.parse(fs.readFileSync(0, 'utf8'));
const base = process.env.ADMIN_QA_BASE || 'http://127.0.0.1:5217';
async function run() {
  const b = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  try {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage(); const errors = []; p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '/admin/login');
    const photo = p.locator('.aa-room img'); await photo.evaluate(img => img.decode());
    await p.locator('#jyz-transition').waitFor({ state: 'hidden' });
    for (const width of [1440, 375]) {
      await p.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.ADMIN_QA_ARTIFACTS) await p.screenshot({ path: path.join(process.env.ADMIN_QA_ARTIFACTS, `login-${width}.png`) });
    }
    await p.getByRole('button', { name: '忘记密码？' }).click(); await p.getByRole('dialog').waitFor(); await p.keyboard.press('Escape');
    await p.getByRole('button', { name: '显示密码' }).click(); assert.equal(await p.locator('#aa-password').getAttribute('type'), 'text'); await p.getByRole('button', { name: '隐藏密码' }).click();
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.getByLabel('管理员邮箱').fill(email); await p.locator('#aa-password').fill(password);
    const endpoint = '**/api/v1/auth/admin/login';
    await p.route(endpoint, async r => { await new Promise(done => setTimeout(done, 300)); await r.fulfill({ status: 401, json: { message: '登录失败（验收模拟）' } }); });
    await p.getByRole('button', { name: '进入控制台' }).click(); assert(await p.getByRole('button', { name: '正在验证…' }).isDisabled());
    await p.getByRole('alert').waitFor(); await p.unroute(endpoint);
    await p.getByRole('checkbox').check(); await p.getByRole('button', { name: '进入控制台' }).click();
    await p.locator('.admin-dashboard-metrics[aria-busy=false]').waitFor();
    const color = page => page.locator('.admin-dashboard-page').evaluate(el => getComputedStyle(el).backgroundColor);
    const first = await color(p); assert.equal(first, 'rgb(245, 247, 251)'); await p.reload(); assert.equal(await color(p), first);
    const cookie = (await ctx.cookies()).find(c => c.name === 'jyz_device'); assert(cookie?.httpOnly && cookie.sameSite === 'Strict');
    const fresh = await ctx.newPage(); await fresh.goto(base + '/admin/accounts'); await fresh.locator('.admin-user-operations-content').waitFor(); await fresh.waitForURL('**/admin/accounts');
    await fresh.locator('.admin-user-trigger').click(); await fresh.getByRole('menuitem', { name: '退出登录' }).click(); await fresh.getByLabel('管理员邮箱').waitFor();
    const out = await ctx.newPage(); await out.goto(base + '/admin'); await out.getByLabel('管理员邮箱').waitFor();
    assert.deepEqual(errors, []); console.log('PASS desktop/mobile, recovery dialog, password visibility, loading/error, admin sign-in, light dashboard before/after reload, remembered deep link, sign-out.');
  } finally { await b.close(); }
}
run().catch(e => { console.error(e.message); process.exitCode = 1; });
