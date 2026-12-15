# Cash-Flow Forecasting Models (`CM1` & `CM2`) & Live `/forecast` Endpoint

This document records the cash-flow forecasting models implemented in FinSight — deterministic statistical/linear baselines (`CM1`) and causal machine-learning / invoice-aware models (`CM2`) — their offline rolling-origin evaluation on the synthetic **FS1 / seed 20261018** dataset (both the canonical `7d/30d` benchmark and the expanded multi-horizon `7d/14d/30d/60d` validation), a locked-hyperparameter multi-seed generalization check (`20261019`, `20261020`), honest overfitting/generalization diagnostics, and the live `POST /forecast` HTTP endpoint.

> **Synthetic-only notice:** All evaluation figures below are measured on fictional USD SMEs generated deterministically by the FS1 synthetic generator (`data/synthetic/FS1-20261018/` and temporary `.cache/multi-seed/` exports). They verify mathematical, anti-leakage, and software correctness; they are not evidence of real-world SME forecast accuracy or creditworthiness.

## Alignment with Baseline Protocol (`CB1` & `CM1`)

Both `forecasting/experiments/cash_flow_models.py` (`CM1`) and `forecasting/experiments/cash_flow_ml.py` (`CM2`) follow the exact chronological split, origin set, target definition, and pooling rules established in [forecasting-baseline.md](forecasting-baseline.md) and [evaluation-plan.md](evaluation-plan.md):

- **Target:** Daily closing cash balance `y(t+h)` at `h = 7` and `h = 30` calendar days.
- **Train / initial prefix:** `2024-01-01` through `2024-12-31` (366 days per SME).
- **Holdout / test:** `2025-01-01` through `2025-12-31` (365 days per SME).
- **Shared rolling origins:** `2024-12-31` through `2025-12-01` (336 origins per SME, 0 exclusions, 1,008 SME-origin pairs per horizon/model, **12,096 prediction rows** total across 6 models × 2 horizons × 3 SMEs × 336 origins in `CM2`).
- **Strict zero-leakage controls:**
  - Every model receives only closing-balance observations dated `<= origin`.
  - Point-in-time open invoices and empirical settlement statistics at `origin` are reconstructed strictly from `invoices.csv` rows with `issue_date <= origin` and linked `transactions.csv` payments with `booked_date <= origin`. The `payment_status_at_cutoff` CSV column is never parsed, stored, or branched on.
  - Hyperparameters, scalers, settlement priors, ensemble weights, and split-conformal 80%/95% radii are fitted strictly on history `<= origin`. Design choices were validated on 2024-only prefixes (`<= 2024-12-31`) prior to locking hyperparameters for 2025 holdout evaluation.
- **CM1/CB1 parity:** In `CM2`, `naive`, `drift_calendar`, and `ridge_lag_calendar` match the published `CM1` (and `CB1` `naive`) `MAE`, `RMSE`, `ME`, `MASE`, and coverage metrics to all 6 decimal places for every SME and pooled `ALL` row.

## Models Evaluated

### `CB1` Reference Baselines (`cash_flow_baseline.py`)

0. **Weekly Seasonal Naïve (`weekly_seasonal` in `CB1`):**
   ```text
   k = ceil(h / 7)
   y_hat(t+h | t) = y(t + h - 7*k)
   ```
   Repeats the last complete observed 7-day closing-balance pattern (`[t-6, t]`), requiring `7` consecutive calendar observations (`min_history_days = 7`). At `h = 7`, `reference = t` (mathematically identical to `naive`); at `h = 30`, `reference = t - 5` (deliberately avoiding future leakage from `t + 23`). Because cash balance is a cumulative level rather than a stationary weekly flow, `weekly_seasonal` underperforms `naive` at `30d` (pooled `ALL` MAE `6571.685466` vs. `5628.014107` USD, `-16.767395%`; RMSE `7660.742131` vs. `6657.473366` USD, `-15.069813%`; see [CB1 metrics.csv](../forecasting/results/fs1-closing-balance-baseline/metrics.csv) and [forecasting-baseline.md](forecasting-baseline.md)). It is retained as the historical `CB1` reference benchmark and is not exposed on live `POST /forecast`.

### `CM1` Models (`cash_flow_models.py`)

1. **Naïve Persistence (`naive`):**
   ```text
   y_hat(t+h | t) = y(t)
   ```
   Minimum fit days: `1` (`min_history_days = 50` at `max_horizon = 30`).

2. **Drift + Calendar Net-Flow (`drift_calendar`):**
   Models daily net cash movement `d(k) = y(k) - y(k-1)` fitted strictly on observations `<= origin` (minimum `60` consecutive days; `min_history_days = 109` at `max_horizon = 30`) via sample drift `mu = mean(d)` plus 6 iterations of shrunk alternating backfitting for day-of-month (`k_dom = 2.0`) and day-of-week (`k_dow = 5.0`) effects, rolled forward cumulatively from `y(t)`.

3. **Ridge Regression on Lag + Calendar Features (`ridge_lag_calendar`):**
   Closed-form L2-regularized Ridge regression (`alpha = 100.0`) on daily net cash movement `d(k)` using 6 net-movement lags (`1, 2, 3, 7, 14, 28`), 3 trailing rolling means (`7, 14, 28` days), and 39 calendar indicators (7 day-of-week, 31 day-of-month, 1 quarter-end-month), standardized strictly on `<= origin` and rolled forward recursively (`min_history_days = 109` at `max_horizon = 30`).

### `CM2` Models (`cash_flow_ml.py`)

All `CM2` models require per-horizon `min_fit_days(h) = max(90, 28 + h + 30)` and `min_history_days(h) = min_fit_days(h) + h + 19` (`116` days at `h = 7`, `123` days at `h = 14`, `139` days at `h = 30`, `197` days at `h = 60`). Conformal residual windows and strided-refit anchors are computed strictly per horizon (`min_fit_idx_h = min_fit_days(h) - 1`), ensuring batch-horizon invariance (requesting `[7]` vs. `[7, 30]` vs. `[7, 14, 30, 60]` produces identical `h = 7` predictions and intervals).

4. **Gradient Boosting Direct (`gbdt_direct`):**
   Direct multi-horizon `GradientBoostingRegressor` (`n_estimators=25`, `learning_rate=0.025`, `max_depth=2`, `max_features="sqrt"`, `min_samples_leaf=20`, `subsample=0.85`, `random_state=42`) predicting cumulative balance change `y(s+h) - y(s)` from **63 strictly causal features** at `(s, h)` fitted solely on `(s, s+h)` pairs with `s + h <= origin`:
   - Daily net movement lags (`0, 1, 2, 3, 6, 7, 13, 14, 27, 28`)
   - Multi-day balance changes (`7d, 14d, 28d, 56d` with graceful fallback for shorter prefixes)
   - Rolling `mean, std, min, max` over trailing `7, 14, 28` days
   - Exponential trends (`ewma_7, ewma_28, ewma_60`, and `ewma_28_x_h`)
   - Origin & target calendar encodings (`dow`, `sin/cos(dow)`, `dom`, `sin/cos(dom)`, `is_month_end`, `is_quarter_end_month`)
   - Horizon window `(s, s+h]` calendar counts (weekday counts `0..6`, business-day count, weekend-day count, recurring billing/outflow dates `dom in {1, 15, 20, 25}`, month-end, quarter-end, plus strictly causal shrunk day-of-month calendar sum `win_causal_cal_sum` / `win_causal_dom_sum` fitted only on observations `<= s`).

5. **Invoice-Aware GBDT + Ridge (`invoice_aware_ml`):**
   - **Offline / Full Ledger mode (`InvoiceLedger`):** Combines the 63 causal cash-flow features with **24 point-in-time invoice schedule & empirical settlement features** (**87 total features**) reconstructed strictly from `issue_date <= s` and `booked_date <= s`: scheduled inflows/outflows/net due in `7d`, `30d`, and `h` days; overdue receivable/payable/net totals; open invoice totals & counts; lag-adjusted expected settlements (`lag_adj_inflow_h`, `lag_adj_outflow_h`, `lag_adj_net_h`); and shrunk empirical settlement lag & on-time/collection rates (`settlement_prior_k = 5.0`). Uses a `StandardScaler` + `Ridge(alpha=50.0)` linear base plus a `GradientBoostingRegressor` (`n_estimators=25`, `learning_rate=0.025`, `max_depth=2`, `max_features="sqrt"`, `min_samples_leaf=20`, `subsample=0.85`, `random_state=42`) residual model fitted strictly on `s + h <= origin`.
   - **Live API Snapshot mode (`open_invoices`):** When invoked via `POST /forecast` without a full historical `InvoiceLedger`, uses `gbdt_direct` as the base forecast plus a conservative bounded schedule adjustment comparing `net_due_h + 0.25 * net_overdue` against the historical `h`-day net movement scale, with split-conformal intervals from strictly past rolling residuals. Passing `open_invoices: []` is supported; omitting `open_invoices` (`null`) returns HTTP `422`.

