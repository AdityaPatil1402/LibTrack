
/**
 * E1 - LOCK Engine
 * Resource Ordering Utility
 *
 * Ensures multiple inventory resources are acquired
 * in ascending numeric Inventory_ID order.
 */

/**
 * Validates and normalizes inventory IDs.
 * IDs are kept as strings to preserve PostgreSQL BIGINT precision.
 */
export function normalizeInventoryIds(inventoryIds) {
  if (!Array.isArray(inventoryIds) || inventoryIds.length === 0) {
    throw new Error("At least one Inventory_ID is required");
  }

  const normalizedIds = inventoryIds.map((id) => {
    const value = String(id).trim();

    if (!/^\d+$/.test(value)) {
      throw new Error(`Invalid numeric Inventory_ID: ${value}`);
    }

    const numericId = BigInt(value);

    if (numericId <= 0n) {
      throw new Error("Inventory_ID must be greater than zero");
    }

    return numericId.toString();
  });

  if (new Set(normalizedIds).size !== normalizedIds.length) {
    throw new Error("Duplicate Inventory_ID values are not allowed");
  }

  return normalizedIds;
}

/**
 * Returns Inventory_ID values in ascending numeric order.
 */
export function sortInventoryIds(inventoryIds) {
  const normalizedIds = normalizeInventoryIds(inventoryIds);

  return normalizedIds.sort((a, b) => {
    const first = BigInt(a);
    const second = BigInt(b);

    if (first < second) return -1;
    if (first > second) return 1;
    return 0;
  });
}
