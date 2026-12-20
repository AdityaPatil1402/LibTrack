
import test from "node:test";
import assert from "node:assert/strict";

import {
  createE1LockEngine,
} from "../../src/engines/e1-lock/lockManager.js";

function createEngine() {
  return createE1LockEngine();
}

test("1. First transaction acquires an available inventory lock", async () => {
  const { manager } = createEngine();

  const result = await manager.acquire(
    "COPY-001",
    "TX-001",
    "ISSUE"
  );

  assert.deepEqual(result, {
    inventoryId: "COPY-001",
    transactionId: "TX-001",
    operation: "ISSUE",
  });
});

test("2. Different transactions cannot own the same lock simultaneously", async () => {
  const { manager, completionPort } = createEngine();

  await manager.acquire("COPY-001", "TX-001", "ISSUE");

  const waitingRequest = manager.acquire(
    "COPY-001",
    "TX-002",
    "RETURN"
  );

  let secondTransactionGranted = false;

  waitingRequest.then(() => {
    secondTransactionGranted = true;
  });

  await Promise.resolve();

  assert.equal(secondTransactionGranted, false);

  completionPort.confirmOutcome("TX-001", "COMMIT");

  const result = await waitingRequest;

  assert.equal(result.transactionId, "TX-002");
});

test("3. Waiting transactions receive locks in strict FIFO order", async () => {
  const { manager, completionPort } = createEngine();

  await manager.acquire("COPY-001", "TX-001", "ISSUE");

  const order = [];

  const second = manager.acquire(
    "COPY-001",
    "TX-002",
    "RETURN"
  ).then((result) => {
    order.push(result.transactionId);
    return result;
  });

  const third = manager.acquire(
    "COPY-001",
    "TX-003",
    "ISSUE"
  ).then((result) => {
    order.push(result.transactionId);
    return result;
  });

  completionPort.confirmOutcome("TX-001", "COMMIT");
  await second;

  assert.deepEqual(order, ["TX-002"]);

  completionPort.confirmOutcome("TX-002", "ROLLBACK");
  await third;

  assert.deepEqual(order, ["TX-002", "TX-003"]);
});

test("4. Different inventory copies can be locked independently", async () => {
  const { manager } = createEngine();

  const results = await Promise.all([
    manager.acquire("COPY-001", "TX-001", "ISSUE"),
    manager.acquire("COPY-002", "TX-002", "RETURN"),
  ]);

  assert.equal(results.length, 2);
  assert.equal(results[0].inventoryId, "COPY-001");
  assert.equal(results[1].inventoryId, "COPY-002");
});

test("5. Invalid operations are rejected", async () => {
  const { manager } = createEngine();

  await assert.rejects(
    manager.acquire("COPY-001", "TX-001", "DELETE"),
    /Operation must be ISSUE or RETURN/
  );
});

test("6. Locks cannot be released using an unsafe outcome", async () => {
  const { manager, completionPort } = createEngine();

  await manager.acquire("COPY-001", "TX-001", "ISSUE");

  assert.throws(
    () => completionPort.confirmOutcome("TX-001", "TIMEOUT"),
    /Unsafe transaction outcome/
  );

  const waitingRequest = manager.acquire(
    "COPY-001",
    "TX-002",
    "RETURN"
  );

  let granted = false;

  waitingRequest.then(() => {
    granted = true;
  });

  await Promise.resolve();

  assert.equal(granted, false);
});

test("7. Multiple inventory locks are acquired in ascending numeric order", async () => {
  const { manager } = createEngine();

  const result = await manager.acquireMany(
    ["209589", "200025", "208937"],
    "TX-007",
    "ISSUE"
  );

  assert.deepEqual(result.inventoryIds, [
    "200025",
    "208937",
    "209589",
  ]);

  const snapshot = manager.getSnapshot();
  const transaction = snapshot.transactions.find(
    (tx) => tx.transactionId === "TX-007"
  );

  assert.equal(transaction.held.length, 3);
});

test("8. Duplicate inventory IDs are rejected before acquisition", async () => {
  const { manager } = createEngine();

  await assert.rejects(
    manager.acquireMany(
      ["209589", "209589"],
      "TX-008",
      "ISSUE"
    ),
    /Duplicate Inventory_ID/
  );

  const snapshot = manager.getSnapshot();

  assert.equal(
    snapshot.transactions.some(
      (tx) => tx.transactionId === "TX-008"
    ),
    false
  );
});

test("9. Resource ordering violation is rejected", async () => {
  const { manager } = createEngine();

  await manager.acquire("209589", "TX-009", "ISSUE");

  await assert.rejects(
    manager.acquire("200025", "TX-009", "RETURN"),
    /Resource ordering violation/
  );
});

