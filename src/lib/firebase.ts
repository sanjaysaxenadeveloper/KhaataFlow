import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
  type UserCredential,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { Lang } from './i18n.ts';

export const SCOPES = ['https://www.googleapis.com/auth/gmail.send'] as const;

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Strictly in-memory Gmail OAuth access token cache (never localStorage or sessionStorage)
let cachedGmailAccessToken: string | null = null;
const tokenListeners = new Set<(hasToken: boolean) => void>();

function notifyTokenListeners(): void {
  const available = Boolean(cachedGmailAccessToken);
  for (const fn of tokenListeners) {
    fn(available);
  }
}

onAuthStateChanged(auth, (user) => {
  if (!user && cachedGmailAccessToken !== null) {
    cachedGmailAccessToken = null;
    notifyTokenListeners();
  }
});

export function captureGmailTokenFromResult(result: UserCredential): string | null {
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    cachedGmailAccessToken = credential.accessToken;
    notifyTokenListeners();
    return cachedGmailAccessToken;
  }
  return null;
}

export function getGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function clearGmailAccessToken(): void {
  cachedGmailAccessToken = null;
  notifyTokenListeners();
}

export function subscribeGmailTokenState(listener: (hasToken: boolean) => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export async function connectGmailWithGoogle(): Promise<{ user: User; accessToken: string }> {
  const gmailProvider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    gmailProvider.addScope(scope);
  }
  gmailProvider.setCustomParameters({ prompt: 'consent' });
  const result = await signInWithPopup(auth, gmailProvider);
  const token = captureGmailTokenFromResult(result);
  if (!token) {
    throw new Error('Could not obtain Gmail permission from Google Sign-In. Please try again.');
  }
  return { user: result.user, accessToken: token };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export interface UserShopAccount {
  ownerId: string;
  shopName: string;
  ownerName: string;
  stateCode: string;
  language: Lang;
  email: string;
  phone: string;
}

// Validation constants mirrored verbatim from firebase-blueprint.json
export const PROFILE_LIMITS = {
  SHOP_NAME_MIN: 2,
  SHOP_NAME_MAX: 80,
  OWNER_NAME_MIN: 2,
  OWNER_NAME_MAX: 80,
  STATE_CODE_PATTERN: /^[0-9]{2}$/,
  EMAIL_MIN: 3,
  EMAIL_MAX: 120,
  PHONE_MAX: 20,
  PHONE_PATTERN: /^[0-9+\-\s]*$/,
} as const;

export function sanitizeShopAccountInput(input: {
  shopName: string;
  ownerName: string;
  stateCode: string;
  language: Lang;
  email: string;
  phone: string;
}): { ok: true; value: Omit<UserShopAccount, 'ownerId'> } | { ok: false; error: string } {
  const shopName = input.shopName.trim().replace(/\s+/g, ' ');
  const ownerName = input.ownerName.trim().replace(/\s+/g, ' ');
  const stateCode = input.stateCode.trim();
  const language: Lang = input.language === 'hi' ? 'hi' : 'en';
  const email = input.email.trim().slice(0, PROFILE_LIMITS.EMAIL_MAX);
  const phone = input.phone.trim();

  if (
    shopName.length < PROFILE_LIMITS.SHOP_NAME_MIN ||
    shopName.length > PROFILE_LIMITS.SHOP_NAME_MAX
  ) {
    return { ok: false, error: 'Shop name must be 2 to 80 characters.' };
  }
  if (
    ownerName.length < PROFILE_LIMITS.OWNER_NAME_MIN ||
    ownerName.length > PROFILE_LIMITS.OWNER_NAME_MAX
  ) {
    return { ok: false, error: 'Owner name must be 2 to 80 characters.' };
  }
  if (!PROFILE_LIMITS.STATE_CODE_PATTERN.test(stateCode)) {
    return { ok: false, error: 'Select a valid 2-digit GST state code.' };
  }
  if (email.length < PROFILE_LIMITS.EMAIL_MIN || email.length > PROFILE_LIMITS.EMAIL_MAX) {
    return { ok: false, error: 'A verified Google account email is required.' };
  }
  if (phone.length > PROFILE_LIMITS.PHONE_MAX || !PROFILE_LIMITS.PHONE_PATTERN.test(phone)) {
    return { ok: false, error: 'Phone number can only include digits, spaces, +, or - (max 20 chars).' };
  }

  return {
    ok: true,
    value: { shopName, ownerName, stateCode, language, email, phone },
  };
}

export async function fetchUserShopAccount(uid: string): Promise<UserShopAccount | null> {
  const profilePath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;

  let profileSnap;
  try {
    profileSnap = await getDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }

  if (!profileSnap.exists()) {
    return null;
  }

  const profileData = profileSnap.data();
  let email = auth.currentUser?.email ?? '';
  let phone = '';

  try {
    const privateSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    if (privateSnap.exists()) {
      const pData = privateSnap.data();
      if (typeof pData.email === 'string') email = pData.email;
      if (typeof pData.phone === 'string') phone = pData.phone;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, privatePath);
  }

  return {
    ownerId: uid,
    shopName: String(profileData.shopName ?? ''),
    ownerName: String(profileData.ownerName ?? ''),
    stateCode: String(profileData.stateCode ?? '27'),
    language: profileData.language === 'hi' ? 'hi' : 'en',
    email,
    phone,
  };
}

export async function createUserShopAccount(
  uid: string,
  input: {
    shopName: string;
    ownerName: string;
    stateCode: string;
    language: Lang;
    email: string;
    phone: string;
  },
): Promise<UserShopAccount> {
  const checked = sanitizeShopAccountInput(input);
  if (!checked.ok) {
    throw new Error(checked.error);
  }

  const { shopName, ownerName, stateCode, language, email, phone } = checked.value;
  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.set(doc(db, 'users', uid), {
    ownerId: uid,
    shopName,
    ownerName,
    stateCode,
    language,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'users', uid, 'private', 'info'), {
    ownerId: uid,
    email,
    phone,
    createdAt: now,
    updatedAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}`);
  }

  return {
    ownerId: uid,
    shopName,
    ownerName,
    stateCode,
    language,
    email,
    phone,
  };
}

export async function updateUserPreferredLanguage(uid: string, language: Lang): Promise<void> {
  const profilePath = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      language,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, profilePath);
  }
}
