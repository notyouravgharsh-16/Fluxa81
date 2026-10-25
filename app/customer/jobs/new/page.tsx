export const dynamic = 'force-dynamic';
import { CustomerUploadWorkspace } from "@/components/customer/customer-upload-workspace";
import { CustomerPortalLayout } from "@/layouts/customer-portal-layout";
import { createPrintJobAction } from "@/services/print-jobs/actions";
import { requireCustomerContext } from "@/services/customer/customer-service";
import { getOrganizationPricing } from "@/services/pricing/pricing-service";

export default async function NewCustomerPrintJobPage() {
  const { organization } = await requireCustomerContext();
  const pricing = await getOrganizationPricing(organization.id);

  return (
    <CustomerPortalLayout>
      <CustomerUploadWorkspace 
        createAction={createPrintJobAction} 
        pricing={pricing} 
        organizationId={organization.id}
      />
    </CustomerPortalLayout>
  );
}
