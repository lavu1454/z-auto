import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import type { NextFunction, Request, Response, CookieOptions } from 'express';
import type { AppConfig } from './config.ts';
import { SessionsFileSchema } from './schema.ts';
import { atomicWriteFile, type PersistentStore } from './store.ts';
import type {
  PublicUser,
  StoredUser,
  TenantSecurityContext,
  UserRole,
} from '../shared/types.ts';
import { HttpError } from './httpError.ts';
import {
  assertNoForgedTenantContext,
  getUserRoles,
  resolveTenantContext,
} from './tenantSecurity.ts';

export const SESSION_COOKIE_NAME = 'zauto_session';

export interface AuthenticatedRequest extends Request {
  authUser?: PublicUser;
  sessionToken?: string;
  tenantContext?: TenantSecurityContext;
}

export interface SessionEntry {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string;
  activeCompanyId?: string;
  membershipId?: string;
  membershipVersion?: number;
  revokedAt?: string | null;
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    ...(user.roles && user.roles.length > 0 ? { roles: [...user.roles] } : {}),
    allowedBranchIds: [...user.allowedBranchIds],
    active: user.active,
    demo: user.demo,
    ...(user.tenantId ? { tenantId: user.tenantId } : {}),
    ...(user.companyName ? { companyName: user.companyName } : {}),
    ...(user.email ? { email: user.email } : {}),
    ...(user.emailVerified !== undefined ? { emailVerified: user.emailVerified } : {}),
    ...(user.authProvider ? { authProvider: user.authProvider } : {}),
    ...(user.platformAdmin !== undefined ? { platformAdmin: user.platformAdmin } : {}),
    ...(user.membershipVersion !== undefined ? { membershipVersion: user.membershipVersion } : {}),
  };
}

export class SessionManager {
  private readonly config: AppConfig;
  private sessions: Map<string, SessionEntry> = new Map();
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(config: AppConfig) {
    this.config = config;
  }

  public async init(): Promise<void> {
    await fsp.mkdir(this.config.dataDir, { recursive: true });
    if (fs.existsSync(this.config.sessionsFile)) {
      try {
        const raw = await fsp.readFile(this.config.sessionsFile, 'utf8');
        const parsed = SessionsFileSchema.parse(JSON.parse(raw));
        const now = Date.now();
        this.sessions.clear();
        for (const s of parsed.sessions) {
          if (Date.parse(s.expiresAt) > now) {
            this.sessions.set(s.tokenHash, s);
          }
        }
        return;
      } catch {
        // Sessions are ephemeral short-lived tokens; reset empty sessions file if unreadable
        this.sessions.clear();
      }
    }
    await this.persist();
  }

  private async persist(): Promise<void> {
    const task = this.writeQueue.then(async () => {
      const payload = {
        schemaVersion: 1 as const,
        sessions: Array.from(this.sessions.values()),
      };
      await atomicWriteFile(this.config.sessionsFile, JSON.stringify(payload, null, 2));
    });
    this.writeQueue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  public async createSession(
    userId: string,
    membershipMeta?: {
      activeCompanyId?: string;
      membershipId?: string;
      membershipVersion?: number;
    },
  ): Promise<{ token: string; expiresAt: string }> {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.config.sessionTtlMs).toISOString();

    this.pruneExpired();
    this.sessions.set(tokenHash, {
      tokenHash,
      userId,
      createdAt: now.toISOString(),
      expiresAt,
      lastSeenAt: now.toISOString(),
      ...(membershipMeta?.activeCompanyId ? { activeCompanyId: membershipMeta.activeCompanyId } : {}),
      ...(membershipMeta?.membershipId ? { membershipId: membershipMeta.membershipId } : {}),
      ...(membershipMeta?.membershipVersion !== undefined
        ? { membershipVersion: membershipMeta.membershipVersion }
        : {}),
      revokedAt: null,
    });
    await this.persist();
    return { token, expiresAt };
  }

  public getSession(token: string): SessionEntry | null {
    const tokenHash = hashSessionToken(token);
    const entry = this.sessions.get(tokenHash);
    if (!entry) {
      return null;
    }
    if (entry.revokedAt) {
      return null;
    }
    if (Date.parse(entry.expiresAt) <= Date.now()) {
      this.sessions.delete(tokenHash);
      void this.persist();
      return null;
    }
    entry.lastSeenAt = new Date().toISOString();
    return entry;
  }

  public async revokeSession(token: string): Promise<void> {
    const tokenHash = hashSessionToken(token);
    if (this.sessions.delete(tokenHash)) {
      await this.persist();
    }
  }