6. **Weighted Adaptive Ensemble (`ensemble_ml`):**
   Combines active members `("drift_calendar", "gbdt_direct", "invoice_aware_ml")` (or gracefully falls back to `("drift_calendar", "gbdt_direct")` when `open_invoices` is omitted in live API mode). At origin `t` and horizon `h`, each member receives non-negative weight:
   ```text
   w_m = (1 / (MAE_m + 1e-6))^2   (normalized to sum to 1.0)
   ```
   computed strictly from each member's past out-of-sample rolling residuals satisfying `s + h <= t` over the trailing `MAX_WEIGHT_WINDOW = 90` residuals (falling back to equal weights `1/K` when `< MIN_WEIGHT_RESIDUALS = 10`). Conformal 80% and 95% intervals are calibrated directly from `ensemble_ml`'s own strictly past out-of-sample ensemble residuals.

## Empirical 80% & 95% Prediction Intervals

All 6 models produce empirical **80%** and **95%** prediction intervals via split-conformal calibration over strictly past out-of-sample rolling residuals (`s + h <= origin`, minimum `MIN_RESIDUAL_COUNT = 20`):

- **`CM1` residual window:** up to `365` most recent past residuals.
- **`CM2` residual window & refit stride:** up to `MAX_ML_RESIDUAL_WINDOW = 180` most recent past residuals with deterministic strided refits (`RESIDUAL_REFIT_STRIDE = 7` days, `fit_idx <= s_idx`) for past rolling residual origins while always fitting fresh on the exact `<= origin` prefix at the target origin.
- Absolute residuals `r_s = |y(s+h) - y_hat(s+h | s)|` are indexed at finite-sample conformal rank `ceil(level * (m + 1))` (capped at `m`) for `level in {0.80, 0.95}`.

## Metric Definitions

With error `e_i = predicted_i - actual_i`:

- **MAE:** `sum(|e_i|) / N` (USD)
- **RMSE:** `sqrt(sum(e_i^2) / N)` (USD; pooled `ALL` rows recompute RMSE over all 1,008 squared errors, never averaging SME RMSEs)
- **ME (Mean Signed Error):** `sum(e_i) / N` (USD)
- **MASE:** `mean(|e_i| / scale_sme)`, where `scale_sme` is each SME's in-sample 1-step naïve MAE on 2024 (`FS1-20261018-A`: `356.953370`, `FS1-20261018-B`: `588.055096`, `FS1-20261018-C`: `454.634603` USD)
- **% Improvement vs. Naïve:** `100 * (naive_metric - model_metric) / naive_metric`
- **Coverage 80% / 95%:** Fraction of observations where `lower <= actual <= upper` (inclusive)

## Holdout Evaluation Results (FS1 / Seed 20261018 / 336 Shared Origins)

All values below are transcribed directly from [metrics.csv](../forecasting/results/fs1-closing-balance-models-v2/metrics.csv) (`Decimal` precision 80, rounded to 6 decimal places via `ROUND_HALF_UP`). For reference, `CB1` `weekly_seasonal` (weekly seasonal naïve) matches `naive` identically at `h = 7` and scores worse than `naive` at `h = 30` (`6571.685466` USD pooled MAE, `7660.742131` USD pooled RMSE). Note also that offline benchmark cohorts evaluate horizons `h in {7, 30}` (canonical `336`-origin cohort) and `h in {7, 14, 30, 60}` (`306`-origin cohort); `h = 1` is supported on the live `POST /forecast` endpoint and enters offline evaluation through each SME's 2024 1-step in-sample naïve MAE `MASE` denominator rather than as a separate holdout table.

### 7-Day Horizon (`2025-01-07` to `2025-12-08`)

| SME | Model | N | MAE (USD) | RMSE (USD) | ME (USD) | MASE | MAE Impr vs. Naïve | RMSE Impr vs. Naïve | Cov 80% | Cov 95% |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| FS1-20261018-A | `naive` | 336 | 1394.519821 | 1765.955125 | -916.234286 | 3.906728 | 0.000000% | 0.000000% | 0.827381 | 0.934524 |
| FS1-20261018-A | `drift_calendar` | 336 | 925.353274 | 1208.527746 | -76.929762 | 2.592365 | 33.643591% | 31.565206% | 0.839286 | 0.958333 |
| FS1-20261018-A | `ridge_lag_calendar` | 336 | 953.133929 | 1247.291085 | -83.933929 | 2.670192 | 31.651461% | 29.370171% | 0.836310 | 0.952381 |
| FS1-20261018-A | `gbdt_direct` | 336 | 972.416131 | 1237.286352 | 53.073929 | 2.724211 | 30.268748% | 29.936705% | 0.815476 | 0.943452 |
| FS1-20261018-A | `invoice_aware_ml` | 336 | 959.696518 | 1208.311475 | 140.620030 | 2.688577 | 31.180862% | 31.577453% | 0.818452 | 0.925595 |
| FS1-20261018-A | `ensemble_ml` | 336 | 927.830595 | 1191.327337 | 32.641607 | 2.599305 | 33.465944% | 32.539207% | 0.821429 | 0.937500 |
| FS1-20261018-B | `naive` | 336 | 2664.837589 | 3338.981145 | -1400.462589 | 4.531612 | 0.000000% | 0.000000% | 0.806548 | 0.952381 |
| FS1-20261018-B | `drift_calendar` | 336 | 1797.924375 | 2339.411078 | -269.211399 | 3.057408 | 32.531559% | 29.936379% | 0.800595 | 0.952381 |
| FS1-20261018-B | `ridge_lag_calendar` | 336 | 1887.772768 | 2422.936306 | -163.162827 | 3.210197 | 29.159932% | 27.434861% | 0.791667 | 0.949405 |
| FS1-20261018-B | `gbdt_direct` | 336 | 1833.832917 | 2331.303399 | 188.521905 | 3.118471 | 31.184064% | 30.179198% | 0.788690 | 0.940476 |
| FS1-20261018-B | `invoice_aware_ml` | 336 | 2004.719077 | 2532.412167 | 420.165030 | 3.409067 | 24.771435% | 24.156141% | 0.836310 | 0.922619 |
| FS1-20261018-B | `ensemble_ml` | 336 | 1842.850387 | 2356.795717 | 89.587589 | 3.133806 | 30.845677% | 29.415722% | 0.815476 | 0.934524 |
| FS1-20261018-C | `naive` | 336 | 2396.454732 | 2990.488905 | -1624.080387 | 5.271167 | 0.000000% | 0.000000% | 0.767857 | 0.931548 |
| FS1-20261018-C | `drift_calendar` | 336 | 1508.231905 | 1975.438857 | -410.386607 | 3.317460 | 37.064035% | 33.942612% | 0.800595 | 0.943452 |
| FS1-20261018-C | `ridge_lag_calendar` | 336 | 1536.278482 | 1999.792137 | -295.579077 | 3.379150 | 35.893699% | 33.128254% | 0.797619 | 0.946429 |
| FS1-20261018-C | `gbdt_direct` | 336 | 1512.961637 | 1929.822662 | 93.760446 | 3.327863 | 36.866672% | 35.467988% | 0.791667 | 0.943452 |
| FS1-20261018-C | `invoice_aware_ml` | 336 | 1596.844762 | 1988.412609 | 350.422202 | 3.512370 | 33.366371% | 33.508778% | 0.803571 | 0.952381 |
| FS1-20261018-C | `ensemble_ml` | 336 | 1493.294762 | 1925.334994 | -10.726190 | 3.284604 | 37.687337% | 35.618053% | 0.782738 | 0.946429 |
| **ALL (Pooled)** | **`naive`** | **1008** | **2151.937381** | **2781.511369** | **-1313.592421** | **4.569836** | **0.000000%** | **0.000000%** | **0.800595** | **0.939484** |
| **ALL (Pooled)** | **`drift_calendar`** | **1008** | **1410.503185** | **1900.503633** | **-252.175923** | **2.989077** | **34.454264%** | **31.673706%** | **0.813492** | **0.951389** |
| **ALL (Pooled)** | **`ridge_lag_calendar`** | **1008** | **1459.061726** | **1951.539903** | **-180.891944** | **3.086513** | **32.197761%** | **29.838867%** | **0.808532** | **0.949405** |
| **ALL (Pooled)** | **`gbdt_direct`** | **1008** | **1439.736895** | **1887.685405** | **111.785427** | **3.056848** | **33.095781%** | **32.134543%** | **0.798611** | **0.942460** |
| **ALL (Pooled)** | **`invoice_aware_ml`** | **1008** | **1520.420119** | **1985.523668** | **303.735754** | **3.203338** | **29.346452%** | **28.617093%** | **0.819444** | **0.933532** |
| **ALL (Pooled)** | **`ensemble_ml`** | **1008** | **1421.325248** | **1886.854677** | **37.167669** | **3.005905** | **33.951366%** | **32.164409%** | **0.806548** | **0.939484** |

