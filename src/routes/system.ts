// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 Aryalleh (https://github.com/Aryalleh)
// Required Notice: keep this header in all copies. Noncommercial use only; see LICENSE and NOTICE. [id: 404a2aae-5b26-406a-bed3-06793429f0e2]
/** System status + public bootstrap endpoint. */
import { Hono } from 'hono';
import type { HonoEnv } from '../http-types';
import { ok } from '../lib/response';
import { requireAccess } from '../middleware/access';
import { getSetupRow } from '../services/setup-service';
import { getIntegration } from '../db/repositories/cloudflare-repo';
import { getActiveSeller } from '../db/repositories/seller-repo';
import { getGeneralSettings, getEInvoiceSettings } from '../services/settings-service';
import { secretStorageEnabled } from '../services/secret-service';
import { all } from '../db/client';
import { listAudit } from '../services/audit-service';

export const systemRoutes = new Hono<HonoEnv>();

// Only /bootstrap is public; every other system route needs a logged-in user.
systemRoutes.use('*', async (c, next) => (c.req.path === '/api/system/bootstrap' ? next() : requireAccess(c, next)));

/** Public: minimal info the SPA needs before auth to decide setup vs app. */
systemRoutes.get('/bootstrap', async (c) => {
  const setup = await getSetupRow(c.env.DB);
  const general = await getGeneralSettings(c.env.DB);
  return ok(c, {
    setupState: c.get('setupState'),
    appName: general.app_name,
    locale: general.locale,
    timezone: general.timezone,
    invoiceLanguage: general.invoice_language,
    invoiceMode: general.invoice_mode,
    defaultCurrency: general.currency,
    theme: general.theme,
    hasOwner: Boolean(setup?.state === 'ACTIVE'),
  });
});

/** Authenticated: full system status board. */
systemRoutes.get('/status', async (c) => {
  const cf = await getIntegration(c.env.DB);
  const seller = await getActiveSeller(c.env.DB);
  const einvoice = await getEInvoiceSettings(c.env.DB);
  const failedJobs = await all<{ n: number }>(c.env.DB, `SELECT COUNT(*) AS n FROM job_failures WHERE resolved=0`);
  const invalid = await all<{ n: number }>(c.env.DB, `SELECT COUNT(*) AS n FROM received_invoices WHERE validation_status IN ('BASIC_INVALID','STRICT_INVALID','PROCESSING_ERROR')`);

  const items: Record<string, string> = {
    D1: 'OK',
    R2: 'OK',
    DurableObject: 'OK',
    Queue: 'OK',
    BrowserRun: 'OK',
    CloudflareAccess: cf?.access_aud ? 'OK' : c.env.ENVIRONMENT === 'production' ? 'NOT_CONFIGURED' : 'WARNING',
    CustomDomain: cf?.primary_domain ? 'OK' : 'NOT_CONFIGURED',
    InboundEmail: cf?.email_routing_enabled ? 'OK' : 'NOT_CONFIGURED',
    OutboundEmail: 'NOT_CONFIGURED',
    EInvoiceParser: 'OK',
    KoSITValidator: einvoice.kosit_url ? 'OK' : 'NOT_CONFIGURED',
    ArchiveLock: 'WARNING', // must be verified out-of-band; never assume
    SecretStore: secretStorageEnabled(c.env) ? 'OK' : 'NOT_CONFIGURED',
    SellerProfile: seller ? 'OK' : 'NOT_CONFIGURED',
  };

  return ok(c, {
    items,
    failedJobs: failedJobs[0]?.n ?? 0,
    invalidEInvoices: invalid[0]?.n ?? 0,
  });
});

systemRoutes.get('/audit', async (c) => {
  const limit = Number(c.req.query('limit') ?? '200') || 200;
  return ok(c, await listAudit(c.env.DB, Math.min(Math.max(limit, 1), 1000), {
    entityType: c.req.query('entity_type') || undefined,
    entityId: c.req.query('entity_id') || undefined,
  }));
});
