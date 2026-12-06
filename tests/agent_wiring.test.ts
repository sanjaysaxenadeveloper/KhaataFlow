import { describe, expect, it } from 'vitest';
import { KhaataService } from '../src/core/service.ts';
import { ScriptedAgentRunner } from '../src/server/agent.ts';
import { KHAATA_TOOL_DECLARATIONS } from '../src/server/tools.ts';

describe('Agent tool wiring & trust boundary tests (Section 12)', () => {
  it('registers NO approve or override tool on the agent', () => {
    const names = KHAATA_TOOL_DECLARATIONS.map((t) => (t.name ?? '').toLowerCase());
    for (const name of names) {
      expect(name).not.toContain('approve');
      expect(name).not.toContain('override');
      expect(name).not.toContain('decide');
    }
    expect(names).toEqual([
      'lookup_retailer',
      'record_delivery',
      'report_damage',
      'confirm_pending_action',
      'cancel_pending_action',
      'undo_last_action',
      'send_payment_link',
      'add_retailer',
      'prepare_invoice_export',
      'end_of_day_summary',
    ]);
  });

  it('propose -> confirm mutates ledger, whereas no confirm leaves ledger unchanged', () => {
    const svc = new KhaataService();
    let lastPropId = '';

    const runner = new ScriptedAgentRunner(svc, (userText) => {
      if (userText.includes('do peti maggi')) {
        return {
          toolCall: {
            name: 'record_delivery',
            args: { retailer_name: 'sharma', items: ['do peti maggi'] },
          },
        };
      }
      if (userText === 'haan') {
        return {
          toolCall: {
            name: 'confirm_pending_action',
            args: { proposal_id: lastPropId },
          },
        };
      }
      return { replyText: 'Theek hai.' };
    });

    // Step 1: propose only -> NO ledger mutation
    const t1 = runner.runTurn('sharma ko do peti maggi');
    expect(t1.toolResult?.status).toBe('AWAITING_CONFIRMATION');
    lastPropId = t1.toolResult!.proposalId!;
    expect(svc.store.getBalancePaise('R001')).toBe(3800000);
    expect(svc.store.deliveries.length).toBe(0);

    // Step 2: confirm -> mutates ledger
    const t2 = runner.runTurn('haan');
    expect(t2.toolResult?.status).toBe('COMMITTED');
    expect(svc.store.getBalancePaise('R001')).toBe(3800000 + 268800);
  });

  it('clarification returns as a tool result with zero ledger writes', () => {
    const svc = new KhaataService();
    const runner = new ScriptedAgentRunner(svc, () => ({
      toolCall: {
        name: 'record_delivery',
        args: { retailer_name: 'sharma', items: ['tel'] },
      },
    }));

    const turn = runner.runTurn('sharma ko tel');
    expect(turn.toolResult?.status).toBe('NEEDS_CLARIFICATION');
    expect(turn.toolResult?.clarifyCode).toBe('AMBIGUOUS_SKU');
    expect(svc.store.getBalancePaise('R001')).toBe(3800000);
    expect(svc.store.proposals.size).toBe(0);
  });

  it('add_retailer requires explicit confirmation before adding a new retailer with GST state and email', () => {
    const svc = new KhaataService();
    const initialCount = svc.store.listRetailers().length;
    let propId = '';

    const runner = new ScriptedAgentRunner(svc, (userText) => {
      if (userText.includes('Patel Kirana')) {
        return {
          toolCall: {
            name: 'add_retailer',
            args: {
              name: 'Patel Kirana Store',
              state: 'Gujarat',
              credit_limit_rupees: 75000,
              opening_balance_rupees: 5000,
              email: 'patel.kirana@example.com',
            },
          },
        };
      }
      return {
        toolCall: {
          name: 'confirm_pending_action',
          args: { proposal_id: propId },
        },
      };
    });

    // Step 1: propose only -> retailer NOT yet created
    const t1 = runner.runTurn('Naya retailer Patel Kirana add karo');
    expect(t1.toolResult?.status).toBe('AWAITING_CONFIRMATION');
    propId = t1.toolResult!.proposalId!;
    expect(svc.store.listRetailers().length).toBe(initialCount);

    // Step 2: confirm -> retailer created with stateCode 24 and email persisted
    const t2 = runner.runTurn('haan');
    expect(t2.toolResult?.status).toBe('COMMITTED');
    expect(t2.toolResult?.data?.uiAction).toBe('SELECT_RETAILER');
    expect(svc.store.listRetailers().length).toBe(initialCount + 1);

    const created = svc.store.listRetailers().find((r) => r.name === 'Patel Kirana Store');
    expect(created).toBeDefined();
    expect(created?.stateCode).toBe('24');
    expect(created?.email).toBe('patel.kirana@example.com');
    expect(created?.creditLimitPaise).toBe(7500000);
    expect(svc.store.getBalancePaise(created!.retailerId)).toBe(500000);
  });

  it('prepare_invoice_export opens email/export UI without auto-sending and rejects CRLF email injection', () => {
    const svc = new KhaataService();
    svc.updateRetailer('R001', { email: 'sharma@example.com' });

    // Create a delivery first so there is an active GST invoice
    const prop = svc.proposeDelivery('sharma', ['do peti maggi']);
    const committed = svc.confirmAction(prop.proposalId!);
    const invoiceNo = String(committed.invoiceNo ?? '');
    expect(invoiceNo).toMatch(/^INV-/);

    // Valid voice request to email latest invoice
    const emailPrep = svc.prepareInvoiceExport('sharma', '', '', 'email');
    expect(emailPrep.status).toBe('OK');
    expect(emailPrep.data?.uiAction).toBe('OPEN_INVOICE_EXPORT');
    expect(emailPrep.data?.mode).toBe('email');
    expect(emailPrep.data?.invoiceNo).toBe(invoiceNo);
    expect(emailPrep.data?.recipientEmail).toBe('sharma@example.com');

    // Rejects CRLF injection in spoken email without opening UI
    const badEmailPrep = svc.prepareInvoiceExport(
      'sharma',
      invoiceNo,
      'evil@example.com\r\nBcc: attacker@example.com',
      'email',
    );
    expect(badEmailPrep.status).toBe('NEEDS_CLARIFICATION');
    expect(badEmailPrep.data?.uiAction).toBeUndefined();
  });
});
