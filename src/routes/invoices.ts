// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 Aryalleh (https://github.com/Aryalleh)
// Required Notice: keep this header in all copies. Noncommercial use only; see LICENSE and NOTICE. [id: 404a2aae-5b26-406a-bed3-06793429f0e2]
import { buildTaxNote } from '../services/tax-note';
import { iranTreatment, isIranCurrency } from '../services/iran-tax';
import { Hono } from 'hono';
import type { HonoEnv } from '../http-types';
import { z } from 'zod';
import { ok } from '../lib/response';
import { AppError } from '../lib/errors';
import { parseBody } from '../lib/validate-request';
import { invoiceDraftSchema } from '../lib/schemas';
import { rateLimit } from '../middleware/rate-limit';
import {
  getInvoice, getItems, listInvoices, deleteDraft, setStatus, getRelations, getInstallments, markInstallmentPaid,
} from '../db/repositories/invoice-repo';
import { getActiveSeller } from '../db/repositories/seller-repo';
import { getCustomerById } from '../db/repositories/customer-repo';
import { createInvoiceDraft, updateInvoiceDraft, resolveDates } from '../services/invoice-service';
import { issueInvoice } from '../services/issue-service';
import { createStorno, createReplacementDraft } from '../services/cancellation-service';
import { sendInvoiceEmail } from '../services/email/invoice-email';
import { getPaymentSummary } from '../services/payment-service';
import { snapshotSeller } from '../services/seller-service';
import { snapshotCustomer } from '../services/customer-service';
import { getInvoiceSettings } from '../services/settings-service';
import { renderInvoiceDocument } from '../services/pdf/render';
import { newId } from '../lib/ids';
import type { DocumentType } from '../config/constants';

export const invoiceRoutes = new Hono<HonoEnv>();

invoiceRoutes.get('/', async (c) => {
  const status = c.req.query('status');
  const limit = Math.min(Math.max(Number(c.req.query('limit') ?? '100') || 100, 1), 2000);
  return ok(c, await listInvoices(c.env.DB, status ? { status, limit } : { limit }));
});

invoiceRoutes.get('/:id', async (c) => {
  const invoice = await getInvoice(c.env.DB, c.req.param('id'));
  if (!invoice) throw new AppError('NOT_FOUND');
  const items = await getItems(c.env.DB, invoice.id);
  const payments = await getPaymentSummary(c.env.DB, invoice.id);
  const relations = await getRelations(c.env.DB, invoice.id);
  const installments = await getInstallments(c.env.DB, invoice.id);
  return ok(c, { invoice, items, payments, relations, installments });
});

invoiceRoutes.post('/', async (c) => {
  const body = await parseBody(c, invoiceDraftSchema);
  const draft = await createInvoiceDraft(c.env.DB, body, c.get('actor')!.email);
  return ok(c, draft, 201);
});

invoiceRoutes.put('/:id', async (c) => {
  const body = await parseBody(c, invoiceDraftSchema);
  const updated = await updateInvoiceDraft(c.env.DB, c.req.param('id'), body, c.get('actor')!.email);
  return ok(c, updated);
});

invoiceRoutes.delete('/:id', async (c) => {
  const invoice = await getInvoice(c.env.DB, c.req.param('id'));
  if (!invoice) throw new AppError('NOT_FOUND');
  if (invoice.status !== 'DRAFT') throw new AppError('INVOICE_LOCKED');
  await deleteDraft(c.env.DB, invoice.id);
  return ok(c, { deleted: true });
});

