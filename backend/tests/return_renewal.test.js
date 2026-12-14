// Phase 5: returns, renewals and fines. Runs the real app against the real database, the way a browser
// would (cookie jar + CSRF header). Loans are set up straight in SQL where a past due date is needed.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Client, cleanupTestUsers, createTestBook, giveIssue, pool, query, signedInClient, startServer } from './helpers.js';
import { markIssueLost } from '../src/services/returnRenewalService.js';

let srv;

before(async () => {
  await cleanupTestUsers();
  srv = await startServer({
    rateLimits: { loginPerAccountLimit: 1000, loginPerIpLimit: 1000, signupLimit: 1000, passwordChangeLimit: 1000 },
  });
});

after(async () => {
  await srv.close();
  await cleanupTestUsers();
  await pool.end();
});

// ---- helpers --------------------------------------------------------------------------------------
const ret = (member, issueId) => member.client.post(`/api/issues/${issueId}/return`);
const renew = (member, issueId) => member.client.post(`/api/issues/${issueId}/renew`);

/** A member's loan on a fresh throw-away title: { issueId, book, copy }. */
async function loan(member, { dueInDays = 10, copies = 'AA' } = {}) {
  const book = await createTestBook({ copies });
  const copy = book.copies[0];
  const issueId = await giveIssue(member.user.id, book, copy, { dueInDays });
  return { issueId, book, copy };
}

const issueRow = async (id) => (await query('SELECT * FROM issues WHERE id = $1', [id])).rows[0];
const copyStatus = async (id) => (await query('SELECT status FROM book_copies WHERE id = $1', [id])).rows[0].status;
const fineRows = async (issueId) => (await query('SELECT * FROM fines WHERE issue_id = $1', [issueId])).rows;
const events = async (issueId) =>
  (await query('SELECT event_type, previous_state, new_state, reason, user_id, actor_user_id, copy_id FROM transaction_events WHERE issue_id = $1 ORDER BY id', [issueId])).rows;
const eventTypes = async (issueId) => (await events(issueId)).map((e) => e.event_type);
const notes = async (issueId) => (await query('SELECT type, message, dedupe_key FROM notifications WHERE issue_id = $1 ORDER BY id', [issueId])).rows;
const dueDelta = async (issueId) =>
  (await query(`SELECT (due_date - (now() AT TIME ZONE 'Asia/Kolkata')::date) AS d FROM issues WHERE id = $1`, [issueId])).rows[0].d;
const today = async () => (await query(`SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d`)).rows[0].d;
const summary = async (member) => (await member.client.get('/api/dashboard/summary')).json;

