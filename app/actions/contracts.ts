"use server";

import { act } from "@/lib/action";
import { prisma } from "@/lib/db";
import { cancelContract, cancelReservation, createContractRequest, decideReservation, previewContract, updatePromisedDate } from "@/domain/contracts/service";
import type { ContractRequestInput } from "@/domain/contracts/schema";
import { approvePartialDelivery, checkDeliveryScan, deliverContract } from "@/domain/contracts/delivery";
import { acceptFreedOffer, dismissFreedOffer } from "@/domain/production/offers";
import { decideFarContract } from "@/domain/contracts/far";
import { decideOutsideDisplay, handOverOutside } from "@/domain/contracts/outside";
import { sendContractShortages } from "@/domain/contracts/shortages";
import { borrowShortageFromDisplay } from "@/domain/contracts/borrow-shortage";
import { resolveColorVariants } from "@/domain/catalog/colors";
import type { ColorPart } from "@/domain/catalog/color-spec";
import { editContract, type EditContractInput } from "@/domain/contracts/edit";
import { promisedDateFloorFor } from "@/domain/contracts/date-floor";

export async function previewContractAction(input: Pick<ContractRequestInput, "lines" | "outside"> & { requestId: string; promisedDeliveryDate?: string | null }) {
  return act((a) => previewContract(prisma, a, input), []);
}
/** Contract, production and opening-balance forms: the model in the typed colours, created on first use. */
export async function resolveColorsAction(input: { requestId: string; modelId: string; colors: (string | ColorPart[])[]; purpose?: "contract" | "production" | "stock" }) {
  return act((a) => resolveColorVariants(a, input), []);
}
export async function createContractAction(input: ContractRequestInput) {
  return act((a) => createContractRequest(a, input));
}
export async function decideReservationAction(input: { requestId: string; reservationId: string; approve: boolean; reason?: string }) {
  return act((a) => decideReservation(a, input));
}
export async function cancelReservationAction(input: { requestId: string; reservationId: string; reason?: string }) {
  return act((a) => cancelReservation(a, input));
}
export async function cancelContractAction(input: { requestId: string; contractId: string; reason: string }) {
  return act((a) => cancelContract(a, input));
}
export async function borrowShortageAction(input: { requestId: string; contractId: string; fromLocationId: string; requirementIds: string[] }) {
  return act((a) => borrowShortageFromDisplay(a, input));
}
export async function checkDeliveryScanAction(input: { requestId: string; contractId: string; scan: string }) {
  return act((a) => checkDeliveryScan(a, input), []);
}
export async function deliverContractAction(input: { requestId: string; contractId: string; unitIds: string[]; byHand?: string[]; handedBy?: string | null; shippedBy?: string | null; outsideIds?: string[] }) {
  return act((a) => deliverContract(a, input));
}
export async function approvePartialDeliveryAction(input: { requestId: string; contractId: string; unitIds: string[]; reason: string }) {
  return act((a) => approvePartialDelivery(a, input));
}
export async function acceptOfferAction(input: { requestId: string; offerId: string }) {
  return act((a) => acceptFreedOffer(a, input));
}
export async function dismissOfferAction(input: { requestId: string; offerId: string }) {
  return act((a) => dismissFreedOffer(a, input));
}
export async function updatePromisedDateAction(input: { requestId: string; contractId: string; date: string; reason: string }) {
  return act((a) => updatePromisedDate(a, input));
}
/** DECISIONS 125: how far forward the date may come (read-only, for the dialog). */
export async function promisedDateFloorAction(input: { contractId: string }) {
  return act((a) => promisedDateFloorFor(a, input.contractId), []);
}
export async function decideFarContractAction(input: { requestId: string; contractId: string; approve: boolean; reason?: string }) {
  return act((a) => decideFarContract(a, input));
}
export async function handOverOutsideAction(input: { requestId: string; contractId: string }) {
  return act((a) => handOverOutside(a, input));
}
/** DECISIONS 126: the company manager's «وافق» / «ارفض» on taking from another showroom's floor. */
export async function decideOutsideDisplayAction(input: { requestId: string; itemId: string; approve: boolean; reason?: string }) {
  return act((a) => decideOutsideDisplay(a, input));
}
export async function sendShortagesAction(input: { requestId: string; contractId: string }) {
  return act((a) => sendContractShortages(a, input));
}
/** Owner 2026-12-21 (DECISIONS 113): «عدّل العقد». */
export async function editContractAction(input: EditContractInput) {
  return act((a) => editContract(a, input));
}
