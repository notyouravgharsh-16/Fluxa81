"use server";

import { redirect } from "next/navigation";
import {
  createRoleSchema,
  inviteMemberSchema,
  updateMembershipSchema,
  updateRoleSchema,
} from "@/features/organizations/member-schemas";
import {
  organizationCreateSchema,
  organizationSettingsSchema,
  organizationSwitchSchema,
  organizationUpdateSchema,
} from "@/features/organizations/schemas";
import { createAuditLog } from "@/services/audit/log";
import { getCurrentSession } from "@/services/auth/session";
import { getUserRoleProfile } from "@/services/auth/rbac";
import { setActiveOrganizationId } from "@/services/organizations/context";
import {
  acceptOrganizationInvitation,
  inviteOrganizationMember,
  resendOrganizationInvitation,
  revokeOrganizationInvitation,
} from "@/services/organizations/invitations";
import {
  restoreOrganizationMembership,
  updateOrganizationMembership,
} from "@/services/organizations/members";
import {
  archiveOrganization,
  createOrganizationForCurrentUser,
  requireOrganizationAccess,
  updateOrganization,
  updateOrganizationSettings,
} from "@/services/organizations/organization-service";
import { createOrganizationRole, updateOrganizationRole } from "@/services/organizations/roles";
import { prisma } from "@/database/client";
import { revalidatePath } from "next/cache";

export async function updateOrganizationEnterpriseSettingsAction(formData: FormData) {
  const organizationId = formData.get("organizationId") as string;

  const { session } = await requireOrganizationAccess(organizationId);

  const displayName = formData.get("displayName") as string;
  const supportEmail = formData.get("supportEmail") as string;
  const supportPhone = formData.get("supportPhone") as string;
  const currency = (formData.get("currency") as string) || "INR";
  const timezone = (formData.get("timezone") as string) || "UTC";

  // Parse metadata JSON
  const rawMetadata = formData.get("metadata") as string;
  let metadata: any = {};
  try {
    if (rawMetadata) {
      metadata = JSON.parse(rawMetadata);
    }
  } catch (e) {
    console.error("Failed to parse metadata JSON", e);
  }

  // Update Organization timezone
  await prisma.organization.update({
    where: { id: organizationId },
    data: { timezone },
  });

  // Update Settings
  const settings = await prisma.organizationSettings.upsert({
    where: { organizationId },
    update: {
      displayName: displayName || null,
      supportEmail: supportEmail || null,
      supportPhone: supportPhone || null,
      currency,
      metadata: metadata,
      latitude: formData.get("latitude") ? Number(formData.get("latitude")) : null,
      longitude: formData.get("longitude") ? Number(formData.get("longitude")) : null,
      locationAccuracy: formData.get("locationAccuracy") ? Number(formData.get("locationAccuracy")) : null,
      locationSource: formData.get("locationSource") as any || null,
      locationVerifiedAt: formData.get("locationVerifiedAt") ? new Date(formData.get("locationVerifiedAt") as string) : null,
    },
    create: {
      organizationId,
      displayName: displayName || null,
      supportEmail: supportEmail || null,
      supportPhone: supportPhone || null,
      currency,
      metadata: metadata,
      latitude: formData.get("latitude") ? Number(formData.get("latitude")) : null,
      longitude: formData.get("longitude") ? Number(formData.get("longitude")) : null,
      locationAccuracy: formData.get("locationAccuracy") ? Number(formData.get("locationAccuracy")) : null,
      locationSource: formData.get("locationSource") as any || null,
      locationVerifiedAt: formData.get("locationVerifiedAt") ? new Date(formData.get("locationVerifiedAt") as string) : null,
    },
  });

  await createAuditLog({
    organizationId,
    actorUserId: session.userId,
    action: "organization.enterprise_settings_updated",
    entityType: "OrganizationSettings",
    entityId: settings.id,
    metadata: { displayName, currency, timezone },
  });

  revalidatePath("/organization/settings");
  return { success: true };
}

export async function managePrinterAction(formData: FormData) {
  const organizationId = formData.get("organizationId") as string;
  const { session } = await requireOrganizationAccess(organizationId);

  const action = formData.get("action") as string;
  const printerId = formData.get("printerId") as string;

  if (action === "rename") {
    const name = formData.get("name") as string;
    await prisma.printer.update({
      where: { id: printerId, organizationId },
      data: { name },
    });
    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "printer.renamed",
      entityType: "Printer",
      entityId: printerId,
      metadata: { name },
    });
  } else if (action === "remove") {
    await prisma.printer.update({
      where: { id: printerId, organizationId },
      data: { deletedAt: new Date(), status: "OFFLINE" },
    });
    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "printer.removed",
      entityType: "Printer",
      entityId: printerId,
    });
  } else if (action === "makeDefault") {
    await prisma.$transaction([
      prisma.printer.updateMany({
        where: { organizationId },
        data: { isDefault: false },
      }),
      prisma.printer.update({
        where: { id: printerId, organizationId },
        data: { isDefault: true },
      }),
    ]);
    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "printer.default_set",
      entityType: "Printer",
      entityId: printerId,
    });
  } else if (action === "testPrint") {
    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "printer.test_print_triggered",
      entityType: "Printer",
      entityId: printerId,
      metadata: { status: "SUCCESS" },
    });
  }

  revalidatePath("/printers");
  revalidatePath("/organization/settings");
  return { success: true };
}

