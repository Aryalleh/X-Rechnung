# X-Rechnung

📖 **[نسخهٔ فارسی این راهنما: README.fa.md](./README.fa.md)**

Rechnungssystem für **Freiberufler / Kleinunternehmer (§ 19 UStG)** — vollständig
auf **Cloudflare Workers**. Admin-Panel auf **Persisch (RTL)**, Rechnungen auf
**Deutsch**. Erstellen, Versenden, Empfangen (E-Rechnung) und revisionssicheres
Archivieren von Rechnungen.

> Dieses Programm ist für die nachvollziehbare Aufbewahrung von Dokumenten
> gedacht, ist aber **kein Ersatz für Steuerberatung** und macht Sie nicht
> automatisch „GoBD‑zertifiziert“.

## Highlights

- **Kleinunternehmer §19**: keine USt., keine „19 % / 7 % / 0 % MwSt.“, nur
  `Rechnungsbetrag` + Pflichthinweis „Gemäß § 19 UStG …“.
- **Geld nur in Integer‑Cent** (kein Float), Mengen als Dezimal‑Strings (BigInt).
- **Gap‑freie Nummerierung** über einen Durable Object mit RESERVED/CONFIRMED/VOID‑Ledger.
- **Idempotenter Ausgabe‑Prozess**: Snapshot → Canonical JSON → SHA‑256 → PDF → R2 → ISSUED.
- **E‑Rechnung Eingang**: XRechnung (UBL/CII), ZUGFeRD/Factur‑X, Upload + Email‑Worker.
- **Alles konfigurierbar im Panel** — nichts Geschäftliches ist hardcodiert
  (Owner‑Email, Domains, Steuernummern, Texte, Validator‑URL …).
- **Kein Setup‑Secret**: wer `/setup` als Erster abschließt, wird Owner (Admin).

## Architektur

Siehe [ARCHITECTURE.md](./ARCHITECTURE.md). Kurzform:

- **Hono** API + **React/Vite** SPA (über `ASSETS`).
- **D1** (strukturierte Daten, EU‑Jurisdiktion), **R2** (PDF/XML/EML/JSON, EU),
  **Durable Object** (Nummerierung), **Queues** (Hintergrund), **Browser Run** (PDF),
  **Email Routing/Worker** (Eingang) + `send_email` (Ausgang), **Cloudflare Access** (Login).

## Setup (Schritt für Schritt)

1. **Dependencies installieren**
   ```bash
   npm install
   ```
2. **Bei Cloudflare anmelden**
   ```bash
   npx wrangler login
   ```
3. **D1 in EU‑Jurisdiktion anlegen**
   ```bash
   npx wrangler d1 create x-rechnung --location=weur
   # database_id in wrangler.jsonc eintragen
   ```
4. **R2 in EU‑Jurisdiktion anlegen**
   ```bash
   npx wrangler r2 bucket create x-rechnung-archive --jurisdiction eu
   ```
5. **8‑Jahres‑Bucket‑Lock auf dem `archive/`‑Präfix** setzen (Object‑Lock /
   Retention). Prüfen Sie dies eigenständig — die App **behauptet keine**
   automatische Unveränderlichkeit, siehe „Archiv Lock: WARNING“ im System‑Status.
6. **Queue anlegen**
   ```bash
   npx wrangler queues create x-rechnung-documents
   npx wrangler queues create x-rechnung-documents-dlq
   ```
7. **Durable Object**: wird über `wrangler.jsonc` (`migrations` → `InvoiceSequence`) beim Deploy erstellt.
8. **Email Routing aktivieren** (Zone → Email → Email Routing) — oder später im Panel.
9. **Eingangs‑Adresse für E‑Rechnung** definieren (Panel → Einstellungen → E‑Rechnung Eingang).
10. **Cloudflare Access** einrichten — im Setup‑Wizard automatisch oder manuell.
11. **Browser Run** (Browser Rendering) für den Account aktivieren.
12. **Secrets setzen** (nur diese, nichts Geschäftliches):
    ```bash
    npx wrangler secret put DATA_ENCRYPTION_KEY   # openssl rand -base64 32 (optional)
    ```
13. **Migrationen ausführen**
    ```bash
    npm run migrate:remote        # bzw. migrate:local
    npm run seed:local            # optionale Beispieldaten (Templates + KD-0001)
    ```
14. **Local Development**
    ```bash
    npm run dev
    ```
15. **Tests**
    ```bash
    npm test
    ```
16. **Deploy**
    ```bash
    npm run deploy
    ```
17. **Ersten Seller‑Profile anlegen**: App öffnen → `/setup` → Owner + Cloudflare →
    danach Einstellungen → „مشخصات فریلنسر“.
