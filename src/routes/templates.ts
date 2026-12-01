// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 Aryalleh (https://github.com/Aryalleh)
// Required Notice: keep this header in all copies. Noncommercial use only; see LICENSE and NOTICE. [id: 404a2aae-5b26-406a-bed3-06793429f0e2]
import { Hono } from 'hono';
import type { HonoEnv } from '../http-types';
import { ok } from '../lib/response';
import { AppError } from '../lib/errors';
import { parseBody } from '../lib/validate-request';
import { serviceTemplateSchema } from '../lib/schemas';
import { all, one, run } from '../db/client';
import { newId } from '../lib/ids';

export const templateRoutes = new Hono<HonoEnv>();

interface Template {
  id: string; name: string; default_description: string; unit: string;
  default_price_cents: number; category: string | null; is_active: number; sort_order: number;
  market: 'DE' | 'IR'; currency: string;
}

/** German templates belong to EUR invoices, Persian ones to rial/toman invoices. */
export function marketOf(currency: string | null | undefined): 'DE' | 'IR' {
  return currency === 'IRR' || currency === 'IRT' || currency === 'IRT_NEW' ? 'IR' : 'DE';
}

/** GET /templates?active=1&market=IR|DE (or &currency=IRT → its market). */
templateRoutes.get('/', async (c) => {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (c.req.query('active') === '1') where.push('is_active = 1');
  const market = c.req.query('market') ?? (c.req.query('currency') ? marketOf(c.req.query('currency')) : undefined);
  if (market === 'DE' || market === 'IR') { binds.push(market); where.push(`market = ?${binds.length}`); }
  const sql = `SELECT * FROM service_templates ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sort_order, name`;
  return ok(c, await all<Template>(c.env.DB, sql, ...binds));
});

templateRoutes.post('/', async (c) => {
  const body = await parseBody(c, serviceTemplateSchema);
  const id = newId('tpl');
  await run(
    c.env.DB,
    `INSERT INTO service_templates (id, name, default_description, unit, default_price_cents, category, is_active, sort_order, market, currency)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`,
    id, body.name, body.default_description, body.unit, body.default_price_cents, body.category ?? null,
    body.is_active ? 1 : 0, body.sort_order, marketOf(body.currency), body.currency,
  );
  return ok(c, await one(c.env.DB, `SELECT * FROM service_templates WHERE id=?1`, id), 201);
});

templateRoutes.put('/:id', async (c) => {
  const body = await parseBody(c, serviceTemplateSchema);
  const id = c.req.param('id');
  const existing = await one(c.env.DB, `SELECT id FROM service_templates WHERE id=?1`, id);
  if (!existing) throw new AppError('NOT_FOUND');
  await run(
    c.env.DB,
    `UPDATE service_templates SET name=?2, default_description=?3, unit=?4, default_price_cents=?5,
       category=?6, is_active=?7, sort_order=?8, market=?9, currency=?10, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1`,
    id, body.name, body.default_description, body.unit, body.default_price_cents, body.category ?? null,
    body.is_active ? 1 : 0, body.sort_order, marketOf(body.currency), body.currency,
  );
  return ok(c, await one(c.env.DB, `SELECT * FROM service_templates WHERE id=?1`, id));
});
