import { readPurchaseProduct } from "@/lib/purchase-product";
import { approvalPriceMessage } from "./approval-price-access";
import { independentAdmissions } from "./independent-admissions";
import { parseFscSettings, rememberFscSettings } from "./fsc-settings";
import type { QueryClient } from "@tanstack/react-query";
import { authFetch, canSyncCurrentSession } from "@/lib/auth-fetch";
import { getSyncDb, SYNC_QUEUE_STORE } from "@/lib/idb-core";
import { enqueueSyncEvent, reconcileSyncEventsIfCurrent, type SyncEvent } from "@/lib/idb-queue";
import { createScopedSingleFlight } from "@/lib/scoped-single-flight";
import { acknowledgeRubberCommand } from "./complete-command";
import { isConfirmedRubberSyncResult } from "./sync-result";
import { isConfirmedRubberManagerResult, isRubberQueueRow, rubberQueueMessage, type RubberQueueRow } from "./central-queue-contract";
import { prepareRubberBillCommand } from "./command";
import { RubberPreparationError, isUnsubmittedRubberPreparationFailure } from "@/lib/rubber-bills/preparation-failure";
import { notifyRubberBackgroundFailure, notifyRubberManagerOutcome } from "./background-notifications";
import { invalidateMoneyFlowLocation } from "@/lib/money-flow/invalidation";
import { preserveRubberApprovalInCache, removeConfirmedRubberBillLocally, removeRubberBillFromOperationalFeedCacheByBillId, removeRubberBillApprovalRequestFromPendingFeedCache } from "./feed-cache";
import { isJsonObject, sameUuid } from "@/lib/validation/primitives";
import { isPurchasePayloadProduct, purchaseProductHeaders, type PurchaseProduct } from "@/lib/purchase-product";

export const RUBBER_QUEUE_ENDPOINT = "/api/lanflow/rubber-bills/queue";
const flight = createScopedSingleFlight();
const requestedOwners = new Set<string>();
const receiptCheckOwners = new Set<string>();
const receiptCheckScopes = new Map<string, Set<string>>();
const activityListeners = new Map<string, Set<() => void>>();
export function subscribeRubberQueueActivity(owner: string, listener: () => void) {
  const listeners = activityListeners.get(owner) ?? new Set<() => void>();
  listeners.add(listener); activityListeners.set(owner, listeners);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) activityListeners.delete(owner);
  };
}
type CentralEvent = SyncEvent & { nextAttemptAt?: number; attempts?: number };
export const isCentralRubberEvent = (event: SyncEvent) => event.entity === "rubber_bills" && event.payload.centralQueue === true;

export function fairRubberQueueRound(events: CentralEvent[], limit = 20) {
  const branches = new Map<string, CentralEvent[]>();
  for (const event of events) {
    const group = branches.get(event.locationId) ?? [];
    group.push(event); branches.set(event.locationId, group);
  }
  const round: CentralEvent[] = [];
  while (round.length < limit && branches.size) {
    for (const [location, group] of branches) {
      round.push(group.shift()!);
      if (!group.length) branches.delete(location);
      if (round.length === limit) break;
    }
  }
  return round;
}

export async function rubberOwnerWork(ownerUserId: string): Promise<CentralEvent[]> {
  const db = await getSyncDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_QUEUE_STORE, "readonly");
    const read = tx.objectStore(SYNC_QUEUE_STORE).index("ownerUserId").getAll(ownerUserId);
    read.onsuccess = () => resolve((read.result as CentralEvent[]).filter(isCentralRubberEvent));
    tx.oncomplete = () => db.close();
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

function matchesRubberQueueEvent(row: unknown, event: SyncEvent): row is RubberQueueRow {
  return isRubberQueueRow(row) && sameUuid(row.commandId, event.payload.commandId) && sameUuid(row.actorUserId, event.ownerUserId)
    && isPurchasePayloadProduct(row.productType, readPurchaseProduct(event.payload.productType))
    && sameUuid(row.locationId, event.locationId) && (event.payload.queueAction
      ? row.clientTempId === event.id.toLowerCase() : row.clientTempId === event.id)
    && row.action === (event.payload.queueAction ?? event.operation);
}

