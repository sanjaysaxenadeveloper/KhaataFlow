/**
 * Express REST API application factory for KhaataFlow (Section 9).
 * Separated from server.ts so automated server tests can run against it cleanly.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import { CATALOG, DEMO_DATA_NOTICE, HOME_GST_STATE } from '../core/catalog.ts';
import { runNoiseSimulation } from '../core/noiseSimulator.ts';
import { KhaataService } from '../core/service.ts';
import { runGeminiTextTurn, getLiveModelName, getTextModelName } from './agent.ts';
import { SupervisorAuthManager, verifyWebhookSignature } from './auth.ts';
import type { Content } from '@google/genai';

const UPLOAD_DIR = path.resolve(process.cwd(), 'data', 'uploads');

export function createKhaataApp(options?: {
  service?: KhaataService;
  auth?: SupervisorAuthManager;
}): {
  app: Express;
  service: KhaataService;
  auth: SupervisorAuthManager;
} {
  const service = options?.service ?? new KhaataService();
  const auth = options?.auth ?? new SupervisorAuthManager();
  const app = express();

  // In-memory conversation histories keyed by sessionId for typed text agent turns
  const textHistories = new Map<string, Content[]>();

  app.use(express.json({ limit: '6mb' }));

  // Health check
  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'khaataflow',
      liveModel: getLiveModelName(),
      textModel: getTextModelName(),
      homeGstState: HOME_GST_STATE,
      demoData: true,
    });
  });

  // Initial state bootstrap (catalog, retailers, supervisor auth mode)
  app.get('/api/state', (_req, res) => {
    const retailers = service.store.listRetailers().map((r) => {
      const balancePaise = service.store.getBalancePaise(r.retailerId);
      return {
        ...r,
        balancePaise,
        availableCreditPaise: r.creditLimitPaise - balancePaise,
      };
    });
    res.json({
      demoNotice: DEMO_DATA_NOTICE,
      homeGstState: HOME_GST_STATE,
      catalog: CATALOG,
      retailers,
      supervisorAuth: auth.getStatus(),
      liveModel: getLiveModelName(),
      textModel: getTextModelName(),
    });
  });

  // Retailer management (add, update, remove)
  app.post('/api/retailers', (req, res) => {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name : '';
    const stateCode = typeof body.stateCode === 'string' ? body.stateCode : HOME_GST_STATE;
    const creditLimitPaise =
      body.creditLimitPaise !== undefined
        ? Number(body.creditLimitPaise)
        : Math.round(Number(body.creditLimitRupees ?? 0) * 100);
    const openingBalancePaise =
      body.openingBalancePaise !== undefined
        ? Number(body.openingBalancePaise)
        : Math.round(Number(body.openingBalanceRupees ?? 0) * 100);
    const upiVpa = typeof body.upiVpa === 'string' ? body.upiVpa : undefined;
    const email = typeof body.email === 'string' ? body.email : undefined;
    const aliases = Array.isArray(body.aliases)
      ? body.aliases.filter((a: unknown): a is string => typeof a === 'string')
      : typeof body.aliases === 'string'
        ? body.aliases
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean)
        : undefined;

    const result = service.createRetailer({
      name,
      stateCode,
      creditLimitPaise,
      openingBalancePaise,
      upiVpa,
      email,
      aliases,
    });
    if (!result.ok || !result.retailer) {
      res.status(result.httpStatus).json({ error: result.error });
      return;
    }
    const balancePaise = service.store.getBalancePaise(result.retailer.retailerId);
    res.status(201).json({
      retailer: {
        ...result.retailer,
        balancePaise,
        availableCreditPaise: result.retailer.creditLimitPaise - balancePaise,
      },
    });
  });

  app.patch('/api/retailers/:retailerId', (req, res) => {
    const retailerId = req.params.retailerId;
    if (!/^[A-Za-z0-9_-]{2,24}$/.test(retailerId)) {
      res.status(400).json({ error: 'Invalid retailer ID.' });
      return;
    }
    const body = req.body ?? {};
    const creditLimitPaise =
      body.creditLimitPaise !== undefined
        ? Number(body.creditLimitPaise)
        : body.creditLimitRupees !== undefined
          ? Math.round(Number(body.creditLimitRupees) * 100)
          : undefined;
    const aliases = Array.isArray(body.aliases)
      ? body.aliases.filter((a: unknown): a is string => typeof a === 'string')
      : typeof body.aliases === 'string'
        ? body.aliases
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean)
        : undefined;

    const result = service.updateRetailer(retailerId, {
      name: typeof body.name === 'string' ? body.name : undefined,
      stateCode: typeof body.stateCode === 'string' ? body.stateCode : undefined,
      creditLimitPaise,
      upiVpa: typeof body.upiVpa === 'string' ? body.upiVpa : undefined,
      email: typeof body.email === 'string' ? body.email : undefined,
      aliases,
    });
    if (!result.ok || !result.retailer) {
      res.status(result.httpStatus).json({ error: result.error });
      return;
    }
    const balancePaise = service.store.getBalancePaise(result.retailer.retailerId);
    res.json({
      retailer: {
        ...result.retailer,
        balancePaise,
        availableCreditPaise: result.retailer.creditLimitPaise - balancePaise,
      },
    });
  });

  app.delete('/api/retailers/:retailerId', (req, res) => {
    const retailerId = req.params.retailerId;
    if (!/^[A-Za-z0-9_-]{2,24}$/.test(retailerId)) {
      res.status(400).json({ error: 'Invalid retailer ID.' });
      return;
    }
    const result = service.removeRetailer(retailerId);
    if (!result.ok) {
      res.status(result.httpStatus).json({ error: result.error });
      return;
    }
    res.json({ ok: true, retailerId, removedName: result.removedName });
  });

  // Supervisor auth endpoints
  app.get('/api/supervisor/status', (_req, res) => {
    res.json(auth.getStatus());
  });

  app.post('/api/supervisor/claim', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const name = typeof req.body?.name === 'string' ? req.body.name : 'Supervisor';
    const result = auth.claimInitialPasscode(passcode, name);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ token: result.token, actor: result.actor });
  });

  app.post('/api/supervisor/auth', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const name = typeof req.body?.name === 'string' ? req.body.name : 'Supervisor';
    const result = auth.signIn(passcode, name);
    if (!result.ok) {
      res.status(401).json({ error: result.error });
      return;
    }
    res.json({ token: result.token, actor: result.actor });
  });

  app.post('/api/supervisor/logout', (req, res) => {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      auth.signOut(header.slice('Bearer '.length).trim());
    }
    res.json({ ok: true });
  });

  // Agent typed-text fallback turn (runs real Gemini tool-calling loop server-side)
  app.post('/api/agent/turn', async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const sessionId = typeof req.body?.sessionId === 'string' && req.body.sessionId.trim()
      ? req.body.sessionId.trim()
      : 'default';

    if (!text) {
      res.status(400).json({ error: 'text is required' });
      return;
    }

    try {
      const history = textHistories.get(sessionId) ?? [];
      const result = await runGeminiTextTurn({
        service,
        userText: text,
        history,
        actor: `agent:${sessionId}`,
      });
      // Keep last 24 turns in memory to prevent unbounded growth
      textHistories.set(sessionId, result.history.slice(-24));
      res.json({
        reply: result.reply,
        toolCalls: result.toolCalls,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({
        error: msg,
        hint: 'Ensure GEMINI_API_KEY is configured in Settings > Secrets.',
      });
    }
  });

  // Direct deterministic tool endpoints for UI quick actions (still strictly two-step!)
  app.post('/api/actions/undo', (_req, res) => {
    res.json(service.undoLast('console-agent'));
  });

  app.post('/api/actions/payment-link', (req, res) => {
    const retailerName = typeof req.body?.retailerName === 'string' ? req.body.retailerName : '';
    const amount = Number(req.body?.amount ?? 0);
    if (!retailerName || !Number.isFinite(amount) || amount < 0) {
      res.status(400).json({ error: 'Invalid retailerName or amount' });
      return;
    }
    res.json(service.paymentLink(retailerName, amount, 'console-agent'));
  });

  // Trace & Audit trail
  app.get('/api/trace', (_req, res) => {
    res.json({ events: service.getTrace() });
  });

  // Retailer ledger view
  app.get('/api/ledger/:retailerId', (req, res) => {
    const view = service.ledgerView(req.params.retailerId);
    if (!view) {
      res.status(404).json({ error: 'Retailer not found' });
      return;
    }
    res.json(view);
  });

  // End-of-day digest
  app.get('/api/eod', (_req, res) => {
    res.json(service.eodDigest('console'));
  });

  // Approvals queue
  app.get('/api/approvals', (_req, res) => {
    res.json({ approvals: service.getApprovals() });
  });

  // Supervisor-only approval decision endpoints (401 without valid supervisor auth, 200 once, 409 on repeat)
  app.post('/api/approvals/:id/approve', (req, res) => {
    const check = auth.verifyRequest(req);
    if (!check.authorized) {
      res.status(401).json({ error: 'Supervisor authentication required.' });
      return;
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 300) : '';
    const out = service.decideApproval(req.params.id, 'APPROVE', check.actor ?? 'supervisor', note);
    res.status(out.httpStatus).json(out.response);
  });

  app.post('/api/approvals/:id/reject', (req, res) => {
    const check = auth.verifyRequest(req);
    if (!check.authorized) {
      res.status(401).json({ error: 'Supervisor authentication required.' });
      return;
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 300) : '';
    const out = service.decideApproval(req.params.id, 'REJECT', check.actor ?? 'supervisor', note);
    res.status(out.httpStatus).json(out.response);
  });

  // Idempotent UPI settlement webhook
  app.post('/api/upi/webhook', (req, res) => {
    const rawBody = JSON.stringify(req.body ?? {});
    const sig = req.header('x-upi-signature');
    if (!verifyWebhookSignature(rawBody, sig)) {
      res.status(401).json({ error: 'Invalid webhook signature' });
      return;
    }

    const retailerId = typeof req.body?.retailer_id === 'string' ? req.body.retailer_id : String(req.body?.retailerId ?? '');
    const txnRef = typeof req.body?.txn_ref === 'string' ? req.body.txn_ref : String(req.body?.txnRef ?? '');
    const amountPaise = Number(
      req.body?.amount_paise ?? (req.body?.amount_rupees ? Math.round(Number(req.body.amount_rupees) * 100) : 0),
    );

    if (!retailerId || !txnRef || !Number.isInteger(amountPaise) || amountPaise <= 0) {
      res.status(400).json({
        error: 'retailer_id, txn_ref, and positive integer amount_paise are required',
      });
      return;
    }

    const result = service.recordPayment({
      retailerId,
      amountPaise,
      txnRef,
      actor: 'upi-webhook',
    });
    res.status(result.status === 'ERROR' ? 404 : 200).json(result);
  });

  // Damage claim photo evidence upload (validates MIME & size, safely confined path)
  app.post('/api/claims/:id/photo', (req, res) => {
    const claimId = req.params.id;
    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      res.status(400).json({ error: 'Valid PNG, JPEG, or WebP base64 image dataUrl required.' });
      return;
    }
    const ext = match[1] === 'image/png' ? 'png' : match[1] === 'image/webp' ? 'webp' : 'jpg';
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length > 4 * 1024 * 1024) {
      res.status(413).json({ error: 'Photo must be smaller than 4 MB.' });
      return;
    }

    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const safeName = `${crypto.randomUUID()}.${ext}`;
    const resolved = path.resolve(UPLOAD_DIR, safeName);
    if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid file path.' });
      return;
    }
    fs.writeFileSync(resolved, bytes);

    const photoUrl = `/api/uploads/${safeName}`;
    const updated = service.attachClaimPhoto(claimId, photoUrl);
    if (!updated) {
      res.status(404).json({ error: `Claim ${claimId} not found.` });
      return;
    }
    res.json({ ok: true, claimId, photoUrl });
  });

  // Serve uploaded damage photos safely confined to UPLOAD_DIR
  app.get('/api/uploads/:filename', (req, res) => {
    const baseName = path.basename(req.params.filename);
    if (!/^[a-f0-9-]+\.(png|jpg|webp)$/.test(baseName)) {
      res.status(400).json({ error: 'Invalid filename' });
      return;
    }
    const resolved = path.resolve(UPLOAD_DIR, baseName);
    if (!resolved.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.sendFile(resolved);
  });

  // Interactive transcript-level Noisy Hinglish benchmark runner (Proof Point C)
  app.post('/api/eval/noise-sim', (req, res) => {
    const rawRuns = Number(req.body?.runs ?? 2000);
    const runs = Math.max(100, Math.min(25000, Math.trunc(Number.isFinite(rawRuns) ? rawRuns : 2000)));
    const seed = Number.isFinite(Number(req.body?.seed)) ? Math.trunc(Number(req.body.seed)) : 42;
    const report = runNoiseSimulation(runs, seed);
    res.json(report);
  });

  // Reset demo data cleanly (useful between live demo recordings)
  app.post('/api/reset', (_req, res) => {
    service.store.seed(service.now());
    textHistories.clear();
    res.json({ ok: true });
  });

  return { app, service, auth };
}
