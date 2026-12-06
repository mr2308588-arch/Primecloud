# PrimeCloud — Netlify Edition

PrimeCloud's current storefront and admin page, adapted for **Netlify**. The frontend is published from `public/`; the Express + MongoDB API runs through a Netlify Function.

## Included

- Existing PrimeCloud homepage and checkout UI
- `/api/orders` order submission with MongoDB storage
- `/api/admin/orders` admin order listing and updates
- `/api/health` API/database health check
- `/admin` admin page route
- Existing optional Render provisioning API retained for external services

## Important limitation

Netlify can host static websites and short-lived serverless functions. It **cannot keep a Node.js process running continuously**, so it cannot directly host always-on Messenger/Telegram bots or ordinary long-running Node.js servers. Those workloads need a VPS or a background-worker service. The optional Render integration remains available if you want PrimeCloud to create/manage those external services; the PrimeCloud website and its API themselves run on Netlify.

## Deploy to Netlify

1. Extract this ZIP and upload the contents of the `PrimeCloud_FullStack` folder to a GitHub repository.
2. In Netlify, select **Add new site → Import an existing project** and connect that repository.
3. Set the base directory to the repository root (the folder containing `netlify.toml`).
4. Netlify reads `netlify.toml`: publish directory is `public`, and functions directory is `netlify/functions`.
5. Add the required environment variables below in **Site configuration → Environment variables**.
6. Deploy. If you later change environment variables, trigger a new deploy.

### Required environment variables

- `MONGODB_URI` — your MongoDB Atlas connection string.
- `ADMIN_API_KEY` — a long random secret for the admin page.

### Optional environment variables

- `HOSTING_API_KEY` — required only for protected `/api/hosting/*` routes.
- `RENDER_API_KEY`, `RENDER_OWNER_ID`, and the `RENDER_*` settings — required only if you want the existing optional Render integration to provision/manage external websites, web apps, or bots.

**Keep all secrets in Netlify environment settings.** Never put MongoDB credentials, admin keys, hosting keys, or provider API keys in `public/index.html`, `public/admin.html`, or browser JavaScript.

## Local development

Requires Node.js 20+ and MongoDB access.

```bash
npm install
cp .env.example .env
# Edit .env with your real values
npm start
```

For local Netlify-style testing, install the Netlify CLI and run `netlify dev`.

## API endpoints

- `GET /api/health`
- `POST /api/orders`
- `GET /api/admin/orders` — requires `x-admin-key`
- `PATCH /api/admin/orders/:id` — requires `x-admin-key`
- Existing protected Render routes remain under `/api/hosting/*` and require `Authorization: Bearer <HOSTING_API_KEY>`.

## Before public launch

This is a starter project, not a complete public multi-customer hosting platform. Add customer authentication, per-customer ownership checks, verified payments, quotas, abuse controls, and audit logging before allowing customers to deploy or manage services. The current checkout records order requests; it does not automatically verify bKash/Nagad payments or deploy a project after checkout.