export async function manageEmployeeAction(formData: FormData) {
  const organizationId = formData.get("organizationId") as string;
  const { session } = await requireOrganizationAccess(organizationId);

  const action = formData.get("action") as string;
  const membershipId = formData.get("membershipId") as string;

  if (action === "deactivate") {
    await prisma.membership.update({
      where: { id: membershipId, organizationId },
      data: { status: "SUSPENDED" },
    });
    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "membership.deactivated",
      entityType: "Membership",
      entityId: membershipId,
    });
  } else if (action === "reactivate") {
    await prisma.membership.update({
      where: { id: membershipId, organizationId },
      data: { status: "ACTIVE" },
    });
    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "membership.reactivated",
      entityType: "Membership",
      entityId: membershipId,
    });
  } else if (action === "changeRole") {
    const roleId = formData.get("roleId") as string;
    await prisma.membership.update({
      where: { id: membershipId, organizationId },
      data: { roleId },
    });
    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "membership.role_changed",
      entityType: "Membership",
      entityId: membershipId,
      metadata: { roleId },
    });
  } else if (action === "resetAccess") {
    await prisma.membership.update({
      where: { id: membershipId, organizationId },
      data: { status: "ACTIVE" },
    });
    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "membership.access_reset",
      entityType: "Membership",
      entityId: membershipId,
    });
  }

  revalidatePath("/organization/members");
  revalidatePath("/organization/settings");
  return { success: true };
}

export async function manageApiKeysAction(formData: FormData) {
  const organizationId = formData.get("organizationId") as string;
  const { session } = await requireOrganizationAccess(organizationId);

  const action = formData.get("action") as string;

  if (action === "create") {
    const name = formData.get("name") as string || "Default Token";
    const key = "flx_" + Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
    const expiresDays = parseInt(formData.get("expiresDays") as string || "30", 10);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + expiresDays);

    const apiKey = await prisma.organizationApiKey.create({
      data: {
        organizationId,
        name,
        key,
        expiresAt,
      },
    });

    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "apikey.created",
      entityType: "OrganizationApiKey",
      entityId: apiKey.id,
      metadata: { name, expiresDays },
    });
  } else if (action === "revoke") {
    const keyId = formData.get("keyId") as string;
    await prisma.organizationApiKey.delete({
      where: { id: keyId, organizationId },
    });
    await createAuditLog({
      organizationId,
      actorUserId: session.userId,
      action: "apikey.revoked",
      entityType: "OrganizationApiKey",
      entityId: keyId,
    });
  }

  revalidatePath("/organization/settings");
  return { success: true };
}

export async function cleanupStorageAction(formData: FormData) {
  const organizationId = formData.get("organizationId") as string;
  const { session } = await requireOrganizationAccess(organizationId);

  // Soft delete / clear cancel/draft jobs
  const result = await prisma.printJob.deleteMany({
    where: {
      organizationId,
      status: { in: ["DRAFT", "CANCELLED", "FAILED"] },
    },
  });

  await createAuditLog({
    organizationId,
    actorUserId: session.userId,
    action: "organization.storage_cleanup",
    entityType: "Organization",
    entityId: organizationId,
    metadata: { count: result.count },
  });

  revalidatePath("/organization/settings");
  return { success: true, count: result.count };
}

function optionalString(value: FormDataEntryValue | null) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export async function onboardOrganizationAction(formData: FormData) {
  const parsed = organizationCreateSchema.safeParse({
    name: formData.get("name"),
    slug: formData.get("slug"),
    timezone: optionalString(formData.get("timezone")) ?? "UTC",
    currency: optionalString(formData.get("currency")) ?? "USD",
  });

  if (!parsed.success) redirect("/onboarding/organization?error=invalid_input");

  await createOrganizationForCurrentUser(parsed.data);
  redirect("/organization");
}

export async function createOrganizationAction(formData: FormData) {
  const parsed = organizationCreateSchema.safeParse({
    name: formData.get("name"),
    slug: formData.get("slug"),
    timezone: optionalString(formData.get("timezone")) ?? "UTC",
    currency: optionalString(formData.get("currency")) ?? "USD",
  });

  if (!parsed.success) redirect("/organization/settings?error=invalid_input");

  await createOrganizationForCurrentUser(parsed.data);
  redirect("/organization");
}

export async function updateOrganizationAction(formData: FormData) {
  const parsed = organizationUpdateSchema.safeParse({
    organizationId: formData.get("organizationId"),
    name: optionalString(formData.get("name")),
    slug: optionalString(formData.get("slug")),
    timezone: optionalString(formData.get("timezone")),
    currency: optionalString(formData.get("currency")),
  });

  if (!parsed.success) redirect("/organization/settings?error=invalid_organization");

  await updateOrganization(parsed.data);
  redirect("/organization/settings?updated=organization");
}

