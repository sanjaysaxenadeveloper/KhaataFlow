/**
 * Server-side supervisor authentication and webhook signature verification.
 * - Uses process.env.SUPERVISOR_TOKEN when configured (always takes precedence).
 * - If SUPERVISOR_TOKEN is unset in preview/dev, supports a one-time first-run
 *   supervisor passcode claim hashed with scrypt + random salt in server memory.
 * - Issues random in-memory Bearer session tokens (held in client memory only).
 */

import crypto from 'node:crypto';
import type { Request } from 'express';

interface ScryptHashRecord {
  salt: string;
  hashHex: string;
}

interface SessionRecord {
  actor: string;
  role: 'supervisor';
  createdAt: number;
}

export class SupervisorAuthManager {
  private claimedHash: ScryptHashRecord | null = null;
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly envTokenOverride?: string;

  constructor(envTokenOverride?: string) {
    this.envTokenOverride = envTokenOverride;
  }

  private getConfiguredEnvToken(): string {
    const raw = this.envTokenOverride !== undefined ? this.envTokenOverride : (process.env.SUPERVISOR_TOKEN ?? '');
    return raw.trim();
  }

  getStatus(): {
    mode: 'env_secret' | 'claimed' | 'needs_setup';
    requiresSetup: boolean;
  } {
    if (this.getConfiguredEnvToken().length > 0) {
      return { mode: 'env_secret', requiresSetup: false };
    }
    if (this.claimedHash !== null) {
      return { mode: 'claimed', requiresSetup: false };
    }
    return { mode: 'needs_setup', requiresSetup: true };
  }

  /**
   * One-time first-run bootstrap when SUPERVISOR_TOKEN is not yet configured in env.
   * Atomically locks itself once claimed.
   */
  claimInitialPasscode(passcode: string, supervisorName = 'Supervisor'): {
    ok: boolean;
    error?: string;
    token?: string;
    actor?: string;
  } {
    if (this.getConfiguredEnvToken().length > 0) {
      return {
        ok: false,
        error: 'Supervisor passcode is managed via server SUPERVISOR_TOKEN secret.',
      };
    }
    if (this.claimedHash !== null) {
      return {
        ok: false,
        error: 'Supervisor passcode has already been claimed. Please sign in.',
      };
    }
    const clean = passcode.trim();
    if (clean.length < 6) {
      return {
        ok: false,
        error: 'Passcode must be at least 6 characters.',
      };
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
    this.claimedHash = { salt, hashHex: derived };

    const actor = supervisorName.trim() || 'Supervisor';
    const token = this.mintSession(actor);
    return { ok: true, token, actor };
  }

  signIn(passcode: string, supervisorName = 'Supervisor'): {
    ok: boolean;
    error?: string;
    token?: string;
    actor?: string;
  } {
    const clean = passcode.trim();
    if (!clean) {
      return { ok: false, error: 'Passcode is required.' };
    }

    const envTok = this.getConfiguredEnvToken();
    if (envTok.length > 0) {
      if (!safeStringEqual(clean, envTok)) {
        return { ok: false, error: 'Invalid supervisor passcode.' };
      }
      const actor = supervisorName.trim() || 'Supervisor';
      return { ok: true, token: this.mintSession(actor), actor };
    }

    if (!this.claimedHash) {
      return {
        ok: false,
        error: 'No supervisor passcode configured yet. Complete first-run setup first.',
      };
    }

    const derived = crypto.scryptSync(clean, this.claimedHash.salt, 64).toString('hex');
    if (!safeStringEqual(derived, this.claimedHash.hashHex)) {
      return { ok: false, error: 'Invalid supervisor passcode.' };
    }

    const actor = supervisorName.trim() || 'Supervisor';
    return { ok: true, token: this.mintSession(actor), actor };
  }

  signOut(bearerToken: string): void {
    this.sessions.delete(bearerToken);
  }

  private mintSession(actor: string): string {
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, { actor, role: 'supervisor', createdAt: Date.now() });
    return token;
  }

  /**
   * Verify Authorization: Bearer <token> header.
   * Accepts either an active minted session token OR direct SUPERVISOR_TOKEN match
   * (for automated API/REST supervisor calls).
   */
  verifyRequest(req: Request): { authorized: boolean; actor?: string } {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return { authorized: false };
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) return { authorized: false };

    const session = this.sessions.get(token);
    if (session) {
      return { authorized: true, actor: session.actor };
    }

    const envTok = this.getConfiguredEnvToken();
    if (envTok.length > 0 && safeStringEqual(token, envTok)) {
      return { authorized: true, actor: 'supervisor-token' };
    }

    return { authorized: false };
  }
}

export function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyWebhookSignature(
  rawPayload: string,
  signatureHeader: string | undefined,
): boolean {
  const secret = (process.env.UPI_WEBHOOK_SECRET ?? '').trim();
  if (!secret) return true; // In local/demo dev without secret configured
  if (!signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawPayload)
    .digest('hex');
  return safeStringEqual(signatureHeader.trim(), expected);
}