### 30-Day Horizon (`2025-01-30` to `2025-12-31`)

| SME | Model | N | MAE (USD) | RMSE (USD) | ME (USD) | MASE | MAE Impr vs. Naïve | RMSE Impr vs. Naïve | Cov 80% | Cov 95% |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| FS1-20261018-A | `naive` | 336 | 3921.773601 | 4507.589325 | -3883.753065 | 10.986795 | 0.000000% | 0.000000% | 0.806548 | 0.892857 |
| FS1-20261018-A | `drift_calendar` | 336 | 1876.489018 | 2327.047404 | -286.319018 | 5.256958 | 52.152031% | 48.374902% | 0.791667 | 0.925595 |
| FS1-20261018-A | `ridge_lag_calendar` | 336 | 1929.821339 | 2372.835676 | -274.813839 | 5.406368 | 50.792128% | 47.359098% | 0.770833 | 0.937500 |
| FS1-20261018-A | `gbdt_direct` | 336 | 1848.050268 | 2310.825578 | 284.831935 | 5.177288 | 52.877181% | 48.734780% | 0.738095 | 0.886905 |
| FS1-20261018-A | `invoice_aware_ml` | 336 | 2187.206994 | 2635.802584 | 259.284673 | 6.127431 | 44.229137% | 41.525228% | 0.678571 | 0.886905 |
| FS1-20261018-A | `ensemble_ml` | 336 | 1969.391161 | 2404.210756 | 140.087649 | 5.517222 | 49.783150% | 46.663048% | 0.669643 | 0.869048 |
| FS1-20261018-B | `naive` | 336 | 6128.518482 | 7454.321146 | -5974.540446 | 10.421674 | 0.000000% | 0.000000% | 0.776786 | 0.910714 |
| FS1-20261018-B | `drift_calendar` | 336 | 3488.039048 | 4727.123859 | -1117.978393 | 5.931483 | 43.085118% | 36.585455% | 0.815476 | 0.934524 |
| FS1-20261018-B | `ridge_lag_calendar` | 336 | 3693.743988 | 4724.726612 | -772.894762 | 6.281289 | 39.728598% | 36.617614% | 0.752976 | 0.937500 |
| FS1-20261018-B | `gbdt_direct` | 336 | 3657.822560 | 4600.408535 | 824.496964 | 6.220204 | 40.314734% | 38.285346% | 0.797619 | 0.901786 |
| FS1-20261018-B | `invoice_aware_ml` | 336 | 4259.710060 | 5300.845059 | 1812.683512 | 7.243726 | 30.493641% | 28.888963% | 0.785714 | 0.937500 |
| FS1-20261018-B | `ensemble_ml` | 336 | 3559.464673 | 4615.187292 | 396.732054 | 6.052944 | 41.919655% | 38.087088% | 0.836310 | 0.913690 |
| FS1-20261018-C | `naive` | 336 | 6833.750238 | 7555.169726 | -6799.617619 | 15.031302 | 0.000000% | 0.000000% | 0.773810 | 0.934524 |
| FS1-20261018-C | `drift_calendar` | 336 | 3088.401250 | 3743.484474 | -1567.276071 | 6.793150 | 54.806641% | 50.451352% | 0.869048 | 0.994048 |
| FS1-20261018-C | `ridge_lag_calendar` | 336 | 3054.767083 | 3731.620019 | -1137.440060 | 6.719170 | 55.298819% | 50.608389% | 0.880952 | 0.994048 |
| FS1-20261018-C | `gbdt_direct` | 336 | 2786.659345 | 3488.783230 | 341.634167 | 6.129448 | 59.222107% | 53.822570% | 0.803571 | 0.973214 |
| FS1-20261018-C | `invoice_aware_ml` | 336 | 2536.066875 | 3024.415718 | 1133.364673 | 5.578253 | 62.889090% | 59.968924% | 0.812500 | 0.949405 |
| FS1-20261018-C | `ensemble_ml` | 336 | 2521.474494 | 3081.817663 | 174.802827 | 5.546156 | 63.102624% | 59.209154% | 0.842262 | 0.964286 |
| **ALL (Pooled)** | **`naive`** | **1008** | **5628.014107** | **6657.473366** | **-5552.637044** | **12.146591** | **0.000000%** | **0.000000%** | **0.785714** | **0.912698** |
| **ALL (Pooled)** | **`drift_calendar`** | **1008** | **2817.643105** | **3731.600443** | **-990.524494** | **5.993864** | **49.935394%** | **43.948699%** | **0.825397** | **0.951389** |
| **ALL (Pooled)** | **`ridge_lag_calendar`** | **1008** | **2892.777470** | **3736.236014** | **-728.382887** | **6.135609** | **48.600387%** | **43.879069%** | **0.801587** | **0.956349** |
| **ALL (Pooled)** | **`gbdt_direct`** | **1008** | **2764.177391** | **3590.509804** | **483.654355** | **5.842313** | **50.885386%** | **46.067981%** | **0.779762** | **0.920635** |
| **ALL (Pooled)** | **`invoice_aware_ml`** | **1008** | **2994.327976** | **3838.120375** | **1068.444286** | **6.316470** | **46.796012%** | **42.348694%** | **0.758929** | **0.924603** |
| **ALL (Pooled)** | **`ensemble_ml`** | **1008** | **2683.443442** | **3491.789570** | **237.207510** | **5.705441** | **52.319888%** | **47.550829%** | **0.782738** | **0.915675** |

## Feature Importances & Ensemble Weight Summary (`results.json`)

Transcribed directly from [results.json](../forecasting/results/fs1-closing-balance-models-v2/results.json):

### `ensemble_ml` Mean (Min..Max) Adaptive Weights
- **7-day horizon:** `drift_calendar` `0.356778` (`0.285826..0.428014`), `gbdt_direct` `0.340402` (`0.255570..0.394064`), `invoice_aware_ml` `0.302821` (`0.218223..0.437923`)
- **30-day horizon:** `gbdt_direct` `0.344946` (`0.188657..0.536838`), `invoice_aware_ml` `0.335570` (`0.116674..0.624287`), `drift_calendar` `0.319484` (`0.160881..0.515930`)

### Top GBDT Feature Importances (Averaged Across Origins)
- **`gbdt_direct` (`h = 7`):** `delta_bal_56d` (`0.107018`), `roll_28d_min` (`0.059544`), `delta_bal_28d` (`0.057209`), `roll_14d_min` (`0.056022`), `roll_28d_mean` (`0.055298`), `ewma_60` (`0.053446`), `win_causal_cal_sum` (`0.041802`).
- **`gbdt_direct` (`h = 30`):** `delta_bal_56d` (`0.152020`), `roll_28d_min` (`0.113862`), `ewma_60` (`0.108179`), `delta_bal_28d` (`0.095799`), `roll_28d_mean` (`0.094589`), `roll_28d_max` (`0.076192`), `win_causal_cal_sum` (`0.059217`).
- **`invoice_aware_ml` (`h = 7`):** `roll_14d_min` (`0.053274`), `emp_outflow_lag` (`0.046421`), `emp_outflow_ontime` (`0.043245`), `roll_14d_max` (`0.035853`), `outflow_due_30` (`0.032912`), `net_due_30` (`0.030124`).
- **`invoice_aware_ml` (`h = 30`):** `roll_28d_min` (`0.077438`), `emp_inflow_ontime` (`0.069547`), `emp_inflow_lag` (`0.061330`), `roll_28d_max` (`0.054761`), `emp_outflow_lag` (`0.053982`), `open_inflow_total` (`0.042614`), `lag_adj_inflow_h` (`0.039794`).

