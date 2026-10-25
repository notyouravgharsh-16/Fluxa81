import fs from 'fs';
let code = fs.readFileSync('services/authorization/guards.ts', 'utf8');

// The file has two places where it checks for the master developer cookie and bypasses organization logic
// Let's replace the whole resolveActiveOrganizationContext function

const regex = /async function resolveActiveOrganizationContext\(\) \{[\s\S]*?\n\}\n\nconst getCachedActiveOrganizationContext/m;

const newFunc = `async function resolveActiveOrganizationContext() {
  const session = await getCurrentSession();

  if (!session) {
    redirect("/login");
  }

  const orgMemberships = session.user.memberships.filter(
    (m) => m.role.scope === "ORGANIZATION" || m.role.scope === "PLATFORM"
  );

  const selectedOrganizationId = await getSelectedOrganizationId();
  let membership = (selectedOrganizationId
    ? orgMemberships.find((item) => item.organizationId === selectedOrganizationId)
    : null) ?? orgMemberships[0];

  if (!membership || membership.organization.status === "SUSPENDED" || membership.organization.deletedAt !== null) {
    redirect("/dashboard?error=forbidden");
  }

  const platformMembership = session.user.memberships.find(
    (item) => item.role.scope === "PLATFORM",
  );
  
  const permissions = collectPermissionKeys(membership);

  const isOrganizationOwner = membership.role.key.toLowerCase() === "organization-owner" || membership.role.key.toLowerCase() === "owner";
  const isAdmin = membership.role.key.toLowerCase() === "admin" || membership.role.key.toLowerCase() === "organization-admin";
  const isEmployee = membership.role.key.toLowerCase() === "employee" || membership.role.key.toLowerCase() === "organization-employee";

  if (isEmployee) {
    permissions.add(ORGANIZATION_PERMISSIONS.QUEUE_READ);
    permissions.add(ORGANIZATION_PERMISSIONS.PRINTERS_READ);
  }

  if (isAdmin || isOrganizationOwner) {
    Object.values(ORGANIZATION_PERMISSIONS).forEach((p) => permissions.add(p));
  }

  return {
    session,
    user: session.user,
    membership,
    organization: membership.organization,
    permissions,
    isPlatformContext: Boolean(platformMembership && !membership),
    platformMembership,
    isOrganizationOwner,
    isAdmin,
  };
}

const getCachedActiveOrganizationContext`;

code = code.replace(regex, newFunc);
fs.writeFileSync('services/authorization/guards.ts', code);