  /**
   * Immediately revoke all active sessions for a user (optionally scoped to a single companyId)
   * following deactivation, role change, branch removal, or transfer.
   */
  public async revokeAllSessionsForUser(userId: string, companyId?: string): Promise<number> {
    let revokedCount = 0;
    for (const [key, entry] of this.sessions.entries()) {
      if (entry.userId !== userId) continue;
      if (companyId && entry.activeCompanyId && entry.activeCompanyId !== companyId) continue;
      this.sessions.delete(key);
      revokedCount++;
    }
    if (revokedCount > 0) {
      await this.persist();
    }
    return revokedCount;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.sessions.entries()) {
      if (Date.parse(entry.expiresAt) <= now) {
        this.sessions.delete(key);
      }
    }
  }
}

export function extractSessionToken(req: Request): string | null {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim() !== '') {
    return cookieToken.trim();
  }
  const authHeader = req.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token !== '') {
      return token;
    }
  }
  return null;
}

function normalizeHostHeader(host: string): string {
  const lower = host.trim().toLowerCase();
  if (lower.endsWith(':443')) return lower.slice(0, -4);
  if (lower.endsWith(':80')) return lower.slice(0, -3);
  return lower;
}

export function getSessionCookieOptions(req: Request): CookieOptions {
  const forwardedProto = (req.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isHttps = req.secure || forwardedProto === 'https';
  if (isHttps) {
    return {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
    };
  }
  return {
    httpOnly: true,
    secure: false,
    sameSite: 'lax',
    path: '/',
  };
}

export function csrfOriginGuard(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const secFetchSite = req.get('sec-fetch-site');
  if (secFetchSite === 'cross-site') {
    res.status(403).json({
      code: 'CSRF_BLOCKED',
      message: 'Cross-site mutation request rejected',
      details: { secFetchSite },
    });
    return;
  }

  const origin = req.get('origin');
  if (origin) {
    let originHost: string | null = null;
    try {
      originHost = normalizeHostHeader(new URL(origin).host);
    } catch {
      originHost = null;
    }
    const rawExpectedHost = (req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim();
    const expectedHost = normalizeHostHeader(rawExpectedHost);
    if (!originHost || !expectedHost || originHost !== expectedHost) {
      res.status(403).json({
        code: 'CSRF_ORIGIN_MISMATCH',
        message: 'Request Origin does not match host',
        details: { originHost, expectedHost },
      });
      return;
    }
  }

  next();
}

export function createRequireAuth(store: PersistentStore, sessions: SessionManager) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const token = extractSessionToken(req);
    if (!token) {
      res.status(401).json({
        code: 'UNAUTHENTICATED',
        message: 'Authentication required',
        details: null,
      });
      return;
    }

    const session = sessions.getSession(token);
    if (!session) {
      res.status(401).json({
        code: 'SESSION_EXPIRED',
        message: 'Session invalid or expired',
        details: null,
      });
      return;
    }

    const snapshot = store.getSnapshot();
    const user = snapshot.users.find((u) => u.id === session.userId && u.active);
    if (!user) {
      res.status(401).json({
        code: 'USER_INACTIVE',
        message: 'Authenticated user no longer active',
        details: null,
      });
      return;
    }

    const publicUser = toPublicUser(user);
    try {
      const tenantContext = resolveTenantContext(publicUser, snapshot, store.getConfig(), {
        activeCompanyId: session.activeCompanyId,
        membershipId: session.membershipId,
        membershipVersion: session.membershipVersion,
        revokedAt: session.revokedAt,
      });
      assertNoForgedTenantContext(req, tenantContext);
      const companyRec = (snapshot.companies ?? []).find((c) => c.id === tenantContext.companyId);
      req.authUser = {
        ...publicUser,
        role: tenantContext.role,
        roles: [...tenantContext.roles],
        allowedBranchIds: [...tenantContext.allowedBranchIds],
        tenantId: tenantContext.companyId,
        ...(companyRec ? { companyName: companyRec.name } : {}),
        membershipVersion: tenantContext.membershipVersion,
      };
      req.tenantContext = tenantContext;
      req.sessionToken = token;
      next();
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({
          code: err.code,
          message: err.message,
          details: err.details,
        });
        return;
      }
      res.status(403).json({
        code: 'TENANT_CONTEXT_INVALID',
        message: 'Unable to verify authenticated company context.',
        details: null,
      });
    }
  };
}

export function requireRoles(...allowedRoles: UserRole[]) {
  const allowed = new Set<UserRole>(allowedRoles);
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({
        code: 'UNAUTHENTICATED',
        message: 'Authentication required',
        details: null,
      });
      return;
    }
    const actorRoles = getUserRoles(req.authUser);
    if (!actorRoles.some((r) => allowed.has(r))) {
      res.status(403).json({
        code: 'FORBIDDEN_ROLE',
        message: `Role ${actorRoles.join('/')} is not permitted for this action`,
        details: { requiredRoles: allowedRoles },
      });
      return;
    }
    next();
  };
}

export function userCanAccessBranch(user: PublicUser, branchId: string): boolean {
  return user.allowedBranchIds.includes(branchId);
}
