import { getCollections } from "./db";
import type {
  DashboardLead,
  FailedNotificationItem,
  PaymentEventItem,
  PendingLeadItem,
  ProviderDashboardSection,
  ProviderSummary,
  ServiceItem,
} from "./types";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function getServices(): Promise<ServiceItem[]> {
  const { services } = await getCollections();
  const docs = await services.find().sort({ _id: 1 }).toArray();
  return docs.map((doc) => ({ id: doc._id, code: doc.code, name: doc.name }));
}

export async function getProviderSummaries(): Promise<ProviderSummary[]> {
  const { providers, services, assignments } = await getCollections();

  const [providerDocs, serviceDocs, counts] = await Promise.all([
    providers.find().sort({ _id: 1 }).toArray(),
    services.find().sort({ _id: 1 }).toArray(),
    assignments
      .aggregate<{ _id: number; total: number }>([
        { $group: { _id: "$providerId", total: { $sum: 1 } } },
      ])
      .toArray(),
  ]);

  const serviceById = new Map<number, ServiceItem>();
  for (const s of serviceDocs) {
    serviceById.set(s._id, { id: s._id, code: s.code, name: s.name });
  }

  const totalByProvider = new Map<number, number>();
  for (const row of counts) {
    totalByProvider.set(row._id, row.total);
  }

  return providerDocs.map((p) => ({
    id: p._id,
    name: p.name,
    email: p.email,
    isActive: p.isActive,
    subscriptionStatus: p.subscriptionStatus,
    monthlyQuota: p.monthlyQuota,
    usedQuota: p.usedQuota,
    remainingQuota: p.monthlyQuota - p.usedQuota,
    totalLeadsReceived: totalByProvider.get(p._id) ?? 0,
    quotaResetAt: p.quotaResetAt.toISOString(),
    services: p.serviceIds
      .map((id) => serviceById.get(id))
      .filter((s): s is ServiceItem => Boolean(s)),
  }));
}

export async function getDashboardData(options: {
  search?: string;
  serviceCode?: string;
  limit?: number;
  pages?: Record<number, number>;
}): Promise<ProviderDashboardSection[]> {
  const search = (options.search ?? "").trim();
  const serviceCode = (options.serviceCode ?? "").trim();
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 50);
  const pages = options.pages ?? {};

  const { assignments, leads, notifications } = await getCollections();
  const providers = await getProviderSummaries();
  const hasFilter = Boolean(search || serviceCode);
  const safeSearch = search ? new RegExp(escapeRegex(search), "i") : null;

  type ProviderPageMeta = {
    provider: ProviderSummary;
    totalMatchingLeads: number;
    page: number;
    totalPages: number;
    rows: Array<{
      assignmentId: number;
      leadId: number;
      assignedAt: Date;
      lead?: {
        _id: number;
        customerName: string;
        mobileNumber: string;
        city: string;
        serviceCode: string;
        serviceName: string;
        description: string;
      };
    }>;
  };

  let pageItems: ProviderPageMeta[];

  if (!hasFilter) {
    // fetch all 8 providers' assignment pages in parallel
    pageItems = await Promise.all(
      providers.map(async (provider) => {
        const requestedPage = Math.max(pages[provider.id] ?? 1, 1);
        const totalMatchingLeads = provider.totalLeadsReceived;
        const totalPages = Math.max(Math.ceil(totalMatchingLeads / limit), 1);
        const page = Math.min(requestedPage, totalPages);
        const skip = (page - 1) * limit;

        const assignDocs =
          totalMatchingLeads > 0
            ? await assignments
                .find({ providerId: provider.id })
                .sort({ assignedAt: -1, _id: -1 })
                .skip(skip)
                .limit(limit)
                .toArray()
            : [];

        return {
          provider,
          totalMatchingLeads,
          page,
          totalPages,
          rows: assignDocs.map((a) => ({
            assignmentId: a._id,
            leadId: a.leadId,
            assignedAt: a.assignedAt,
          })),
        };
      })
    );
  } else {
    const leadMatch: Record<string, unknown> = {};
    if (serviceCode) {
      leadMatch["lead.serviceCode"] = serviceCode;
    }
    if (safeSearch) {
      leadMatch.$or = [
        { "lead.customerName": safeSearch },
        { "lead.mobileNumber": safeSearch },
        { "lead.city": safeSearch },
        { "lead.description": safeSearch },
      ];
    }

    pageItems = await Promise.all(
      providers.map(async (provider) => {
        const requestedPage = Math.max(pages[provider.id] ?? 1, 1);
        const [facetResult] = await assignments
          .aggregate<{
            count: Array<{ total: number }>;
            items: Array<{
              assignmentId: number;
              assignedAt: Date;
              lead: {
                _id: number;
                customerName: string;
                mobileNumber: string;
                city: string;
                serviceCode: string;
                serviceName: string;
                description: string;
              };
            }>;
          }>([
            { $match: { providerId: provider.id } },
            { $sort: { assignedAt: -1, _id: -1 } },
            {
              $lookup: {
                from: "leads",
                localField: "leadId",
                foreignField: "_id",
                as: "lead",
              },
            },
            { $unwind: "$lead" },
            { $match: leadMatch },
            {
              $facet: {
                count: [{ $count: "total" }],
                items: [
                  { $skip: (requestedPage - 1) * limit },
                  { $limit: limit },
                  {
                    $project: {
                      _id: 0,
                      assignmentId: "$_id",
                      assignedAt: 1,
                      lead: {
                        _id: "$lead._id",
                        customerName: "$lead.customerName",
                        mobileNumber: "$lead.mobileNumber",
                        city: "$lead.city",
                        serviceCode: "$lead.serviceCode",
                        serviceName: "$lead.serviceName",
                        description: "$lead.description",
                      },
                    },
                  },
                ],
              },
            },
          ])
          .toArray();

        const totalMatchingLeads = facetResult?.count[0]?.total ?? 0;
        const totalPages = Math.max(Math.ceil(totalMatchingLeads / limit), 1);
        const page = Math.min(requestedPage, totalPages);

        return {
          provider,
          totalMatchingLeads,
          page,
          totalPages,
          rows: (facetResult?.items ?? []).map((item) => ({
            assignmentId: item.assignmentId,
            leadId: item.lead._id,
            assignedAt: item.assignedAt,
            lead: item.lead,
          })),
        };
      })
    );
  }

  const missingLeadIds = new Set<number>();
  const allAssignmentIds: number[] = [];
  for (const item of pageItems) {
    for (const row of item.rows) {
      allAssignmentIds.push(row.assignmentId);
      if (!row.lead) missingLeadIds.add(row.leadId);
    }
  }

  const [leadDocs, notifDocs] = await Promise.all([
    missingLeadIds.size > 0
      ? leads.find({ _id: { $in: Array.from(missingLeadIds) } }).toArray()
      : Promise.resolve([]),
    allAssignmentIds.length > 0
      ? notifications.find({ leadAssignmentId: { $in: allAssignmentIds } }).toArray()
      : Promise.resolve([]),
  ]);

  const leadById = new Map(leadDocs.map((l) => [l._id, l]));
  const notifByAssignment = new Map(notifDocs.map((n) => [n.leadAssignmentId, n]));

  return pageItems.map((item) => {
    const dashboardLeads: DashboardLead[] = item.rows
      .map((row) => {
        const lead = row.lead ?? leadById.get(row.leadId);
        if (!lead) return null;
        const notif = notifByAssignment.get(row.assignmentId);
        return {
          assignmentId: row.assignmentId,
          leadId: lead._id,
          customerName: lead.customerName,
          mobileNumber: lead.mobileNumber,
          city: lead.city,
          serviceCode: lead.serviceCode,
          serviceName: lead.serviceName,
          description: lead.description,
          assignedAt: row.assignedAt.toISOString(),
          notificationStatus: notif?.status ?? null,
          notificationError: notif?.lastError ?? null,
        };
      })
      .filter((entry): entry is DashboardLead => entry !== null);

    return {
      ...item.provider,
      leads: dashboardLeads,
      totalMatchingLeads: item.totalMatchingLeads,
      page: item.page,
      limit,
      totalPages: item.totalPages,
    };
  });
}

