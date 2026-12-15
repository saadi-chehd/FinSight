# Evaluation Plan & Boundary

## Chronological Evaluation Protocol

All cash-flow forecasting benchmarks and models in FinSight share one strict chronological protocol on the synthetic **FS1 / seed 20261018** export (`data/synthetic/FS1-20261018/`, 731 consecutive calendar days per SME from `2024-01-01` through `2025-12-31`):

- **Initial training / prefix:** `2024-01-01` through `2024-12-31` (366 days per SME).
- **Holdout / test span:** `2025-01-01` through `2025-12-31` (365 days per SME).
- **Shared rolling origins:**
  - Canonical `7d / 30d` benchmark: `2024-12-31` through `2025-12-01` (`336` origins per SME; `1,008` SME-origin pairs per horizon/model; `0` exclusions).
  - Expanded multi-horizon `7d / 14d / 30d / 60d` validation: `2024-12-31` through `2025-11-01` (`306` origins per SME; `918` SME-origin pairs per horizon/model; `0` exclusions; `22,032` predictions per seed across 6 models × 4 horizons × 3 SMEs).
- **Horizons:** `7`, `14`, `30`, and `60` calendar days ahead, predicting exact endpoint closing cash balance `y(t+h)`.

## Anti-Leakage Controls

- Every predictor accepts only an immutable, origin-bounded `History` prefix containing closing balances dated `<= origin`.
- Point-in-time open invoices and empirical settlement statistics at `origin` are reconstructed strictly from `invoices.csv` rows with `issue_date <= origin` and linked `transactions.csv` payments with `booked_date <= origin`; the end-of-dataset `payment_status_at_cutoff` column is never parsed, stored, or branched on. Automated tests verify the chronological timeline sweep matches direct point-in-time `InvoiceLedger` queries across sampled FS1 dates.
- Empirical prediction intervals (`80%` and `95%`) use split-conformal calibration over strictly past out-of-sample rolling residuals whose targets satisfy `s + h <= origin`, with per-horizon `min_fit_idx_h` ensuring batch-horizon invariance (no cross-horizon coupling when combining `h <= 32` with `h = 60`).
- Perturbation unit tests across both `(7, 30)` and `(7, 14, 30, 60)` verify that changing closing-balance observations strictly after an origin, inserting/mutating future invoices (`issue_date > origin`), inserting/mutating future payments (`booked_date > origin`), or scrambling `payment_status_at_cutoff` across `invoices.csv` leaves all earlier point predictions and 80%/95% interval bounds 100% unchanged.

## Metrics & Pooling

For error `e_i = predicted_i - actual_i`:

- `MAE` and `RMSE` in USD (`Decimal` precision 80; pooled `ALL` rows recompute `RMSE` over all pooled squared errors rather than averaging SME RMSEs).
- `ME` (mean signed error) for directional bias.
- `MASE` scaled by each SME's in-sample 2024 1-step naïve MAE.
- `% improvement vs. naive` for both `MAE` and `RMSE`.
- Empirical `80%` and `95%` interval coverage (`lower <= actual <= upper`).

## Validation Summary (`7d`, `14d`, `30d`, `60d` Across 3 Seeds)

Full per-SME and cross-seed tables are recorded in [forecasting-models.md](forecasting-models.md). Key verified takeaways across `FS1-20261018`, `FS1-20261019`, and `FS1-20261020` (`N = 918` pooled pairs per horizon/model, 306 origins × 3 SMEs):

