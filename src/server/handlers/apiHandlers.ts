import { z } from 'zod';
import { BLUEPRINT_LIMITS } from '../../utils/transactionValidation';
import { calculateLineTotalMinor, isValidCurrencyCode, majorToMinor } from '../../utils/money';
import { evaluateStatusConsistency } from '../../utils/transactionStatus';
import {
  EVIDENCE_FILE_TOO_LARGE_CODE,
  MAX_EVIDENCE_FILE_BYTES,
} from '../../utils/evidenceSizePolicy';
import {
  EVIDENCE_BLUEPRINT_LIMITS,
  validateEvidenceFile,
  validateEvidenceMetadataInput,
} from '../../utils/evidenceValidation';
import { validateComplaintInput } from '../../utils/complaintIntelligence';
import { validateRelationshipCreation } from '../../utils/relationshipValidation';
import { getSanitizedConfigHealth } from '../envConfig';
import type { VerifiedCaller } from '../firebaseTokenVerifier';

export interface ApiResponsePayload {
  status: number;
  body: Record<string, unknown>;
}

const TransactionPayloadSchema = z.object({
  workspaceId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN),
  transactionReference: z
    .string()
    .min(BLUEPRINT_LIMITS.TX_REF_MIN)
    .max(BLUEPRINT_LIMITS.TX_REF_MAX)
    .regex(BLUEPRINT_LIMITS.TX_REF_PATTERN),
  transactionCategory: z.enum([
    'physical_goods',
    'digital_goods',
    'service',
    'wholesale',
    'other',
  ]),
  customerName: z
    .string()
    .min(BLUEPRINT_LIMITS.CUSTOMER_NAME_MIN)
    .max(BLUEPRINT_LIMITS.CUSTOMER_NAME_MAX),
  customerEmail: z.string().email().max(BLUEPRINT_LIMITS.CUSTOMER_EMAIL_MAX).optional().or(z.literal('')),
  customerPhone: z.string().max(BLUEPRINT_LIMITS.CUSTOMER_PHONE_MAX).optional().or(z.literal('')),
  orderReference: z.string().max(BLUEPRINT_LIMITS.OPTIONAL_REF_MAX).optional().or(z.literal('')),
  invoiceNumber: z.string().max(BLUEPRINT_LIMITS.OPTIONAL_REF_MAX).optional().or(z.literal('')),
  paymentReference: z.string().max(BLUEPRINT_LIMITS.OPTIONAL_REF_MAX).optional().or(z.literal('')),
  courierTrackingNumber: z.string().max(BLUEPRINT_LIMITS.OPTIONAL_REF_MAX).optional().or(z.literal('')),
  customerReference: z.string().max(BLUEPRINT_LIMITS.OPTIONAL_REF_MAX).optional().or(z.literal('')),
  sellerReference: z.string().max(BLUEPRINT_LIMITS.OPTIONAL_REF_MAX).optional().or(z.literal('')),
  productOrService: z
    .string()
    .min(BLUEPRINT_LIMITS.PRODUCT_MIN)
    .max(BLUEPRINT_LIMITS.PRODUCT_MAX),
  description: z.string().max(BLUEPRINT_LIMITS.DESCRIPTION_MAX).optional().or(z.literal('')),
  quantity: z.number().positive().max(1_000_000),
  unitPriceMajor: z.string().min(1).max(24),
  currency: z.string().length(3).regex(BLUEPRINT_LIMITS.CURRENCY_PATTERN),
  orderDate: z.string().regex(BLUEPRINT_LIMITS.ORDER_DATE_PATTERN),
  paymentMethod: z.string().max(BLUEPRINT_LIMITS.PAYMENT_METHOD_MAX).optional().or(z.literal('')),
  paymentStatus: z.enum([
    'unpaid',
    'pending',
    'partially_paid',
    'paid',
    'refunded',
    'partially_refunded',
    'failed',
  ]),
  deliveryStatus: z.enum([
    'not_applicable',
    'pending',
    'processing',
    'shipped',
    'delivered',
    'failed',
    'returned',
  ]),
  transactionStatus: z.enum(['draft', 'open', 'completed', 'disputed', 'cancelled']),
  notes: z.string().max(BLUEPRINT_LIMITS.NOTES_MAX).optional().or(z.literal('')),
});

export function handleHealthCheck(): ApiResponsePayload {
  return {
    status: 200,
    body: {
      ok: true,
      service: 'proofly-api',
      timestamp: new Date().toISOString(),
      config: getSanitizedConfigHealth(),
    },
  };
}

