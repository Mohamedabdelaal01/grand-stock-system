"use server";

import { act } from "@/lib/action";
import { acceptTransfer, cancelTransfer, createTransfer, dispatchTransfer, editTransferItems, finishTransferReceive, receiveTransferAll, receiveTransferScan, rejectTransfer } from "@/domain/transfers/service";
import { approveCount, createCountSession, reopenOrCancelCount, scanCount, setCountQuantity, submitCount, undoCountEntry } from "@/domain/counts/service";
import { addMissingPart, resolveMissingPart, setUnitsBin } from "@/domain/stock/places";
import { addOpeningBalance, addUnitPhotos, changeCondition, markLabelsPrinted, voidUnit, type ConditionAction } from "@/domain/stock/service";

type TransferInput = {
  requestId: string;
  fromLocationId: string;
  toLocationId: string;
  reason?: "DISPLAY" | "DELIVERY" | "REBALANCE" | "RETURN" | null;
  note?: string | null;
  scans?: string[];
  pieces?: { pieceSkuId: string; qty: number }[];
};
export async function createTransferAction(input: TransferInput) {
  return act((a) => createTransfer(a, input));
}
export async function editTransferAction(input: { requestId: string; transferId: string; scan?: string; removeUnitId?: string }) {
  return act((a) => editTransferItems(a, input));
}
export async function dispatchTransferAction(input: { requestId: string; transferId: string }) {
  return act((a) => dispatchTransfer(a, input));
}
export async function receiveTransferScanAction(input: { requestId: string; transferId: string; scan: string }) {
  return act((a) => receiveTransferScan(a, input));
}
export async function finishTransferAction(input: { requestId: string; transferId: string }) {
  return act((a) => finishTransferReceive(a, input));
}
export async function cancelTransferAction(input: { requestId: string; transferId: string }) {
  return act((a) => cancelTransfer(a, input));
}
export async function acceptTransferAction(input: { requestId: string; transferId: string }) {
  return act((a) => acceptTransfer(a, input));
}
export async function rejectTransferAction(input: { requestId: string; transferId: string; reason: string }) {
  return act((a) => rejectTransfer(a, input));
}
export async function receiveTransferAllAction(input: { requestId: string; transferId: string }) {
  return act((a) => receiveTransferAll(a, input));
}

export async function createCountAction(input: { requestId: string; locationId: string; categoryId?: string | null; assignedTo?: string | null; isBlind?: boolean }) {
  return act((a) => createCountSession(a, input));
}
export async function scanCountAction(input: { requestId: string; sessionId: string; scan: string }) {
  return act((a) => scanCount(a, input), []);
}
export async function setCountQuantityAction(input: { requestId: string; sessionId: string; pieceSkuId: string; quantity: number }) {
  return act((a) => setCountQuantity(a, input), []);
}
export async function undoCountAction(input: { requestId: string; entryId: string }) {
  return act((a) => undoCountEntry(a, input), []);
}
export async function submitCountAction(input: { requestId: string; sessionId: string }) {
  return act((a) => submitCount(a, input));
}
export async function approveCountAction(input: { requestId: string; sessionId: string; ignore?: string[] }) {
  return act((a) => approveCount(a, input));
}
export async function reopenCountAction(input: { requestId: string; sessionId: string; to: "OPEN" | "CANCELLED" }) {
  return act((a) => reopenOrCancelCount(a, input));
}

export async function openingBalanceAction(input: {
  requestId: string;
  locationId: string;
  rows: { pieceSkuId: string; qty: number; status?: "IN_STOCK" | "ON_DISPLAY" | "DAMAGED"; photoIds?: string[]; bin?: string | null; missingPart?: string | null }[];
}) {
  return act((a) => addOpeningBalance(a, input));
}
export async function addUnitPhotosAction(input: { requestId: string; unitId: string; photoIds: string[] }) {
  return act((a) => addUnitPhotos(a, input));
}
export async function conditionAction(input: { requestId: string; unitId: string; action: ConditionAction; note?: string | null }) {
  return act((a) => changeCondition(a, input));
}
export async function labelsPrintedAction(input: { requestId: string; unitIds: string[] }) {
  return act((a) => markLabelsPrinted(a, input.unitIds));
}

export async function lookupUnitAction(input: { requestId: string; scan: string }) {
  return act(async () => {
    const { findUnitByScan } = await import("@/domain/queries/units");
    const u = await findUnitByScan(input.scan);
    if (!u) {
      const { DomainError } = await import("@/domain/core/errors");
      throw new DomainError("الكود ده مش متسجل عندنا");
    }
    return { id: u.id };
  }, []);
}
export async function voidUnitAction(input: { requestId: string; unitId: string; reason: string }) {
  return act((a) => voidUnit(a, input));
}

/** DECISIONS 106: warehouse bays and missing parts. */
export async function setUnitsBinAction(input: { requestId: string; unitIds: string[]; bin: string | null }) {
  return act((a) => setUnitsBin(a, input));
}
export async function addMissingPartAction(input: { requestId: string; unitId: string; note: string }) {
  return act((a) => addMissingPart(a, input));
}
/** "اتستكمل" from a ConfirmAction: its optional reason box is the note. */
export async function resolveMissingPartAction(input: { requestId: string; partId: string; reason?: string | null }) {
  return act((a) => resolveMissingPart(a, { requestId: input.requestId, partId: input.partId, note: input.reason }));
}
