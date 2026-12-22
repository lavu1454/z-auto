import { adminAuth } from '../lib/firebase-admin.ts';
import type { AuthProviderKind } from '../shared/types.ts';
import type { ExternalIdentityVerifier, VerifiedExternalIdentity } from './identityProvider.ts';
import { HttpError } from './httpError.ts';

/**
 * Verifies Google / Firebase ID tokens cryptographically via Google's public certs.
 * IMPORTANT: Verification proves identity ONLY — it NEVER grants company access, roles, or
 * platformAdmin privileges without a separately validated active `company_memberships` record.
 */
export class FirebaseIdentityVerifier implements ExternalIdentityVerifier {
  public readonly provider: AuthProviderKind = 'GOOGLE_PENDING_CONFIG';
  public get configured(): boolean {
    return adminAuth !== null;
  }

  public async verifyIdToken(idToken: string): Promise<VerifiedExternalIdentity> {
    const clean = idToken.trim();
    if (!clean) {
      throw new HttpError(401, 'MISSING_ID_TOKEN', 'External identity token is required.');
    }

    if (!adminAuth) {
      throw new HttpError(
        503,
        'AUTH_PROVIDER_NOT_CONFIGURED',
        'Firebase production authentication is not configured in this environment.',
      );
    }

    try {
      const decoded = await adminAuth.verifyIdToken(clean);
      const email = (decoded.email ?? '').trim().toLowerCase();
      if (!email) {
        throw new HttpError(
          401,
          'EXTERNAL_EMAIL_MISSING',
          'Verified Google identity did not include an email address.',
        );
      }
      return {
        provider: this.provider,
        subject: decoded.uid,
        email,
        emailVerified: Boolean(decoded.email_verified),
        displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
      };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      console.error('[Z Auto Auth] Firebase ID token verification failed:', error);
      throw new HttpError(401, 'INVALID_ID_TOKEN', 'Invalid or expired external sign-in token.');
    }
  }
}