export async function handleVerifySession(params: {
  authHeader: string | undefined;
  verifyToken: (header: string | undefined) => Promise<VerifiedCaller>;
}): Promise<ApiResponsePayload> {
  try {
    const caller = await params.verifyToken(params.authHeader);
    return {
      status: 200,
      body: {
        authenticated: true,
        uid: caller.uid,
        email: caller.email,
        emailVerified: caller.emailVerified,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unauthorized';
    return {
      status: 401,
      body: {
        error: msg.startsWith('UNAUTHORIZED:') ? msg.replace('UNAUTHORIZED: ', '') : 'Invalid or expired authentication token.',
      },
    };
  }
}

export async function handleValidateTransactionPayload(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  verifyToken: (header: string | undefined) => Promise<VerifiedCaller>;
}): Promise<ApiResponsePayload> {
  let caller: VerifiedCaller;
  try {
    caller = await params.verifyToken(params.authHeader);
  } catch {
    return {
      status: 401,
      body: { error: 'Valid Firebase Bearer token required.' },
    };
  }

  if (!caller.emailVerified) {
    return {
      status: 403,
      body: { error: 'Verified email address required for transaction operations.' },
    };
  }

  const parsed = TransactionPayloadSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Transaction validation failed.',
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
    };
  }

  const data = parsed.data;
  if (!isValidCurrencyCode(data.currency)) {
    return {
      status: 400,
      body: { error: `Unsupported ISO currency code: ${data.currency}` },
    };
  }

  const unitPriceMinor = majorToMinor(data.unitPriceMajor, data.currency);
  if (unitPriceMinor === null) {
    return {
      status: 400,
      body: { error: 'Invalid unitPriceMajor format for selected currency.' },
    };
  }

  const consistency = evaluateStatusConsistency(
    data.paymentStatus,
    data.deliveryStatus,
    data.transactionStatus,
    data.transactionCategory
  );
  if (!consistency.valid) {
    return {
      status: 400,
      body: { error: consistency.blockingError ?? 'Invalid status combination.' },
    };
  }

  const totalAmountMinor = calculateLineTotalMinor(data.quantity, unitPriceMinor);

  return {
    status: 200,
    body: {
      valid: true,
      uid: caller.uid,
      computed: {
        unitPriceMinor,
        totalAmountMinor,
        currency: data.currency.toUpperCase(),
        warnings: consistency.warnings,
      },
    },
  };
}

const EvidenceUploadValidationSchema = z.object({
  workspaceId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  fileName: z.string().min(1).max(EVIDENCE_BLUEPRINT_LIMITS.ORIGINAL_NAME_MAX),
  fileSizeBytes: z.number().int().positive(),
  contentType: z.string().max(120),
  category: z.enum([
    'invoice',
    'receipt',
    'payment_proof',
    'waybill',
    'delivery_confirmation',
    'customer_message',
    'refund_proof',
    'contract',
    'photo_proof',
    'other',
  ]),
  description: z.string().max(EVIDENCE_BLUEPRINT_LIMITS.DESCRIPTION_MAX).optional().default(''),
  documentDate: z.string().max(10).optional().or(z.literal('')),
  transactionIds: z.array(z.string()).max(EVIDENCE_BLUEPRINT_LIMITS.MAX_LINKED_TRANSACTIONS).optional(),
  sha256: z.string().regex(EVIDENCE_BLUEPRINT_LIMITS.SHA256_PATTERN).optional().or(z.literal('')),
});

export async function handleValidateEvidenceUploadPayload(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  verifyToken: (header: string | undefined) => Promise<VerifiedCaller>;
}): Promise<ApiResponsePayload> {
  let caller: VerifiedCaller;
  try {
    caller = await params.verifyToken(params.authHeader);
  } catch {
    return {
      status: 401,
      body: { error: 'Valid Firebase Bearer token required.' },
    };
  }

  if (!caller.emailVerified) {
    return {
      status: 403,
      body: { error: 'Verified email address required for Evidence Vault uploads.' },
    };
  }

  const parsed = EvidenceUploadValidationSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Evidence upload payload validation failed.',
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
    };
  }

  const data = parsed.data;
  const fileCheck = validateEvidenceFile({
    name: data.fileName,
    size: data.fileSizeBytes,
    type: data.contentType,
  });
  if (!fileCheck.valid) {
    const isTooLarge = data.fileSizeBytes > MAX_EVIDENCE_FILE_BYTES;
    return {
      status: isTooLarge ? 413 : 400,
      body: {
        error: fileCheck.error ?? 'Invalid file attributes.',
        ...(isTooLarge
          ? { code: EVIDENCE_FILE_TOO_LARGE_CODE, maxFileBytes: MAX_EVIDENCE_FILE_BYTES }
          : {}),
      },
    };
  }

  const metaCheck = validateEvidenceMetadataInput({
    category: data.category,
    description: data.description,
    documentDate: data.documentDate,
    transactionIds: data.transactionIds,
  });
  if (!metaCheck.valid) {
    return {
      status: 400,
      body: { error: Object.values(metaCheck.errors)[0] ?? 'Invalid evidence metadata.' },
    };
  }

  return {
    status: 200,
    body: {
      valid: true,
      uid: caller.uid,
      sanitized: {
        safeFileName: fileCheck.safeFileName,
        canonicalContentType: fileCheck.canonicalContentType,
        fileExtension: fileCheck.fileExtension,
        fileSizeBytes: fileCheck.fileSizeBytes,
      },
    },
  };
}