## Multi-Seed Generalization Check (Locked Hyperparameters)

Two additional synthetic FS1 seeds (`20261019` and `20261020`, generated into gitignored `.cache/multi-seed/` via `./scripts/synthetic_data.sh generate`) were evaluated with locked hyperparameters over the same 336 shared origins per SME (`n = 1,008` pooled per horizon/model, 0 excluded):

| Seed | Horizon | Model | MAE (USD) | RMSE (USD) | MAE Impr vs. Naïve | Cov 80% | Cov 95% |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| `20261019` | 7 | `naive` | 1938.977014 | 2509.599700 | 0.00% | — | — |
| `20261019` | 7 | `drift_calendar` | 1354.865665 | 1802.731229 | — | — | — |
| `20261019` | 7 | `ridge_lag_calendar` | 1338.027133 | 1782.813634 | — | — | — |
| `20261019` | 7 | `gbdt_direct` | 1377.821369 | 1799.619434 | — | — | — |
| `20261019` | 7 | `invoice_aware_ml` | 1344.135456 | 1771.853107 | — | — | — |
| `20261019` | 7 | `ensemble_ml` | **1332.819038** | **1753.522325** | **31.26%** | **0.805556** | **0.944444** |
| `20261019` | 30 | `naive` | 5200.070546 | 6018.989385 | 0.00% | — | — |
| `20261019` | 30 | `drift_calendar` | 2404.400198 | 3117.992079 | — | — | — |
| `20261019` | 30 | `ridge_lag_calendar` | 2316.190883 | 2970.061290 | — | — | — |
| `20261019` | 30 | `gbdt_direct` | 2569.002232 | 3215.544610 | — | — | — |
| `20261019` | 30 | `invoice_aware_ml` | 2593.819048 | 3313.476361 | — | — | — |
| `20261019` | 30 | `ensemble_ml` | **2385.736200** | **3061.806092** | **54.12%** | **0.762897** | **0.882937** |
| `20261020` | 7 | `naive` | 1955.806677 | 2535.520209 | 0.00% | — | — |
| `20261020` | 7 | `drift_calendar` | 1420.033760 | 1889.369899 | — | — | — |
| `20261020` | 7 | `ridge_lag_calendar` | 1437.645119 | 1935.665062 | — | — | — |
| `20261020` | 7 | `gbdt_direct` | 1440.259514 | 1885.364183 | — | — | — |
| `20261020` | 7 | `invoice_aware_ml` | 1435.468690 | 1898.707234 | — | — | — |
| `20261020` | 7 | `ensemble_ml` | **1414.477986** | **1865.159483** | **27.68%** | **0.783730** | **0.927579** |
| `20261020` | 30 | `naive` | 5208.289117 | 6143.809015 | 0.00% | — | — |
| `20261020` | 30 | `drift_calendar` | 2731.893760 | 3610.787774 | — | — | — |
| `20261020` | 30 | `ridge_lag_calendar` | 2794.919425 | 3695.199837 | — | — | — |
| `20261020` | 30 | `gbdt_direct` | 2624.037212 | 3495.020395 | — | — | — |
| `20261020` | 30 | `invoice_aware_ml` | 2607.287153 | 3581.929041 | — | — | — |
| `20261020` | 30 | `ensemble_ml` | **2556.414444** | **3446.201111** | **50.92%** | **0.807540** | **0.899802** |

### Key Observations

- **Point accuracy & bias (`7d` / `30d` canonical 336-origin cohort):** On FS1 (`20261018`), `ensemble_ml` achieves the lowest pooled 30-day MAE (`2683.443442` USD, `-52.32%` vs. `naive`) and RMSE (`3491.789570` USD, `-47.55%` vs. `naive`), as well as the lowest pooled 7-day RMSE (`1886.854677` USD) and lowest magnitude signed bias across both horizons (`ME = +37.17` USD at 7d, `+237.21` USD at 30d).
- **Invoice-aware impact by profile:** On `FS1-20261018-C` (where invoice schedules carry stronger signal relative to net cash noise), `invoice_aware_ml` reduces 30-day RMSE by `59.97%` (`3024.42` vs. `7555.17` USD) and `ensemble_ml` reduces 30-day MAE by `63.10%`. On `FS1-20261018-B`, `drift_calendar` and `gbdt_direct` dominate `invoice_aware_ml`, and `ensemble_ml`'s inverse-squared-MAE adaptive weighting protects pooled accuracy by down-weighting weaker members.
- **Conformal coverage:** Because FS1 balances trend upward faster in 2025 (+5% synthetic scaling) and ML residual windows are capped at `180` days with `7`-day refit strides, `CM2` pooled 30-day empirical coverage (`78.27%` for 80%, `91.57%` for 95% on seed `20261018`) is slightly tighter than `CM1`'s 365-day window (`82.54%` / `95.14%`), reflecting the standard trade-off between responsiveness to recent error scales and finite-sample coverage stability under drift.

## Multi-SME & Multi-Horizon Validation (`7d`, `14d`, `30d`, `60d`)

To validate generalization across horizons beyond the canonical `7d/30d` pair, all 6 models were evaluated on the shared **306-origin cohort** (`2024-12-31` through `2025-11-01`, `0` exclusions, `918` pooled SME-origin pairs per horizon/model, **22,032 predictions per seed**) across `h in {7, 14, 30, 60}` on canonical seed `20261018` and locked-hyperparameter generalization seeds `20261019` and `20261020`.

### Canonical Seed `20261018` — Pooled `ALL` (`N = 918`) & Per-SME (`N = 306`) Across `7d, 14d, 30d, 60d`

#### Pooled `ALL` Summary (`FS1-20261018`, `N = 918` per Horizon/Model)