export async function updateOrganizationSettingsAction(formData: FormData) {
  const parsed = organizationSettingsSchema.safeParse({
    organizationId: formData.get("organizationId"),
    displayName: formData.get("displayName"),
    supportEmail: formData.get("supportEmail"),
    supportPhone: formData.get("supportPhone"),
    currency: optionalString(formData.get("currency")) ?? "INR",
  });

  if (!parsed.success) {
    console.error("Validation failed:", parsed.error);
    redirect("/organization/settings?error=invalid_settings");
  }

  await updateOrganizationSettings(parsed.data);
  redirect("/organization/settings?updated=settings");
}

export async function archiveOrganizationAction(formData: FormData) {
  const organizationId = formData.get("organizationId");

  if (typeof organizationId !== "string" || !organizationId) {
    redirect("/organization/settings?error=invalid_organization");
  }

  await archiveOrganization(organizationId);
  redirect("/dashboard");
}

export async function switchOrganizationAction(formData: FormData) {
  const parsed = organizationSwitchSchema.safeParse({
    organizationId: formData.get("organizationId"),
  });

  if (!parsed.success) redirect("/organization?error=invalid_organization");

  const { session } = await requireOrganizationAccess(parsed.data.organizationId);
  await setActiveOrganizationId(parsed.data.organizationId);
  await createAuditLog({
    organizationId: parsed.data.organizationId,
    actorUserId: session.userId,
    action: "organization.switched",
    entityType: "Organization",
    entityId: parsed.data.organizationId,
  });

  redirect("/organization");
}

export async function requireOrganizationOrRedirect() {
  const sessionData = await getCurrentSession();
  if (!sessionData) redirect("/login?portal=organization");
  if (sessionData.user.memberships.length === 0) redirect("/onboarding/organization");

  const profile = getUserRoleProfile(sessionData.user);
  if (!profile.isOrgAdmin && !profile.isDeveloper) {
    redirect("/dashboard?error=forbidden");
  }

  return { session: sessionData.session, user: sessionData.user };
}

export async function inviteMemberAction(formData: FormData) {
  const parsed = inviteMemberSchema.safeParse({
    email: formData.get("email"),
    roleId: formData.get("roleId"),
    expiresInDays: formData.get("expiresInDays") ?? 7,
  });
  if (!parsed.success) redirect("/organization/invitations?error=invalid_invitation");
  await inviteOrganizationMember(parsed.data);
  redirect("/organization/invitations?created=1");
}

export async function resendInvitationAction(formData: FormData) {
  const invitationId = formData.get("invitationId");
  if (typeof invitationId !== "string")
    redirect("/organization/invitations?error=invalid_invitation");
  await resendOrganizationInvitation(invitationId);
  redirect("/organization/invitations?resent=1");
}

export async function revokeInvitationAction(formData: FormData) {
  const invitationId = formData.get("invitationId");
  if (typeof invitationId !== "string")
    redirect("/organization/invitations?error=invalid_invitation");
  await revokeOrganizationInvitation(invitationId);
  redirect("/organization/invitations?revoked=1");
}

export async function acceptInvitationAction(formData: FormData) {
  const token = formData.get("token");
  if (typeof token !== "string") redirect("/organization?error=invalid_invitation");
  await acceptOrganizationInvitation(token);
  redirect("/organization?accepted_invitation=1");
}

export async function updateMembershipAction(formData: FormData) {
  const parsed = updateMembershipSchema.safeParse({
    membershipId: formData.get("membershipId"),
    roleId: formData.get("roleId"),
    status: formData.get("status"),
  });
  if (!parsed.success) redirect("/organization/members?error=invalid_membership");
  await updateOrganizationMembership(parsed.data);
  redirect(`/organization/members/${parsed.data.membershipId}?updated=1`);
}

export async function restoreMembershipAction(formData: FormData) {
  const membershipId = formData.get("membershipId");
  if (typeof membershipId !== "string") redirect("/organization/members?error=invalid_membership");
  await restoreOrganizationMembership(membershipId);
  redirect(`/organization/members/${membershipId}?restored=1`);
}

export async function createRoleAction(formData: FormData) {
  const parsed = createRoleSchema.safeParse({
    name: formData.get("name"),
    key: formData.get("key"),
    description: formData.get("description"),
    permissions: formData.getAll("permissions"),
  });
  if (!parsed.success) redirect("/organization/roles?error=invalid_role");
  await createOrganizationRole(parsed.data);
  redirect("/organization/roles?created=1");
}

export async function updateRoleAction(formData: FormData) {
  const parsed = updateRoleSchema.safeParse({
    roleId: formData.get("roleId"),
    name: formData.get("name"),
    key: formData.get("key"),
    description: formData.get("description"),
    permissions: formData.getAll("permissions"),
  });
  if (!parsed.success) redirect("/organization/roles?error=invalid_role");
  await updateOrganizationRole(parsed.data);
  redirect("/organization/roles?updated=1");
}
