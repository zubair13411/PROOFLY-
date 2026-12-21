import type { TransactionCategory } from '../types/workspace';
import type {
  ChecklistItemRecord,
  ChecklistItemStatus,
  ChecklistProgressSummary,
  ChecklistTemplateItem,
} from '../types/evidence';

const CATEGORY_CHECKLIST_TEMPLATES: Record<TransactionCategory, ChecklistTemplateItem[]> = {
  physical_goods: [
    {
      key: 'invoice',
      title: 'Commercial Invoice / Order Confirmation',
      description: 'Itemized order summary matching customer name, SKU/product, and agreed price.',
      required: true,
      category: 'invoice',
    },
    {
      key: 'payment_proof',
      title: 'Payment / Settlement Proof',
      description: 'Gateway capture log, bank transfer confirmation, or paid receipt.',
      required: true,
      category: 'payment_proof',
    },
    {
      key: 'waybill',
      title: 'Courier Waybill / Dispatch Label',
      description: 'Carrier tracking label showing recipient address and shipment handoff.',
      required: true,
      category: 'waybill',
    },
    {
      key: 'delivery_confirmation',
      title: 'Delivery Confirmation (POD)',
      description: 'Carrier delivery scan, signed POD, or courier completion receipt.',
      required: true,
      category: 'delivery_confirmation',
    },
    {
      key: 'photo_proof',
      title: 'Pre-Shipment Packaging Photo',
      description: 'Optional photo of packaged goods and attached label prior to dispatch.',
      required: false,
      category: 'photo_proof',
    },
  ],
  digital_goods: [
    {
      key: 'invoice',
      title: 'Order Invoice / License Receipt',
      description: 'Invoice specifying digital product, quantity, license scope, and price.',
      required: true,
      category: 'invoice',
    },
    {
      key: 'payment_proof',
      title: 'Payment Authorization & Capture Proof',
      description: 'Processor receipt confirming settled payment and billing reference.',
      required: true,
      category: 'payment_proof',
    },
    {
      key: 'delivery_confirmation',
      title: 'Fulfillment / Access Delivery Log',
      description: 'Timestamped download log, license activation proof, or delivery email record.',
      required: true,
      category: 'delivery_confirmation',
    },
    {
      key: 'customer_message',
      title: 'Customer Notice / Terms Confirmation',
      description: 'Optional buyer acknowledgment or onboarding correspondence.',
      required: false,
      category: 'customer_message',
    },
  ],
  service: [
    {
      key: 'contract',
      title: 'Signed Service Agreement / Scope Invoice',
      description: 'Statement of work, engagement contract, or approved service quote.',
      required: true,
      category: 'contract',
    },
    {
      key: 'payment_proof',
      title: 'Payment / Retainer Settlement Proof',
      description: 'Paid invoice receipt or bank settlement confirmation.',
      required: true,
      category: 'payment_proof',
    },
    {
      key: 'delivery_confirmation',
      title: 'Service Completion / Sign-Off Record',
      description: 'Deliverable handoff confirmation, milestone acceptance, or client sign-off.',
      required: true,
      category: 'delivery_confirmation',
    },
    {
      key: 'customer_message',
      title: 'Client Communication Log',
      description: 'Optional written confirmation or approval messages from the customer.',
      required: false,
      category: 'customer_message',
    },
  ],
  wholesale: [
    {
      key: 'invoice',
      title: 'Wholesale Commercial Invoice',
      description: 'Commercial invoice with unit quantities, incoterms, and total value.',
      required: true,
      category: 'invoice',
    },
    {
      key: 'payment_proof',
      title: 'Wire / Settlement Confirmation',
      description: 'Bank remittance advice or cleared payment proof matching invoice reference.',
      required: true,
      category: 'payment_proof',
    },
    {
      key: 'waybill',
      title: 'Bill of Lading / Freight Packing List',
      description: 'Freight dispatch manifest, carton count, and carrier tracking.',
      required: true,
      category: 'waybill',
    },
    {
      key: 'delivery_confirmation',
      title: 'Consignee Receiving Confirmation',
      description: 'Signed warehouse dock receipt or consignee delivery confirmation.',
      required: true,
      category: 'delivery_confirmation',
    },
    {
      key: 'contract',
      title: 'Signed Purchase Order / Contract',
      description: 'Optional countersigned PO or wholesale supply terms.',
      required: false,
      category: 'contract',
    },
  ],
  other: [
    {
      key: 'invoice',
      title: 'Transaction Record / Invoice',
      description: 'Primary commercial invoice or order summary for the transaction.',
      required: true,
      category: 'invoice',
    },
    {
      key: 'payment_proof',
      title: 'Payment Proof',
      description: 'Verified payment capture or receipt matching transaction currency and total.',
      required: true,
      category: 'payment_proof',
    },
    {
      key: 'delivery_confirmation',
      title: 'Fulfillment / Completion Proof',
      description: 'Evidence confirming delivery, handoff, or completion of obligations.',
      required: true,
      category: 'delivery_confirmation',
    },
  ],
};

export function getDefaultChecklistTemplate(
  category: TransactionCategory
): ChecklistTemplateItem[] {
  return CATEGORY_CHECKLIST_TEMPLATES[category] ?? CATEGORY_CHECKLIST_TEMPLATES.other;
}

export function canSetChecklistItemStatus(
  item: Pick<ChecklistItemRecord, 'linkedEvidenceIds' | 'required'>,
  nextStatus: ChecklistItemStatus
): { allowed: boolean; reason?: string } {
  if (nextStatus === 'completed' && item.linkedEvidenceIds.length === 0) {
    return {
      allowed: false,
      reason:
        'Link at least one Evidence Vault file before marking this checklist item completed.',
    };
  }
  if (nextStatus === 'linked_pending_review' && item.linkedEvidenceIds.length === 0) {
    return {
      allowed: false,
      reason: 'Attach an Evidence Vault file first to set linked_pending_review status.',
    };
  }
  return { allowed: true };
}

export function calculateChecklistProgress(
  items: ReadonlyArray<Pick<ChecklistItemRecord, 'required' | 'status'>>
): ChecklistProgressSummary {
  let totalRequired = 0;
  let completedRequired = 0;
  let missingRequiredCount = 0;
  let linkedPendingReviewCount = 0;
  let notApplicableCount = 0;

  for (const item of items) {
    if (item.status === 'linked_pending_review') {
      linkedPendingReviewCount += 1;
    }
    if (item.status === 'not_applicable') {
      notApplicableCount += 1;
    }

    if (item.required && item.status !== 'not_applicable') {
      totalRequired += 1;
      if (item.status === 'completed') {
        completedRequired += 1;
      } else {
        missingRequiredCount += 1;
      }
    }
  }

  const completenessPercent =
    totalRequired > 0 ? Math.round((completedRequired / totalRequired) * 100) : null;

  return {
    totalItems: items.length,
    totalRequired,
    completedRequired,
    missingRequiredCount,
    linkedPendingReviewCount,
    notApplicableCount,
    completenessPercent,
  };
}