// ---- returns --------------------------------------------------------------------------------------
describe('returning a book', () => {
  test('1. an on-time return closes the loan, sends the copy to inspection, and costs nothing', async () => {
    const m = await signedInClient(srv.base);
    const { issueId, book, copy } = await loan(m, { dueInDays: 5 });

    const res = await ret(m, issueId);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.issue.status, 'RETURNED');
    assert.equal(res.json.copyStatus, 'UNDER_INSPECTION');
    assert.deepEqual(res.json.fine, { overdueDays: 0, amount: 0, finePerDay: 2 });
    assert.equal(res.json.issue.title, book.title);
    assert.equal(res.json.issue.copyCode, copy.copy_code);

    const row = await issueRow(issueId);
    assert.equal(row.status, 'RETURNED');
    assert.ok(row.returned_at, 'returned_at is set');
    assert.equal(await copyStatus(copy.id), 'UNDER_INSPECTION', 'the copy waits for an administrator');
    assert.deepEqual(await fineRows(issueId), [], 'no fine row for an on-time return');

    const ev = await events(issueId);
    assert.deepEqual(ev.map((e) => e.event_type), ['BOOK_RETURNED']);
    assert.equal(ev[0].user_id, m.user.id);
    assert.equal(ev[0].actor_user_id, m.user.id);
    assert.equal(ev[0].copy_id, copy.id);
    assert.deepEqual(ev[0].previous_state.copyStatus, 'ISSUED');
    assert.equal(ev[0].new_state.copyStatus, 'UNDER_INSPECTION');
    assert.equal(ev[0].new_state.overdueDays, 0);
    assert.equal(ev[0].new_state.fineInr, 0);

    const n = await notes(issueId);
    assert.deepEqual(n.map((x) => x.type), ['RETURN_SUCCESS']);
    assert.ok(n[0].message.includes(book.title) && n[0].message.includes(copy.copy_code));
    assert.ok(/awaiting inspection/i.test(n[0].message));
  });

  test('2. a return ON the due date is not overdue', async () => {
    const m = await signedInClient(srv.base);
    const { issueId } = await loan(m, { dueInDays: 0 });
    const res = await ret(m, issueId);
    assert.equal(res.status, 200);
    assert.equal(res.json.fine.amount, 0);
    assert.deepEqual(await fineRows(issueId), []);
  });

  test('3. an overdue return finalises ₹2 per overdue day through the return date', async () => {
    const m = await signedInClient(srv.base);
    const { issueId, book } = await loan(m, { dueInDays: -3 }); // the spec example: due 10th, returned 13th
    const res = await ret(m, issueId);
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.fine, { overdueDays: 3, amount: 6, finePerDay: 2 });
    assert.ok(res.json.message.includes('₹6'));

    const fines = await fineRows(issueId);
    assert.equal(fines.length, 1);
    assert.equal(fines[0].status, 'FINALIZED');
    assert.equal(fines[0].overdue_days, 3);
    assert.equal(Number(fines[0].amount_inr), 6);
    assert.equal(Number(fines[0].rate_per_day_inr), 2);
    assert.equal(fines[0].calculated_through, await today(), 'counted through the return date');
    assert.ok(fines[0].finalized_at);
    assert.equal(fines[0].user_id, m.user.id);

    const ev = await events(issueId);
    assert.deepEqual(ev.map((e) => e.event_type), ['BOOK_RETURNED', 'FINE_ASSESSED']);
    assert.equal(ev[0].new_state.fineInr, 6);
    assert.equal(ev[0].new_state.overdueDays, 3);
    assert.equal(ev[1].new_state.amountInr, 6);
    assert.equal(ev[1].new_state.status, 'FINALIZED');

    const n = await notes(issueId);
    assert.ok(n[0].message.includes(book.title) && n[0].message.includes('₹6') && n[0].message.includes('3 days'));
  });

  test('4. the fine is ₹2 per day with no cap', async () => {
    for (const [late, expected] of [[1, 2], [2, 4], [7, 14], [30, 60], [400, 800]]) {
      const m = await signedInClient(srv.base);
      const { issueId } = await loan(m, { dueInDays: -late });
      const res = await ret(m, issueId);
      assert.equal(res.json.fine.amount, expected, `${late} days late`);
      assert.equal(Number((await fineRows(issueId))[0].amount_inr), expected);
    }
  });

  test('5. a returned copy can never be issued again (it is not AVAILABLE)', async () => {
    const a = await signedInClient(srv.base);
    const b = await signedInClient(srv.base);
    const { issueId, book, copy } = await loan(a, { dueInDays: 5, copies: 'A' }); // the title's only copy

    assert.equal((await ret(a, issueId)).status, 200);
    assert.equal(await copyStatus(copy.id), 'UNDER_INSPECTION');

    const tryIssue = await b.client.post('/api/issues', { bookId: book.id });
    assert.equal(tryIssue.status, 409);
    assert.equal(tryIssue.json.code, 'NO_COPY_AVAILABLE');
    assert.equal(await copyStatus(copy.id), 'UNDER_INSPECTION', 'still waiting for inspection');
    assert.equal((await query('SELECT count(*)::int AS n FROM issues WHERE copy_id = $1', [copy.id])).rows[0].n, 1);

    const elig = await b.client.get(`/api/issues/eligibility?bookId=${book.id}`);
    assert.equal(elig.json.canIssue, false);
    const details = await b.client.get(`/api/catalogue/books/${book.id}`);
    assert.equal(details.json.book.availability.availableCopies, 0);
    assert.equal(details.json.book.availability.byStatus.UNDER_INSPECTION, 1);
    assert.equal((await b.client.get(`/api/catalogue/books?q=${encodeURIComponent(book.title)}`)).json.total, 0);

    // The original member cannot take it back either.
    assert.equal((await a.client.post('/api/issues', { bookId: book.id })).status, 409);
  });

  test('6. returning the same loan twice is rejected and changes nothing', async () => {
    const m = await signedInClient(srv.base);
    const { issueId, copy } = await loan(m, { dueInDays: -2 });
    assert.equal((await ret(m, issueId)).status, 200);

    const again = await ret(m, issueId);
    assert.equal(again.status, 409);
    assert.equal(again.json.code, 'ISSUE_NOT_ACTIVE');
    assert.equal(await copyStatus(copy.id), 'UNDER_INSPECTION');
    assert.equal((await fineRows(issueId)).length, 1, 'the fine is finalised once');
    assert.deepEqual(await eventTypes(issueId), ['BOOK_RETURNED', 'FINE_ASSESSED'], 'no duplicate events');
    assert.equal((await notes(issueId)).length, 1, 'no duplicate notification');
  });

  test('7. one member cannot return another member’s book; anonymous and malformed requests are refused', async () => {
    const owner = await signedInClient(srv.base);
    const other = await signedInClient(srv.base);
    const { issueId, copy } = await loan(owner, { dueInDays: -2 });

    const res = await ret(other, issueId);
    assert.equal(res.status, 404, 'the same answer as for a loan that does not exist');
    assert.equal(res.json.code, 'ISSUE_NOT_FOUND');
    assert.equal((await issueRow(issueId)).status, 'ACTIVE');
    assert.equal(await copyStatus(copy.id), 'ISSUED');
    assert.deepEqual(await eventTypes(issueId), []);
    assert.deepEqual(await fineRows(issueId), []);

    assert.equal((await new Client(srv.base).post(`/api/issues/${issueId}/return`)).status, 401);
    const noCsrf = await owner.client.raw('POST', `/api/issues/${issueId}/return`, { csrf: false });
    assert.equal(noCsrf.status, 403);
    assert.equal((await issueRow(issueId)).status, 'ACTIVE');

    for (const bad of ['abc', '0', '-4', '1.5']) {
      assert.equal((await owner.client.post(`/api/issues/${bad}/return`)).status, 400, bad);
    }
    assert.equal((await owner.client.post('/api/issues/999999999/return')).status, 404);
  });

  test('8. a request body cannot change the member or the fine', async () => {
    const owner = await signedInClient(srv.base);
    const other = await signedInClient(srv.base);
    const { issueId } = await loan(owner, { dueInDays: -2 });
    const res = await other.client.post(`/api/issues/${issueId}/return`, { userId: owner.user.id, fine: 0 });
    assert.equal(res.status, 404);
    const mine = await owner.client.post(`/api/issues/${issueId}/return`, { fine: 0, amount: 0, overdueDays: 0 });
    assert.equal(mine.json.fine.amount, 4, 'the fine is always calculated by the backend');
  });

  test('9. racing return requests: exactly one wins, with one event, one fine and one notification', async () => {
    const m = await signedInClient(srv.base);
    const { issueId, copy } = await loan(m, { dueInDays: -4 });
    const results = await Promise.all(Array.from({ length: 8 }, () => ret(m, issueId)));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.ok(results.filter((r) => r.status !== 200).every((r) => r.status === 409 && r.json.code === 'ISSUE_NOT_ACTIVE'));
    assert.deepEqual(await eventTypes(issueId), ['BOOK_RETURNED', 'FINE_ASSESSED']);
    assert.equal((await fineRows(issueId)).length, 1);
    assert.equal(Number((await fineRows(issueId))[0].amount_inr), 8);
    assert.equal((await notes(issueId)).length, 1);
    assert.equal(await copyStatus(copy.id), 'UNDER_INSPECTION');
  });

  test('10. returning frees a slot: a member at the limit can issue again; returning an overdue book lifts the overdue block', async () => {
    const m = await signedInClient(srv.base);
    const loans = [];
    for (let i = 0; i < 5; i += 1) loans.push(await loan(m, { dueInDays: i === 0 ? -1 : 10 }));
    const extra = await createTestBook({ copies: 'AA' });
    const blocked = await m.client.post('/api/issues', { bookId: extra.id });
    assert.equal(blocked.json.code, 'OVERDUE_BLOCKED');

    assert.equal((await ret(m, loans[0].issueId)).status, 200);
    const nowOk = await m.client.post('/api/issues', { bookId: extra.id });
    assert.equal(nowOk.status, 201, nowOk.text);
  });
});