/** Live HTML preview (draft => ENTWURF watermark). Not stored. */
invoiceRoutes.get('/:id/preview', async (c) => {
  const invoice = await getInvoice(c.env.DB, c.req.param('id'));
  if (!invoice) throw new AppError('NOT_FOUND');
  const items = await getItems(c.env.DB, invoice.id);
  const seller = await getActiveSeller(c.env.DB);
  if (!seller) return c.html(sellerMissingPage(invoice.invoice_language), 422);
  const customer = invoice.customer_id ? await getCustomerById(c.env.DB, invoice.customer_id) : null;
  const settings = await getInvoiceSettings(c.env.DB);
  const { invoiceDate, dueDate } = await resolveDates(c.env.DB, invoice);
  const isDraft = invoice.status === 'DRAFT' || invoice.status === 'READY_TO_ISSUE';
  const lang = (['fa', 'en', 'de'].includes(invoice.invoice_language) ? invoice.invoice_language : 'de') as 'de' | 'fa' | 'en';
  const draftLabel = lang === 'fa' ? 'پیش‌نویس' : lang === 'en' ? 'DRAFT' : 'ENTWURF';
  // Iranian tax treatment: live for drafts, frozen once issued.
  const iran = !isIranCurrency(invoice.currency) ? null
    : !isDraft && invoice.iran_tax_mode
      ? { mode: invoice.iran_tax_mode, rateBp: invoice.tax_rate_bp, invoiceType: (invoice.iran_invoice_type === 2 ? 2 : invoice.iran_tax_mode === 'VAT' ? 1 : null) as 1 | 2 | null }
      : iranTreatment(seller, invoice.iran_invoice_type);

  const html = renderInvoiceDocument({
    language: lang,
    invoiceNumber: invoice.invoice_number ?? draftLabel,
    documentType: invoice.document_type as DocumentType,
    invoiceDate, dueDate,
    serviceDate: invoice.service_date,
    servicePeriodStart: invoice.service_period_start,
    servicePeriodEnd: invoice.service_period_end,
    currency: invoice.currency,
    seller: snapshotSeller(seller),
    customer: customer ? snapshotCustomer(customer) : {},
    customerCode: customer?.customer_code ?? '',
    projectNumber: invoice.project_number,
    projectName: invoice.project_name,
    buyerReference: invoice.buyer_reference,
    orderReference: invoice.order_reference ?? invoice.purchase_order_reference,
      contractReference: invoice.contract_reference ?? null,
    items: items.map((it) => ({
      position: it.position, description: it.description, quantity: it.quantity_decimal, unit: it.unit,
      unitPriceCents: it.unit_price_cents, discountCents: it.discount_cents, lineTotalCents: it.line_total_cents, rightsText: it.rights_text,
    })),
    totalCents: invoice.total_cents,
    subtotalCents: invoice.subtotal_cents,
    discountCents: invoice.global_discount_cents,
    netCents: invoice.subtotal_cents - invoice.global_discount_cents,
    taxRateBp: iran ? iran.rateBp : invoice.tax_scenario === 'KLEINUNTERNEHMER_DE' ? 0 : invoice.tax_rate_bp,
    taxCents: invoice.tax_amount_cents,
    advancePaidCents: invoice.advance_paid_cents,
    amountDueCents: invoice.amount_due_cents || invoice.total_cents,
    installments: (await getInstallments(c.env.DB, invoice.id)).map((i) => ({ label: i.label, dueDate: i.due_date, amountCents: i.amount_cents, paid: i.paid === 1 })),
    taxExemptionText: buildTaxNote({
      lang, iran, taxRateBp: iran ? iran.rateBp : invoice.tax_scenario === 'KLEINUNTERNEHMER_DE' ? 0 : invoice.tax_rate_bp,
      germanText: settings.tax_exemption_text || seller.tax_exemption_text, publicNote: invoice.public_note,
    }),
    paymentTermsText: settings.payment_terms_text,
    thanksText: settings.thanks_text,
    showBank: settings.show_bank,
    accentColor: settings.accent_color,
    brandHeading: settings.brand_heading ?? undefined,
    customFont: settings.custom_font ?? undefined,
    draft: isDraft,
  });
  return c.html(html);
});