| Horizon | Model | MAE (USD) | RMSE (USD) | ME (USD) | MASE | MAE Impr vs. Naïve | RMSE Impr vs. Naïve | Cov 80% | Cov 95% |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 7 | `naive` | 2086.113736 | 2707.796808 | -1288.351623 | 4.430205 | 0.000000% | 0.000000% | 0.821351 | 0.942266 |
| 7 | `drift_calendar` | **1386.092451** | 1872.886193 | -231.754412 | **2.942665** | **33.556238%** | 30.833577% | 0.813725 | 0.953159 |
| 7 | `ridge_lag_calendar` | 1432.594314 | 1928.816783 | -159.623312 | 3.030761 | 31.327123% | 28.768038% | 0.816993 | 0.949891 |
| 7 | `gbdt_direct` | 1419.862135 | **1868.401709** | 132.169847 | 3.021549 | 31.937453% | **30.999191%** | 0.806100 | 0.943355 |
| 7 | `invoice_aware_ml` | 1516.306209 | 1983.527216 | 357.930654 | 3.199013 | 27.314308% | 26.747561% | 0.824619 | 0.934641 |
| 7 | `ensemble_ml` | 1404.759902 | 1868.906950 | **66.947440** | 2.976773 | 32.661394% | 30.980532% | 0.809368 | 0.938998 |
| 14 | `naive` | 3328.862723 | 4196.282955 | -2614.493246 | 7.092137 | 0.000000% | 0.000000% | 0.791939 | 0.940087 |
| 14 | `drift_calendar` | 2020.191601 | 2711.035028 | -496.783431 | 4.319397 | 39.312859% | 35.394370% | 0.811547 | 0.948802 |
| 14 | `ridge_lag_calendar` | 2102.221405 | 2803.130339 | -356.536852 | 4.465528 | 36.848660% | 33.199682% | 0.809368 | 0.941176 |
| 14 | `gbdt_direct` | 2029.484357 | 2685.970278 | 213.534597 | 4.348637 | 39.033702% | 35.991679% | 0.781046 | 0.933551 |
| 14 | `invoice_aware_ml` | 2221.746002 | 2987.192782 | 697.403519 | 4.637593 | 33.258107% | 28.813361% | 0.800654 | 0.929194 |
| 14 | `ensemble_ml` | **1972.202810** | **2665.182634** | **85.728017** | **4.195175** | **40.754457%** | **36.487061%** | 0.782135 | 0.924837 |
| 30 | `naive` | 5639.445501 | 6734.789403 | -5556.678529 | 12.117074 | 0.000000% | 0.000000% | 0.781046 | 0.905229 |
| 30 | `drift_calendar` | 2933.927440 | 3859.382599 | -1024.380033 | 6.215283 | 47.974895% | 42.694829% | 0.812636 | 0.946623 |
| 30 | `ridge_lag_calendar` | 2988.013192 | 3851.370536 | -720.818420 | 6.299550 | 47.015834% | 42.813794% | 0.791939 | 0.952070 |
| 30 | `gbdt_direct` | 2840.489205 | 3688.428227 | 469.062996 | 6.003941 | 49.631764% | 45.233206% | 0.765795 | 0.913943 |
| 30 | `invoice_aware_ml` | 3045.829172 | 3927.694413 | 1167.060261 | 6.375139 | 45.990627% | 41.680516% | 0.758170 | 0.919390 |
| 30 | `ensemble_ml` | **2765.986874** | **3598.462532** | **247.921122** | **5.857767** | **50.952857%** | **46.569041%** | 0.773420 | 0.908497 |
| 60 | `naive` | 10728.524891 | 11456.184007 | -10727.764673 | 23.274751 | 0.000000% | 0.000000% | 0.793028 | 0.933551 |
| 60 | `drift_calendar` | 3173.114739 | 4035.529552 | -1651.385871 | 6.860200 | 70.423569% | 64.774225% | 0.884532 | 0.986928 |
| 60 | `ridge_lag_calendar` | 3128.390795 | 3884.151143 | -1085.862865 | **6.712390** | 70.840439% | 66.095594% | 0.871460 | 0.985839 |
| 60 | `gbdt_direct` | 3269.032484 | 4024.660396 | 1649.604684 | 7.015579 | 69.529525% | 64.869101% | 0.833333 | 0.924837 |
| 60 | `invoice_aware_ml` | 3804.859139 | 4526.610634 | 2373.034760 | 8.285425 | 64.535114% | 60.487623% | 0.784314 | 0.920479 |
| 60 | `ensemble_ml` | **3052.529499** | **3740.939823** | **909.813464** | 6.727538 | **71.547538%** | **67.345673%** | 0.828976 | 0.917211 |

#### Per-SME Breakdown on `14d` & `60d` (`FS1-20261018`, `N = 306` per SME)

| Horizon | SME | Model | MAE (USD) | RMSE (USD) | ME (USD) | MASE | MAE Impr vs. Naïve | Cov 80% | Cov 95% |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 14 | FS1-20261018-A | `naive` | 2184.479118 | 2715.969493 | -1766.061078 | 6.119788 | 0.000000% | 0.826797 | 0.937908 |
| 14 | FS1-20261018-A | `drift_calendar` | 1438.830523 | 1757.537661 | -92.000261 | 4.030864 | 34.133931% | 0.803922 | 0.937908 |
| 14 | FS1-20261018-A | `ridge_lag_calendar` | 1443.274412 | 1792.824173 | -51.554020 | 4.043314 | 33.930501% | 0.810458 | 0.937908 |
| 14 | FS1-20261018-A | `gbdt_direct` | 1482.353301 | 1784.957823 | 214.516765 | 4.152793 | 32.141567% | 0.800654 | 0.931373 |
| 14 | FS1-20261018-A | `invoice_aware_ml` | 1334.365784 | 1645.094028 | 283.666307 | 3.738208 | 38.916066% | 0.794118 | 0.931373 |
| 14 | FS1-20261018-A | `ensemble_ml` | 1376.700327 | 1664.592723 | 145.320719 | 3.856807 | 36.978096% | 0.810458 | 0.895425 |
| 14 | FS1-20261018-B | `naive` | 4016.953464 | 5001.000343 | -2896.052157 | 6.830913 | 0.000000% | 0.800654 | 0.941176 |
| 14 | FS1-20261018-B | `drift_calendar` | 2481.759935 | 3331.699408 | -637.159608 | 4.220285 | 38.217857% | 0.820261 | 0.944444 |
| 14 | FS1-20261018-B | `ridge_lag_calendar` | 2693.305882 | 3499.230720 | -486.765033 | 4.580023 | 32.951529% | 0.816993 | 0.918301 |
| 14 | FS1-20261018-B | `gbdt_direct` | 2481.353039 | 3294.147002 | 211.627157 | 4.219593 | 38.227986% | 0.790850 | 0.937908 |
| 14 | FS1-20261018-B | `invoice_aware_ml` | 3108.013464 | 4054.828606 | 1117.000523 | 5.285242 | 22.627596% | 0.816993 | 0.911765 |
| 14 | FS1-20261018-B | `ensemble_ml` | 2519.039216 | 3379.990591 | 87.930327 | 4.283679 | 37.289808% | 0.787582 | 0.931373 |
| 14 | FS1-20261018-C | `naive` | 3785.155588 | 4521.048242 | -3181.366503 | 8.325709 | 0.000000% | 0.748366 | 0.941176 |
| 14 | FS1-20261018-C | `drift_calendar` | 2139.984346 | 2803.564372 | -761.190425 | 4.707042 | 43.463768% | 0.810458 | 0.964052 |
| 14 | FS1-20261018-C | `ridge_lag_calendar` | 2170.083922 | 2848.470632 | -531.291503 | 4.773248 | 42.668567% | 0.800654 | 0.967320 |
| 14 | FS1-20261018-C | `gbdt_direct` | 2124.746732 | 2757.866949 | 214.459869 | 4.673526 | 43.866330% | 0.751634 | 0.931373 |
| 14 | FS1-20261018-C | `invoice_aware_ml` | 2222.858758 | 2760.795677 | 691.543725 | 4.889330 | 41.274309% | 0.790850 | 0.944444 |
| 14 | FS1-20261018-C | `ensemble_ml` | 2020.868889 | 2667.281404 | 23.933007 | 4.445040 | 46.610678% | 0.748366 | 0.947712 |
| 60 | FS1-20261018-A | `naive` | 7670.175621 | 8208.136925 | -7667.894967 | 21.487892 | 0.000000% | 0.748366 | 0.898693 |
| 60 | FS1-20261018-A | `drift_calendar` | 2440.663170 | 3041.618367 | -507.157941 | 6.837485 | 68.179827% | 0.767974 | 0.960784 |
| 60 | FS1-20261018-A | `ridge_lag_calendar` | 2403.756699 | 2987.895778 | -363.045588 | 6.734092 | 68.660995% | 0.797386 | 0.957516 |
| 60 | FS1-20261018-A | `gbdt_direct` | 2736.919869 | 3324.500929 | 973.543007 | 7.667444 | 64.317377% | 0.738562 | 0.849673 |
| 60 | FS1-20261018-A | `invoice_aware_ml` | 3561.362647 | 4409.583574 | 1098.116765 | 9.977109 | 53.568695% | 0.630719 | 0.777778 |
| 60 | FS1-20261018-A | `ensemble_ml` | 3082.590980 | 3779.799169 | 712.470850 | 8.635837 | 59.810686% | 0.669935 | 0.803922 |
| 60 | FS1-20261018-B | `naive` | 11195.205163 | 11868.652983 | -11195.205163 | 19.037681 | 0.000000% | 0.794118 | 0.908497 |
| 60 | FS1-20261018-B | `drift_calendar` | 3660.830490 | 4729.122252 | -1509.833693 | 6.225319 | 67.300014% | 0.892157 | 1.000000 |
| 60 | FS1-20261018-B | `ridge_lag_calendar` | 3913.502712 | 4685.135642 | -788.140359 | 6.654993 | 65.043046% | 0.820261 | 1.000000 |
| 60 | FS1-20261018-B | `gbdt_direct` | 4352.382614 | 5087.284263 | 2786.915490 | 7.401318 | 61.122797% | 0.794118 | 0.931373 |
| 60 | FS1-20261018-B | `invoice_aware_ml` | 4798.178758 | 5323.470687 | 3878.941307 | 8.159403 | 57.140770% | 0.784314 | 0.986928 |
| 60 | FS1-20261018-B | `ensemble_ml` | 3638.125131 | 4288.873091 | 1798.654673 | 6.186708 | 67.502828% | 0.830065 | 0.947712 |
| 60 | FS1-20261018-C | `naive` | 13320.193889 | 13619.618961 | -13320.193889 | 29.298680 | 0.000000% | 0.836601 | 0.993464 |
| 60 | FS1-20261018-C | `drift_calendar` | 3417.850556 | 4152.162898 | -2937.165980 | 7.517797 | 74.340835% | 0.993464 | 1.000000 |
| 60 | FS1-20261018-C | `ridge_lag_calendar` | 3067.912974 | 3792.344019 | -2106.402647 | 6.748085 | 76.967956% | 0.996732 | 1.000000 |
| 60 | FS1-20261018-C | `gbdt_direct` | 2717.794967 | 3414.806920 | 1188.355556 | 5.977976 | 79.596431% | 0.967320 | 0.993464 |
| 60 | FS1-20261018-C | `invoice_aware_ml` | 3055.036013 | 3699.573497 | 2142.046209 | 6.719761 | 77.064628% | 0.937908 | 0.996732 |
| 60 | FS1-20261018-C | `ensemble_ml` | 2436.872386 | 3050.012807 | 218.314869 | 5.360068 | 81.705429% | 0.986928 | 1.000000 |