// ---- renewals -------------------------------------------------------------------------------------
describe('renewing a loan', () => {
  test('1. a renewal moves the existing due date forward 14 days and uses up the renewal', async () => {
    const m = await signedInClient(srv.base);
    const { issueId, copy } = await loan(m, { dueInDays: 5 });
    const before = await issueRow(issueId);

    const res = await renew(m, issueId);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.extendedByDays, 14);
    assert.equal(res.json.issue.previousDueDate, before.due_date);

    const after = await issueRow(issueId);
    assert.equal(after.id, before.id, 'the same issue continues');
    assert.equal(after.copy_id, copy.id, 'the same physical copy');
    assert.equal(after.status, 'ACTIVE');
    assert.equal(after.renewal_count, 1);
    assert.ok(after.renewed_at);
    assert.equal(await dueDelta(issueId), 5 + 14, 'counted from the old due date (5 days away), not from today');
    assert.equal(res.json.issue.dueDate, after.due_date);
    assert.equal(await copyStatus(copy.id), 'ISSUED', 'the copy is untouched');
    assert.equal((await query('SELECT count(*)::int AS n FROM issues WHERE user_id = $1', [m.user.id])).rows[0].n, 1, 'no second issue');

    const ev = await events(issueId);
    assert.deepEqual(ev.map((e) => e.event_type), ['BOOK_RENEWED']);
    assert.equal(ev[0].previous_state.dueDate, before.due_date);
    assert.equal(ev[0].new_state.dueDate, after.due_date);
    assert.equal(ev[0].new_state.renewalCount, 1);
    assert.equal(ev[0].actor_user_id, m.user.id);

    const n = await notes(issueId);
    assert.deepEqual(n.map((x) => x.type), ['RENEWAL_SUCCESS']);
    assert.ok(n[0].message.includes(after.due_date));
  });

  test('2. exactly 14 calendar days are added, whatever the starting point (including renewing on the due date)', async () => {
    for (const start of [0, 1, 3, 13, 14, 30]) {
      const m = await signedInClient(srv.base);
      const { issueId } = await loan(m, { dueInDays: start });
      const before = (await issueRow(issueId)).due_date;
      assert.equal((await renew(m, issueId)).status, 200, `starting ${start} days away`);
      const { rows } = await query(`SELECT (due_date - $2::date) AS added FROM issues WHERE id = $1`, [issueId, before]);
      assert.equal(rows[0].added, 14, `starting ${start} days away`);
    }
  });

  test('3. an overdue loan cannot be renewed', async () => {
    const m = await signedInClient(srv.base);
    const { issueId } = await loan(m, { dueInDays: -1 });
    const before = await issueRow(issueId);
    const res = await renew(m, issueId);
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'RENEWAL_OVERDUE');
    const after = await issueRow(issueId);
    assert.equal(after.due_date, before.due_date);
    assert.equal(after.renewal_count, 0);
    assert.deepEqual(await eventTypes(issueId), []);
    assert.deepEqual(await notes(issueId), []);
  });

  test('4. a second renewal is rejected and the due date stays where the first put it', async () => {
    const m = await signedInClient(srv.base);
    const { issueId } = await loan(m, { dueInDays: 4 });
    assert.equal((await renew(m, issueId)).status, 200);
    const afterFirst = await issueRow(issueId);

    const second = await renew(m, issueId);
    assert.equal(second.status, 409);
    assert.equal(second.json.code, 'RENEWAL_USED');
    const afterSecond = await issueRow(issueId);
    assert.equal(afterSecond.due_date, afterFirst.due_date);
    assert.equal(afterSecond.renewal_count, 1);
    assert.deepEqual(await eventTypes(issueId), ['BOOK_RENEWED'], 'one event only');
    assert.equal((await notes(issueId)).length, 1);
  });

  test('5. one member cannot renew another member’s loan; anonymous and malformed requests are refused', async () => {
    const owner = await signedInClient(srv.base);
    const other = await signedInClient(srv.base);
    const { issueId } = await loan(owner, { dueInDays: 5 });
    const before = await issueRow(issueId);

    const res = await renew(other, issueId);
    assert.equal(res.status, 404);
    assert.equal(res.json.code, 'ISSUE_NOT_FOUND');
    const after = await issueRow(issueId);
    assert.equal(after.due_date, before.due_date);
    assert.equal(after.renewal_count, 0);
    assert.deepEqual(await eventTypes(issueId), []);

    assert.equal((await new Client(srv.base).post(`/api/issues/${issueId}/renew`)).status, 401);
    assert.equal((await owner.client.raw('POST', `/api/issues/${issueId}/renew`, { csrf: false })).status, 403);
    assert.equal((await owner.client.post('/api/issues/abc/renew')).status, 400);
    assert.equal((await owner.client.post('/api/issues/999999999/renew')).status, 404);
  });

  test('6. a closed loan cannot be renewed', async () => {
    const m = await signedInClient(srv.base);
    const { issueId } = await loan(m, { dueInDays: 5 });
    assert.equal((await ret(m, issueId)).status, 200);
    const res = await renew(m, issueId);
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'ISSUE_NOT_ACTIVE');
    assert.deepEqual(await eventTypes(issueId), ['BOOK_RETURNED']);
  });

  test('7. racing renewals: exactly one succeeds and the due date moves exactly once', async () => {
    const m = await signedInClient(srv.base);
    const { issueId } = await loan(m, { dueInDays: 6 });
    const results = await Promise.all(Array.from({ length: 10 }, () => renew(m, issueId)));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.ok(results.filter((r) => r.status !== 200).every((r) => r.status === 409 && r.json.code === 'RENEWAL_USED'));
    assert.equal(await dueDelta(issueId), 6 + 14, 'moved exactly once');
    assert.equal((await issueRow(issueId)).renewal_count, 1);
    assert.deepEqual(await eventTypes(issueId), ['BOOK_RENEWED']);
    assert.equal((await notes(issueId)).length, 1);
  });

  test('8. a return and a renewal racing each other leave a consistent loan', async () => {
    for (let round = 0; round < 6; round += 1) {
      const m = await signedInClient(srv.base);
      const { issueId, copy } = await loan(m, { dueInDays: 6 });
      const [r1, r2] = await Promise.all([ret(m, issueId), renew(m, issueId)]);
      assert.equal(r1.status, 200, 'the return always succeeds');
      assert.ok([200, 409].includes(r2.status));
      const row = await issueRow(issueId);
      assert.equal(row.status, 'RETURNED');
      assert.equal(await copyStatus(copy.id), 'UNDER_INSPECTION');
      const types = await eventTypes(issueId);
      assert.equal(types.filter((t) => t === 'BOOK_RETURNED').length, 1);
      assert.deepEqual(types, r2.status === 200 ? ['BOOK_RENEWED', 'BOOK_RETURNED'] : ['BOOK_RETURNED']);
    }
  });
});

