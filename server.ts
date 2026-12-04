import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import {
  buildPlatformSnapshot,
  executeSuperAdminAction,
  recordCenterBillingUpdate,
  runSuperAdminAiChat,
  verifySuperAdminFromAuthHeader,
} from './server/superAiEngine.ts';
import type { ChatTurnInput, ExecuteActionRequest, SubscriptionPlan } from './server/superAiEngine.ts';

import {
  activateCenterWithCode,
  changeOrResetUserPassword,
  checkLoginLockoutServer,
  connectDedicatedDbForCenter,
  hashPasswordForSignedInUser,
  prepareCenterSecurity,
  recordLoginAttemptServer,
  regenerateActivationCodeForCenter,
  testDedicatedDatabaseConnection,
  verifyAdminOrSuperFromAuthHeader,
} from './server/centerSecurity.ts';
import type { DedicatedDbTestInput } from './server/centerSecurity.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function getErrorStatus(err: unknown): number {
  if (typeof err === 'object' && err !== null && 'httpStatus' in err) {
    const code = Number((err as { httpStatus: unknown }).httpStatus);
    if (Number.isInteger(code) && code >= 400 && code < 600) {
      return code;
    }
  }
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const code = Number((err as { status: unknown }).status);
    if (Number.isInteger(code) && code >= 400 && code < 600) {
      return code;
    }
  }
  return 500;
}