### Cross-Seed Generalization on `7d, 14d, 30d, 60d` (`20261019` & `20261020`, `N = 918` Pooled `ALL`)

| Seed | Horizon | Model | MAE (USD) | RMSE (USD) | ME (USD) | MASE | MAE Impr vs. Naïve | Cov 80% | Cov 95% |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `20261019` | 7 | `naive` | 1886.900044 | 2465.818939 | -1165.729673 | 3.969302 | 0.000000% | 0.794118 | 0.957516 |
| `20261019` | 7 | `drift_calendar` | 1347.506198 | 1804.956562 | -89.612190 | 2.746279 | 28.586244% | 0.824619 | 0.959695 |
| `20261019` | 7 | `ridge_lag_calendar` | 1328.689586 | 1785.973917 | -29.152680 | 2.711912 | 29.583467% | 0.827887 | 0.968410 |
| `20261019` | 7 | `gbdt_direct` | 1379.076710 | 1811.240328 | 176.680087 | 2.821569 | 26.913102% | 0.813725 | 0.952070 |
| `20261019` | 7 | `invoice_aware_ml` | 1334.980980 | 1778.132871 | 197.364009 | 2.726265 | 29.250042% | 0.832244 | 0.945534 |
| `20261019` | 7 | `ensemble_ml` | **1325.845632** | **1758.487847** | 92.541841 | **2.705371** | **29.734188%** | 0.816993 | 0.949891 |
| `20261019` | 14 | `naive` | 2915.111928 | 3655.918820 | -2326.980904 | 6.133312 | 0.000000% | 0.789760 | 0.968410 |
| `20261019` | 14 | `drift_calendar` | 1736.102277 | 2295.304392 | -168.557723 | 3.545551 | 40.444747% | 0.845316 | 0.970588 |
| `20261019` | 14 | `ridge_lag_calendar` | 1730.430251 | 2253.427406 | -50.127636 | 3.542822 | 40.639320% | 0.861656 | 0.974946 |
| `20261019` | 14 | `gbdt_direct` | 1791.053431 | 2318.813211 | 387.444085 | 3.697828 | 38.559703% | 0.818083 | 0.929194 |
| `20261019` | 14 | `invoice_aware_ml` | **1635.840675** | 2173.921562 | 263.971329 | **3.338248** | **43.884121%** | 0.823529 | 0.967320 |
| `20261019` | 14 | `ensemble_ml` | 1642.229641 | **2168.148604** | 160.953410 | 3.365432 | 43.664954% | 0.830065 | 0.932462 |
| `20261019` | 30 | `naive` | 5131.037756 | 5946.670680 | -4997.092832 | 11.015356 | 0.000000% | 0.801743 | 0.959695 |
| `20261019` | 30 | `drift_calendar` | 2319.215686 | 3029.372849 | -384.202963 | 4.796068 | 54.800261% | 0.827887 | 0.967320 |
| `20261019` | 30 | `ridge_lag_calendar` | **2240.704477** | **2881.580517** | -150.157375 | **4.644608** | **56.330384%** | 0.836601 | 0.969499 |
| `20261019` | 30 | `gbdt_direct` | 2496.447778 | 3153.108854 | 645.559325 | 5.224520 | 51.346143% | 0.765795 | 0.918301 |
| `20261019` | 30 | `invoice_aware_ml` | 2449.056863 | 3136.348919 | 689.458758 | 5.044519 | 52.269756% | 0.838780 | 0.949891 |
| `20261019` | 30 | `ensemble_ml` | 2261.908780 | 2920.478117 | 281.568214 | 4.692323 | 55.917129% | 0.790850 | 0.911765 |
| `20261019` | 60 | `naive` | 9950.092865 | 10717.933847 | -9931.637179 | 21.544870 | 0.000000% | 0.827887 | 0.956427 |
| `20261019` | 60 | `drift_calendar` | **2688.755643** | 3511.233030 | -718.973007 | **5.737135** | **72.977582%** | 0.889978 | 0.967320 |
| `20261019` | 60 | `ridge_lag_calendar` | 2729.228922 | **3482.000712** | -277.243540 | 5.838574 | 72.570820% | 0.894336 | 0.969499 |
| `20261019` | 60 | `gbdt_direct` | 3601.896590 | 4295.431043 | 1473.094673 | 7.718466 | 63.800372% | 0.801743 | 0.899782 |
| `20261019` | 60 | `invoice_aware_ml` | 3628.485730 | 4648.545059 | 1581.149630 | 7.698340 | 63.533147% | 0.811547 | 0.906318 |
| `20261019` | 60 | `ensemble_ml` | 2964.062614 | 3867.073031 | 633.610349 | 6.283559 | 70.210704% | 0.819172 | 0.912854 |
| `20261020` | 7 | `naive` | 1896.505926 | 2453.274512 | -1119.277582 | 4.094922 | 0.000000% | 0.793028 | 0.942266 |
| `20261020` | 7 | `drift_calendar` | **1384.024041** | 1836.765168 | -203.459880 | **2.918814** | **27.022425%** | 0.800654 | 0.934641 |
| `20261020` | 7 | `ridge_lag_calendar` | 1405.891841 | 1887.941149 | -186.269553 | 2.960527 | 25.869367% | 0.806100 | 0.929194 |
| `20261020` | 7 | `gbdt_direct` | 1413.320871 | 1847.202236 | 95.572288 | 2.973376 | 25.477645% | 0.781046 | 0.921569 |
| `20261020` | 7 | `invoice_aware_ml` | 1416.909532 | 1882.058376 | -131.835283 | 3.003844 | 25.288421% | 0.807190 | 0.937908 |
| `20261020` | 7 | `ensemble_ml` | 1386.756089 | **1828.984802** | **-84.935697** | 2.925686 | 26.878368% | 0.788671 | 0.927015 |
| `20261020` | 14 | `naive` | 2958.935272 | 3713.354350 | -2195.771612 | 6.376533 | 0.000000% | 0.757081 | 0.943355 |
| `20261020` | 14 | `drift_calendar` | 2002.105675 | 2584.211849 | -360.440294 | 4.213269 | 32.336956% | 0.765795 | 0.949891 |
| `20261020` | 14 | `ridge_lag_calendar` | 2052.117320 | 2646.900732 | -306.365207 | 4.300845 | 30.646765% | 0.753813 | 0.947712 |
| `20261020` | 14 | `gbdt_direct` | 2028.999913 | 2605.261887 | 260.161133 | 4.248797 | 31.428040% | 0.764706 | 0.897603 |
| `20261020` | 14 | `invoice_aware_ml` | 2029.235752 | 2648.589937 | -112.294837 | 4.326441 | 31.420070% | 0.789760 | 0.937908 |
| `20261020` | 14 | `ensemble_ml` | **1970.794684** | **2536.484563** | **-85.946754** | **4.153699** | **33.395140%** | 0.748366 | 0.918301 |
| `20261020` | 30 | `naive` | 5059.675436 | 6033.871987 | -4791.901688 | 11.048685 | 0.000000% | 0.758170 | 0.931373 |
| `20261020` | 30 | `drift_calendar` | 2685.707495 | 3623.411547 | -873.959063 | 5.636160 | 46.919372% | 0.744009 | 0.943355 |
| `20261020` | 30 | `ridge_lag_calendar` | 2726.911394 | 3688.488162 | -699.135577 | 5.675313 | 46.105013% | 0.761438 | 0.934641 |
| `20261020` | 30 | `gbdt_direct` | 2636.968333 | 3556.187491 | 390.385959 | 5.512319 | 47.882658% | 0.821351 | 0.909586 |
| `20261020` | 30 | `invoice_aware_ml` | 2655.036721 | 3657.430313 | -217.479227 | 5.561345 | 47.525553% | 0.824619 | 0.913943 |
| `20261020` | 30 | `ensemble_ml` | **2570.144444** | **3503.691329** | -242.157974 | **5.359202** | **49.203373%** | 0.801743 | 0.897603 |
| `20261020` | 60 | `naive` | 9806.309434 | 10905.050049 | -9777.386057 | 21.632219 | 0.000000% | 0.673203 | 0.854031 |
| `20261020` | 60 | `drift_calendar` | 3762.571253 | 4822.441723 | -1955.553017 | 7.998639 | 61.631118% | 0.738562 | 0.917211 |
| `20261020` | 60 | `ridge_lag_calendar` | 3631.904847 | 4726.208300 | -1469.439858 | 7.633013 | 62.963591% | 0.733115 | 0.889978 |
| `20261020` | 60 | `gbdt_direct` | **3352.983257** | **4458.921303** | 545.933802 | **7.006729** | **65.807899%** | 0.818083 | 0.954248 |
| `20261020` | 60 | `invoice_aware_ml` | 4475.799336 | 5907.778216 | 761.583453 | 9.310056 | 54.357963% | 0.785403 | 0.908497 |
| `20261020` | 60 | `ensemble_ml` | 3802.360349 | 4967.576672 | **-293.868824** | 7.915758 | 61.225368% | 0.724401 | 0.906318 |

