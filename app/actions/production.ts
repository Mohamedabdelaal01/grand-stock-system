"use server";

import { act } from "@/lib/action";
import { createRestockRequest, setStockTarget } from "@/domain/production/restock";
import { moveInQueue } from "@/domain/production/queue";
import { finishOutside, markOutsideArrived, orderOutsideFromSupplier } from "@/domain/contracts/outside";
import type { z } from "zod";
import {
  advanceProduction,
  cancelProduction,
  createProductionRequest,
  receiveProduction,
  receiptSchema,
  setFactoryInfo,
  setProductionSupplier,
  orderFromSupplier,
  changeDateFromOutside,
  changeDateFromSupplier,
  type ProductionRequestInput,
} from "@/domain/production/service";

export async function createProductionAction(input: ProductionRequestInput) {
  return act((a) => createProductionRequest(a, input));
}
export async function advanceProductionAction(input: { requestId: string; productionRequestId: string; to: "IN_PROGRESS" | "READY"; expectedReadyDate?: string | null }) {
  return act((a) => advanceProduction(a, input));
}
export async function factoryInfoAction(input: { requestId: string; productionRequestId: string; expectedReadyDate?: string | null; factoryNote?: string | null }) {
  return act((a) => setFactoryInfo(a, input));
}
export async function cancelProductionAction(input: { requestId: string; productionRequestId: string; reason: string }) {
  return act((a) => cancelProduction(a, input));
}
export async function receiveProductionAction(input: z.input<typeof receiptSchema>) {
  return act((a) => receiveProduction(a, input));
}
export async function createRestockAction(input: { requestId: string; variantId: string }) {
  return act((a) => createRestockRequest(a, input));
}
export async function setStockTargetAction(input: { requestId: string; variantId: string; target: number | null }) {
  return act((a) => setStockTarget(a, input));
}
export async function moveInQueueAction(input: { requestId: string; productionRequestId: string; to: "UP" | "TOP" }) {
  return act((a) => moveInQueue(a, input));
}
export async function setSupplierAction(input: { requestId: string; productionRequestId: string; supplier: string | null }) {
  return act((a) => setProductionSupplier(a, input));
}
export async function changeDateFromSupplierAction(input: { requestId: string; productionRequestId: string; date: string; reason: string }) {
  return act((a) => changeDateFromSupplier(a, input));
}
/** Gap review 2026-12-22: the same from an upholstery «تصنيع» line's follow-up card. */
export async function changeDateFromOutsideAction(input: { requestId: string; itemId: string; date: string; reason: string }) {
  return act((a) => changeDateFromOutside(a, input));
}
export async function orderFromSupplierAction(input: { requestId: string; productionRequestId: string; supplier?: string | null }) {
  return act((a) => orderFromSupplier(a, input));
}
/** DECISIONS 119: «تصنيع» lines of contracts (made by the old system; they only take factory room). */
export async function orderOutsideAction(input: { requestId: string; itemId: string; supplier: string }) {
  return act((a) => orderOutsideFromSupplier(a, input));
}
export async function finishOutsideAction(input: { requestId: string; itemId: string }) {
  return act((a) => finishOutside(a, input));
}
export async function outsideArrivedAction(input: { requestId: string; itemId: string }) {
  return act((a) => markOutsideArrived(a, input));
}
