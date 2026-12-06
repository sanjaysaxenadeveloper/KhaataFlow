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
});