export async function acceptRubberManagerCommand(ownerUserId: string, locationId: string, requestId: string, queueAction: "approve" | "cancel", product: PurchaseProduct = "rubber") {
  if (!navigator.onLine) throw new Error("ต้องออนไลน์เพื่อตรวจคำขออนุมัติ");
  if (!await canSyncCurrentSession(ownerUserId, locationId, { background: true })) throw new Error("กรุณาตรวจบัญชีและสิทธิ์ก่อนส่งคำสั่ง");
  const commandId = crypto.randomUUID();
  // IndexedDB compares keys case-sensitively. Both actions must contend for the same key.
  const targetRequestId = requestId.toLowerCase();
  const id = `request:${targetRequestId}`;
  const payload = { centralQueue: true, background: true, contractVersion: 2, commandId, idempotencyKey: commandId,
    ...(product !== "rubber" ? { productType: product } : {}),
    actorUserId: ownerUserId, locationId, clientTempId: id, queueAction, targetRequestId, operation: "update" };
  const existing = (await rubberOwnerWork(ownerUserId)).some(event => event.locationId === locationId
    && (event.id === id || (event.payload.queueAction && sameUuid(event.payload.targetRequestId, targetRequestId))));
  if (existing) throw new Error("คำขอนี้มีคำสั่งรอยืนยันอยู่แล้ว");
  const queued = await enqueueSyncEvent({ id, entity: "rubber_bills", ownerUserId, locationId,
    operation: "update", payload, status: "pending", timestamp: Date.now() }, []);
  if (queued === null) throw new Error("คิวเปลี่ยนจากอีกหน้าต่าง กรุณาตรวจรายการล่าสุด");
  return { queued: true };
}

export async function runRubberCentralQueue(queryClient: QueryClient, ownerUserId: string, forceReceiptCheck = false,
  receiptScope?: { locationId: string; productType: PurchaseProduct }) {
  for (const listener of activityListeners.get(ownerUserId) ?? []) listener();
  requestedOwners.add(ownerUserId);
  if (forceReceiptCheck) {
    const alreadyForced = receiptCheckOwners.has(ownerUserId);
    receiptCheckOwners.add(ownerUserId);
    if (!receiptScope) receiptCheckScopes.delete(ownerUserId);
    else if (!alreadyForced || receiptCheckScopes.has(ownerUserId)) {
      const scopes = receiptCheckScopes.get(ownerUserId) ?? new Set<string>();
      scopes.add(`${receiptScope.locationId}:${receiptScope.productType}`);
      receiptCheckScopes.set(ownerUserId, scopes);
    }
  }
  return flight(ownerUserId, async () => {
    for (let round = 0; round < 3 && requestedOwners.delete(ownerUserId); round++) {
      const scopes = receiptCheckScopes.get(ownerUserId);
      receiptCheckScopes.delete(ownerUserId);
      await runRubberCentralQueueRound(queryClient, ownerUserId, receiptCheckOwners.delete(ownerUserId), scopes);
    }
  });
}

export function planRubberQueueWork(work: CentralEvent[], now: number, forceReceiptCheck = false, receiptScopes?: Set<string>) {
  const unresolvedAdmissions = new Map<string, CentralEvent[]>();
  for (const event of work) {
    if (event.status !== "pending" || event.centralAccepted || !event.serverSubmissionAttempted) continue;
    const previous = unresolvedAdmissions.get(event.locationId) ?? [];
    previous.push(event);
    unresolvedAdmissions.set(event.locationId, previous);
  }
  const waitingAdmissions = new Set<string>();
  let nextPendingAttemptAt: number | undefined;
  const events = work.filter(event => {
    if (isUnsubmittedRubberPreparationFailure(event)) return false;
    const due = (event.nextAttemptAt ?? 0) <= now;
    const unresolved = unresolvedAdmissions.get(event.locationId);
    if (!event.centralAccepted && unresolved?.some(prior => prior !== event
        && (!event.serverSubmissionAttempted || (prior.queueId ?? 0) < (event.queueId ?? Infinity))
        && !independentAdmissions(prior, event))) {
      if (due) waitingAdmissions.add(event.locationId);
      return false;
    }
    if (event.status === "pending") {
      const attemptAt = event.nextAttemptAt ?? 0;
      nextPendingAttemptAt = Math.min(nextPendingAttemptAt ?? attemptAt, attemptAt);
    }
    return due || (forceReceiptCheck && event.centralAccepted && event.status === "pending"
      && (!receiptScopes || receiptScopes.has(`${event.locationId}:${event.payload.productType ?? "rubber"}`)));
  });
  return { events, unresolvedAdmissions, waitingAdmissions, nextPendingAttemptAt };
}