// ---- fines ----------------------------------------------------------------------------------------
describe('fine calculation', () => {
  test('1. no fine before or on the due date, on My Books or the dashboard', async () => {
    const m = await signedInClient(srv.base);
    await loan(m, { dueInDays: 3 });
    await loan(m, { dueInDays: 1 });
    await loan(m, { dueInDays: 0 });
    const mine = (await m.client.get('/api/issues/mine')).json;
    assert.deepEqual(mine.active.map((a) => a.accruedFine), [0, 0, 0]);
    assert.deepEqual(mine.active.map((a) => a.overdueDays), [0, 0, 0]);
    assert.equal((await summary(m)).fines.outstanding, 0);
  });

  test('2. an active overdue loan accrues ₹2 per overdue day, identically on My Books and the dashboard', async () => {
    const m = await signedInClient(srv.base);
    await loan(m, { dueInDays: -1 });
    await loan(m, { dueInDays: -2 });
    await loan(m, { dueInDays: -7 });
    const mine = (await m.client.get('/api/issues/mine')).json;
    const byDays = Object.fromEntries(mine.active.map((a) => [a.overdueDays, a.accruedFine]));
    assert.deepEqual(byDays, { 1: 2, 2: 4, 7: 14 });
    const dash = await summary(m);
    assert.equal(dash.fines.outstanding, 20);
    assert.equal(mine.active.reduce((s, a) => s + a.accruedFine, 0), dash.fines.outstanding, 'the two agree');
  });

  test('3. what the return confirmation shows is what the return then charges', async () => {
    const m = await signedInClient(srv.base);
    const { issueId } = await loan(m, { dueInDays: -5 });
    const shown = (await m.client.get('/api/issues/mine')).json.active.find((a) => a.issueId === issueId).accruedFine;
    const charged = (await ret(m, issueId)).json.fine.amount;
    assert.equal(shown, 10);
    assert.equal(charged, shown);
  });

  test('4. a finalised fine is counted once (no double counting) and stops growing', async () => {
    const m = await signedInClient(srv.base);
    const returned = await loan(m, { dueInDays: -3 });
    assert.equal((await ret(m, returned.issueId)).json.fine.amount, 6);
    const stillActive = await loan(m, { dueInDays: -2 }); // accrues 4 live

    assert.equal((await summary(m)).fines.outstanding, 10, '6 finalised + 4 accruing');

    // A stray ACCRUING row for a still-active loan must not be added on top of the live figure.
    await query(`INSERT INTO fines (issue_id, user_id, rate_per_day_inr, overdue_days, amount_inr) VALUES ($1, $2, 2, 99, 999)`, [stillActive.issueId, m.user.id]);
    assert.equal((await summary(m)).fines.outstanding, 10, 'an ACCRUING row is ignored');

    // The returned loan's fine is stored, not recomputed: moving its due date back changes nothing.
    await query(`UPDATE issues SET due_date = due_date - 30 WHERE id = $1`, [returned.issueId]);
    assert.equal((await summary(m)).fines.outstanding, 10, 'the finalised fine no longer depends on dates');
  });

  test('5. adjustments are added to the finalised fine on the dashboard and in history', async () => {
    const m = await signedInClient(srv.base);
    const { issueId } = await loan(m, { dueInDays: -4 });
    assert.equal((await ret(m, issueId)).json.fine.amount, 8);
    const fineId = (await fineRows(issueId))[0].id;
    await query(`INSERT INTO fine_adjustments (fine_id, amount_delta_inr, reason) VALUES ($1, -2, 'goodwill')`, [fineId]);

    assert.equal((await summary(m)).fines.outstanding, 6);
    const hist = (await m.client.get('/api/issues/mine')).json.history.find((h) => h.issueId === issueId);
    assert.equal(hist.fine, 6);
    assert.equal(hist.overdueDays, 4);
  });

  test('6. a lost copy’s fine is finalised on the date it is marked LOST', async () => {
    const m = await signedInClient(srv.base);
    const { issueId, copy } = await loan(m, { dueInDays: -5 });
    const result = await markIssueLost(issueId, null);
    assert.equal(result.fine.amount, 10);
    assert.equal(result.fine.overdueDays, 5);

    const row = await issueRow(issueId);
    assert.equal(row.status, 'LOST');
    assert.ok(row.lost_at);
    assert.equal(await copyStatus(copy.id), 'LOST');
    const fine = (await fineRows(issueId))[0];
    assert.equal(fine.status, 'FINALIZED');
    assert.equal(Number(fine.amount_inr), 10);
    assert.equal(fine.calculated_through, await today());
    assert.deepEqual(await eventTypes(issueId), ['BOOK_LOST', 'FINE_ASSESSED']);

    assert.equal((await summary(m)).fines.outstanding, 10);
    await query(`UPDATE issues SET due_date = due_date - 40 WHERE id = $1`, [issueId]);
    assert.equal((await summary(m)).fines.outstanding, 10, 'the fine stopped growing when the copy was marked lost');
    const mine = (await m.client.get('/api/issues/mine')).json;
    assert.equal(mine.active.length, 0);
    assert.equal(mine.history[0].status, 'LOST');
    assert.equal(mine.history[0].fine, 10);

    // It cannot be marked lost twice, nor returned afterwards.
    await assert.rejects(() => markIssueLost(issueId), { code: 'ISSUE_NOT_ACTIVE' });
    assert.equal((await ret(m, issueId)).json.code, 'ISSUE_NOT_ACTIVE');
    assert.equal((await fineRows(issueId)).length, 1);
  });

  test('7. there is no way for a member to mark a copy lost or to inspect it (no such routes)', async () => {
    const m = await signedInClient(srv.base);
    const { issueId } = await loan(m, { dueInDays: -2 });
    for (const path of [`/api/issues/${issueId}/lost`, `/api/issues/${issueId}/inspect`, `/api/issues/${issueId}/approve`, '/api/copies/1/inspect']) {
      assert.equal((await m.client.post(path)).status, 404, path);
    }
    assert.equal((await issueRow(issueId)).status, 'ACTIVE');
  });

  test('8. the database refuses to change a finalised fine, to finalise one twice, or to record an event twice', async () => {
    const m = await signedInClient(srv.base);
    const { issueId } = await loan(m, { dueInDays: -2 });
    assert.equal((await ret(m, issueId)).status, 200);
    const fine = (await fineRows(issueId))[0];

    await assert.rejects(() => query(`UPDATE fines SET amount_inr = 1 WHERE id = $1`, [fine.id]), /finalized and cannot be changed/);
    await assert.rejects(() => query(`UPDATE fines SET status = 'ACCRUING', finalized_at = NULL WHERE id = $1`, [fine.id]), /finalized/);
    await assert.rejects(
      () => query(`INSERT INTO fines (issue_id, user_id, rate_per_day_inr, overdue_days, amount_inr) VALUES ($1, $2, 2, 1, 2)`, [issueId, m.user.id]),
      /duplicate key|fines_issue_id_key/
    );
    await assert.rejects(
      () =>
        query(
          `INSERT INTO transaction_events (event_type, user_id, issue_id, book_id, copy_id) SELECT 'BOOK_RETURNED', user_id, id, book_id, copy_id FROM issues WHERE id = $1`,
          [issueId]
        ),
      /transaction_events_once_per_issue_uq|duplicate key/
    );
    assert.equal(Number((await fineRows(issueId))[0].amount_inr), 4, 'unchanged');
  });

  test('9. “today” is the calendar day in the library timezone (checked by switching the timezone)', async () => {
    const { rows } = await query(
      `SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS k,
              (now() AT TIME ZONE 'Pacific/Kiritimati')::date AS kt`
    );
    const other = rows[0].k !== rows[0].kt ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
    const shift = (await query(`SELECT ((now() AT TIME ZONE $1)::date - (now() AT TIME ZONE 'Asia/Kolkata')::date) AS d`, [other])).rows[0].d;
    assert.notEqual(shift, 0, 'the comparison zone is on a different calendar day right now');

    const m = await signedInClient(srv.base);
    await loan(m, { dueInDays: 0 }); // due "today" in Kolkata
    const original = (await query(`SELECT value FROM system_config WHERE key = 'library_timezone'`)).rows[0].value;
    try {
      await query(`UPDATE system_config SET value = $1::jsonb WHERE key = 'library_timezone'`, [JSON.stringify(other)]);
      const mine = (await m.client.get('/api/issues/mine')).json;
      assert.equal(mine.timezone, other);
      assert.equal(mine.active[0].overdueDays, Math.max(0, shift), 'overdue days follow the configured timezone');
      assert.equal(mine.active[0].accruedFine, Math.max(0, shift) * 2);
    } finally {
      await query(`UPDATE system_config SET value = $1::jsonb WHERE key = 'library_timezone'`, [JSON.stringify(original)]);
    }
    assert.equal((await m.client.get('/api/issues/mine')).json.active[0].overdueDays, 0, 'restored to Asia/Kolkata');
  });
});