## Honest Overfitting, Generalization & Offline/Live Parity Analysis

### 1. In-Sample vs. Out-of-Sample Generalization Gap (`FS1-20261018`)

Comparing in-sample training-pair errors on 2024 (`<= 2024-12-31`, fitted at origin `2024-12-31`) against 2025 rolling out-of-sample holdout errors (`N = 918`) reveals a clear distinction between `gbdt_direct` and `invoice_aware_ml`:

| Horizon | Model | In-Sample N | In-Sample MAE (USD) | OOS MAE (USD) | OOS / In-Sample MAE Ratio | In-Sample RMSE (USD) | OOS RMSE (USD) | OOS / In-Sample RMSE Ratio |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 7 | `gbdt_direct` | 993 | 1262.983404 | 1419.862135 | 1.124213x | 1642.758343 | 1868.401709 | 1.137356x |
| 7 | `invoice_aware_ml` | 993 | 1033.664713 | 1516.306209 | 1.466923x | 1354.631350 | 1983.527216 | 1.464256x |
| 14 | `gbdt_direct` | 972 | 1775.252747 | 2029.484357 | 1.143209x | 2279.786810 | 2685.970278 | 1.178167x |
| 14 | `invoice_aware_ml` | 972 | 1254.915165 | 2221.746002 | 1.770435x | 1623.917834 | 2987.192782 | 1.839497x |
| 30 | `gbdt_direct` | 924 | 2334.616407 | 2840.489205 | 1.216683x | 2945.436317 | 3688.428227 | 1.252252x |
| 30 | `invoice_aware_ml` | 924 | 1278.823128 | 3045.829172 | 2.381744x | 1692.064192 | 3927.694413 | 2.321244x |
| 60 | `gbdt_direct` | 834 | 3049.915552 | 3269.032484 | 1.071844x | 3974.310087 | 4024.660396 | 1.012669x |
| 60 | `invoice_aware_ml` | 834 | 1285.334964 | 3804.859139 | **2.960208x** | 1637.639259 | 4526.610634 | **2.764107x** |

- **`gbdt_direct` is well-regularized across all four horizons:** Its OOS-to-in-sample MAE ratio remains tightly bounded (`1.07x–1.22x`), consistent with 2025's +5% synthetic balance-scale growth and shallow trees (`max_depth=2`, `min_samples_leaf=20`, `n_estimators=25`).
- **`invoice_aware_ml` overfits materially at `30d` and `60d`:** With `87` features (`63` cash-flow + `24` invoice features) fitted on only `278` overlapping `60d` training pairs per SME in 2024 (fewer than `6` non-overlapping 60-day blocks), its in-sample MAE drops to `1285.33` USD while OOS MAE rises to `3804.86` USD (`2.96x` gap). Furthermore, open invoices known at `origin` typically mature within `14–30` days, leaving `31–60d` flows dominated by future unissued invoices not yet visible at `origin`.
- **Simple linear/statistical models rival or outperform ML at `60d` on unseen seeds:** Across seeds `20261019` and `20261020`, `drift_calendar` (`2688.76` USD MAE on `20261019`) and `ridge_lag_calendar` (`2729.23` on `20261019`, `3631.90` on `20261020`) remain highly competitive or superior to `ensemble_ml` (`2964.06` / `3802.36`) at `60d`, while `ensemble_ml` delivers its clearest advantages at `14d` and `30d` where adaptive weighting down-weights weaker members per SME.
- **Conformal coverage degradation at longer horizons:** Because overlapping `30d`/`60d` rolling residuals are serially correlated and FS1 balances trend upward, `CM2`'s 180-day residual window under-covers nominal `95%` intervals at `30d` (`90.85%` pooled on `20261018`, `89.76%` on `20261020`) and `60d` (`91.72%` pooled, `80.39%` on `FS1-20261018-A`). `CM1`'s 365-day window stays closer to or above nominal (`94.66%–98.69%` on `20261018/20261019`) but still dips to `89.0%–91.7%` at `60d` on `20261020`.

### 2. Offline Full-Ledger vs. Live API Snapshot Parity

- **Exact cent-for-cent offline/live parity:** For `naive`, `drift_calendar`, `ridge_lag_calendar`, and `gbdt_direct`, live `POST /forecast` executes the exact same preprocessing, model fitting, and split-conformal calibration code as offline evaluation (`CM1`/`CM2`), matching to all 2 decimal places across all 3 FS1 SMEs and horizons `7, 14, 30, 60`.
- **Documented live-snapshot boundary for `invoice_aware_ml` and `ensemble_ml`:** Live `POST /forecast` receives only the point-in-time `open_invoices` snapshot as of `endDate` (never a full historical `InvoiceLedger` across past origins), so `invoice_aware_ml` applies a bounded schedule adjustment over `gbdt_direct` and uses `gbdt_direct` past OOS residuals (preventing future open-invoice leakage into past origins). On monthly 2025 origins of `FS1-20261018` (`n = 36` for `7/14/30d`, `n = 33` for `60d`), `ensemble_ml` live snapshot mode tracks offline full-ledger MAE closely (`7d`: `1862.94` vs. `1849.21`; `14d`: `1571.98` vs. `1573.73`; `30d`: `2329.18` vs. `2184.23`; `60d`: `3383.94` vs. `3214.69` USD), while standalone `invoice_aware_ml` exhibits higher variance at `60d` (`4340.66` vs. `3901.55` USD).

## Live HTTP Prediction Endpoint (`POST /forecast`)

Implemented in [main.py](../forecasting/app/main.py), keeping `GET /health` unchanged (`{"status": "UP", "service": "forecasting"}`).

- **Request JSON:**
  - `currency`: 3-letter uppercase ISO currency code (e.g., `"USD"`).
  - `history`: nonempty chronologically ordered list of `{date: "YYYY-MM-DD", closing_balance: "1234.56"}` with strictly consecutive calendar days and exact 2-decimal minor units.
  - `horizons`: optional list of unique positive integers in `[1, 365]` (default `[7, 30]`).
  - `model`: `"drift_calendar"` (default at API level), `"ridge_lag_calendar"`, `"naive"`, `"gbdt_direct"`, `"invoice_aware_ml"`, or `"ensemble_ml"`.
  - `open_invoices`: optional list of `{direction: "INFLOW" | "OUTFLOW", due_date: "YYYY-MM-DD", outstanding: "<positive 2-decimal string>"}` (required when `model == "invoice_aware_ml"`; optional for `"ensemble_ml"`).