test("10. Different transactions can acquire independent resource sets", async () => {
  const { manager } = createEngine();

  const results = await Promise.all([
    manager.acquireMany(
      ["209589", "200025"],
      "TX-010",
      "ISSUE"
    ),
    manager.acquireMany(
      ["202102", "208937"],
      "TX-011",
      "RETURN"
    ),
  ]);

  assert.equal(results[0].inventoryIds.length, 2);
  assert.equal(results[1].inventoryIds.length, 2);
});

test("11. Multi-resource acquisition respects FIFO for a shared inventory copy", async () => {
  const { manager, completionPort } = createEngine();

  await manager.acquire("200025", "TX-011-A", "ISSUE");

  const second = manager.acquireMany(
    ["200025", "209589"],
    "TX-011-B",
    "RETURN"
  );

  const third = manager.acquire(
    "200025",
    "TX-011-C",
    "ISSUE"
  );

  completionPort.confirmOutcome("TX-011-A", "COMMIT");

  const secondResult = await second;

  assert.deepEqual(secondResult.inventoryIds, [
    "200025",
    "209589",
  ]);

  const snapshot = manager.getSnapshot();
  const firstResource = snapshot.resources.find(
    (resource) => resource.inventoryId === "200025"
  );

  assert.equal(firstResource.owner, "TX-011-B");

  completionPort.confirmOutcome("TX-011-B", "COMMIT");

  const thirdResult = await third;

  assert.equal(thirdResult.transactionId, "TX-011-C");
});

test("12. A transaction cannot complete while another lock acquisition is pending", async () => {
  const { manager, completionPort } = createEngine();

  await manager.acquire("200025", "TX-012", "ISSUE");
  await manager.acquire("209589", "TX-013", "ISSUE");

  const pending = manager.acquire(
    "209589",
    "TX-012",
    "ISSUE"
  );

  assert.throws(
    () => completionPort.confirmOutcome("TX-012", "COMMIT"),
    /acquisition is pending/
  );

  completionPort.confirmOutcome("TX-013", "COMMIT");

  await pending;

  completionPort.confirmOutcome("TX-012", "COMMIT");
});

test("13. Cancelling a waiting request removes it from the FIFO queue", async () => {
  const { manager, completionPort } = createEngine();

  await manager.acquire("COPY-001", "TX-013-A", "ISSUE");

  const controller = new AbortController();

  const cancelledRequest = manager.acquire(
    "COPY-001",
    "TX-013-B",
    "RETURN",
    { signal: controller.signal }
  );

  const thirdRequest = manager.acquire(
    "COPY-001",
    "TX-013-C",
    "ISSUE"
  );

  controller.abort();

  await assert.rejects(
    cancelledRequest,
    /Lock acquisition cancelled/
  );

  const snapshot = manager.getSnapshot();
  const resource = snapshot.resources.find(
    (item) => item.inventoryId === "COPY-001"
  );

  assert.deepEqual(resource.queue, ["TX-013-C"]);

  completionPort.confirmOutcome("TX-013-A", "COMMIT");

  const result = await thirdRequest;

  assert.equal(result.transactionId, "TX-013-C");
});

test("14. Partial multi-resource acquisition is retained after cancellation", async () => {
  const { manager, completionPort } = createEngine();

  await manager.acquire(
    "209589",
    "TX-014-BLOCKER",
    "ISSUE"
  );

  const controller = new AbortController();

  const partialRequest = manager.acquireMany(
    ["200025", "209589"],
    "TX-014",
    "ISSUE",
    { signal: controller.signal }
  );

  // Allow the first resource to be acquired and the
  // second resource request to enter its waiting queue.
  await Promise.resolve();
  await Promise.resolve();

  controller.abort();

  await assert.rejects(partialRequest, (error) => {
    assert.deepEqual(error.acquiredInventoryIds, ["200025"]);
    return true;
  });

  const snapshot = manager.getSnapshot();

  const partialTransaction = snapshot.transactions.find(
    (tx) => tx.transactionId === "TX-014"
  );

  assert.deepEqual(partialTransaction.held, ["200025"]);
  assert.equal(partialTransaction.recoveryRequired, true);

  // E1 must not release the partially acquired lock itself.
  await assert.rejects(
    manager.acquire("208937", "TX-014", "ISSUE"),
    /requires E3 recovery/
  );

  // E3 confirms that rollback completed safely.
  completionPort.confirmOutcome("TX-014", "ROLLBACK");

  const afterRollback = manager.getSnapshot();

  assert.equal(
    afterRollback.transactions.some(
      (tx) => tx.transactionId === "TX-014"
    ),
    false
  );

  completionPort.confirmOutcome(
    "TX-014-BLOCKER",
    "COMMIT"
  );
});
