import type { ChecklistItemRecord, ChecklistItemStatus } from '../../types/evidence';
import { DEMO_WORKSPACE_ID } from '../demoRuntimeGuard';
import { VITTORE_EVIDENCE } from './evidence';
import { VITTORE_TRANSACTIONS } from './transactions';

function buildChecklists(): ChecklistItemRecord[] {
  const items: ChecklistItemRecord[] = [];
  const evByTx = new Map<string, typeof VITTORE_EVIDENCE>();
  for (const ev of VITTORE_EVIDENCE) {
    if (ev.isRedactedDerivative) continue;
    for (const txId of ev.transactionIds) {
      const list = evByTx.get(txId) ?? [];
      list.push(ev);
      evByTx.set(txId, list);
    }
  }

  for (const tx of VITTORE_TRANSACTIONS) {
    const linked = evByTx.get(tx.id) ?? [];
    const invoice = linked.find((e) => e.category === 'invoice');
    const payment = linked.find((e) => e.category === 'payment_proof' || e.category === 'receipt');
    const delivery = linked.find(
      (e) => e.category === 'delivery_confirmation' || e.category === 'waybill'
    );
    const agreementOrSupport = linked.find(
      (e) => e.category === 'contract' || e.category === 'refund_proof' || e.category === 'photo_proof'
    );

    const isDigitalOrService =
      tx.transactionCategory === 'digital_goods' || tx.transactionCategory === 'service';
    const isFailedPayment = tx.paymentStatus === 'failed';

    const specs: Array<{
      suffix: string;
      title: string;
      description: string;
      category: ChecklistItemRecord['category'];
      required: boolean;
      status: ChecklistItemStatus;
      linkedIds: string[];
    }> = [
      {
        suffix: 'invoice',
        title: 'Commercial Invoice',
        description: `Verified invoice record matching ${tx.invoiceNumber || tx.transactionReference}.`,
        category: 'invoice',
        required: true,
        status: invoice
          ? invoice.reviewStatus === 'verified'
            ? 'completed'
            : 'linked_pending_review'
          : 'missing',
        linkedIds: invoice ? [invoice.id] : [],
      },
      {
        suffix: 'payment',
        title: 'Payment Settlement Proof',
        description: isFailedPayment
          ? 'Gateway payment failed; awaiting valid replacement capture or formal void record.'
          : tx.paymentStatus === 'partially_paid'
          ? 'Partial payment recorded; remaining balance proof required.'
          : `Verified payment clearing receipt for ${tx.paymentMethod || 'merchant checkout'}.`,
        category: 'payment_proof',
        required: true,
        status: isFailedPayment
          ? 'missing'
          : tx.paymentStatus === 'partially_paid'
          ? 'linked_pending_review'
          : payment && payment.reviewStatus === 'verified'
          ? 'completed'
          : payment
          ? 'linked_pending_review'
          : 'missing',
        linkedIds: payment ? [payment.id] : [],
      },
      {
        suffix: 'delivery',
        title: isDigitalOrService ? 'Fulfillment / Service Acceptance' : 'Courier Waybill & Delivery Proof',
        description: isDigitalOrService
          ? 'Digital delivery or service commissioning acceptance log.'
          : 'Courier dispatch manifest and signed recipient POD.',
        category: isDigitalOrService ? 'contract' : 'delivery_confirmation',
        required: !isFailedPayment,
        status: isFailedPayment
          ? 'not_applicable'
          : tx.id === 'VIT-TXN-012'
          ? 'linked_pending_review'
          : delivery
          ? delivery.reviewStatus === 'verified'
            ? 'completed'
            : 'linked_pending_review'
          : agreementOrSupport
          ? 'completed'
          : 'missing',
        linkedIds: delivery ? [delivery.id] : agreementOrSupport ? [agreementOrSupport.id] : [],
      },
    ];

    for (const s of specs) {
      items.push({
        id: `CHK-${tx.id}-${s.suffix}`,
        workspaceId: DEMO_WORKSPACE_ID,
        transactionId: tx.id,
        title: s.title,
        description: s.description,
        required: s.required,
        category: s.category,
        status: s.status,
        linkedEvidenceIds: s.linkedIds,
        createdAt: tx.createdAt,
        updatedAt: tx.updatedAt,
        createdBy: tx.createdBy,
        completedAt: s.status === 'completed' ? tx.updatedAt : null,
        completedBy: s.status === 'completed' ? 'demo_uid_ayesha' : null,
      });
    }
  }

  return items;
}

export const VITTORE_CHECKLIST_ITEMS: ChecklistItemRecord[] = buildChecklists();
