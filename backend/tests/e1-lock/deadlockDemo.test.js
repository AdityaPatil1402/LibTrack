
import test from "node:test";
import assert from "node:assert/strict";

import { createE1LockEngine } from
  "../../src/engines/e1-lock/lockManager.js";

function deferred() {
  let resolve;

  const promise = new Promise((res) => {
    resolve = res;
  });

  return { promise, resolve };
}

test("DEMO 1: deadlock can occur without E1 ordering", async () => {
  const resourceA = "200025";
  const resourceB = "209589";

  const t1HasA = deferred();
  const t2HasB = deferred();

  const t1WaitsForB = deferred();
  const t2WaitsForA = deferred();

  // Simulates a naive lock system with no global ordering.
  const naiveLocks = new Map();

  naiveLocks.set(resourceA, "T1");
  naiveLocks.set(resourceB, "T2");

  t1HasA.resolve();
  t2HasB.resolve();

  await Promise.all([
    t1HasA.promise,
    t2HasB.promise,
  ]);

  // T1 waits for B, which T2 owns.
  if (naiveLocks.get(resourceB) === "T2") {
    t1WaitsForB.resolve("T1 waits for T2");
  }

  // T2 waits for A, which T1 owns.
  if (naiveLocks.get(resourceA) === "T1") {
    t2WaitsForA.resolve("T2 waits for T1");
  }

  const waitForGraph = await Promise.all([
    t1WaitsForB.promise,
    t2WaitsForA.promise,
  ]);

  assert.deepEqual(waitForGraph, [
    "T1 waits for T2",
    "T2 waits for T1",
  ]);

  console.log("WITHOUT E1:");
  console.log("T1 holds 200025 and waits for 209589");
  console.log("T2 holds 209589 and waits for 200025");
  console.log("Wait-for cycle: T1 -> T2 -> T1");
  console.log("Result: DEADLOCK");
});

test("DEMO 2: E1 ordering rejects the deadlock-causing request", async () => {
  const { manager, completionPort } =
    createE1LockEngine();

  // T1 acquires the lower Inventory_ID first.
  await manager.acquireMany(
    ["200025"],
    "T1",
    "ISSUE"
  );

  // T2 acquires the higher Inventory_ID first.
  await manager.acquireMany(
    ["209589"],
    "T2",
    "ISSUE"
  );

  // T1 requests the higher resource and waits.
  const t1Request = manager.acquire(
    "209589",
    "T1",
    "ISSUE"
  );

  // T2 attempts to request the lower resource.
  // E1 rejects this ordering violation.
  await assert.rejects(
    manager.acquire("200025", "T2", "ISSUE"),
    /Resource ordering violation/
  );

  // E3 safely rolls back T2's transaction.
  completionPort.confirmOutcome("T2", "ROLLBACK");

  // T1 receives the released higher resource.
  const granted = await t1Request;

  assert.equal(granted.inventoryId, "209589");
  assert.equal(granted.transactionId, "T1");

  completionPort.confirmOutcome("T1", "COMMIT");

  console.log("WITH E1:");
  console.log("T2's lower-ID request is rejected");
  console.log("E3 rolls back T2 safely");
  console.log("T1 receives 209589");
  console.log("Result: DEADLOCK PREVENTED");
});