export async function getPendingLeads(): Promise<PendingLeadItem[]> {
  const { leads } = await getCollections();
  const docs = await leads
    .find({ allocationStatus: "pending_allocation" })
    .sort({ createdAt: 1, _id: 1 })
    .toArray();

  return docs.map((doc) => ({
    id: doc._id,
    customerName: doc.customerName,
    mobileNumber: doc.mobileNumber,
    city: doc.city,
    serviceCode: doc.serviceCode,
    serviceName: doc.serviceName,
    pendingReason: doc.pendingReason,
    createdAt: doc.createdAt.toISOString(),
  }));
}

export async function getFailedNotifications(): Promise<FailedNotificationItem[]> {
  const { notifications, providers, leads } = await getCollections();
  const docs = await notifications
    .find({ status: "failed" })
    .sort({ updatedAt: -1, _id: -1 })
    .toArray();

  if (docs.length === 0) return [];

  const providerIds = Array.from(new Set(docs.map((d) => d.providerId)));
  const leadIds = Array.from(new Set(docs.map((d) => d.leadId)));

  const [providerDocs, leadDocs] = await Promise.all([
    providers.find({ _id: { $in: providerIds } }).toArray(),
    leads.find({ _id: { $in: leadIds } }).toArray(),
  ]);

  const providerById = new Map(providerDocs.map((p) => [p._id, p]));
  const leadById = new Map(leadDocs.map((l) => [l._id, l]));

  return docs.map((doc) => {
    const provider = providerById.get(doc.providerId);
    const lead = leadById.get(doc.leadId);
    return {
      id: doc._id,
      leadId: doc.leadId,
      providerId: doc.providerId,
      providerName: provider?.name ?? `Provider #${doc.providerId}`,
      customerName: lead?.customerName ?? "-",
      serviceName: lead?.serviceName ?? "-",
      recipient: doc.recipient,
      attemptCount: doc.attemptCount,
      lastError: doc.lastError,
      updatedAt: doc.updatedAt.toISOString(),
    };
  });
}

export async function getPaymentEvents(limit = 30): Promise<PaymentEventItem[]> {
  const { paymentEvents } = await getCollections();
  const docs = await paymentEvents
    .find()
    .sort({ receivedAt: -1, _id: -1 })
    .limit(limit)
    .toArray();

  return docs.map((doc) => ({
    id: doc._id,
    eventId: doc.eventId,
    orderId: doc.orderId,
    eventType: doc.eventType,
    signatureValid: doc.signatureValid,
    processingStatus: doc.processingStatus,
    message: doc.message,
    receivedAt: doc.receivedAt.toISOString(),
  }));
}
