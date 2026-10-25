export const dynamic = "force-dynamic";

import { requireEmployeeContext } from "@/services/employee/employee-service";
import { getOrganizationPricing, DEFAULT_PRICING } from "@/services/pricing/pricing-service";
import { EmployeePortalLayout } from "@/layouts/employee-portal-layout";
import { EmployeePricingClient } from "@/components/employee/employee-pricing-client";

export default async function EmployeePricingPage() {
  try {
    const { user, membership, organization } = await requireEmployeeContext();
    const pricing = await getOrganizationPricing(organization.id);

    return (
      <EmployeePortalLayout
        profile={{
          user: { name: user.name, email: user.email },
          organization: { name: organization.name },
          role: { name: membership?.role?.name || "Employee" },
        }}
      >
        <EmployeePricingClient initialPricing={pricing} />
      </EmployeePortalLayout>
    );
  } catch {
    return (
      <EmployeePortalLayout>
        <EmployeePricingClient initialPricing={DEFAULT_PRICING} />
      </EmployeePortalLayout>
    );
  }
}

