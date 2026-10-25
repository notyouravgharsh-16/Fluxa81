export const dynamic = 'force-dynamic';

import { DeveloperPortalLayout } from "@/layouts/developer-portal-layout";
import { ConnectorInstallerClient } from "@/components/developer/connector-installer-client";

export default function ConnectorInstallerPage() {
  return (
    <DeveloperPortalLayout>
      <ConnectorInstallerClient />
    </DeveloperPortalLayout>
  );
}
