
/**
 * E1 - LOCK Engine
 *
 * Exclusive per-Inventory_ID locking.
 * Strict FIFO queue per resource.
 * Ascending numeric ordering for multi-resource acquisition.
 *
 * E3 alone receives the transaction completion port.
 */

import { sortInventoryIds } from "./resourceOrdering.js";

const VALID_OPERATIONS = new Set(["ISSUE", "RETURN"]);
const SAFE_OUTCOMES = new Set([
  "COMMIT",
  "ROLLBACK",
  "CANCELLED_SAFE",
]);

export class LockManager {
  constructor() {
    this.locks = new Map();
    this.transactions = new Map();
  }

  getTransaction(transactionId) {
    let tx = this.transactions.get(transactionId);

    if (!tx) {
      tx = {
        held: new Set(),
        pending: false,
        recoveryRequired: false,
      };

      this.transactions.set(transactionId, tx);
    }

    return tx;
  }

  validateRequest(inventoryId, transactionId, operation) {
    if (
      inventoryId === undefined ||
      inventoryId === null ||
      String(inventoryId).trim() === ""
    ) {
      throw new Error("Invalid Inventory_ID");
    }

    if (
      transactionId === undefined ||
      transactionId === null ||
      String(transactionId).trim() === ""
    ) {
      throw new Error("Invalid transaction ID");
    }

    if (!VALID_OPERATIONS.has(operation)) {
      throw new Error("Operation must be ISSUE or RETURN");
    }

    return {
      resourceId: String(inventoryId).trim(),
      ownerId: String(transactionId).trim(),
    };
  }

  validateNewResourceOrder(resourceId, tx) {
    if (tx.held.size === 0) return;

    const heldIds = [...tx.held];

    if (
      !/^\d+$/.test(resourceId) ||
      heldIds.some((id) => !/^\d+$/.test(id))
    ) {
      throw new Error(
        "Ordered acquisition requires numeric Inventory_ID values"
      );
    }

    const maximumHeldId = heldIds.reduce((max, id) =>
      BigInt(id) > BigInt(max) ? id : max
    );

    if (BigInt(resourceId) <= BigInt(maximumHeldId)) {
      throw new Error(
        "Resource ordering violation: acquire Inventory_ID values in ascending numeric order"
      );
    }
  }

  assertCanAcquire(ownerId, tx) {
    if (tx.pending) {
      throw new Error(
        "Another acquisition is already active for this transaction"
      );
    }

    if (tx.recoveryRequired) {
      throw new Error(
        "Transaction requires E3 recovery before acquiring more locks"
      );
    }
  }

  acquire(inventoryId, transactionId, operation, options = {}) {
    let request;

    try {
      request = this.validateRequest(
        inventoryId,
        transactionId,
        operation
      );
    } catch (error) {
      return Promise.reject(error);
    }

    const { resourceId, ownerId } = request;
    const tx = this.getTransaction(ownerId);

    try {
      this.assertCanAcquire(ownerId, tx);
      this.validateNewResourceOrder(resourceId, tx);

      if (tx.held.has(resourceId)) {
        throw new Error("Transaction already owns this lock");
      }

      tx.pending = true;
    } catch (error) {
      return Promise.reject(error);
    }

    return this.acquireResource(
      resourceId,
      ownerId,
      operation,
      options.signal
    ).finally(() => {
      tx.pending = false;
    });
  }

  acquireResource(resourceId, ownerId, operation, signal) {
    if (signal?.aborted) {
      return Promise.reject(
        new Error("Lock acquisition cancelled")
      );
    }

    let lock = this.locks.get(resourceId);

    if (!lock) {
      lock = {
        owner: null,
        queue: [],
      };

      this.locks.set(resourceId, lock);
    }

    if (lock.owner === ownerId) {
      return Promise.reject(
        new Error("Transaction already owns this lock")
      );
    }

    if (lock.owner === null && lock.queue.length === 0) {
      this.grantLock(resourceId, ownerId);

      return Promise.resolve({
        inventoryId: resourceId,
        transactionId: ownerId,
        operation,
      });
    }

    return new Promise((resolve, reject) => {
      const request = {
        transactionId: ownerId,
        operation,
        resolve,
        reject,
        signal,
        abortHandler: null,
        state: "QUEUED",
      };

      request.abortHandler = () => {
        if (request.state !== "QUEUED") return;

        const index = lock.queue.indexOf(request);

        if (index !== -1) {
          lock.queue.splice(index, 1);
        }

        request.state = "CANCELLED";

        reject(new Error("Lock acquisition cancelled"));

        this.removeUnusedLock(resourceId, lock);
      };

      signal?.addEventListener(
        "abort",
        request.abortHandler,
        { once: true }
      );

      lock.queue.push(request);
    });
  }

  grantLock(inventoryId, transactionId) {
    const lock = this.locks.get(inventoryId);

    if (!lock || lock.owner !== null) {
      throw new Error(
        `Cannot grant unavailable lock for Inventory_ID ${inventoryId}`
      );
    }

    lock.owner = transactionId;

    this.getTransaction(transactionId).held.add(inventoryId);
  }

  removeUnusedLock(resourceId, lock) {
    if (
      lock.owner === null &&
      lock.queue.length === 0
    ) {
      this.locks.delete(resourceId);
    }
  }