18. **Email‑Empfang testen**: eine XRechnung an die konfigurierte Adresse senden.
19. **PDF‑Ausgabe testen**: Kunde `KD-0001`, Rechnung erstellen, „صدور نهایی“.

### Erstinbetriebnahme ohne Owner

Beim allerersten Aufruf ist der Zustand `SETUP_REQUIRED`. Es gibt keinen
Setup‑Token: **wer das Owner‑Formular als Erster absendet, wird Owner**. Dieser
Browser erhält ein HttpOnly‑Cookie, ohne das die weiteren Setup‑Schritte nicht
möglich sind. Setup daher direkt nach dem ersten Deploy abschließen.

App auf der `workers.dev`‑Adresse öffnen → `/setup` →
Owner‑Email, Cloudflare‑Account/Zone, Scoped API‑Token (nur transient) und Domain
angeben. Danach ist `/setup` geschlossen.

## Deployment‑Werte vs. Panel‑Werte

| Nur beim Deploy | Im Panel (D1) |
|---|---|
| `ENVIRONMENT`, optional `DATA_ENCRYPTION_KEY` | Owner‑Email, App‑Name, Domains |
| Bindings: `DB`, `ARCHIVE_BUCKET`, `INVOICE_SEQUENCE`, `DOCUMENT_QUEUE`, `BROWSER`, `EMAIL`, `ASSETS` | Steuernummern, Bank, Rechnungstexte, Präfixe, Zahlungsziel |
| — | Validator‑URL/Key, Ein-/Ausgangs‑Email, Cloudflare‑IDs |

Ein **Global API Key** wird nie akzeptiert — nur **Scoped API Tokens**.

## Mehrwährung + persische Rechnungen (چندارزی و فاکتور فارسی)

- **Währungen**: EUR (Cent), **IRR/ریال** und **IRT/تومان** (ganzzahlig, ohne
  Sub-Einheit) sowie die zukünftige redenominierte Einheit **IRT_NEW** mit
  Sub-Einheit **قران**. Auswahl pro Rechnung (`currency`). Beträge bleiben immer
  Integer-Minor-Units der jeweiligen Währung — kein Float.
- **Sprache pro Rechnung**: `de` (deutsche Vorlage, §19) oder `fa` (persische
  RTL-Vorlage «فاکتور فروش», persische Ziffern). Auswahl im Formular „فاکتور جدید“.
- **حذف صفر (Redenomination)**: 1 neue Einheit = 10.000 alte Rial, «قران» als
  Sub-Einheit. Da Datum und exaktes قران-Verhältnis noch **nicht** feststehen,
  ist die Funktion **standardmäßig deaktiviert** und konfigurierbar
  (Einstellungen → „پول ملی و حذف صفر“). Sie wird **nie automatisch** auf
  bestehende Rechnungen angewandt — ausgegebene Rechnungen behalten ihre
  gespeicherte Währung (Unveränderlichkeit). Umrechnung (`oldRialToNewMinor`)
  steht als Reporting-Helfer bereit. Siehe `src/config/currencies.ts`.

> Persische/Iran-Rechnungen sind KEIN §19-UStG-Kontext — der deutsche
> Kleinunternehmer-Hinweis erscheint nur bei `de` + EUR.

## Weitere Dokumente

- [ARCHITECTURE.md](./ARCHITECTURE.md) · [SECURITY.md](./SECURITY.md)
- [VERFAHRENSDOKUMENTATION.md](./VERFAHRENSDOKUMENTATION.md)
- [DATA_EXPORT.md](./DATA_EXPORT.md) · [EINVOICE_VALIDATION.md](./EINVOICE_VALIDATION.md)

## License

This project is **source-available**, not open source.

Licensed under the [PolyForm Noncommercial License 1.0.0](./LICENSE).

### You may
- Read, study, and modify the code
- Use it for personal projects, learning, and hobby use
- Use it for non-commercial research and education

### You may NOT (without a commercial license)
- Use it in or for a business, company, startup, or any for-profit activity
- Use it in a product or service that is sold, subscribed to, or monetized
- Use it internally at a company, even if you don't sell it
- Offer it as a hosted service (SaaS) or resell/redistribute it commercially

This applies to companies, organizations, contractors, and universities
when the use is commercial or part of a paid or sponsored commercial project.

### Commercial licensing
Need to use this commercially? Contact me for a commercial license via my
GitHub profile: https://github.com/Aryalleh

Unlicensed commercial use is a copyright violation, and I reserve the right
to enforce my rights.

Copyright (c) 2026 Aryalleh. All rights reserved except as granted above.
