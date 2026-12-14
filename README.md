# Qingyu Platform v2

This branch contains the isolated foundation for Qingyu Platform v2. The
production Vite site is preserved in `apps/legacy`; new platform applications
must not import legacy authentication, demo data, or browser-storage state.

## Quick start

For the **portfolio demos**, follow the [isolated setup and results](docs/portfolio-upgrade.md).
After installing the workspace dependencies, test tools and PostgREST, run
`pnpm portfolio:verify` with the local stack stopped. It builds and checks the
workspace, starts a disposable database, exercises the APIs and browser flows,
and shuts down the services it started. See [the verification report](docs/portfolio-verification.json).
Use `pnpm portfolio:demo` to keep the [English index](http://127.0.0.1:5173/works?lang=en)
open for review. The demo uses synthetic data and requires no account or .env file.

## Platform development

```bash
corepack enable
pnpm install
cp .env.example .env.local
pnpm dev:web
pnpm dev:api
```

See `docs/development.md` for local Supabase setup and the full verification
workflow.

FlowOrder architecture, operations, migrations, and deployment are documented
in `docs/floworder.md`.