  acquireMany(
    inventoryIds,
    transactionId,
    operation,
    options = {}
  ) {
    const ownerId = String(transactionId ?? "").trim();

    if (!ownerId) {
      return Promise.reject(
        new Error("Invalid transaction ID")
      );
    }

    if (!VALID_OPERATIONS.has(operation)) {
      return Promise.reject(
        new Error("Operation must be ISSUE or RETURN")
      );
    }

    const existingTx = this.transactions.get(ownerId);

    const tx = existingTx ?? {
      held: new Set(),
      pending: false,
      recoveryRequired: false,
    };

    let orderedIds;

    try {
      this.assertCanAcquire(ownerId, tx);

      // Validate all IDs and sort before acquiring anything.
      orderedIds = sortInventoryIds(inventoryIds);

      if (tx.held.size > 0) {
        const heldIds = [...tx.held];

        if (heldIds.some((id) => !/^\d+$/.test(id))) {
          throw new Error(
            "Cannot mix non-numeric and numeric resources"
          );
        }

        const maximumHeldId = heldIds.reduce((max, id) =>
          BigInt(id) > BigInt(max) ? id : max
        );

        if (BigInt(orderedIds[0]) <= BigInt(maximumHeldId)) {
          throw new Error(
            "Resource ordering violation: requested resources must be greater than previously held resources"
          );
        }
      }

      for (const id of orderedIds) {
        if (tx.held.has(id)) {
          throw new Error(
            `Transaction already owns Inventory_ID ${id}`
          );
        }
      }

      // Create transaction state only after all validation succeeds.
      if (!existingTx) {
        this.transactions.set(ownerId, tx);
      }

      tx.pending = true;
    } catch (error) {
      return Promise.reject(error);
    }

    const acquiredInventoryIds = [];

    return (async () => {
      try {
        for (const resourceId of orderedIds) {
          await this.acquireResource(
            resourceId,
            ownerId,
            operation,
            options.signal
          );

          acquiredInventoryIds.push(resourceId);
        }

        return {
          transactionId: ownerId,
          operation,
          inventoryIds: acquiredInventoryIds,
        };
      } catch (error) {
        // Never release partial locks automatically.
        // E3 must coordinate a safe rollback.
        if (acquiredInventoryIds.length > 0) {
          tx.recoveryRequired = true;
        }

        error.acquiredInventoryIds = [
          ...acquiredInventoryIds,
        ];

        throw error;
      } finally {
        tx.pending = false;
      }
    })();
  }

  /**
   * Internal completion method.
   * Only the E3 port returned by createE1LockEngine()
   * should call this method.
   */
  confirmTransactionOutcome(transactionId, outcome) {
    const ownerId = String(transactionId ?? "").trim();

    if (!ownerId) {
      throw new Error("Invalid transaction ID");
    }

    if (!SAFE_OUTCOMES.has(outcome)) {
      throw new Error(
        "Unsafe transaction outcome: locks cannot be released"
      );
    }

    const tx = this.transactions.get(ownerId);

    if (!tx) return 0;

    if (tx.pending) {
      throw new Error(
        "Cannot complete a transaction while lock acquisition is pending"
      );
    }

    const heldIds = [...tx.held];

    // Verify every lock before changing any lock state.
    for (const id of heldIds) {
      const lock = this.locks.get(id);

      if (!lock || lock.owner !== ownerId) {
        throw new Error(
          `Lock ownership inconsistency for Inventory_ID ${id}`
        );
      }
    }

    // Release only after complete validation.
    for (const id of heldIds) {
      const lock = this.locks.get(id);

      lock.owner = null;

      if (lock.queue.length > 0) {
        const next = lock.queue.shift();

        next.signal?.removeEventListener(
          "abort",
          next.abortHandler
        );

        if (next.state !== "QUEUED") {
          throw new Error("Invalid FIFO queue state");
        }

        next.state = "GRANTED";

        this.grantLock(id, next.transactionId);

        next.resolve({
          inventoryId: id,
          transactionId: next.transactionId,
          operation: next.operation,
        });
      }

      this.removeUnusedLock(id, lock);
    }

    this.transactions.delete(ownerId);

    return heldIds.length;
  }

  getSnapshot() {
    return {
      resources: [...this.locks.entries()].map(
        ([inventoryId, lock]) => ({
          inventoryId,
          owner: lock.owner,
          queue: lock.queue.map(
            (request) => request.transactionId
          ),
        })
      ),
      transactions: [...this.transactions.entries()].map(
        ([transactionId, tx]) => ({
          transactionId,
          held: [...tx.held],
          pending: tx.pending,
          recoveryRequired: tx.recoveryRequired,
        })
      ),
    };
  }
}

/**
 * Factory boundary:
 * Application routes receive manager.
 * E3 coordinator receives completionPort.
 *
 * This is an application-level trust boundary,
 * not a security sandbox against arbitrary code in the process.
 */
export function createE1LockEngine() {
  const manager = new LockManager();

  const completionPort = Object.freeze({
    confirmOutcome(transactionId, outcome) {
      return manager.confirmTransactionOutcome(
        transactionId,
        outcome
      );
    },
  });

  return {
    manager,
    completionPort,
  };
}
