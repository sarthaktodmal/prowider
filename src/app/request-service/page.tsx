import RequestForm from "@/components/RequestForm";
import { getServices } from "@/lib/dashboard";

export const dynamic = "force-dynamic";

export default async function RequestServicePage() {
  let services = [
    { id: 1, code: "service_1", name: "Service 1" },
    { id: 2, code: "service_2", name: "Service 2" },
    { id: 3, code: "service_3", name: "Service 3" },
  ];
  let dbError: string | null = null;

  try {
    const dbServices = await getServices();
    if (dbServices.length > 0) {
      services = dbServices;
    }
  } catch {
    dbError = "Database is currently unreachable. Configure MONGODB_URI and run npm run db:setup.";
  }

  return (
    <div>
      <h1>Request a Service</h1>
      <p className="muted">
        Submit an enquiry without logging in. Duplicate enquiries for the same mobile number and service are blocked.
      </p>
      {dbError && <div className="notice notice-error">{dbError}</div>}
      <RequestForm services={services} />
    </div>
  );
}
