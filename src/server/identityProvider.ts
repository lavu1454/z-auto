import type { AppConfig } from './config.ts';
import type { AuthProviderKind, AuthProviderStatus } from '../shared/types.ts';
import { HttpError } from './httpError.ts';

export interface VerifiedExternalIdentity {
  provider: AuthProviderKind;
  subject: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
}

export interface ExternalIdentityVerifier {
  readonly provider: AuthProviderKind;
  readonly configured: boolean;
  verifyIdToken(token: string): Promise<VerifiedExternalIdentity>;
}

/**
 * Returns the truthful authentication and delivery capability status for the current server.
 * Google Sign-In and transactional email delivery are NOT provisioned in Phase 8B.2.
 */
export function getAuthProviderStatus(config: AppConfig): AuthProviderStatus {
  const isProd = (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  const demoActive = config.demoMode && !isProd;
  return {
    demoModeEnabled: demoActive,
    googleSignInConfigured: false,
    emailDeliveryConfigured: false,
    mode: demoActive ? 'DEMO_AND_LOCAL' : 'LOCAL_ONLY_NO_EXTERNAL_IDP',
    notes: demoActive
      ? 'Local accounts and controlled demo/development tools are active. Google Sign-In and email delivery are not configured.'
      : 'Production-safe mode active: demo sign-in and demo identity helpers are disabled. External Google Sign-In requires approved provider configuration.',
  };
}

/**
 * Placeholder adapter for future Google Sign-In / external identity verification.
 * Intentionally fails closed without fabricating credentials or making outbound network calls.
 */
export class UnconfiguredGoogleIdentityVerifier implements ExternalIdentityVerifier {
  public readonly provider: AuthProviderKind = 'GOOGLE_PENDING_CONFIG';
  public readonly configured = false;

  public async verifyIdToken(_token: string): Promise<VerifiedExternalIdentity> {
    throw new HttpError(
      503,
      'AUTH_PROVIDER_NOT_CONFIGURED',
      'Google Sign-In is not yet configured for this environment.',
    );
  }
}

/**
 * Normalize an email address for consistent, case-insensitive membership and invitation matching.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Enforce that development-only identity confirmation helpers are strictly disabled in
 * production or whenever DEMO_MODE=false.
 */
export function assertDevIdentityAllowed(config: AppConfig): void {
  const isProd = (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  if (isProd || !config.demoMode) {
    throw new HttpError(
      403,
      'DEMO_MODE_DISABLED',
      'Development identity confirmation is disabled outside controlled demo/development mode.',
    );
  }
}
