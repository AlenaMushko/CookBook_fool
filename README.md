# Cookbook

[![CI](https://github.com/AlenaMushko/CookBook_fool/actions/workflows/ci.yml/badge.svg)](https://github.com/AlenaMushko/CookBook_fool/actions/workflows/ci.yml)

A personal digital cookbook: discover recipes, save favourites, create your own, and keep everything you love to cook in one place.

Plan menus for events and for the week — the app automatically builds a shopping list.

Live demo: https://mycookbook.dev

![Cookbook landing page](fe/src/assets/images/readme.png)

## Features

- Recipes: browse, favourites, and create your own
- Menus for events and for the week
- Automatic shopping list generation
- Authentication (log in / sign up)
- Two UI languages: English and Ukrainian

## Interface language

- English (`EN`)
- Ukrainian (`УКР`)

The language switcher is available in the app header.

## Tech stack

| Layer | Stack |
|---|---|
| Frontend | React 19, TypeScript, Vite, TanStack Router, TanStack Query, Tailwind CSS, React Hook Form, Zod, i18next |
| Backend | NestJS, TypeScript, Prisma, Zod, JWT (auth), Swagger |
| Infrastructure | Docker Compose, PostgreSQL, AWS S3, Amazon SES |
| Production | Cloudflare Pages, Render, Neon PostgreSQL, AWS S3, Amazon SES |

Auth sessions (access / refresh tokens) are stored in **PostgreSQL** (hashed + expiry).

## CI/CD

[CI](.github/workflows/ci.yml) runs on pull requests and on pushes to `main`. Frontend and backend jobs run in parallel: lint, TypeScript, tests, and a production build. The backend job also validates the Prisma schema and generates the client. A separate job builds the backend Docker image.

Cloudflare Pages and Render deploy from `main` through their own Git integrations. The Pages project proxies `/api` to Render so auth cookies stay on one site. Setup is in [docs/production/CI_CD_GUIDE.md](docs/production/CI_CD_GUIDE.md).

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) — must be running (green status)
- Node.js + npm
- A `.env` file in the project root:

```bash
cp .env.example .env
```

Fill in your passwords/secrets in `.env`. In development the backend also loads `backend/environments/local.env` when that file exists. It is gitignored, and the loader skips it when `NODE_ENV` is `production`.

Production setup: [`docs/production/CI_CD_GUIDE.md`](docs/production/CI_CD_GUIDE.md).

---

## Local setup (step by step)

All Docker commands run from the **repo root**. Backend and frontend should run in separate terminals.

### Step 1. Docker (Postgres)

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db
```

File uploads use a real **AWS S3** bucket (configure keys or AWS profile in `.env`). Email uses **Amazon SES**.

Check status:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml ps
```

Stop containers:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml stop
```

### Step 2. Backend

```bash
cd backend
npm install
npm run prisma:migrate:deploy   # apply migrations (first time / after pull)
npm run prisma:seed:catalogs    # countries, categories, units, ingredients (idempotent)
# optional demos only: SEED_DEMO=true npm run prisma:seed
npm run start:dev
```

After start:

| What | URL |
|---|---|
| API | http://localhost:3000 |
| Swagger | http://localhost:3000/docs |

#### Prisma Studio (optional)

Make sure `db` is running in Docker first:

```bash
cd backend
npm run prisma:studio
```

- Prisma Studio: http://localhost:5555

### Step 3. Frontend

```bash
cd fe
npm install
npm run dev
```

- Frontend: http://localhost:5173

---

## Google sign-in

Create an OAuth 2.0 client (type "Web application") in Google Cloud Console, register the return address and set these variables in `.env`:

| Variable | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | Client ID of the OAuth client |
| `GOOGLE_CLIENT_SECRET` | Client secret. Never commit it or give it a `VITE_` prefix |
| `GOOGLE_REDIRECT_URI` | Local development: `http://localhost:3000/v1/auth/google/callback`. Docker: `http://localhost/api/v1/auth/google/callback` (add `:WEB_PORT` if it is not 80) |

In local development the variables are optional: the backend starts without them, and the Google button leads to a failure message.

The Docker Compose setup runs the backend in production mode, so it does not start unless all three variables are set.

---

## Amazon SES (sandbox)

SES **sandbox** is not a cheaper price plan — it only limits delivery. In sandbox, AWS accepts mail only when **both** the sender (`SES_FROM_EMAIL`) and the **recipient** are verified identities in `AWS_REGION`.

Verify both the sender (`SES_FROM_EMAIL`) and any test recipient in SES. Mail to unverified addresses is rejected by AWS; the forgot-password API still returns a generic success message and logs the failure server-side.

---

## Quick checklist

1. Start Docker Desktop  
2. `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db`  
3. `cd backend && npm install && npm run prisma:migrate:deploy && npm run prisma:seed:catalogs && npm run start:dev` → http://localhost:3000/docs  
4. `cd fe && npm install && npm run dev` → http://localhost:5173  
5. (optional) `cd backend && npm run prisma:studio` → http://localhost:5555  

## Local development links

| What | URL |
|---|---|
| Frontend | http://localhost:5173 |
| API | http://localhost:3000 |
| Swagger | http://localhost:3000/docs |
| Prisma Studio | http://localhost:5555 |
| Live site | https://mycookbook.dev |
| Production setup | [docs/production/CI_CD_GUIDE.md](docs/production/CI_CD_GUIDE.md) |
