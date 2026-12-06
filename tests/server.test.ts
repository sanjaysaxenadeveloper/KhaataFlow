import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KhaataService } from '../src/core/service.ts';
import { createKhaataApp } from '../src/server/app.ts';
import { SupervisorAuthManager } from '../src/server/auth.ts';

describe('KhaataFlow REST API & supervisor auth tests (Section 12)', () => {
  let server: http.Server;
  let baseUrl = '';
  let service: KhaataService;
  const TEST_SUPERVISOR_TOKEN = 'test-supervisor-secret-999';

  beforeAll(async () => {
    service = new KhaataService();
    const auth = new SupervisorAuthManager(TEST_SUPERVISOR_TOKEN);
    const { app } = createKhaataApp({ service, auth });
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      baseUrl = `http://127.0.0.1:${addr.port}`;
    }
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('health, trace, ledger, and eod endpoints respond cleanly', async () => {
    const health = await fetch(`${baseUrl}/health`).then((r) => r.json());
    expect(health.ok).toBe(true);
    expect(health.demoData).toBe(true);

    const ledger = await fetch(`${baseUrl}/api/ledger/R001`).then((r) => r.json());
    expect(ledger.retailer.retailerId).toBe('R001');
    expect(ledger.balancePaise).toBe(3800000);

    const eod = await fetch(`${baseUrl}/api/eod`).then((r) => r.json());
    expect(eod.status).toBe('OK');

    const trace = await fetch(`${baseUrl}/api/trace`).then((r) => r.json());
    expect(Array.isArray(trace.events)).toBe(true);
    expect(trace.events.length).toBeGreaterThan(0);
  });

  it('supervisor endpoints return 401 without token or with wrong token, 200 once, and 409 on repeat', async () => {
    // Create a credit-breach approval for Gupta
    const prop = service.proposeDelivery('gupta', ['das peti tel']);
    const conf = service.confirmAction(prop.proposalId!);
    expect(conf.status).toBe('PENDING_SUPERVISOR');
    const approvalId = conf.approvalId!;

    // No token -> 401
    const rNoAuth = await fetch(`${baseUrl}/api/approvals/${approvalId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'try' }),
    });
    expect(rNoAuth.status).toBe(401);

    // Wrong token -> 401
    const rWrong = await fetch(`${baseUrl}/api/approvals/${approvalId}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer wrong-token',
      },
      body: JSON.stringify({ note: 'try' }),
    });
    expect(rWrong.status).toBe(401);

    // Valid token -> 200 once
    const rOk = await fetch(`${baseUrl}/api/approvals/${approvalId}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_SUPERVISOR_TOKEN}`,
      },
      body: JSON.stringify({ note: 'verified with distributor' }),
    });
    expect(rOk.status).toBe(200);

    // Repeat -> 409 conflict (cannot flip)
    const rRepeat = await fetch(`${baseUrl}/api/approvals/${approvalId}/reject`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_SUPERVISOR_TOKEN}`,
      },
      body: JSON.stringify({ note: 'flip attempt' }),
    });
    expect(rRepeat.status).toBe(409);
  });

  it('UPI webhook is idempotent on txn_ref', async () => {
    const r1 = await fetch(`${baseUrl}/api/upi/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        retailer_id: 'R001',
        amount_paise: 150000,
        txn_ref: 'UTR-SERVER-001',
      }),
    });
    expect(r1.status).toBe(200);
    const d1 = await r1.json();
    expect(d1.replayed).toBe(false);
    expect(d1.data.balancePaise).toBe(3650000);

    const r2 = await fetch(`${baseUrl}/api/upi/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        retailer_id: 'R001',
        amount_paise: 150000,
        txn_ref: 'UTR-SERVER-001',
      }),
    });
    expect(r2.status).toBe(200);
    const d2 = await r2.json();
    expect(d2.replayed).toBe(true);
    expect(d2.data.balancePaise).toBe(3650000);
  });

  it('supports adding, updating, resolving, and removing retailers cleanly', async () => {
    // Reject invalid input
    const bad = await fetch(`${baseUrl}/api/retailers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'X', stateCode: '999', creditLimitRupees: -10 }),
    });
    expect(bad.status).toBe(400);

    // Create retailer
    const createdRes = await fetch(`${baseUrl}/api/retailers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Patel Kirana Store',
        stateCode: '24',
        creditLimitRupees: 40000,
        openingBalanceRupees: 2500,
        upiVpa: 'patel.kirana@upi',
        aliases: ['patel', 'patel ji'],
      }),
    });
    expect(createdRes.status).toBe(201);
    const created = await createdRes.json();
    const id = created.retailer.retailerId as string;
    expect(id).toMatch(/^R\d{3}$/);
    expect(created.retailer.balancePaise).toBe(250000);

    // Voice/service lookup immediately finds new retailer
    const lookedUp = service.lookupRetailer('patel ji');
    expect(lookedUp.status).toBe('OK');
    expect(lookedUp.data?.retailerId).toBe(id);

    // Update retailer
    const updatedRes = await fetch(`${baseUrl}/api/retailers/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Patel Wholesale Mart',
        creditLimitRupees: 60000,
      }),
    });
    expect(updatedRes.status).toBe(200);
    const updated = await updatedRes.json();
    expect(updated.retailer.name).toBe('Patel Wholesale Mart');
    expect(updated.retailer.creditLimitPaise).toBe(6000000);

    // Remove retailer
    const deletedRes = await fetch(`${baseUrl}/api/retailers/${id}`, {
      method: 'DELETE',
    });
    expect(deletedRes.status).toBe(200);

    // Lookup after removal asks for clarification (no longer active)
    const afterRemove = service.lookupRetailer('patel wholesale');
    expect(afterRemove.status).toBe('NEEDS_CLARIFICATION');
  });
});