// ---- integration ----------------------------------------------------------------------------------
describe('integration with the rest of LibTrack', () => {
  test('issue -> renew -> return through the real API updates My Books, the dashboard, events and notifications', async () => {
    const m = await signedInClient(srv.base);
    const book = await createTestBook({ copies: 'AA' });

    const issued = await m.client.post('/api/issues', { bookId: book.id });
    assert.equal(issued.status, 201);
    const issueId = issued.json.issue.id;
    const copyId = (await issueRow(issueId)).copy_id;

    let mine = (await m.client.get('/api/issues/mine')).json;
    assert.equal(mine.active.length, 1);
    assert.equal(mine.active[0].renewal.eligible, true);
    assert.equal(mine.active[0].renewal.extendsByDays, 14);
    assert.equal(mine.active[0].renewal.newDueDate, (await query(`SELECT (due_date + 14) AS d FROM issues WHERE id = $1`, [issueId])).rows[0].d);
    assert.equal((await summary(m)).borrowing.currentlyBorrowed, 1);

    assert.equal((await renew(m, issueId)).status, 200);
    mine = (await m.client.get('/api/issues/mine')).json;
    assert.equal(mine.active[0].renewal.eligible, false);
    assert.equal(mine.active[0].renewal.status, 'USED');
    assert.equal(mine.active[0].daysUntilDue, 28);

    assert.equal((await ret(m, issueId)).status, 200);
    mine = (await m.client.get('/api/issues/mine')).json;
    assert.equal(mine.active.length, 0);
    assert.equal(mine.history.length, 1);
    assert.deepEqual(
      { status: mine.history[0].status, fine: mine.history[0].fine, renewed: mine.history[0].renewed, copyCode: mine.history[0].copyCode },
      { status: 'RETURNED', fine: 0, renewed: true, copyCode: (await query('SELECT copy_code FROM book_copies WHERE id = $1', [copyId])).rows[0].copy_code }
    );

    const dash = await summary(m);
    assert.equal(dash.borrowing.currentlyBorrowed, 0);
    assert.equal(dash.borrowing.availableSlots, 5);

    assert.deepEqual(await eventTypes(issueId), ['BOOK_ISSUED', 'BOOK_RENEWED', 'BOOK_RETURNED'], 'the history reads in order');
    assert.deepEqual((await notes(issueId)).map((n) => n.type), ['ISSUE_SUCCESS', 'RENEWAL_SUCCESS', 'RETURN_SUCCESS']);
    assert.equal(await copyStatus(copyId), 'UNDER_INSPECTION');

    // The other copy of the title is untouched and still issuable by someone else.
    const other = await signedInClient(srv.base);
    assert.equal((await other.client.post('/api/issues', { bookId: book.id })).status, 201);
  });

  test('catalogue, search, recommendations and the dashboard still work after returns', async () => {
    const m = await signedInClient(srv.base);
    for (const path of ['/api/catalogue/books?pageSize=48', '/api/catalogue/filters', '/api/catalogue/recommendations', '/api/dashboard/summary', '/api/auth/me', '/api/profile']) {
      assert.equal((await m.client.get(path)).status, 200, path);
    }
    assert.equal((await m.client.get('/api/catalogue/recommendations')).json.total, 20);
  });

  test('copy statuses and active issues stay consistent after all of the above', async () => {
    const { rows } = await query(
      `SELECT count(*)::int AS n FROM book_copies c
        WHERE (c.status = 'ISSUED') <> EXISTS (SELECT 1 FROM issues i WHERE i.copy_id = c.id AND i.status = 'ACTIVE')`
    );
    assert.equal(rows[0].n, 0, 'every ISSUED copy has exactly one ACTIVE issue and vice versa');
    const { rows: closed } = await query(
      `SELECT count(*)::int AS n FROM issues i JOIN book_copies c ON c.id = i.copy_id
        WHERE i.status = 'RETURNED' AND c.status = 'AVAILABLE' AND NOT EXISTS (SELECT 1 FROM issues j WHERE j.copy_id = c.id AND j.status = 'ACTIVE' AND j.id <> i.id)
          AND i.returned_at > now() - interval '1 hour' AND i.user_id IN (SELECT id FROM users WHERE username LIKE 'zz_test_%')`
    );
    assert.equal(closed[0].n, 0, 'no copy returned during these tests was ever made AVAILABLE');
  });
});