| Horizon | Best Pooled Model (`20261018` / `20261019` / `20261020` MAE) | `ensemble_ml` MAE Impr vs. Naïve (`18` / `19` / `20`) | `drift_calendar` MAE Impr vs. Naïve (`18` / `19` / `20`) | `ensemble_ml` Cov 80% / 95% (`20261018`) |
| ---: | --- | --- | --- | --- |
| 7d | `drift_calendar` / `ensemble_ml` / `drift_calendar` | `32.66%` / `29.73%` / `26.88%` | `33.56%` / `28.59%` / `27.02%` | `80.94%` / `93.90%` |
| 14d | `ensemble_ml` / `invoice_aware_ml` / `ensemble_ml` | `40.75%` / `43.66%` / `33.40%` | `39.31%` / `40.44%` / `32.34%` | `78.21%` / `92.48%` |
| 30d | `ensemble_ml` / `ridge_lag_calendar` / `ensemble_ml` | `50.95%` / `55.92%` / `49.20%` | `47.97%` / `54.80%` / `46.92%` | `77.34%` / `90.85%` |
| 60d | `ensemble_ml` / `drift_calendar` / `gbdt_direct` | `71.55%` / `70.21%` / `61.23%` | `70.42%` / `72.98%` / `61.63%` | `82.90%` / `91.72%` |

- **Offline/Live Parity:** Verified cent-for-cent parity between offline evaluation and live `POST /forecast` for `naive`, `drift_calendar`, `ridge_lag_calendar`, and `gbdt_direct` across all 3 FS1 SMEs and horizons `7/14/30/60d`, plus batch-horizon invariance (`[7]` vs. `[7, 35]` vs. `[7, 14, 30, 60]`). Live `invoice_aware_ml` and `ensemble_ml` operate in bounded open-invoice snapshot mode (since historical invoice ledgers are not passed over HTTP) and match `predict_with_intervals_ml(..., open_invoices=...)` cent-for-cent.
- **Overfitting & Horizon Generalization:** `gbdt_direct` maintains a low OOS/in-sample MAE ratio (`1.07x–1.22x` across `7–60d`), whereas `invoice_aware_ml` overfits at longer horizons (`2.38x` at `30d`, `2.96x` at `60d`) due to `87` features over few independent long-horizon windows and unissued future invoices. Consequently, simple `drift_calendar` and `ridge_lag_calendar` baselines remain competitive with or superior to complex ML models at `60d` on unseen seeds (`20261019`, `20261020`).
- **Insufficient History & Tenant Isolation:** Verified exact HTTP `422` boundaries at `required - 1` vs. `required` days across all 6 models at `30d` and `60d`, exact Python/Java `minRequiredHistoryDays` / `maxSupportedHorizon` readiness parity (including `maxSupportedHorizon = 0` when `recordedTransactionCount = 0`), voided-transaction exclusion, and PostgreSQL integration proof that real user-created SMEs never mix synthetic FS1 or other-tenant records into forecast histories or open-invoice payloads.

## Implemented Milestones

1. **Baseline Benchmark (`CB1`):** See [forecasting-baseline.md](forecasting-baseline.md) and `forecasting/experiments/cash_flow_baseline.py` (`naive` and `weekly_seasonal`, artifacts in `forecasting/results/fs1-closing-balance-baseline/`).
2. **Forecasting Models & Live Endpoint (`CM1`):** See [forecasting-models.md](forecasting-models.md), `forecasting/experiments/cash_flow_models.py`, and `POST /forecast` in `forecasting/app/main.py` (`drift_calendar` and `ridge_lag_calendar` vs. `naive`, empirical 80%/95% conformal intervals, artifacts in `forecasting/results/fs1-closing-balance-models-v1/`).
3. **ML & Invoice-Aware Forecasting Models (`CM2`):** See [forecasting-models.md](forecasting-models.md), `forecasting/experiments/cash_flow_ml.py`, and `POST /forecast` (`gbdt_direct`, `invoice_aware_ml`, and adaptive `ensemble_ml` alongside `CM1` models, artifacts in `forecasting/results/fs1-closing-balance-models-v2/`, plus locked-hyperparameter generalization checks across extra FS1 seeds `20261019` and `20261020` and multi-horizon `7d/14d/30d/60d` validation).

## Caveats

Synthetic FS1 results (across seeds `20261018`, `20261019`, and `20261020`) validate chronological alignment, zero-leakage point-in-time reconstruction, overfitting diagnostics, and pipeline reproducibility only. They must not be presented as real-world SME accuracy, solvency proof, or credit/lending eligibility.
