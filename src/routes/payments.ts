// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 Aryalleh (https://github.com/Aryalleh)
// Required Notice: keep this header in all copies. Noncommercial use only; see LICENSE and NOTICE. [id: 404a2aae-5b26-406a-bed3-06793429f0e2]
import { Hono } from 'hono';
import type { HonoEnv } from '../http-types';
import { ok } from '../lib/response';
import { parseBody } from '../lib/validate-request';
import { paymentSchema } from '../lib/schemas';
import { recordPayment, getPaymentSummary } from '../services/payment-service';

export const paymentRoutes = new Hono<HonoEnv>();

paymentRoutes.get('/:invoiceId', async (c) => {
  return ok(c, await getPaymentSummary(c.env.DB, c.req.param('invoiceId')));
});

paymentRoutes.post('/:invoiceId', async (c) => {
  const body = await parseBody(c, paymentSchema);
  const result = await recordPayment(c.env.DB, c.req.param('invoiceId'), body, c.get('actor')!.email);
  return ok(c, result, 201);
});