const ComplaintValidationSchema = z.object({
  workspaceId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN),
  transactionId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN)
    .optional()
    .or(z.literal('')),
  title: z.string().min(3).max(160),
  description: z.string().min(5).max(2000),
  category: z.enum([
    'payment_issue',
    'delivery_issue',
    'product_issue',
    'refund_request',
    'order_dispute',
    'communication_issue',
    'other',
  ]),
  status: z.enum([
    'open',
    'under_review',
    'awaiting_customer',
    'awaiting_business',
    'resolved',
    'closed',
  ]),
  priority: z.enum(['low', 'medium', 'high', 'critical']),
  reportedAt: z.string().regex(BLUEPRINT_LIMITS.ORDER_DATE_PATTERN),
  customerReference: z.string().max(80).optional().default(''),
  assignedTo: z.string().max(128).optional().default(''),
  resolutionSummary: z.string().max(1500).optional().default(''),
});

export async function handleValidateComplaintPayload(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  verifyToken: (header: string | undefined) => Promise<VerifiedCaller>;
}): Promise<ApiResponsePayload> {
  let caller: VerifiedCaller;
  try {
    caller = await params.verifyToken(params.authHeader);
  } catch {
    return { status: 401, body: { error: 'Valid Firebase Bearer token required.' } };
  }
  if (!caller.emailVerified) {
    return { status: 403, body: { error: 'Verified email address required for complaint actions.' } };
  }
  const parsed = ComplaintValidationSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Complaint payload validation failed.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }
  const d = parsed.data;
  const check = validateComplaintInput({
    transactionId: d.transactionId ?? '',
    title: d.title,
    description: d.description,
    category: d.category,
    status: d.status,
    priority: d.priority,
    reportedAt: d.reportedAt,
    customerReference: d.customerReference,
    assignedTo: d.assignedTo,
    resolutionSummary: d.resolutionSummary,
  });
  if (!check.valid) {
    return {
      status: 400,
      body: { error: Object.values(check.errors)[0] ?? 'Invalid complaint details.' },
    };
  }
  return {
    status: 200,
    body: { valid: true, uid: caller.uid },
  };
}

const RelationshipValidationSchema = z.object({
  workspaceId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN),
  sourceEvidenceId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN),
  targetType: z.enum(['transaction', 'evidence', 'complaint']),
  targetId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN),
  relationshipType: z.enum([
    'supports',
    'payment_for',
    'delivery_for',
    'invoice_for',
    'communication_about',
    'disputes',
    'resolves',
    'references',
  ]),
  notes: z.string().max(500).optional(),
});

export async function handleValidateRelationshipPayload(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  verifyToken: (header: string | undefined) => Promise<VerifiedCaller>;
}): Promise<ApiResponsePayload> {
  let caller: VerifiedCaller;
  try {
    caller = await params.verifyToken(params.authHeader);
  } catch {
    return { status: 401, body: { error: 'Valid Firebase Bearer token required.' } };
  }
  if (!caller.emailVerified) {
    return { status: 403, body: { error: 'Verified email address required for relationship links.' } };
  }
  const parsed = RelationshipValidationSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Relationship payload validation failed.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }
  const d = parsed.data;
  const check = validateRelationshipCreation({
    workspaceId: d.workspaceId,
    sourceWorkspaceId: d.workspaceId,
    targetWorkspaceId: d.workspaceId,
    sourceEvidenceId: d.sourceEvidenceId,
    targetType: d.targetType,
    targetId: d.targetId,
    relationshipType: d.relationshipType,
    notes: d.notes,
  });
  if (!check.valid) {
    return { status: 400, body: { error: check.error ?? 'Invalid evidence relationship.' } };
  }
  return { status: 200, body: { valid: true, uid: caller.uid } };
}

const MatchingDecisionSchema = z.object({
  workspaceId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN),
  suggestionId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN),
  decision: z.enum(['confirmed', 'rejected']),
});

export async function handleValidateMatchingDecisionPayload(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  verifyToken: (header: string | undefined) => Promise<VerifiedCaller>;
}): Promise<ApiResponsePayload> {
  let caller: VerifiedCaller;
  try {
    caller = await params.verifyToken(params.authHeader);
  } catch {
    return { status: 401, body: { error: 'Valid Firebase Bearer token required.' } };
  }
  if (!caller.emailVerified) {
    return { status: 403, body: { error: 'Verified email address required to review matches.' } };
  }
  const parsed = MatchingDecisionSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Matching decision payload validation failed.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }
  return {
    status: 200,
    body: { valid: true, uid: caller.uid, decision: parsed.data.decision },
  };
}
