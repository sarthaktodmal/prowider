export type ServiceItem = {
  id: number;
  code: string;
  name: string;
};

export type ProviderSummary = {
  id: number;
  name: string;
  email: string;
  isActive: boolean;
  subscriptionStatus: "inactive" | "active";
  monthlyQuota: number;
  usedQuota: number;
  remainingQuota: number;
  totalLeadsReceived: number;
  quotaResetAt: string;
  services: ServiceItem[];
};

export type DashboardLead = {
  assignmentId: number;
  leadId: number;
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceCode: string;
  serviceName: string;
  description: string;
  assignedAt: string;
  notificationStatus: "pending" | "sent" | "failed" | null;
  notificationError: string | null;
};

export type ProviderDashboardSection = ProviderSummary & {
  leads: DashboardLead[];
  totalMatchingLeads: number;
  page: number;
  limit: number;
  totalPages: number;
};

export type PendingLeadItem = {
  id: number;
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceCode: string;
  serviceName: string;
  pendingReason: string | null;
  createdAt: string;
};

export type FailedNotificationItem = {
  id: number;
  leadId: number;
  providerId: number;
  providerName: string;
  customerName: string;
  serviceName: string;
  recipient: string;
  attemptCount: number;
  lastError: string | null;
  updatedAt: string;
};

export type PaymentEventItem = {
  id: number;
  eventId: string | null;
  orderId: string | null;
  eventType: string;
  signatureValid: boolean;
  processingStatus: string;
  message: string | null;
  receivedAt: string;
};
