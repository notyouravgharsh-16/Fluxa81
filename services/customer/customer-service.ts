import { redirect } from "next/navigation";
import { getCurrentSession } from "@/services/auth/session";
import { prisma } from "@/database/client";

import { cookies } from "next/headers";
import { ACTIVE_ORGANIZATION_COOKIE_NAME } from "@/services/organizations/context";

export async function requireCustomerContext() {
  const session = await getCurrentSession();
  if (!session || !session.user) {
    redirect("/login?portal=customer&next=/customer");
  }

  const cookieStore = await cookies();
  const selectedOrgId = cookieStore.get(ACTIVE_ORGANIZATION_COOKIE_NAME)?.value;

  // Find the membership for the selected organization, or fallback to first active customer membership
  let customerMembership = selectedOrgId
    ? session.user.memberships.find((m) => m.organizationId === selectedOrgId && m.status === "ACTIVE")
    : null;

  if (!customerMembership) {
    customerMembership =
      session.user.memberships.find(
        (m) =>
          m.status === "ACTIVE" &&
          (m.role?.scope === "CUSTOMER" || m.role?.key === "customer" || m.role?.key === "customer-user" || m.role?.scope === "PLATFORM")
      ) ??
      session.user.memberships.find((m) => m.status === "ACTIVE" && m.organization?.status === "ACTIVE") ??
      session.user.memberships[0];
  }

  let organization = customerMembership?.organization;

  if (!organization || organization.status === "SUSPENDED" || organization.deletedAt !== null) {
    redirect("/login?portal=customer&error=service_unavailable");
  }

  return { 
    session, 
    user: session.user,
    membership: customerMembership || null, 
    organization 
  };
}

export async function getCustomerProfile() {
  const { user, membership, organization } = await requireCustomerContext();
  return { user, membership, organization };
}