- **Minimum required history (exact parity between Python `POST /forecast` and Java `/api/smes/{smeId}/forecast/readiness`):**
  - `CM2` (`gbdt_direct`, `invoice_aware_ml`, `ensemble_ml`): `max(90, 58 + max_horizon) + max_horizon + 19` (`110` days at `1d`, `116` days at `7d`, `123` at `14d`, `139` at `30d`, `197` at `60d`).
  - `CM1` (`drift_calendar`, `ridge_lag_calendar`): `max_horizon + 79` (`80` days at `1d`, `86` days at `7d`, `93` at `14d`, `109` at `30d`, `139` at `60d`).
  - `CM1` (`naive`): `max_horizon + 20` (`21` days at `1d`, `27` days at `7d`, `34` at `14d`, `50` at `30d`, `80` at `60d`).
- **Validation (HTTP 422):** Rejects missing calendar days, duplicate or reversed dates, fractional minor units (`"100.123"`), non-finite/boolean/null balances, invalid currencies, duplicate/invalid horizons, unknown model names, invalid `open_invoices` entries (non-positive/fractional `outstanding`, bad `due_date`, bad `direction`), missing `open_invoices` for `invoice_aware_ml`, or insufficient history (`422` with clear message naming model, max horizon, required days, and received days).
- **Response JSON:** Exact 2-decimal point predictions, `interval_80` (`lower`, `upper`), `interval_95` (`lower`, `upper`), `residual_count`, additive `model` metadata (`uses_open_invoices`, `open_invoice_count`, `active_members`, `ensemble_weights`), and an explicit disclaimer that outputs are conditional mathematical estimates (not solvency proofs or credit/lending decisions).

### Java Bridge, `/forecast/readiness` Gating & Real-vs-Synthetic Tenant Isolation

The Spring Boot backend exposes two tenant-protected endpoints in [ForecastController.java](../backend/src/main/java/com/finsight/forecast/ForecastController.java) backed by [ForecastService.java](../backend/src/main/java/com/finsight/forecast/ForecastService.java):

- **`GET /api/smes/{smeId}/forecast`:**
  - Enforces `SmeAuthorizationService.requireAuthenticatedUser()`, `requireSmeReadAccess(user, smeId)`, and `RateLimitService.checkForecastRateLimit(user.id())` (`30`/min default).
  - Resolves opening cash either from explicit query parameters (`openingDate`, `openingAmount`, `currency`) or, when all three are omitted, from the SME's persisted `opening_cash_date` / `opening_cash_amount` (`V6`).
  - Builds the consecutive daily closing-balance series via `FinancialReportService.dailyCashFlow(...)` (strictly excluding voided transactions), and for `invoice_aware_ml` / `ensemble_ml` extracts point-in-time open invoices (`effectiveStatus != CANCELLED && outstanding > 0`) as of `endDate` via `FinancialReportService.invoiceSummary(smeId, endDate)`.
- **`GET /api/smes/{smeId}/forecast/readiness`:**
  - Returns `ForecastReadinessResponse` (`availableHistoryDays`, `recordedTransactionCount`, `minimumHistoryDaysRequired`, `ready`, `maxSupportedHorizon`, `recommendedModel`, `guidance`).
  - **Cold-start & empty-ledger gating:** Counts non-voided transactions up to `endDate` (`transactionSpanUpTo`). When `recordedTransactionCount == 0`, `ready` is `false`, `maxSupportedHorizon` is `0`, and `recommendedModel` is `null` — even if `openingCashDate` was backdated — preventing synthetic flat-line forecasts on empty SME ledgers.
  - **Exact inverse horizon bound (`maxSupportedHorizon`):** Mirrors Python's `min_required_history_days_all`: `historyDays - 20` for `naive`, `historyDays - 79` for `drift_calendar`/`ridge_lag_calendar`, and `0` (`< 110`), `min(32, historyDays - 109)` (`110..142`), or `(historyDays - 77) / 2` (`>= 143`) for `CM2`, capped at `365`.
  - **Model fallback recommendation (`recommendedModel`):** Suggests `"ensemble_ml"` if `availableHistoryDays >= minRequired("ensemble_ml", maxHorizon)`, else `"drift_calendar"`, else `"naive"`, else `null` with explicit guidance to rely on deterministic cash flow and AR/AP aging.
- **Real SME vs. Synthetic `is_synthetic` Isolation:**
  - Real `SME_OWNER` accounts only ever read/forecast SMEs explicitly assigned to them in `user_smes` (`is_synthetic = FALSE`), while demo sessions (`AUTH_DEMO_ENABLED=true`) are restricted by `UserSmeRepository` to `smes.is_synthetic = TRUE` (protected by `V5` trigger `smes_immutable_is_synthetic_trg`). Real user-created SMEs never mix synthetic FS1 or other-tenant ledger/invoice rows into forecast `history` or `open_invoices`.

## Commands & Reproducibility Artifacts

`CM2` artifacts are written to `forecasting/results/fs1-closing-balance-models-v2/`:
- [metrics.csv](../forecasting/results/fs1-closing-balance-models-v2/metrics.csv)
- [predictions.csv](../forecasting/results/fs1-closing-balance-models-v2/predictions.csv)
- [results.json](../forecasting/results/fs1-closing-balance-models-v2/results.json) (includes input CSV/manifest SHA-256 hashes, source file SHA-256 hashes, Python 3.14.10 / `scikit-learn 1.9.1` / `scipy 1.18.1` / `numpy 2.5.5` versions, hyperparameters, feature importances, and ensemble weight summaries)

`CM1` artifacts remain preserved in [fs1-closing-balance-models-v1/](../forecasting/results/fs1-closing-balance-models-v1/) and `CB1` artifacts in [fs1-closing-balance-baseline/](../forecasting/results/fs1-closing-balance-baseline/).

```sh
forecasting/.venv/bin/python -m pip check
forecasting/.venv/bin/python -m unittest discover -s forecasting/tests -v
forecasting/.venv/bin/python -m forecasting.experiments.cash_flow_ml
forecasting/.venv/bin/python -m forecasting.experiments.cash_flow_ml --horizons 7 14 30 60 --output-dir .cache/cm2-multi-horizon
```

## Limitations

- **Insufficient history for newly onboarded SMEs:** Calibrated `CM2` models require at least `116` consecutive daily observations for `7d`, `139` for `30d`, and `197` for `60d` (plus `>= 1` non-voided transaction); `CM1` requires `86`/`109`/`139` days, and `naive` requires `27`/`50`/`80` days. New real SMEs below those thresholds are gated out by `/forecast/readiness` and must rely on deterministic cash-flow ledgers and AR/AP aging until sufficient history accumulates.
- **Regime shifts & non-stationarity:** Rolling-origin horizons overlap across consecutive days, so evaluation residuals are serially correlated. Split-conformal intervals assume local exchangeability of recent rolling residuals and under-cover nominal `95%` targets at `30d`/`60d` under sustained balance growth or regime shifts (dropping to `80.4%` for `ensemble_ml` on `FS1-20261018-A` at `60d`). Sudden structural breaks (new major contracts, lost customers, macro shocks) are not anticipated by lag/calendar features.
- **Overfitting at longer horizons (`invoice_aware_ml`):** `invoice_aware_ml` exhibits significant in-sample overfitting at `30d` (`2.38x` OOS/in-sample MAE ratio) and `60d` (`2.96x`) because `87` features are fitted on few independent 60-day blocks and open invoices known at `origin` do not capture unissued future invoices due `31–60` days ahead. At `60d`, simple `drift_calendar` and `ridge_lag_calendar` baselines rival or beat ML models on unseen seeds (`20261019`, `20261020`).
- **Synthetic FS1 vs. real SME feeds:** Evaluation covers 3 deterministic synthetic profiles per generator seed (`20261018`, `20261019`, `20261020`) with zero negative-balance stress days and regular simulated billing cycles. Synthetic accuracy verifies zero-leakage and software correctness; it does not generalize to real SME bank feeds.
- **Live API `open_invoices` snapshot boundary:** Live `POST /forecast` receives only current open invoices as of `endDate` (not a full historical `InvoiceLedger`), so live `invoice_aware_ml` applies a conservative bounded schedule adjustment over `gbdt_direct` rather than training historical GBDT+Ridge weights on past invoice ledgers.
- **Decision-support boundary:** Predictions are conditional mathematical estimates only and must not be used as solvency proofs, liquidity guarantees, credit scores, or automated lending decisions.
