# VeriSkill

VeriSkill is a blockchain credentialing protocol for self-taught developers in Sub-Saharan Africa, piloting in Kigali, Rwanda. A developer makes a skill claim, submits evidence links and a GitHub repo, the backend verifies them across six trust layers, peers and experts review the result, and the credential is minted as a non-transferable (soulbound) ERC-721 token mirrored by an [EAS](https://attest.sh) attestation so any ecosystem tool can check it. Recruiters verify by scanning a QR code or calling a public REST endpoint.

## Live links

- **Technical report:** https://docs.google.com/document/d/1gQpLK8-hBcd5Wqkd7nOjYxKkEOTuM0TxYw7MYddSKhQ/edit?usp=sharing
- **Demo video:** https://drive.google.com/drive/folders/1UFPtMPk62hOIdYH7tRyplDnmSy5D4yUr?usp=sharing
- **Screenshots:** https://drive.google.com/drive/folders/11lCx1o6-KT_Y6Ds2GChPHuoOXjs4e00u?usp=sharing
- **Contract on Sepolia:** [`0x14032516c8e06CC0530b1BA8F9345B10315b5C4A`](https://sepolia.etherscan.io/address/0x14032516c8e06CC0530b1BA8F9345B10315b5C4A)

---

## Features

- **Six-layer verification.** A skill claim moves from self-declaration (Layer 1) through certificate link, automated GitHub scan, peer review, community review and expert review (Layer 6). Each layer raises a trust score from 0 to 100%.
- **Direct verification links.** Developers submit links from known providers (Coursera, edX, POK) that the backend checks at the source. No certificate files are uploaded, so there is no image to forge.
- **Automated GitHub scanning.** A background worker scans a repository, matches its languages to the claimed skill and scores repository health (README, licence, tests, CI, recent activity).
- **Peer and expert review.** Reviewers must meet eligibility rules and give a rubric-based decision. Reviews are partly blinded, duplicate or very fast reviews are flagged, and approvals must come from different network clusters. See [`docs/PEER_REVIEW_INTEGRITY.md`](docs/PEER_REVIEW_INTEGRITY.md).
- **Soulbound credentials.** From Layer 4 a credential is minted as a non-transferable ERC-721 token on Ethereum Sepolia and mirrored as an Ethereum Attestation Service (EAS) attestation.
- **Gas-optimised storage.** Packing credential fields into three storage slots cuts gas per mint by 27.2% compared with a naive ERC-721 (see section 6).
- **Recruiter tools.** A mobile app scans a candidate's QR code and shows the trust score, layer and evidence. A public verification endpoint and a batch API with an API key let recruiting software check credentials automatically (see section 7).
- **Roles and audit trail.** Role-based access for developers, peer verifiers, expert verifiers, recruiters and administrators, plus an audit log of administrator and system actions.

## Architecture

VeriSkill has four tiers:

| Tier | Components |
| ---- | ---------- |
| Client | Developer web app (Vite, React, TypeScript, on Vercel), recruiter mobile app (Expo React Native), the developer's own wallet |
| Application | Node.js and Express REST API with BullMQ workers (on Render). Services: GitHub scanner, URL verification, peer and expert review, credential, blockchain and trust score |
| Data | PostgreSQL (through Sequelize), Redis for the BullMQ job queues, `node-cron` schedules for the monthly link check and the quarterly repository rescan |
| Blockchain | `VeriSkillCredential` contract and the Ethereum Attestation Service on Ethereum Sepolia |

Trust scores are computed off-chain in real time. The contract stores only the verification layer and a hash of the evidence, and is updated only when the layer changes. Slow work, such as checking a link or scanning a repository, is placed on a Redis queue so the user gets an immediate response while a worker finishes the job. The full folder layout is in section 13, and the stack in section 14.

| Layer | Gate to enter | Trust score |
| ----- | ------------- | ----------- |
| 1. Self-declaration | Credential created | 0-10% |
| 2. Direct link submitted | At least one valid evidence link | 20-40% |
| 3. GitHub repository scanned | Completed scan whose languages match the claimed skill | 40-60% |
| 4. Peer verified (1-2 peers) | At least one weighted peer approval | 60-80% |
| 5. Community verified (3+ peers) | At least three weighted peer approvals | 80-90% |
| 6. Expert verified | Expert review with confidence of 3 or more out of 5 | 90-100% |

A credential can be minted from Layer 4 upwards.

---

## 1. Quick review path for moderators (≈10 minutes, no Sepolia, no wallet)

If you want to confirm the project works without running the full stack, do this. It does not need PostgreSQL, Redis, or a wallet — every secret-dependent test mocks its own environment.

```bash
# 1. Clone and install (one-time, ≈3 min)
git clone https://github.com/Akhigbesimeon/VeriSkill.git
cd VeriSkill
npm install

# 2. Smart-contract tests + gas benchmark (≈15 s)
cd packages/contracts
npm test                 # 12 tests pass
npm run bench            # gas-benchmark suite; prints a table per scenario

# 3. Backend unit tests (≈15 s)
cd ../../apps/backend
npm test                 # 100 tests pass across 9 suites

# 4. Backend integration tests (≈12 s; models mocked, no DB required)
npm run test:integration # 20 tests pass across 2 suites
```

Total: **132 tests**, about 45 seconds of runtime once dependencies are installed.

For the recruiter-API curl flow against a seeded local backend, keep reading — that path needs PostgreSQL and Redis. If you don't want to install them, the Jest integration suite above already exercises the recruiter API end-to-end (it prints p50/p95 latency numbers at the end).

---

## 2. Prerequisites

| Tool | Version | Check | Notes |
| ---- | ------- | ----- | ----- |
| Node.js | ≥ 20.0.0 | `node -v` | Pinned by `engines.node` in root `package.json`. |
| npm | ≥ 10.0.0 | `npm -v` | Ships with Node 20 (older npm may fail on workspaces). |
| Git | any recent | `git --version` | |
| PostgreSQL | ≥ 14 | `psql --version` | Only required for the backend's real-DB flow (API, migrations, seeders, recruiter curl). Not required for the Quick review path above. |
| Redis | ≥ 6 | `redis-cli --version` | Required for BullMQ queues when running `npm run dev`. Not required for tests. |

If you don't have PostgreSQL / Redis locally, the simplest way to get both is Docker:

```bash
docker run -d --name veriskill-pg    -e POSTGRES_USER=veriskill -e POSTGRES_PASSWORD=password -e POSTGRES_DB=veriskill_dev -p 5432:5432 postgres:16
docker run -d --name veriskill-redis -p 6379:6379 redis:7
```

For the mobile app you additionally need the **Expo Go** mobile client on your phone, or an Android/iOS emulator.

---

## 3. Full local setup

### 3.1 Clone, install, generate secrets

```bash
git clone https://github.com/Akhigbesimeon/VeriSkill.git
cd VeriSkill
npm install                       # installs every workspace

# Generate two 64-byte hex secrets (JWT_SECRET, JWT_REFRESH_SECRET) and
# one 32-byte hex secret (CRON_SECRET). Paste each into .env below.
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"   # run twice
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # for CRON_SECRET

cp .env.example .env
```

### 3.2 Database

If you're using the Docker command above, the database is already created. Otherwise, with a local PostgreSQL:

```bash
createdb -U veriskill veriskill_dev          # or your preferred client
```

Then set `DATABASE_URL` in `.env` to match.

### 3.3 Fill in .env

All services read the **root `.env`**. The values below are what each variable does and whether it is required:

| Variable | Required | Example / default | What it does |
| -------- | -------- | ----------------- | ------------ |
| `NODE_ENV` | optional | `local` | `local`, `development`, `staging`, `production`, or `test`. |
| `API_BASE_URL` | optional | `http://localhost:4000` | Base URL the API believes it lives at. Used in emailed links. |
| `WEB_BASE_URL` | optional | `http://localhost:5173` | Base URL of the web app. |
| `ALLOWED_ORIGINS` | optional | `http://localhost:5173` | CORS allowlist, comma-separated. |
| `DATABASE_URL` | **required** | `postgresql://veriskill:password@localhost:5432/veriskill_dev` | Runtime connection. |
| `DATABASE_SSL` | optional | `false` | Set `true` in staging/production. |
| `JWT_SECRET` | **required** | 128-char hex | Signs access tokens. Must be ≥ 32 chars. |
| `JWT_REFRESH_SECRET` | **required** | 128-char hex | Signs refresh tokens. Must be ≥ 32 chars and different from `JWT_SECRET`. |
| `JWT_EXPIRES_IN` | optional | `15m` | Access-token lifetime. |
| `JWT_REFRESH_EXPIRES_IN` | optional | `7d` | Refresh-token lifetime. |
| `CRON_SECRET` | **required** | 64-char hex | `Authorization: Bearer <CRON_SECRET>` required to call internal cron endpoints by hand. Must be ≥ 32 chars. |
| `MOBILE_API_KEY` | optional | 64-char hex | When set, requests carrying `X-Mobile-Key` are locked to the recruiter role. Leave empty unless running the mobile app. |
| `RPC_URL` | optional | `http://127.0.0.1:8545` | JSON-RPC endpoint. Hardhat local node by default. |
| `CONTRACT_ADDRESS` | **required** | `0xDc64…6C9` | `VeriSkillCredential` address; printed by the deploy script. |
| `ISSUER_PRIVATE_KEY` | **required** | 0x + 64 hex | Backend's signing key. Server-side only. |
| `ADMIN_PRIVATE_KEY` | optional | 0x + 64 hex | Admin signing key. |
| `EAS_ADDRESS` | **required** | `0xC267…15e` | EAS core address. Default is Sepolia; for local chains use what `deploy:local:full` prints. |
| `EAS_SCHEMA_UID` | **required** | 0x + 64 hex | Schema UID registered against `VeriSkillResolver`. Printed by the deploy script. |
| `CHAIN_ID` | optional | `11155111` | Chain metadata echoed in the recruiter verdict. `11155111` = Sepolia, `31337` = Hardhat. |
| `CHAIN_NAME` | optional | `sepolia` | Display string. |
| `GITHUB_TOKEN` | **required** | `github_pat_…` | Fine-grained read-only token for repo scans. |
| `OPENSSF_SCORECARD_ENABLED` | optional | `false` | When `true`, augments the local GitHub health score with the public OpenSSF Scorecard API. |
| `MAXMIND_ASN_DB_PATH` | optional | `/path/to/GeoLite2-ASN.mmdb` | Peer-review anti-collusion. If unset, ASN checks are skipped. |
| `REDIS_URL` | optional | `redis://localhost:6379` | BullMQ connection. |
| `RATE_LIMIT_WINDOW_MS` | optional | `900000` | Global rate-limit window (15 min). |
| `RATE_LIMIT_MAX_REQUESTS` | optional | `100` | Per-window max. |
| `RECRUITER_API_KEYS` | optional | `key1,key2` | Plaintext API keys for the batch recruiter endpoint. Hashed at startup; the header value is hashed with the same algo and compared with `crypto.timingSafeEqual`. Empty disables the batch endpoint. |
| `RECRUITER_API_RATE_LIMIT_WINDOW_MS` | optional | `60000` | Per-key window. |
| `RECRUITER_API_RATE_LIMIT_MAX` | optional | `120` | Per-key max. |
| `URL_FETCH_TIMEOUT_MS` | optional | `10000` | Evidence-URL fetch timeout. |
| `URL_FETCH_MAX_RESPONSE_BYTES` | optional | `2097152` | Evidence-URL response cap (2 MiB). |
| `URL_FETCH_MAX_REDIRECTS` | optional | `3` | Redirects allowed. |
| `RESEND_API_KEY` | optional | `re_…` | If unset, the mailer prints links to stdout instead of sending. |
| `RESEND_FROM` | optional | `VeriSkill <onboarding@resend.dev>` | From header. |
| `PEER_REVIEW_*` | optional | see `.env.example` | Eligibility + soft-heuristic thresholds. All documented in [`docs/PEER_REVIEW_INTEGRITY.md`](docs/PEER_REVIEW_INTEGRITY.md). |

The backend validates every variable with Zod on startup (`apps/backend/src/config/env.ts`). A missing or malformed value aborts the process with a clear error.

### 3.4 Run migrations + seeders

```bash
cd apps/backend
npm run migrate                   # 14 migrations
npm run migrate:status            # should list all migrations as `up`

# Dev-only fixtures — do not run against production
npx sequelize-cli db:seed --seed 20261001000001-seed-providers.js
npx sequelize-cli db:seed --seed 20261015000001-seed-minted-credential-dev.js
npx sequelize-cli db:seed --seed 20261019000001-seed-privileged-users-dev.js
```

The seeders create three local logins and one minted credential fixture:

| Role | Email | Password |
| ---- | ----- | -------- |
| Administrator | `admin-seed@veriskill.test` | `AdminSeedPass!123` |
| Expert verifier | `expert-seed@veriskill.test` | `ExpertSeedPass!123` |
| Developer (with a pre-minted React credential, id `22222222-2222-2222-2222-222222222222`, token id `1`) | `dev-seed@veriskill.test` | `DevSeedPass!123` |

The minted credential uses placeholder on-chain fields — it does not actually exist on any chain. It's for exercising the mobile scanner, verify endpoint, and web share card without running the full dev → evidence → peer-review → mint flow.

---

## 4. Running each part

Each service reads the repo-root `.env`. Each one can be started independently.

### 4.1 Local blockchain (optional, but required for on-chain mints)

Hardhat ships a local JSON-RPC node and ten pre-funded accounts. The repo's `deploy:local:full` script deploys the whole EAS stack to it so you don't need a Sepolia RPC or wallet.

```bash
cd packages/contracts
npm run compile

# Terminal A
npm run node                      # http://127.0.0.1:8545, chain id 31337

# Terminal B — deploy the full stack
npm run deploy:local:full
```

The script deploys `SchemaRegistry` → `EAS` → `VeriSkillResolver` → registers the VeriSkill schema → `VeriSkillCredential`, wires the resolver, and grants `ISSUER_ROLE` + `UPDATER_ROLE` to Hardhat's third signer. It prints exactly what to paste into `.env`:

```text
RPC_URL=http://127.0.0.1:8545
CHAIN_ID=31337
CHAIN_NAME=hardhat
EAS_ADDRESS=0x…
EAS_SCHEMA_UID=0x…
CONTRACT_ADDRESS=0x…
```

Take the second account's private key from the `npm run node` output (labelled `Account #2`) and paste it as `ISSUER_PRIVATE_KEY` in `.env`.

The original `deploy:local` script (`scripts/deploy.ts`) deploys only `VeriSkillCredential`, and expects `EAS_ADDRESS` + `EAS_SCHEMA_UID` to already be set — use it on networks that already have EAS deployed (Sepolia, Mainnet), not a cold local node.

### 4.2 Backend API

```bash
cd apps/backend
npm run dev                       # http://localhost:4000, queue workers in-process
# — or — run API and worker as separate processes:
npm run dev                       # terminal A: API
npm run dev:worker                # terminal B: standalone BullMQ worker
```

Health check: `curl http://localhost:4000/health` → `{"status":"ok","version":"0.1.0","timestamp":"…"}`.

### 4.3 Web app

```bash
cd apps/web
cp .env.example .env.local        # optional; VITE_API_BASE_URL defaults work
npm run dev                       # http://localhost:5173
```

### 4.4 Mobile app

```bash
cd apps/mobile
cp .env.example .env              # set EXPO_PUBLIC_MOBILE_KEY to the same value
                                  # as MOBILE_API_KEY in the backend .env
npx expo start
```

Scan the terminal QR code with Expo Go on a phone on the same network, or press `a` / `i` for Android / iOS emulators.

---

## 5. Testing

Every suite is a plain `npm test` in its workspace. All run offline.

| Command | Workspace | Suites | Tests | What it covers |
| ------- | --------- | -----: | ----: | -------------- |
| `npm test` | `packages/contracts` | 2 | **12** | Hardhat + Chai. Minting, voucher minting, roles, soulbound transfer blocking, revoke + EAS revoke, resolver guard, plus three gas-benchmark scenarios. |
| `npm run bench` | `packages/contracts` | 1 | 3 | Gas benchmark only (subset of the above). Prints a formatted table per scenario. |
| `npm run test:gas` | `packages/contracts` | — | 12 | Contract tests with `hardhat-gas-reporter` table. |
| `npm run coverage` | `packages/contracts` | — | 12 | `solidity-coverage`. Not measured by default — writes `coverage/`. |
| `npm test` | `apps/backend` | 9 | **100** | Jest unit tests. Trust-score engine and cluster logic, URL verification, GitHub scanner, peer-review service + submit path, expert-review service, admin routes, recruiter API. |
| `npm run test:integration` | `apps/backend` | 2 | **20** | Mint-flow end-to-end (Express + credential service + fake ethers Contract, mocked DB) and recruiter API end-to-end (every status code, cache headers, p50/p95 latency). |
| `npm run test:coverage` | `apps/backend` | — | 100 | Jest with `--coverage`. Not measured by default. |

**Total: 132 tests (12 + 100 + 20).** The web and mobile apps have Vitest and Jest configured but no suites yet.

---

## 6. Gas benchmark

All figures are the warm (third) mint from a clean Hardhat deploy. Measured with Solidity 0.8.29, `viaIR` on, optimizer 10,000 runs, EVM target Cancun.

```bash
cd packages/contracts
npm run bench             # original benchmark + expanded six-contract benchmark
npm run bench:expanded    # expanded benchmark only
cat gas-results.json            # original numbers, machine-readable
cat gas-results-expanded.json   # expanded numbers, machine-readable (written by the expanded run)
```

Six contracts store the same six fields per token:

| Contract | Layout | Warm mint | vs. naive |
| -------- | ------ | --------: | --------- |
| `ReferenceERC721` | naive, one full-width slot per field (6 slots) | 170,439 | baseline |
| `OZStructERC721` | plain OpenZeppelin ERC-721, one struct of full-width fields | 170,397 | -0.02 % (a struct alone saves nothing) |
| `BytesBlobERC721` | all fields encoded into one `bytes` value | 193,334 | +13.43 % (length slot plus one write per word) |
| `PoorOrderPackedERC721` | narrow types in a bad field order (5 slots) | 148,412 | -12.92 % |
| `PackedERC721` | narrow types, well ordered (3 slots, no EAS) | 124,079 | **-27.20 %** |
| `VeriSkillCredential` | packed layout + EAS attestation + access control | 412,965 | +142.29 % (EAS cost) |

Further scenarios in the expanded benchmark (`benchmark/GasBenchmarkExpanded.test.ts`):

- **First vs steady-state mint:** the first mint to a wallet costs exactly 17,100 gas more than later mints to the same wallet, for every one of the six contracts, because the wallet's balance slot is written for the first time.
- **Batches of 1, 10 and 50 sequential mints:** the mean per mint falls slightly as the batch grows (shared counters warm up); at batch size 50 the mean is 170,779 (Reference), 170,747 (OZStruct), 193,684 (BytesBlob), 148,750 (PoorOrder), 124,417 (Packed), 413,316 (VSC). Rankings do not change.
- **Lifecycle (production contract):** `updateLayer` = 39,982 gas, `suspendCredential` = 33,357, `unsuspendCredential` = 33,329, `revokeCredential` = 95,335 (includes `eas.revoke`).
- **Failing calls (production contract):** an unauthorised mint burns 25,173 gas before reverting and a transfer of a soulbound token burns 24,565 gas before reverting.

See [`docs/GAS_BENCHMARK.md`](docs/GAS_BENCHMARK.md) for the plain-English write-up and raw output tables.

**Known limits.** The benchmark measures a steady-state fixture. Cold-chain conditions and future opcode repricing are not modelled. Batches are sequential single-mint transactions, not a batch-mint function. Figures are indicative; on Sepolia gas has no real cost.

---

## 7. Recruiter / ATS API

Full spec: [`docs/RECRUITER_API.md`](docs/RECRUITER_API.md). OpenAPI 3: [`docs/openapi.yaml`](docs/openapi.yaml).

Two endpoints under `/api/v1/verify`:

| Method | Path | Auth | Purpose |
| ------ | ---- | ---- | ------- |
| GET  | `/public/:id` | none | Compact single-credential verdict, public, 30-second cache, `ETag`. |
| POST | `/batch` | `X-API-Key` header | Up to 50 ids per call for ATS integrations. |

### 7.1 Set up a key

```bash
# In .env
RECRUITER_API_KEYS=my-local-key-aaaaaaaaaaaaaaaaaaaaaaaa
```

Keys are hashed with SHA-256 at startup and compared constant-time; plaintext is never logged.

### 7.2 Curl against a seeded local backend

`22222222-2222-2222-2222-222222222222` is the credential id from the seeder in §3.4.

```bash
# Public GET (no auth)
curl -sS http://localhost:4000/api/v1/verify/public/22222222-2222-2222-2222-222222222222

# Batch POST
curl -sS -X POST http://localhost:4000/api/v1/verify/batch \
  -H 'Content-Type: application/json' \
  -H 'X-API-Key: my-local-key-aaaaaaaaaaaaaaaaaaaaaaaa' \
  -d '{"ids":["22222222-2222-2222-2222-222222222222"]}'
```

### 7.3 Typed client

A typed TypeScript client ships from `@veriskill/shared`. Response shapes are validated at runtime against the Zod schema at `packages/shared/src/recruiter-api/schema.ts`:

```ts
import { RecruiterApiClient } from '@veriskill/shared'

const client = new RecruiterApiClient({
  baseUrl: 'http://localhost:4000',
  apiKey:  process.env.VERISKILL_KEY!,
})
const { results } = await client.verifyBatch(['22222222-2222-2222-2222-222222222222'])
```

---

## 8. Peer-review integrity

The old peer-review scoring rules could be defeated by a single sybil on a different ASN. This release stacks six controls: eligibility gate, structured rubric, duplicate detection (exact SHA-256 + 5-shingle Jaccard ≥ 0.75), fast-submit heuristic, partial blinding plus reviewer-cluster diversity, and an audit trail stored in a `weightFactors` JSONB column.

Threat model, honest limits and the simulation methodology are in [`docs/PEER_REVIEW_INTEGRITY.md`](docs/PEER_REVIEW_INTEGRITY.md).

Simulation script:

```bash
cd apps/backend
npx ts-node --transpile-only scripts/simulate-peer-review.ts
```

`--transpile-only` matches the project's dev convention (`npm run dev` uses `ts-node-dev --transpile-only`); the strict typecheck runs under `npm test` and `npm run typecheck`.

The script compares old vs. new rules on three synthetic adversary populations (honest, colluding, low-effort). Treat the numbers as indicative, not as deployed effectiveness.

---

## 9. How the panel feedback was addressed

| Panel feedback | Change | Where |
| -------------- | ------ | ----- |
| "Recruiters spend seconds on a resume; manual verification is unlikely" | Recruiter / ATS API with a public GET for QR codes and a batch POST for ATS integrations. | `apps/backend/src/routes/recruiter-api.routes.ts`, [`docs/RECRUITER_API.md`](docs/RECRUITER_API.md), [`docs/openapi.yaml`](docs/openapi.yaml) |
| "What stops a sybil ring from approving each other?" | Cluster diversity + eligibility gate + duplicate detection + partial blinding + weight audit trail. | `apps/backend/src/services/peer-review.service.ts`, `trust-score.service.ts`, [`docs/PEER_REVIEW_INTEGRITY.md`](docs/PEER_REVIEW_INTEGRITY.md) |
| "The 27 % gas number mixes in the EAS cost" | Added `PackedERC721` and `ReferenceERC721` benchmark contracts to isolate the storage saving from the EAS attestation cost. The 27 % figure now has a fair apples-to-apples comparison. | `packages/contracts/contracts/PackedERC721.sol`, `ReferenceERC721.sol`, `test/GasBenchmark.test.ts`, [`docs/GAS_BENCHMARK.md`](docs/GAS_BENCHMARK.md) |
| "Deploy script fails locally because EAS isn't on the Hardhat node" | `deploy:local:full` deploys the whole EAS stack to the local chain and prints every value needed in `.env`. | `packages/contracts/scripts/deploy-local-full.ts` |
| "Issuer key rotation is undocumented" | Dedicated rotation runbook. | [`docs/KEY_ROTATION.md`](docs/KEY_ROTATION.md) |
| Panel 2: "Gas was evaluated with only two contracts and one kind of transaction" | Benchmark widened to six contracts (naive, OpenZeppelin struct, bytes blob, poor field order, well-ordered packed, production) and seven scenario families (first and steady-state mint, batches of 1, 10 and 50, new and existing recipient, lifecycle, failing calls). The 27.2 % saving is unchanged; the wider comparison shows that narrowing and ordering fields, not a struct alone, produces it. | `packages/contracts/benchmark/GasBenchmarkExpanded.test.ts`, `packages/contracts/contracts/{OZStructERC721,BytesBlobERC721,PoorOrderPackedERC721}.sol`, `packages/contracts/gas-results-expanded.json`, [`docs/GAS_BENCHMARK.md`](docs/GAS_BENCHMARK.md) |
| Panel 2: "Peer reviews are hard to trust because of AI and bias" | Eligibility rules, blinded review, duplicate and fast-review flags, cluster diversity, audit trail, and a simulation. | [`docs/PEER_REVIEW_INTEGRITY.md`](docs/PEER_REVIEW_INTEGRITY.md), `apps/backend/scripts/simulate-peer-review.ts` |

---

## 10. Deployment

| Component | Platform | Notes |
| --------- | -------- | ----- |
| API + worker | Render (`render.yaml`, Frankfurt) | Both run from the root; the API also registers queue workers in-process to avoid the paid Background Worker service. Health check at `/health`. |
| Database | Self-hosted PostgreSQL | `DATABASE_SSL=true` in production. The pool uses up to 10 connections (server `max_connections` = 30). |
| Contracts | Ethereum Sepolia | `cd packages/contracts && npm run deploy:testnet` then update `CONTRACT_ADDRESS` + copy the ABI (the deploy script already writes `packages/shared/src/abi/`). |
| Web app | Vercel (`apps/web/vercel.json`) | Build with `npm run build --workspace=apps/web`; output `dist/`. `/api/*` is rewritten to the Render backend. |
| Mobile app | EAS Build | Distributed to pilot recruiters via internal test tracks. |

Production checklist:

- `NODE_ENV=production`, `DATABASE_SSL=true`.
- Every secret above comes from the platform's secret store (Render env vars, Vercel project settings, EAS secrets). None live in source.
- `ALLOWED_ORIGINS` restricted to known frontends.
- `RECRUITER_API_KEYS` set only after rotating off any dev key.
- HTTPS everywhere (Render + Vercel both terminate TLS).

Issuer-key rotation runbook: [`docs/KEY_ROTATION.md`](docs/KEY_ROTATION.md).

---

## 11. Security notes

- **Passwords.** Hashed with bcrypt (cost 10–12). Plaintext never logged.
- **IP addresses.** Stored only as SHA-256 hashes. Used for collusion heuristics; never surfaced in API responses.
- **Password-reset / email-verification tokens.** Stored hashed (SHA-256). The plaintext is only ever in the user's email.
- **On-chain data.** The contract stores `skillId` and a `commitHash` only. No names, no URLs, no email, no identifiers. The `commitHash` is a hash of off-chain evidence that can be re-verified but not reversed.
- **Transport.** HTTPS everywhere in production (Render + Vercel); local dev is over plaintext HTTP by design.
- **Recruiter API keys.** Comparison uses `crypto.timingSafeEqual` on SHA-256 digests. Plaintext is never logged.
- **Not claimed.** Database encryption at rest is a platform-level feature (PostgreSQL on Render / managed PG) — the application code does not add a second layer, and this README does not claim it does.

---

## 12. Troubleshooting

Real errors hit while verifying this README on a clean clone, and the fixes:

- **`Environment variable validation failed: CRON_SECRET must be at least 32 characters`** — generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and paste into `.env`. Every required variable is listed in the table in §3.3.
- **`Error: EAS_ADDRESS must be set in .env` when running `deploy:local`** — the vanilla `deploy:local` script expects EAS to already exist on the target chain. For a local Hardhat node use `deploy:local:full` instead, which deploys the whole EAS stack and prints the three values to paste into `.env`.
- **`ECONNREFUSED 127.0.0.1:5432` on `npm run migrate`** — PostgreSQL isn't running or `DATABASE_URL` points somewhere else. If you used the Docker command in §2, run `docker start veriskill-pg`.
- **`sequelize CLI not found`** — you're in the wrong workspace. `cd apps/backend` then `npm run migrate`.
- **`npm install` stalls inside `packages/contracts`** — this project has multiple workspaces and the install runs from the repo root (`npm install` in root installs every workspace). Don't run `npm install` inside a workspace directly; the lockfile lives at the root.
- **`Failed to connect to Redis` on `npm run dev`** — Redis isn't running. The tests don't need it, but `npm run dev` does (BullMQ). Start Redis (`docker start veriskill-redis` or `redis-server`).
- **Mobile app can't reach the API from a physical phone** — set `EXPO_PUBLIC_API_URL=http://<your-dev-machine-LAN-IP>:4000/api/v1` in `apps/mobile/.env`. `localhost` on the phone is the phone, not your laptop.

---

## 13. Project structure

```text
VeriSkill/
├── apps/
│   ├── backend/          Express API + verification engine + queue workers
│   │   ├── src/
│   │   │   ├── config/         Zod env schema, Sequelize config
│   │   │   ├── jobs/           BullMQ queues + workers
│   │   │   ├── middleware/     Auth, API key, rate limits, errors, logging
│   │   │   ├── migrations/     Sequelize migrations
│   │   │   ├── models/         User, Credential, EvidenceUrl, GithubScan,
│   │   │   │                   PeerReview, ExpertReview, TrustScoreHistory,
│   │   │   │                   AuditLog, Provider
│   │   │   ├── routes/         auth, credentials, peer-reviews, expert-reviews,
│   │   │   │                   admin, verify, recruiter-api, internal
│   │   │   ├── services/       trust-score, URL verify, GitHub scan, peer/expert
│   │   │   │                   review, public-verify, blockchain, mailer
│   │   │   ├── seeders/        Dev-only logins + a pre-minted credential
│   │   │   ├── server.ts       API entry (registers queue workers in-process)
│   │   │   └── worker.ts       Standalone worker entry
│   │   ├── scripts/            simulate-peer-review.ts
│   │   └── tests/              unit/ and integration/ (9 + 2 suites)
│   ├── web/              Developer web app (Vite + React 19)
│   └── mobile/           Recruiter app (Expo Router)
├── packages/
│   ├── contracts/        Hardhat workspace
│   │   ├── contracts/          VeriSkillCredential.sol, VeriSkillResolver.sol,
│   │   │                       PackedERC721.sol, ReferenceERC721.sol (benchmark)
│   │   ├── scripts/            deploy.ts, deploy-local-full.ts
│   │   └── test/               VeriSkillCredential.test.ts, GasBenchmark.test.ts
│   └── shared/           Skills enum, verification layers, provider list, Zod
│                         schemas, contract ABI, recruiter-api typed client
├── docs/
│   ├── GAS_BENCHMARK.md
│   ├── KEY_ROTATION.md
│   ├── PEER_REVIEW_INTEGRITY.md
│   ├── RECRUITER_API.md
│   └── openapi.yaml
├── render.yaml
├── .env.example
└── README.md
```

---

## 14. Tech stack

| Area | Tools |
| ---- | ----- |
| Smart contracts | Solidity 0.8.24 / 0.8.29 (EAS imports), Hardhat 2, OpenZeppelin 5 (ERC721, AccessControl, EIP712), EAS contracts, Ethers v6, TypeChain |
| Backend | Node.js 20+, Express 4, PostgreSQL 14+, Sequelize 6, Zod, JWT, BullMQ + Redis, MaxMind GeoIP2, GitHub GraphQL API, Resend |
| Web | Vite 5, React 19, TypeScript, React Router 6, Zustand, TanStack Query v5, Axios |
| Mobile | Expo SDK 58, React Native 0.88, Expo Router, expo-camera, Zustand |
| Deployment | Render (API + worker), self-hosted PostgreSQL, Vercel (web), EAS Build (mobile), Ethereum Sepolia |

---

## 15. Author

Akhigbe Simeon Olukayode, African Leadership University. Supervised by Thadee Gatera.

## 16. License

Released under the MIT License. See the [`LICENSE`](LICENSE) file.