function getErrorMessage(err: unknown): string {
  const status = getErrorStatus(err);
  if (status >= 500) {
    console.error('[HAMKOR API Error]', err instanceof Error ? err.message : 'Unexpected server error');
    return status === 503 ? 'Service temporarily unavailable.' : 'Internal server error.';
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Bad request';
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Dedicated Database Connection Test (Super Admin)
  app.post('/api/centers/test-db', async (req: Request, res: Response) => {
    try {
      const admin = await verifySuperAdminFromAuthHeader(req.headers.authorization);
      const body = (req.body || {}) as DedicatedDbTestInput;
      const result = await testDedicatedDatabaseConnection(admin, body);
      res.json(result);
    } catch (err) {
      res.status(getErrorStatus(err)).json({ error: getErrorMessage(err) });
    }
  });

  // Prepare Center Activation Security & Encrypt Optional DB Secrets (Super Admin)
  app.post('/api/centers/prepare-security', async (req: Request, res: Response) => {
    try {
      const admin = await verifySuperAdminFromAuthHeader(req.headers.authorization);
      const body = (req.body || {}) as {
        centerId?: string;
        adminPassword?: string;
        dedicatedServiceAccountJson?: string;
      };
      const result = await prepareCenterSecurity(admin, {
        centerId: String(body.centerId || ''),
        adminPassword: String(body.adminPassword || ''),
        dedicatedServiceAccountJson:
          typeof body.dedicatedServiceAccountJson === 'string'
            ? body.dedicatedServiceAccountJson
            : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(getErrorStatus(err)).json({ error: getErrorMessage(err) });
    }
  });

  // Activate Center with One-Time Code (Center Admin / Super Admin)
  app.post('/api/centers/activate', async (req: Request, res: Response) => {
    try {
      const caller = await verifyAdminOrSuperFromAuthHeader(req.headers.authorization);
      const body = (req.body || {}) as { centerId?: string; code?: string };
      const result = await activateCenterWithCode(caller, {
        centerId: String(body.centerId || ''),
        code: String(body.code || ''),
      });
      res.json(result);
    } catch (err) {
      res.status(getErrorStatus(err)).json({ error: getErrorMessage(err) });
    }
  });

  // Regenerate One-Time Activation Code (Super Admin)
  app.post('/api/centers/regenerate-code', async (req: Request, res: Response) => {
    try {
      const admin = await verifySuperAdminFromAuthHeader(req.headers.authorization);
      const body = (req.body || {}) as { centerId?: string };
      const result = await regenerateActivationCodeForCenter(admin, String(body.centerId || ''));
      res.json(result);
    } catch (err) {
      res.status(getErrorStatus(err)).json({ error: getErrorMessage(err) });
    }
  });

  // Connect Dedicated DB to Existing Center (Super Admin)
  app.post('/api/centers/connect-dedicated-db', async (req: Request, res: Response) => {
    try {
      const admin = await verifySuperAdminFromAuthHeader(req.headers.authorization);
      const body = (req.body || {}) as {
        centerId?: string;
        dedicatedConfig?: DedicatedDbTestInput;
      };
      const result = await connectDedicatedDbForCenter(admin, {
        centerId: String(body.centerId || ''),
        dedicatedConfig: body.dedicatedConfig || { projectId: '' },
      });
      res.json(result);
    } catch (err) {
      res.status(getErrorStatus(err)).json({ error: getErrorMessage(err) });
    }
  });

  // Hash Password via scrypt (Authenticated user / admin)
  app.post('/api/users/hash-password', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { password?: string };
      const result = await hashPasswordForSignedInUser(
        req.headers.authorization,
        String(body.password || '')
      );
      res.json(result);
    } catch (err) {
      res.status(getErrorStatus(err)).json({ error: getErrorMessage(err) });
    }
  });

  // Login Brute-Force Lockout Check & Recorder (Server-side without Cloud Function dependency)
  app.post('/api/auth/lockout-check', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { email?: string };
      const status = await checkLoginLockoutServer(String(body.email || ''));
      res.json(status);
    } catch (err) {
      res.status(getErrorStatus(err)).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/auth/lockout-record', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { email?: string; success?: boolean };
      const status = await recordLoginAttemptServer(
        String(body.email || ''),
        Boolean(body.success)
      );
      res.json(status);
    } catch (err) {
      res.status(getErrorStatus(err)).json({ error: getErrorMessage(err) });
    }
  });

  // Super Admin & Center Admin Password Management
  app.post('/api/users/change-password', async (req: Request, res: Response) => {
    try {
      const caller = await verifyAdminOrSuperFromAuthHeader(req.headers.authorization);
      const body = (req.body || {}) as {
        targetUid?: string;
        newPassword?: string;
        mustChangePassword?: boolean;
      };
      const result = await changeOrResetUserPassword(caller, {
        targetUid: String(body.targetUid || ''),
        newPassword: typeof body.newPassword === 'string' ? body.newPassword : '',
        mustChangePassword: body.mustChangePassword,
      });
      res.json(result);
    } catch (err) {
      res.status(getErrorStatus(err)).json({ error: getErrorMessage(err) });
    }
  });

  // Super Admin AI Platform Snapshot & Health
  app.get('/api/super-ai/overview', async (req: Request, res: Response) => {
    try {
      const admin = await verifySuperAdminFromAuthHeader(req.headers.authorization);
      const snapshot = await buildPlatformSnapshot(admin.idToken);
      res.json({ snapshot });
    } catch (err) {
      const status = getErrorStatus(err);
      res.status(status).json({ error: getErrorMessage(err) });
    }
  });

  // Super Admin AI Executive Chat (Server-side Gemini + Verified Role)
  app.post('/api/super-ai/chat', async (req: Request, res: Response) => {
    try {
      const admin = await verifySuperAdminFromAuthHeader(req.headers.authorization);
      const body = req.body as {
        message?: unknown;
        language?: unknown;
        history?: unknown;
      };

      const message = typeof body?.message === 'string' ? body.message.trim() : '';
      if (!message || message.length > 4000) {
        res.status(400).json({ error: 'Message is required (1-4000 characters).' });
        return;
      }

      const rawLang = body?.language;
      const language: 'tj' | 'ru' | 'en' =
        rawLang === 'ru' || rawLang === 'en' ? rawLang : 'tj';

      const history: ChatTurnInput[] = Array.isArray(body?.history)
        ? body.history
            .filter(
              (item): item is { role: 'user' | 'assistant'; content: string } =>
                typeof item === 'object' &&
                item !== null &&
                (item.role === 'user' || item.role === 'assistant') &&
                typeof item.content === 'string' &&
                item.content.trim().length > 0
            )
            .slice(-12)
            .map((item) => ({
              role: item.role,
              content: item.content.slice(0, 4000),
            }))
        : [];

      const snapshot = await buildPlatformSnapshot(admin.idToken);
      const response = await runSuperAdminAiChat({
        snapshot,
        message,
        language,
        history,
      });

      res.json({
        response,
        snapshotGeneratedAt: snapshot.generatedAt,
      });
    } catch (err) {
      const status = getErrorStatus(err);
      res.status(status).json({ error: getErrorMessage(err) });
    }
  });

  // Confirmed AI Administrative Action Execution (Predefined Allowlisted Writes Only)
  app.post('/api/super-ai/execute-action', async (req: Request, res: Response) => {
    try {
      const admin = await verifySuperAdminFromAuthHeader(req.headers.authorization);
      const body = req.body as ExecuteActionRequest;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid request payload.' });
        return;
      }

      const result = await executeSuperAdminAction(admin, body);
      res.json(result);
    } catch (err) {
      const status = getErrorStatus(err);
      res.status(status).json({ error: getErrorMessage(err) });
    }
  });

  // Direct Subscription / Payment Recording from Super AI Finance Panel
  app.post('/api/super-ai/billing/record', async (req: Request, res: Response) => {
    try {
      const admin = await verifySuperAdminFromAuthHeader(req.headers.authorization);
      const body = req.body as {
        centerId?: string;
        plan?: SubscriptionPlan;
        amount?: number;
        status?: 'paid' | 'pending' | 'overdue';
        kind?: 'payment' | 'invoice' | 'renewal' | 'upgrade';
        extendMonths?: number;
        note?: string;
      };

      const validStatus =
        body?.status === 'pending' || body?.status === 'overdue' ? body.status : 'paid';
      const validKind =
        body?.kind === 'invoice' || body?.kind === 'renewal' || body?.kind === 'upgrade'
          ? body.kind
          : 'payment';

      const result = await recordCenterBillingUpdate(admin, {
        centerId: String(body?.centerId || ''),
        plan: (body?.plan || 'basic') as SubscriptionPlan,
        amount: Number(body?.amount ?? 0),
        status: validStatus,
        kind: validKind,
        extendMonths: Number(body?.extendMonths ?? 1),
        note: typeof body?.note === 'string' ? body.note : '',
      });

      res.json(result);
    } catch (err) {
      const status = getErrorStatus(err);
      res.status(status).json({ error: getErrorMessage(err) });
    }
  });

  // Ensure unknown /api/* routes return JSON 404 rather than HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Express error middleware for /api/* (e.g., malformed JSON, body too large, unhandled errors)
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const errObj =
      typeof err === 'object' && err !== null
        ? (err as { type?: unknown; status?: unknown; statusCode?: unknown })
        : {};
    if (errObj.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    if (errObj.type === 'entity.too.large') {
      res.status(413).json({ error: 'Payload too large.' });
      return;
    }
    const status = getErrorStatus(err);
    res.status(status).json({ error: getErrorMessage(err) });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response, next: NextFunction) => {
      const indexPath = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexPath)) {
        next();
        return;
      }
      res.sendFile(indexPath);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HAMKOR server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start HAMKOR server:', err);
  process.exit(1);
});
