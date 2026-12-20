
import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeInventoryIds,
  sortInventoryIds,
} from "../../src/engines/e1-lock/resourceOrdering.js";

test("1. Inventory IDs are sorted in ascending numeric order", () => {
  const result = sortInventoryIds([
    "209589",
    "200025",
    "208937",
  ]);

  assert.deepEqual(result, [
    "200025",
    "208937",
    "209589",
  ]);
});

test("2. Numeric sorting is used instead of alphabetical sorting", () => {
  const result = sortInventoryIds([
    "100",
    "20",
    "3",
  ]);

  assert.deepEqual(result, ["3", "20", "100"]);
});

test("3. IDs remain strings to preserve BIGINT precision", () => {
  const result = sortInventoryIds([
    "9007199254740993",
    "9007199254740992",
  ]);

  assert.deepEqual(result, [
    "9007199254740992",
    "9007199254740993",
  ]);

  assert.equal(typeof result[0], "string");
});

test("4. Duplicate inventory IDs are rejected", () => {
  assert.throws(
    () => sortInventoryIds(["209589", "209589"]),
    /Duplicate Inventory_ID/
  );
});

test("5. Non-numeric inventory IDs are rejected", () => {
  assert.throws(
    () => sortInventoryIds(["209589", "COPY-002"]),
    /Invalid numeric Inventory_ID/
  );
});

test("6. Zero and negative inventory IDs are rejected", () => {
  assert.throws(
    () => normalizeInventoryIds(["0"]),
    /greater than zero/
  );

  assert.throws(
    () => normalizeInventoryIds(["-10"]),
    /Invalid numeric Inventory_ID/
  );
});

test("7. Empty resource lists are rejected", () => {
  assert.throws(
    () => sortInventoryIds([]),
    /At least one Inventory_ID/
  );
});