async function runRubberCentralQueueRound(queryClient: QueryClient, ownerUserId: string, forceReceiptCheck: boolean, receiptScopes?: Set<string>) {
    if (!ownerUserId || !navigator.onLine) return;
    const work = await rubberOwnerWork(ownerUserId);
    const { events, unresolvedAdmissions, waitingAdmissions } = planRubberQueueWork(work, Date.now(), forceReceiptCheck, receiptScopes);
    events.sort((a, b) => (a.nextAttemptAt ?? 0) - (b.nextAttemptAt ?? 0));
    const changed = new Set<string>();
    const localStatusChanges = new Set<string>();
    const unavailableBranches = new Set<string>();
    const deferredAdmissions: CentralEvent[] = [];
    let aborted = false;
    const processEvent = async (snapshot: CentralEvent) => {
      if (aborted || !navigator.onLine) { aborted = true; return; }
      if (unavailableBranches.has(snapshot.locationId)
        || (!snapshot.centralAccepted && deferredAdmissions.some(prior =>
          prior.locationId === snapshot.locationId && !independentAdmissions(prior, snapshot)))) return;
      if (!await canSyncCurrentSession(ownerUserId, snapshot.locationId, { background: true })) {
        if (!await canSyncCurrentSession(ownerUserId, undefined, { background: true })) { aborted = true; return; }
        unavailableBranches.add(snapshot.locationId);
        await reconcileSyncEventsIfCurrent([snapshot], { ...snapshot, nextAttemptAt: Date.now() + 30_000 } as CentralEvent);
        return;
      }
      if (snapshot.payload.localContextPending === true) {
        try {
          if (snapshot.serverSubmissionAttempted || snapshot.centralAccepted) throw new Error("Command already submitted");
          const payload = await prepareRubberBillCommand(snapshot.payload, ownerUserId,
            { commandId: snapshot.payload.commandId, completingLocal: true });
          const prepared = { ...snapshot, payload, errorMessage: undefined, failureCode: undefined, failureHttpStatus: undefined };
          if (!await reconcileSyncEventsIfCurrent([snapshot], prepared)) return;
          if (snapshot.errorMessage) localStatusChanges.add(snapshot.locationId);
          snapshot = prepared;
        } catch (error) {
          deferredAdmissions.push(snapshot);
          const permanent = error instanceof RubberPreparationError && !snapshot.serverSubmissionAttempted && !snapshot.centralAccepted;
          const next: CentralEvent = { ...snapshot, nextAttemptAt: Date.now() + 15000,
            status: permanent ? "failed" : "pending", serverSubmissionAttempted: snapshot.serverSubmissionAttempted ?? false,
            failureCode: permanent ? error.code : undefined, failureHttpStatus: permanent ? 400 : undefined,
            errorMessage: permanent ? error.message : "รอเตรียมข้อมูลบิล ระบบจะลองใหม่อัตโนมัติ" };
          if (await reconcileSyncEventsIfCurrent([snapshot], next)
            && (snapshot.status !== next.status || snapshot.errorMessage !== next.errorMessage)) changed.add(snapshot.locationId);
          return;
        }
      }
      // The marked immutable snapshot survives lost admission responses.
      let event: CentralEvent = { ...snapshot, serverSubmissionAttempted: true };
      if (!await reconcileSyncEventsIfCurrent([snapshot], event)) return;
      // An unresolved submission can affect admission order. Reading an
      // already admitted command cannot change that order.
      const deferUnconfirmedAdmission = () => {
        if (!event.centralAccepted) deferredAdmissions.push(event);
      };
      const resumeWaitingAdmissions = () => {
        if (unresolvedAdmissions.get(event.locationId)?.includes(snapshot) && waitingAdmissions.has(event.locationId)) {
          requestedOwners.add(ownerUserId);
        }
      };
      try {
        const params = new URLSearchParams({ commandId: event.payload.commandId, locationId: event.locationId });
        const submit = () => authFetch(RUBBER_QUEUE_ENDPOINT,
          { method: "POST", headers: purchaseProductHeaders(readPurchaseProduct(event.payload.productType), { "Content-Type": "application/json" }), signal: AbortSignal.timeout(15_000), body: JSON.stringify(event.payload) },
          { background: true });
        // A lost admission reply must recover its receipt before replaying through
        // current admission policy. Only an absent receipt permits the same POST.
        const checkAdmission = !event.centralAccepted && snapshot.serverSubmissionAttempted === true;
        let response = event.centralAccepted || checkAdmission
          ? await authFetch(`${RUBBER_QUEUE_ENDPOINT}?${params}`,
            { cache: "no-store", headers: purchaseProductHeaders(readPurchaseProduct(event.payload.productType)), signal: AbortSignal.timeout(15_000) }, { background: true })
          : await submit();
        if (checkAdmission && response.status === 404) {
          if (!await canSyncCurrentSession(ownerUserId, undefined, { background: true })) { aborted = true; return; }
          response = await submit();
        }
        const row: unknown = await response.json();
        // Account changes during a request never reconcile/print into another session.
        if (!await canSyncCurrentSession(ownerUserId, undefined, { background: true })) { aborted = true; return; }
        if (response.ok && matchesRubberQueueEvent(row, event)) {
          if (row.state === "done" && row.result) {
            const manager = event.payload.queueAction;
            const confirmed = manager ? isConfirmedRubberManagerResult(row.result, manager, event.payload.targetRequestId)
              : isConfirmedRubberSyncResult(row.result, event);
            // The validated terminal row already binds its result to this command.
            const managerRetired = manager && row.result.status === "discarded";
            if (!confirmed && !managerRetired) {
              deferUnconfirmedAdmission();
              await reconcileSyncEventsIfCurrent([event], { ...event, nextAttemptAt: Date.now() + 15_000 } as CentralEvent);
              return;
            }
            // Persist admission before acknowledging locally. If that
            // transaction fails, recovery reads the same server receipt.
            const accepted: CentralEvent = { ...event, centralAccepted: true, status: "pending",
              nextAttemptAt: Date.now() + 15_000 };
            if (!await reconcileSyncEventsIfCurrent([event], accepted)) return;
            if (!event.centralAccepted) changed.add(event.locationId);
            event = accepted;
            resumeWaitingAdmissions();
            if (!manager && row.result.status === "pending_approval") await preserveRubberApprovalInCache(queryClient, event, String(row.result.requestId));
            if (await acknowledgeRubberCommand(event, row.result)) {
              if (manager) notifyRubberManagerOutcome(event, managerRetired ? rubberQueueMessage(row)
                : manager === "approve" ? "อนุมัติคำขอแล้ว" : "ดำเนินการกับคำขอแล้ว", !managerRetired);
              const scope = { ownerUserId, locationId: event.locationId };
              try {
                // A discarded command may leave the request pending. Let invalidation refresh it.
                if (manager && confirmed) {
                  await removeRubberBillApprovalRequestFromPendingFeedCache(queryClient, scope, event.payload.targetRequestId,
                    readPurchaseProduct(event.payload.productType));
                  if (row.result.status === "approved" && row.result.operation === "delete" && typeof row.result.billId === "string") {
                    await removeRubberBillFromOperationalFeedCacheByBillId(queryClient, scope, row.result.billId);
                  }
                } else if ((event.operation === "delete" && row.result.status === "synced") || row.result.errorCode === "BILL_ALREADY_DELETED") {
                  await removeConfirmedRubberBillLocally(queryClient, scope, event.id);
                }
              } catch (error) { console.warn("Unable to refresh completed Rubber command cache", error); }
              changed.add(event.locationId);
              void queryClient.invalidateQueries({ queryKey: ["purchaseApprovalHistory", ownerUserId] });
              if (manager === "approve" && row.result.status === "approved" && Array.isArray(row.result.affectedLocationIds)) {
                for (const locationId of row.result.affectedLocationIds) {
                  if (!sameUuid(locationId, event.locationId)) changed.add(locationId.toLowerCase());
                }
              }
            }
            return;
          }
          const correction = row.state === "correction_required";
          const now = Date.now();
          const delay = row.state === "paused" || row.state === "retry_wait"
            ? Math.max(2_000, Math.min(row.errorCode === "CASH_COUNT_PAUSED" ? 900_000 : 30_000, Date.parse(row.nextAttemptAt) - now)) : 2_000;
          const next: CentralEvent = { ...event, centralAccepted: true, status: correction ? "failed" : "pending",
            serverSubmissionAttempted: !correction, failureHttpStatus: correction ? 400 : undefined,
            errorMessage: row.state === "queued" ? "เซิร์ฟเวอร์รับแล้ว รอประมวลผล" : rubberQueueMessage(row),
            nextAttemptAt: now + delay };
          if (await reconcileSyncEventsIfCurrent([event], next)) {
            resumeWaitingAdmissions();
            if (!event.centralAccepted || snapshot.status !== next.status || snapshot.failureHttpStatus !== next.failureHttpStatus) changed.add(event.locationId);
            else if ((event.errorMessage ?? "เซิร์ฟเวอร์รับแล้ว รอประมวลผล") !== next.errorMessage) localStatusChanges.add(event.locationId);
            if (correction) await notifyRubberBackgroundFailure(next);
          }
        } else {
          if (!event.centralAccepted && response.status === 403 && isJsonObject(row)
            && row.errorCode === "PURCHASE_CORRECTION_FORBIDDEN"
            && event.payload.queueAction !== "approve" && event.payload.queueAction !== "cancel"
            && sameUuid(row.commandId, event.payload.commandId) && row.clientTempId === event.id
            && row.operation === event.operation && sameUuid(row.actorUserId, ownerUserId)
            && sameUuid(row.locationId, event.locationId)
            && row.productType === readPurchaseProduct(event.payload.productType)) {
            if (!await canSyncCurrentSession(ownerUserId, event.locationId, { background: true })) return;
            const failed: CentralEvent = { ...event, status: "failed", failureCode: "PURCHASE_CORRECTION_FORBIDDEN",
              failureHttpStatus: 403, serverSubmissionAttempted: false, nextAttemptAt: Number.MAX_SAFE_INTEGER,
              errorMessage: "ไม่มีสิทธิ์ส่งคำสั่งบิลนี้ กรุณาตรวจสิทธิ์แล้วลองใหม่" };
            if (await reconcileSyncEventsIfCurrent([event], failed)) {
              resumeWaitingAdmissions(); changed.add(event.locationId);
            }
            return;
          }
          const matchesRejection = isJsonObject(row)
            && row.commandId === event.payload.commandId && row.clientTempId === event.id;
          const action = event.payload.queueAction;
          if (matchesRejection && !event.centralAccepted && (action === "approve" || action === "cancel")
            && row.queueAction === action && row.targetRequestId === event.payload.targetRequestId) {
            let message;
            if (response.status === 409 && row.errorCode === "REQUEST_CHANGED") {
              message = "คำขอเปลี่ยนแล้ว กรุณาตรวจรายการล่าสุด";
            } else if (response.status === 403 && row.errorCode === "APPROVAL_FORBIDDEN") {
              message = "ไม่มีสิทธิ์จัดการคำขอนี้ กรุณาตรวจรายการล่าสุด";
            } else if (response.status === 403 && action === "approve" && row.errorCode === "APPROVAL_PRICE_LIMIT_EXCEEDED") {
              message = approvalPriceMessage(row.reason);
            }
            if (message) {
              if (await reconcileSyncEventsIfCurrent([event], undefined, true)) {
                resumeWaitingAdmissions();
                changed.add(event.locationId);
                notifyRubberManagerOutcome(event, message, false);
              }
              return;
            }
          }
          if (matchesRejection && [400, 409].includes(response.status) && event.payload.billNumbering !== undefined
            && row.errorCode === "NUMBERING_REJECTED" && row.operation === event.operation) {
            const failed: CentralEvent = { ...event, status: "failed", failureCode: "NUMBERING_REJECTED",
              failureHttpStatus: response.status, nextAttemptAt: Number.MAX_SAFE_INTEGER,
              errorMessage: "เลขบิลไม่ตรงกับทะเบียน กรุณาตรวจสอบกับผู้ดูแลก่อนลองใหม่" };
            if (await reconcileSyncEventsIfCurrent([event], failed)) {
              resumeWaitingAdmissions();
              changed.add(event.locationId);
            }
            return;
          }
          const fscRejected = matchesRejection && row.errorCode === "FSC_REJECTED" && [400, 403, 409].includes(response.status);
          const paymentRejected = matchesRejection && row.errorCode === "PURCHASE_PAYMENT_REJECTED" && response.status === 400;
          if (matchesRejection && !event.centralAccepted && (fscRejected || paymentRejected) && row.operation === event.operation
            && action !== "approve" && action !== "cancel") {
            const failed: CentralEvent = { ...event, status: "failed", failureCode: paymentRejected ? "PURCHASE_PAYMENT_REJECTED" : "FSC_REJECTED",
              failureHttpStatus: response.status, serverSubmissionAttempted: false, nextAttemptAt: Number.MAX_SAFE_INTEGER,
              errorMessage: typeof row.errorMessage === "string" && row.errorMessage.length <= 500 ? row.errorMessage
                : paymentRejected ? "กรุณาตรวจและยืนยันยอดจ่ายกีบใหม่" : "ข้อมูล FSC ไม่ผ่านเงื่อนไข กรุณาแก้ไขบิล" };
            if (await reconcileSyncEventsIfCurrent([event], failed)) {
              if (fscRejected && response.status === 409) {
                try {
                  const bootstrap = await authFetch("/api/lanflow", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
                  const data = bootstrap.ok ? await bootstrap.json() : null;
                  const location = Array.isArray(data?.locations) ? data.locations.find((row: { id?: string }) => row?.id === event.locationId) : null;
                  const settings = parseFscSettings(location?.fscSettings);
                  if (settings) rememberFscSettings(ownerUserId, event.locationId, settings);
                } catch { /* The rejected draft remains available for correction. */ }
              }
              resumeWaitingAdmissions(); changed.add(event.locationId);
            }
            return;
          }
          deferUnconfirmedAdmission();
          const attempts = (event.attempts ?? 0) + 1;
          await reconcileSyncEventsIfCurrent([event], { ...event, attempts,
            nextAttemptAt: Date.now() + Math.min(120_000, 5_000 * 2 ** Math.min(attempts, 5)) } as CentralEvent);
        }
      } catch {
        deferUnconfirmedAdmission();
        await reconcileSyncEventsIfCurrent([event], { ...event, nextAttemptAt: Date.now() + 15_000 } as CentralEvent);
      }
    };
    const running = new Map<CentralEvent, Promise<void>>();
    let failure: unknown;
    for (const event of fairRubberQueueRound(events)) {
      if (aborted) break;
      if ([...running.keys()].some(prior => !independentAdmissions(prior, event))) {
        await Promise.all(running.values());
      }
      if (running.size >= 4) await Promise.race(running.values());
      const task = processEvent(event).catch(error => { failure = error; aborted = true; })
        .finally(() => { running.delete(event); });
      running.set(event, task);
    }
    await Promise.all(running.values());
    if (failure) throw failure;
    const refreshes: Promise<unknown>[] = [];
    for (const locationId of localStatusChanges) {
      if (!changed.has(locationId)) {
        refreshes.push(queryClient.invalidateQueries({ queryKey: ["rubberBillLocalState", ownerUserId, locationId] }));
      }
    }
    for (const locationId of changed) {
      refreshes.push(queryClient.invalidateQueries({ queryKey: ["rubberCentralQueue", ownerUserId, locationId] }));
      refreshes.push(invalidateMoneyFlowLocation(queryClient, { ownerUserId, locationId }));
    }
    // Refetches can outlast the next command. Release the queue after reconciliation.
    void Promise.all(refreshes).catch(error => console.warn("Unable to refresh Rubber queue queries", error));
}
