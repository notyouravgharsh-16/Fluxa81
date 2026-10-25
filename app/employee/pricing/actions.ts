"use server";

import { revalidatePath } from "next/cache";
import {
  updateOrganizationPricing,
  resetOrganizationPricingToDefault,
} from "@/services/pricing/pricing-service";

export async function updatePricingAction(input: {
  bwPrice: number;
  colorPrice: number;
  currency: string;
}) {
  const result = await updateOrganizationPricing(input);
  if (result.success) {
    revalidatePath("/employee/pricing");
    revalidatePath("/employee");
    revalidatePath("/customer");
  }
  return result;
}

export async function resetPricingAction() {
  const result = await resetOrganizationPricingToDefault();
  if (result.success) {
    revalidatePath("/employee/pricing");
    revalidatePath("/employee");
    revalidatePath("/customer");
  }
  return result;
}
