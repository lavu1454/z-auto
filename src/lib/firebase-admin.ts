import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';

interface FirebaseAppletConfig {
  projectId?: unknown;
}

function resolveFirebaseProjectId(): string | null {
  const envProjectId = (process.env.FIREBASE_PROJECT_ID ?? '').trim();
  if (envProjectId) {
    return envProjectId;
  }

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    return null;
  }

  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
    return typeof raw.projectId === 'string' && raw.projectId.trim() ? raw.projectId.trim() : null;
  } catch {
    return null;
  }
}

const projectId = resolveFirebaseProjectId();

// verifyIdToken() validates signatures against Google public certificates with zero IAM required.
// When unconfigured (e.g., local demo mode without firebase-applet-config.json), adminAuth stays null
// so production external auth fails closed without fabricating credentials.
const adminApp = projectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId })
  : null;

export const adminAuth: Auth | null = adminApp ? getAuth(adminApp) : null;

export function isFirebaseAdminConfigured(): boolean {
  return adminAuth !== null;
}
