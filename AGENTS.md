# Repository Agent Rules (`AGENTS.md`)

These instructions apply to every contributor (including Taha and Chehd) and every AI coding agent working in FinSight. Follow them automatically without waiting for the user to ask.

## 1. Pre-Edit Git Sync & Safety Check

Before editing **any** file:

1. Run:
   ```sh
   git pull --rebase origin main
   git status -sb
   ```
2. If there are merge conflicts, rebase conflicts, or unexpected uncommitted changes, **stop immediately** and report them clearly to the user before making any edits.

## 2. Branching Policy

- Work directly on `main`.
- Do **not** create, switch to, or merge separate feature branches unless explicitly asked by the user.

## 3. Protected Files (Do Not Modify Unless Explicitly Asked)

Never edit, overwrite, rename, or delete any of the following protected paths unless the user explicitly instructs you to do so:

- `database/migrations/V1__financial_records.sql`
- `database/migrations/V2__scenario_inputs.sql`
- `database/migrations/V3__users_and_auth.sql`
- `data/synthetic/FS1-20261018/`
- `forecasting/results/fs1-closing-balance-baseline/`
- `.env`

## 4. Secrets & Build Artifacts (Never Stage or Commit)

Never stage (`git add`) or commit secrets, local environment files, dependencies, or build/cache artifacts:

- `.env` (and any `.env.*` file other than `.env.example`)
- `node_modules/` (including `frontend/node_modules/` and `mobile/node_modules/`)
- `.venv/` (including `forecasting/.venv/`)
- `target/` (including `backend/target/`)
- `.expo/` (including `mobile/.expo/`)
- `.cache/`
- `.DS_Store`

## 5. Domain & Engineering Invariants

- **BankPilot Governance:** Preserve strict decision-support boundaries across all code, prompts, API responses, UI components, and documentation. Never add automated credit scores, risk grades, default probabilities, creditworthiness assessments, loan approval recommendations, or auto-approve wording. BankPilot is strictly a human-in-the-loop analyst review tool.
- **Exact 2-Decimal Monetary Precision:** Preserve exact 2-decimal monetary precision across all layers (`NUMERIC(19,2)` in PostgreSQL, `BigDecimal` in Java, `BigInt` minor units in JS/React Native, and exact `Decimal` in Python evaluation/validation). Never use binary floating-point (`float`/`double`) for money storage or arithmetic.

## 6. Post-Change Verification, Commit & Push (Automatic)

After completing **any** code or documentation change, execute this workflow automatically — do **not** wait for the user to ask to commit or push:

1. **Run relevant verification tests** for every touched subsystem and confirm they pass:
   - **Backend (`backend/`):** `cd backend && ./mvnw test` (with `TEST_DB_URL`, `TEST_DB_USER`, and `TEST_DB_PASSWORD` configured for PostgreSQL integration tests)
   - **Frontend (`frontend/`):** `npm --prefix frontend test` (`vitest run`)
   - **Mobile (`mobile/`):** `npm --prefix mobile test` (`jest --runInBand`)
   - **Forecasting (`forecasting/`):** `forecasting/.venv/bin/python -m unittest discover -s forecasting/tests -p 'test_*.py' -v`
2. **Stage only the changed project files:**
   - Use `git add <file1> <file2> ...` explicitly.
   - **Never** run `git add -A` or `git add .` blindly.
   - Verify with `git status -sb` and `git diff --cached --stat` that no protected files, secrets, or build artifacts are staged.
3. **Commit:**
   - Commit with a clear, concise commit message describing the change.
   - Always use the local machine's configured Git author (`user.name` / `user.email`); never hardcode or override contributor identity.
4. **Sync and push automatically:**
   ```sh
   git pull --rebase origin main
   git push origin main
   ```
5. **Handle remote/auth failures cleanly:**
   - If `git pull --rebase` or `git push` fails due to a remote conflict, rejected push, or authentication error, **stop immediately** and tell the user clearly what failed so they can resolve it.
