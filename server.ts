import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function loadFirebaseWebApiKey(): string {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    return parsed.apiKey?.trim() || '';
  } catch {
    return '';
  }
}

const FIREBASE_WEB_API_KEY = loadFirebaseWebApiKey();

function getAdminEmailAllowlist(): Set<string> {
  const configured = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const defaults = ['irshad.hoora@gmail.com', 'md.irshad@hoora.me'];
  return new Set(configured.length > 0 ? configured : defaults);
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function verifyFirebaseBearerToken(
  req: Request
): Promise<VerifiedFirebaseUser | null> {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (!token || !FIREBASE_WEB_API_KEY) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        FIREBASE_WEB_API_KEY
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
      }>;
    };
    const u = data.users?.[0];
    if (!u?.localId || !u?.email || !u.emailVerified) return null;
    return {
      uid: u.localId,
      email: u.email.toLowerCase(),
      emailVerified: Boolean(u.emailVerified),
    };
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/auth/admin-eligibility', async (req: Request, res: Response) => {
    const verifiedUser = await verifyFirebaseBearerToken(req);
    if (!verifiedUser) {
      res.status(401).json({ canBootstrapAdmin: false });
      return;
    }
    const allowlist = getAdminEmailAllowlist();
    res.json({ canBootstrapAdmin: allowlist.has(verifiedUser.email) });
  });

  app.post('/api/invitations/send', async (req: Request, res: Response) => {
    const verifiedUser = await verifyFirebaseBearerToken(req);
    if (!verifiedUser) {
      res.status(401).json({ sent: false, configured: false, error: 'Authentication required.' });
      return;
    }

    const allowlist = getAdminEmailAllowlist();
    if (!allowlist.has(verifiedUser.email)) {
      res.status(403).json({ sent: false, configured: false, error: 'Only the Workspace Admin can send invitations.' });
      return;
    }

    const toEmail =
      typeof req.body?.toEmail === 'string' ? req.body.toEmail.trim().toLowerCase() : '';
    const recipientName =
      typeof req.body?.recipientName === 'string' ? req.body.recipientName.trim().slice(0, 100) : '';
    const roleLabel =
      typeof req.body?.roleLabel === 'string' ? req.body.roleLabel.trim().slice(0, 40) : 'Resource';
    const inviterName =
      typeof req.body?.inviterName === 'string' ? req.body.inviterName.trim().slice(0, 100) : 'Workspace Admin';
    const inviteUrl =
      typeof req.body?.inviteUrl === 'string' ? req.body.inviteUrl.trim() : '';

    if (!toEmail || !recipientName || !inviteUrl.startsWith('http')) {
      res.status(400).json({
        sent: false,
        configured: false,
        error: 'Valid recipient email, name, and invitation URL are required.',
      });
      return;
    }

    const resendKey = process.env.RESEND_API_KEY?.trim();
    const fromEmail = process.env.INVITE_FROM_EMAIL?.trim();
    if (!resendKey || !fromEmail) {
      res.json({
        sent: false,
        configured: false,
        reason:
          'Email delivery is not configured yet. Set RESEND_API_KEY and INVITE_FROM_EMAIL in server Secrets to send automated emails, or copy and share the secure invitation link directly.',
      });
      return;
    }

    try {
      const html = `
        <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;">
          <div style="display:inline-block;background:#FACC15;color:#0f172a;font-weight:700;padding:6px 12px;border-radius:6px;font-size:13px;margin-bottom:16px;">HOORA · DA TEAM WORKSPACE</div>
          <h2 style="margin:0 0 12px;font-size:18px;">You have been invited to Hoora DA Team</h2>
          <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#334155;">
            Hi ${escapeHtml(recipientName)},<br/><br/>
            ${escapeHtml(inviterName)} invited you to join the Hoora Technologies Data Analytics workspace as a <strong>${escapeHtml(roleLabel)}</strong>.
          </p>
          <p style="margin:20px 0;">
            <a href="${escapeHtml(inviteUrl)}" style="display:inline-block;background:#FACC15;color:#0f172a;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px;font-size:14px;">Accept Invitation</a>
          </p>
          <p style="margin:0;font-size:12px;color:#64748b;line-height:1.5;">
            Sign in with <strong>${escapeHtml(toEmail)}</strong> to activate your single-use invitation. If the button does not work, copy this link:<br/>
            <span style="word-break:break-all;color:#334155;">${escapeHtml(inviteUrl)}</span>
          </p>
        </div>
      `;

      const mailRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [toEmail],
          subject: 'Invitation to Hoora DA Team Workspace',
          html,
        }),
      });

      if (!mailRes.ok) {
        const errBody = await mailRes.text().catch(() => '');
        res.status(502).json({
          sent: false,
          configured: true,
          error: `Email provider returned an error (${mailRes.status}). ${errBody.slice(0, 160)}`,
        });
        return;
      }

      res.json({ sent: true, configured: true });
    } catch (error) {
      console.error('Invitation email send error:', error);
      res.status(502).json({
        sent: false,
        configured: true,
        error: 'Unable to send invitation email right now. Copy and share the invitation link manually.',
      });
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hoora DA Task Tracker server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
