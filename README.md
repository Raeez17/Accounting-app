# Accura

**AI-powered bookkeeping and accounting workspace for accounting practices.**

Accura helps accounting practices manage client bookkeeping workflows in one place — from collecting financial documents and extracting information with AI to reviewing records, reconciling transactions and preparing reports.

## Features

- **Client management** — Manage clients and their bookkeeping information.
- **Checklists** — Generate monthly document checklists for clients and track outstanding items.
- **Document collection** — Collect and securely store bookkeeping documents through upload workflows.
- **AI document extraction** — Extract relevant financial information from uploaded documents.
- **Document review** — Review, correct and approve AI-extracted information.
- **Bank imports** — Import bank transaction data for bookkeeping.
- **Reconciliation** — Match bank transactions to supporting invoices, receipts and other documents.
- **Categorisation** — Assign bookkeeping categories to transactions and create categorisation rules.
- **Anomaly detection** — Identify potential inconsistencies between bank transactions and supporting records.
- **Reporting and exports** — Generate bookkeeping reports and export financial data.
- **Document chasing** — Manage reminders for outstanding client documents.
- **Templates** — Create reusable document checklist templates.
- **Practice management** — Manage team access, security settings and AI extraction accuracy.

## Technology stack

| Area | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript |
| Styling | Tailwind CSS |
| Backend | Next.js server-side functionality |
| Database | Supabase |
| Authentication | Supabase Auth |
| File storage | Supabase Storage |
| AI document extraction | Anthropic API |
| Email delivery | Resend |
| Spreadsheet exports | ExcelJS |
| CSV processing | PapaParse |
| Icons | Lucide React |

## Getting started

### Requirements

- Node.js and npm
- A Supabase project
- An Anthropic API key
- A Resend account and API key for email functionality

### Installation

Clone the repository:

```bash
git clone <repository-url>
cd accounting-app
```

Install dependencies:

```bash
npm install
```

Create a `.env.local` file in the project root and configure the required environment variables.

### Environment variables

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase public/anonymous key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side Supabase service-role key |
| `EMAIL_MODE` | Controls the application's email sending mode |
| `RESEND_API_KEY` | Resend API key for email delivery |
| `EMAIL_FROM` | Sender address used for outgoing emails |
| `EMAIL_TEST_TO` | Test recipient address for email testing |
| `CRON_SECRET` | Secret used to protect scheduled task endpoints |
| `ANTHROPIC_API_KEY` | Anthropic API key for AI document extraction |
| `ANTHROPIC_MODEL` | Anthropic model used for extraction |
| `AI_DAILY_LIMIT` | Daily AI usage limit |

**Security:** Never commit `.env.local` or expose secret keys in frontend code. In particular, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `RESEND_API_KEY` and `CRON_SECRET` must remain private.

## Running the application

Start the local development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Available commands

```bash
npm run dev
```
Starts the development server.

```bash
npm run build
```
Creates a production build.

```bash
npm run start
```
Starts the production server.

```bash
npm run lint
```
Runs ESLint.

## Project status

Accura is under active development. Features, workflows and infrastructure may change as the platform evolves.

## Security

Accura handles sensitive client financial information. Environment secrets, database access policies, authentication, file permissions and audit logging must be handled carefully throughout development and deployment.