/** Idempotent final issue. */
invoiceRoutes.post('/:id/issue', rateLimit({ key: 'issue', limit: 30, windowMs: 60_000 }), async (c) => {
  const invoice = await getInvoice(c.env.DB, c.req.param('id'));
  if (!invoice) throw new AppError('NOT_FOUND');
  const idempotencyKey =
    c.req.header('Idempotency-Key') || invoice.idempotency_key || `issue-${invoice.id}-${newId('k')}`;
  const result = await issueInvoice(c.env, invoice.id, idempotencyKey, c.get('actor')!.email);
  return ok(c, result);
});

/** Toggle an installment's paid flag. */
invoiceRoutes.put('/:id/installments/:insId', async (c) => {
  const body = await parseBody(c, z.object({ paid: z.boolean() }));
  await markInstallmentPaid(c.env.DB, c.req.param('insId'), body.paid);
  return ok(c, { updated: true });
});

/** Create a Stornorechnung for an issued invoice. */
invoiceRoutes.post('/:id/storno', async (c) => {
  const result = await createStorno(c.env, c.req.param('id'), c.get('actor')!.email);
  return ok(c, result, 201);
});

/** Create a replacement (Ersatzrechnung) draft. */
invoiceRoutes.post('/:id/replacement', async (c) => {
  const id = await createReplacementDraft(c.env.DB, c.req.param('id'), c.get('actor')!.email);
  return ok(c, { replacementId: id }, 201);
});

/** Email the invoice with PDF attached. */
invoiceRoutes.post('/:id/send', async (c) => {
  const body = await parseBody(
    c,
    z.object({ to: z.string().email().optional(), cc: z.string().optional(), bcc: z.string().optional(), subject: z.string().optional(), body: z.string().optional() }),
  );
  const result = await sendInvoiceEmail(c.env, c.req.param('id'), body, c.get('actor')!.email);
  return ok(c, result);
});

/** Mark a draft ready to issue. */
invoiceRoutes.post('/:id/ready', async (c) => {
  const invoice = await getInvoice(c.env.DB, c.req.param('id'));
  if (!invoice) throw new AppError('NOT_FOUND');
  if (invoice.status !== 'DRAFT') throw new AppError('CONFLICT');
  await setStatus(c.env.DB, invoice.id, 'READY_TO_ISSUE');
  return ok(c, { status: 'READY_TO_ISSUE' });
});

/** Shown in the preview tab when no issuer profile exists yet. */
function sellerMissingPage(language: string): string {
  const lang = language === 'fa' ? 'fa' : language === 'en' ? 'en' : 'de';
  const m = {
    fa: { title: 'مشخصات صادرکننده ثبت نشده است', body: 'برای پیش‌نمایش و صدور فاکتور، ابتدا نام، نشانی و کد ملی / شناسه مالیاتی خود را در تنظیمات وارد کنید.', link: 'رفتن به تنظیمات' },
    de: { title: 'Rechnungsstellerdaten fehlen', body: 'Bitte zuerst Name, Adresse und Steuer-ID unter Einstellungen hinterlegen, um Rechnungen anzuzeigen und auszustellen.', link: 'Zu den Einstellungen' },
    en: { title: 'Issuer details missing', body: 'Enter your name, address and tax ID in Settings before previewing or issuing invoices.', link: 'Go to Settings' },
  }[lang];
  return `<!doctype html><html lang="${lang}" dir="${lang === 'fa' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${m.title}</title>
<style>body{font-family:system-ui,Tahoma,sans-serif;background:#f8fafc;color:#0f172a;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}
.c{max-width:28rem;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px}h1{font-size:1.15rem;margin:0 0 8px}p{color:#475569;line-height:1.7}
a{display:inline-block;margin-top:8px;background:#4f46e5;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px}</style></head>
<body><div class="c"><h1>${m.title}</h1><p>${m.body}</p><a href="/settings">${m.link}</a></div></body></html>`;
}
