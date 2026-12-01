// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 Aryalleh (https://github.com/Aryalleh)
// Required Notice: keep this header in all copies. Noncommercial use only; see LICENSE and NOTICE. [id: 404a2aae-5b26-406a-bed3-06793429f0e2]
/** Renders an invoice document. Language (de/en/fa) is carried in TemplateData. */
import { renderInvoiceHtml, type TemplateData } from './template';

export function renderInvoiceDocument(d: TemplateData): string {
  return renderInvoiceHtml(d);
}

export type { TemplateData };
