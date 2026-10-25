import { redirect } from "next/navigation";
import { getCurrentSession } from "@/services/auth/session";
import { AuthorizationError } from "@/services/auth/errors";
import { getMasterDeveloperSession } from "@/services/developer/master-auth";

export function isPlatformSession(session: Awaited<ReturnType<typeof getCurrentSession>>) {
  return Boolean(
    session?.user.memberships.some(
      (membership) =>
        membership.status === "ACTIVE" &&
        membership.role.scope === "PLATFORM" &&
        membership.organization.status === "ACTIVE" &&
        membership.organization.deletedAt === null,
    ),
  );
}

export async function requireMasterDeveloper(options?: { api?: boolean }) {
  // 1. Prioritize Master Developer Session (authoritative for /developer)
  const masterSession = await getMasterDeveloperSession();
  if (masterSession) {
    return {
      id: masterSession.id,
      user: {
        id: masterSession.id,
        name: "Master Developer",
        email: "master@fluxa.dev",
      },
    };
  }

  // 2. Optional Fallback: Platform Admin User Session
  const session = await getCurrentSession();
  if (isPlatformSession(session)) {
    return session!;
  }

  // 3. Unauthorized: Redirect to /developer/login (NOT /login)
  if (options?.api) throw new AuthorizationError();
  redirect("/developer/login");
}

