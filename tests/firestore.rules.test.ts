import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const BLUEPRINT_PATH = path.resolve(process.cwd(), 'firebase-blueprint.json');

describe('Firestore Security Rules & Blueprint Invariants (Dirty Dozen TDD)', () => {
  it('enforces default-deny catch-all, verified owner checks, and zero blanket reads', () => {
    const rules = fs.readFileSync(RULES_PATH, 'utf8');
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toContain('match /{document=**}');
    expect(rules).toContain('allow read, write: if false;');
    expect(rules).toContain('request.auth.token.email_verified == true');
    expect(rules).toContain('allow list: if false;');
    expect(rules).not.toMatch(/allow\s+read\s*:\s*if\s+isSignedIn\(\)\s*;/);
  });

  it('enforces Validation Blueprints with hasAll/hasOnly, immutable fields, and server timestamps', () => {
    const rules = fs.readFileSync(RULES_PATH, 'utf8');
    expect(rules).toContain('function isValidUserShopProfile(data)');
    expect(rules).toContain('function isValidUserPrivateInfo(data)');
    expect(rules).toContain('data.keys().hasAll(');
    expect(rules).toContain('data.keys().hasOnly(');
    expect(rules).toContain('incoming().createdAt == request.time');
    expect(rules).toContain('incoming().createdAt == existing().createdAt');
    expect(rules).toContain('incoming().ownerId == existing().ownerId');
    expect(rules).toContain('incoming().diff(existing()).affectedKeys().hasOnly(');
  });

  it('enforces PII isolation, Master Gate exists/existsAfter, and blueprint maxLength sync', () => {
    const rules = fs.readFileSync(RULES_PATH, 'utf8');
    const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8'));

    const shopMax = blueprint.entities.UserShopProfile.properties.shopName.maxLength;
    const emailMax = blueprint.entities.UserPrivateInfo.properties.email.maxLength;
    const phoneMax = blueprint.entities.UserPrivateInfo.properties.phone.maxLength;

    expect(rules).toContain(`data.shopName.size() <= ${shopMax}`);
    expect(rules).toContain(`data.email.size() <= ${emailMax}`);
    expect(rules).toContain(`data.phone.size() <= ${phoneMax}`);
    expect(rules).toContain("docId == 'info'");
    expect(rules).toContain('exists(/databases/$(database)/documents/users/$(userId))');
    expect(rules).toContain('existsAfter(/databases/$(database)/documents/users/$(userId))');
  });
});
