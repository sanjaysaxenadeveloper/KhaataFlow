/**
 * KhaataFlow agent tool declarations and deterministic tool dispatcher (Section 9).
 * CRITICAL TRUST BOUNDARY: There is NO approve/override tool here.
 * Supervisor approvals are authenticated HTTP actions only.
 */

import { Type, type FunctionDeclaration } from '@google/genai';
import type { KhaataService, ServiceResponse } from '../core/service.ts';

export const KHAATA_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'lookup_retailer',
    description:
      'Look up a retailer khaata balance, credit limit, available credit, and GST supply mode. Pass the spoken retailer name directly.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        retailer_name: {
          type: Type.STRING,
          description: 'Retailer name or alias as spoken (e.g. "sharma ji", "gupta", "raj traders").',
        },
      },
      required: ['retailer_name'],
    },
  },
  {
    name: 'record_delivery',
    description:
      'Step 1 of recording a wholesale delivery. Pass raw spoken Hinglish item phrases verbatim (NEVER convert units or do math yourself). Returns a proposal_id and a Hinglish read-back string to speak verbatim.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        retailer_name: {
          type: Type.STRING,
          description: 'Spoken retailer name.',
        },
        items: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'List of raw spoken item phrases exactly as heard (e.g. ["do peti maggi", "ek bori chini"]).',
        },
      },
      required: ['retailer_name', 'items'],
    },
  },
  {
    name: 'report_damage',
    description:
      'Step 1 of filing a partial-damage or short-delivery claim against a retailer delivery. Pass raw spoken Hinglish damage phrases verbatim.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        retailer_name: {
          type: Type.STRING,
          description: 'Spoken retailer name.',
        },
        damaged_items: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'List of raw spoken damage phrases (e.g. ["ek peti mein se paanch packet phate hue maggi"]).',
        },
        invoice_no: {
          type: Type.STRING,
          description: 'Invoice number if spoken, or empty string "" to use the latest active delivery.',
        },
        photo_attached: {
          type: Type.BOOLEAN,
          description: 'True if the delivery agent has attached a damage photo, else false.',
        },
      },
      required: ['retailer_name', 'damaged_items', 'invoice_no', 'photo_attached'],
    },
  },
  {
    name: 'confirm_pending_action',
    description:
      'Step 2: Commit or escalate a previously proposed delivery or damage claim ONLY AFTER the user explicitly says yes ("haan", "theek hai", "confirm") to that exact read-back.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        proposal_id: {
          type: Type.STRING,
          description: 'The proposal_id returned by record_delivery or report_damage.',
        },
      },
      required: ['proposal_id'],
    },
  },
  {
    name: 'cancel_pending_action',
    description:
      'Cancel a pending proposal when the user says no ("nahi", "cancel", "rehne do").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        proposal_id: {
          type: Type.STRING,
          description: 'The proposal_id to cancel.',
        },
      },
      required: ['proposal_id'],
    },
  },
  {
    name: 'undo_last_action',
    description:
      'Undo the last committed delivery or credit note via a compensating REVERSAL entry (within 10 minutes) when the user says "wapas", "undo", or "galti ho gayi".',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'send_payment_link',
    description:
      'Generate a UPI payment deep link for a retailer. Pass amount=0 for full outstanding dues.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        retailer_name: {
          type: Type.STRING,
          description: 'Spoken retailer name.',
        },
        amount: {
          type: Type.NUMBER,
          description: 'Amount in INR (pass 0 for full outstanding dues).',
        },
      },
      required: ['retailer_name', 'amount'],
    },
  },
  {
    name: 'add_retailer',
    description:
      'Step 1 of registering a new retailer/shop by voice. Returns a proposal_id and a Hinglish read-back string to speak verbatim. Commit only after explicit user confirmation via confirm_pending_action.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: {
          type: Type.STRING,
          description: 'Full shop or retailer name (e.g. "Patel Kirana Store").',
        },
        state: {
          type: Type.STRING,
          description:
            'Optional GST state name or 2-digit code (e.g. "Maharashtra", "Gujarat", "24", "27"). Defaults to home state 27 if omitted.',
        },
        credit_limit_rupees: {
          type: Type.NUMBER,
          description: 'Optional credit limit in INR (defaults to 50000 if omitted).',
        },
        opening_balance_rupees: {
          type: Type.NUMBER,
          description: 'Optional opening balance in INR (defaults to 0 if omitted).',
        },
        email: {
          type: Type.STRING,
          description: 'Optional retailer email address for sending GST invoices.',
        },
        upi_vpa: {
          type: Type.STRING,
          description: 'Optional UPI ID like shop@upi.',
        },
      },
      required: ['name'],
    },
  },
  {
    name: 'prepare_invoice_export',
    description:
      'Open a retailer GST invoice (or Khaata statement) on screen for export/download or to send via Gmail with user confirmation.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        retailer_name: {
          type: Type.STRING,
          description: 'Spoken retailer name.',
        },
        invoice_no: {
          type: Type.STRING,
          description: 'Optional invoice number like INV-00001 (leave empty for latest invoice).',
        },
        recipient_email: {
          type: Type.STRING,
          description: 'Optional email address if spoken (otherwise uses saved retailer email).',
        },
        mode: {
          type: Type.STRING,
          description: '"email" when the user asks to email/mail/send the invoice, or "export" when they ask to download/print/export it.',
        },
      },
      required: ['retailer_name'],
    },
  },
  {
    name: 'end_of_day_summary',
    description:
      'Get the end-of-day digest of deliveries, credit notes, payments, and pending supervisor approvals.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

export function executeKhaataTool(
  service: KhaataService,
  toolName: string,
  args: Record<string, unknown>,
  actor = 'agent',
): ServiceResponse {
  switch (toolName) {
    case 'lookup_retailer':
      return service.lookupRetailer(String(args.retailer_name ?? ''), actor);

    case 'record_delivery': {
      const items = Array.isArray(args.items)
        ? args.items.map((x) => String(x))
        : args.items
          ? [String(args.items)]
          : [];
      return service.proposeDelivery(String(args.retailer_name ?? ''), items, actor);
    }

    case 'report_damage': {
      const damagedItems = Array.isArray(args.damaged_items)
        ? args.damaged_items.map((x) => String(x))
        : args.damaged_items
          ? [String(args.damaged_items)]
          : [];
      return service.proposeDamage(
        String(args.retailer_name ?? ''),
        damagedItems,
        String(args.invoice_no ?? ''),
        Boolean(args.photo_attached ?? false),
        actor,
      );
    }

    case 'confirm_pending_action':
      return service.confirmAction(String(args.proposal_id ?? ''), actor);

    case 'cancel_pending_action':
      return service.cancelAction(String(args.proposal_id ?? ''), actor);

    case 'undo_last_action':
      return service.undoLast(actor);

    case 'send_payment_link':
      return service.paymentLink(
        String(args.retailer_name ?? ''),
        Number(args.amount ?? 0),
        actor,
      );

    case 'add_retailer':
      return service.proposeAddRetailer(
        {
          name: String(args.name ?? ''),
          state: args.state !== undefined ? String(args.state) : undefined,
          creditLimitRupees:
            args.credit_limit_rupees !== undefined ? Number(args.credit_limit_rupees) : undefined,
          openingBalanceRupees:
            args.opening_balance_rupees !== undefined
              ? Number(args.opening_balance_rupees)
              : undefined,
          email: args.email !== undefined ? String(args.email) : undefined,
          upiVpa: args.upi_vpa !== undefined ? String(args.upi_vpa) : undefined,
        },
        actor,
      );

    case 'prepare_invoice_export': {
      const modeRaw = String(args.mode ?? 'export').toLowerCase();
      const mode: 'export' | 'email' = modeRaw === 'email' ? 'email' : 'export';
      return service.prepareInvoiceExport(
        String(args.retailer_name ?? ''),
        String(args.invoice_no ?? ''),
        String(args.recipient_email ?? ''),
        mode,
        actor,
      );
    }

    case 'end_of_day_summary':
      return service.eodDigest(actor);

    default:
      return {
        status: 'ERROR',
        speak: `Tool '${toolName}' allowed nahi hai.`,
      };
  }
}
