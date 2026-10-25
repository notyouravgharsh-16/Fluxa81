import { prisma } from "@/database/client";
import { createAuditLog } from "@/services/audit/log";
import { requireEmployeeContext } from "@/services/employee/employee-service";

export interface PricingSettings {
  bwPrice: number;
  colorPrice: number;
  currency: string;
}

export const DEFAULT_PRICING: PricingSettings = {
  bwPrice: 2,
  colorPrice: 10,
  currency: "INR",
};

/**
 * Gets the pricing settings for a given organization ID.
 */
export async function getOrganizationPricing(organizationId: string): Promise<PricingSettings> {
  if (!organizationId) return DEFAULT_PRICING;

  const settings = await prisma.organizationSettings.findUnique({
    where: { organizationId },
  });

  if (!settings) {
    return DEFAULT_PRICING;
  }

  return {
    bwPrice: settings.bwPrice != null ? Number(settings.bwPrice) : DEFAULT_PRICING.bwPrice,
    colorPrice: settings.colorPrice != null ? Number(settings.colorPrice) : DEFAULT_PRICING.colorPrice,
    currency: settings.currency || DEFAULT_PRICING.currency,
  };
}

/**
 * Updates pricing settings for the active employee's organization.
 */
export async function updateOrganizationPricing(input: {
  bwPrice: number;
  colorPrice: number;
  currency: string;
}) {
  const { session, organization } = await requireEmployeeContext();

  // Validate prices cannot be negative or zero
  if (typeof input.bwPrice !== "number" || isNaN(input.bwPrice) || input.bwPrice <= 0) {
    return { success: false, error: "Black & White price per page must be greater than 0." };
  }
  if (typeof input.colorPrice !== "number" || isNaN(input.colorPrice) || input.colorPrice <= 0) {
    return { success: false, error: "Color price per page must be greater than 0." };
  }

  const validCurrencies = ["INR", "USD", "EUR", "GBP", "AED", "SAR"];
  if (!input.currency || !validCurrencies.includes(input.currency)) {
    return { success: false, error: "Please select a valid currency." };
  }

  const updatedSettings = await prisma.organizationSettings.upsert({
    where: { organizationId: organization.id },
    update: {
      bwPrice: input.bwPrice,
      colorPrice: input.colorPrice,
      currency: input.currency,
    },
    create: {
      organizationId: organization.id,
      bwPrice: input.bwPrice,
      colorPrice: input.colorPrice,
      currency: input.currency,
    },
  });

  // Keep Organization currency field synchronized
  await prisma.organization.update({
    where: { id: organization.id },
    data: { currency: input.currency },
  });

  await createAuditLog({
    organizationId: organization.id,
    actorUserId: session.userId,
    action: "organization.pricing_updated",
    entityType: "OrganizationSettings",
    entityId: updatedSettings.id,
    metadata: {
      bwPrice: input.bwPrice,
      colorPrice: input.colorPrice,
      currency: input.currency,
    },
  });

  return {
    success: true,
    message: "Pricing settings saved successfully.",
    pricing: {
      bwPrice: Number(updatedSettings.bwPrice),
      colorPrice: Number(updatedSettings.colorPrice),
      currency: updatedSettings.currency,
    },
  };
}

/**
 * Resets pricing settings to default (B&W = 2, Color = 10, Currency = INR)
 */
export async function resetOrganizationPricingToDefault() {
  return updateOrganizationPricing(DEFAULT_PRICING);
}

/**
 * Calculates print job cost dynamically based on organization settings.
 */
export async function calculateJobCostForOrg(
  organizationId: string,
  params: { pageCount?: number; copies: number; color: boolean }
): Promise<number> {
  const pricing = await getOrganizationPricing(organizationId);
  const pages = Math.max(1, params.pageCount || 1);
  const rate = params.color ? pricing.colorPrice : pricing.bwPrice;
  return pages * (params.copies || 1) * rate;
}
