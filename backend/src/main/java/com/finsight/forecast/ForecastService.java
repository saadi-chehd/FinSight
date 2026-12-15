package com.finsight.forecast;

import com.finsight.api.DownstreamServiceException;
import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.api.FinancialApiRepository;
import com.finsight.api.MoneyCodec;
import com.finsight.financial.FinancialModels.CashFlowReport;
import com.finsight.financial.FinancialModels.InvoiceSummary;
import com.finsight.financial.FinancialModels.OpeningCash;
import com.finsight.financial.FinancialModels.PaymentStatus;
import com.finsight.financial.FinancialReadRepository;
import com.finsight.financial.FinancialReadRepository.TransactionSpan;
import com.finsight.financial.FinancialReportService;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Service;
import static com.finsight.forecast.ForecastModels.*;

/** Orchestrates historical daily cash-flow computation and live Python forecasting. */
@Service
public class ForecastService {
    private static final String DEFAULT_MODEL = "drift_calendar";
    private static final List<Integer> DEFAULT_HORIZONS = List.of(7, 30);
    private static final int MAX_HORIZONS = 10;
    private static final int MAX_HORIZON_CAP = 365;
    private static final Set<String> ALLOWED_MODELS = Set.of(
            "drift_calendar",
            "ridge_lag_calendar",
            "naive",
            "gbdt_direct",
            "invoice_aware_ml",
            "ensemble_ml");
    private static final Set<String> INVOICE_AWARE_MODELS = Set.of("invoice_aware_ml", "ensemble_ml");

    private final FinancialReportService financialReportService;
    private final FinancialApiRepository financialApiRepository;
    private final FinancialReadRepository financialReadRepository;
    private final ForecastClient forecastClient;

    public ForecastService(
            FinancialReportService financialReportService,
            FinancialApiRepository financialApiRepository,
            FinancialReadRepository financialReadRepository,
            ForecastClient forecastClient) {
        this.financialReportService = financialReportService;
        this.financialApiRepository = financialApiRepository;
        this.financialReadRepository = financialReadRepository;
        this.forecastClient = forecastClient;
    }

    public SmeForecastResponse forecast(
            long smeId,
            LocalDate openingDate,
            String openingAmount,
            String currency,
            LocalDate endDate,
            String horizonsParam,
            String modelParam) {
        boolean noOpeningSupplied = openingDate == null
                && (openingAmount == null || openingAmount.isBlank())
                && (currency == null || currency.isBlank());
        boolean allOpeningSupplied = openingDate != null
                && (openingAmount != null && !openingAmount.isBlank())
                && (currency != null && !currency.isBlank());

        LocalDate resolvedOpeningDate = openingDate;
        BigDecimal parsedOpeningAmount;
        String validatedCurrency;

        if (allOpeningSupplied) {
            parsedOpeningAmount = MoneyCodec.parseExact(openingAmount);
            validatedCurrency = MoneyCodec.currency(currency);
        } else if (noOpeningSupplied) {
            SmeSummary sme = financialApiRepository.findSme(smeId);
            if (sme.openingCashDate() == null || sme.openingCashAmount() == null) {
                throw new IllegalArgumentException(
                        "openingDate, openingAmount, and currency are required when SME has no persisted opening cash balance");
            }
            resolvedOpeningDate = sme.openingCashDate();
            parsedOpeningAmount = MoneyCodec.parseExact(sme.openingCashAmount());
            validatedCurrency = MoneyCodec.currency(sme.currency());
        } else {
            throw new IllegalArgumentException("openingDate, openingAmount, and currency must all be provided");
        }

        List<Integer> horizons = parseHorizons(horizonsParam);
        String model = validateModel(modelParam);

        CashFlowReport report = financialReportService.dailyCashFlow(
                smeId,
                new OpeningCash(resolvedOpeningDate, validatedCurrency, parsedOpeningAmount),
                endDate);

        List<PythonHistoryEntry> history = report.days().stream()
                .map(day -> new PythonHistoryEntry(day.date(), MoneyCodec.format(day.closingBalance())))
                .toList();

        List<PythonOpenInvoice> openInvoices = null;
        if (INVOICE_AWARE_MODELS.contains(model)) {
            InvoiceSummary invoiceSummary = financialReportService.invoiceSummary(smeId, endDate);
            openInvoices = invoiceSummary.invoices().stream()
                    .filter(position -> position.effectiveStatus() != PaymentStatus.CANCELLED
                            && position.outstanding().signum() > 0)
                    .map(position -> new PythonOpenInvoice(
                            position.direction().name(),
                            position.dueDate(),
                            MoneyCodec.format(position.outstanding())))
                    .toList();
        }

        PythonForecastResponse downstream = forecastClient.forecast(
                new PythonForecastRequest(validatedCurrency, history, horizons, model, openInvoices));

        return toSmeForecastResponse(smeId, resolvedOpeningDate, parsedOpeningAmount, endDate, downstream);
    }

    public ForecastReadinessResponse readiness(
            long smeId,
            LocalDate openingDate,
            LocalDate endDate,
            String horizonsParam,
            String modelParam) {
        if (endDate == null) {
            throw new IllegalArgumentException("endDate is required");
        }
        List<Integer> horizons = parseHorizons(horizonsParam);
        String model = validateModel(modelParam);
        int maxHorizon = Collections.max(horizons);

        SmeSummary sme = financialApiRepository.findSme(smeId);
        LocalDate effectiveOpening = openingDate != null ? openingDate : sme.openingCashDate();
        if (effectiveOpening != null && endDate.isBefore(effectiveOpening)) {
            throw new IllegalArgumentException("End date must not precede opening date");
        }

        TransactionSpan span = financialReadRepository.transactionSpanUpTo(smeId, endDate);
        long availableDays;
        if (effectiveOpening != null) {
            availableDays = ChronoUnit.DAYS.between(effectiveOpening, endDate) + 1;
        } else if (span.firstDate() != null) {
            availableDays = ChronoUnit.DAYS.between(span.firstDate(), endDate) + 1;
        } else {
            availableDays = 0;
        }

        int minRequired = minRequiredHistoryDays(model, maxHorizon);
        boolean hasTransactions = span.count() > 0;
        int maxSupportedHorizon = hasTransactions ? maxSupportedHorizon(model, availableDays) : 0;
        boolean ready = hasTransactions && availableDays >= minRequired;
        String recommendedModel = selectRecommendedModel(hasTransactions, availableDays, maxHorizon);
        String guidance = buildReadinessGuidance(
                model, maxHorizon, availableDays, span.count(), minRequired, maxSupportedHorizon, ready, recommendedModel);

        return new ForecastReadinessResponse(
                smeId,
                sme.currency(),
                model,
                horizons,
                availableDays,
                span.count(),
                minRequired,
                ready,
                maxSupportedHorizon,
                recommendedModel,
                guidance);
    }

    static int minRequiredHistoryDays(String model, int horizon) {
        int h = Math.max(1, horizon);
        if ("naive".equals(model)) {
            return h + 20;
        }
        if ("drift_calendar".equals(model) || "ridge_lag_calendar".equals(model)) {
            return h + 79;
        }
        return Math.max(90, 58 + h) + h + 19;
    }

    static int maxSupportedHorizon(String model, long historyDays) {
        if (historyDays <= 0) {
            return 0;
        }
        long rawMax;
        if ("naive".equals(model)) {
            rawMax = historyDays - 20;
        } else if ("drift_calendar".equals(model) || "ridge_lag_calendar".equals(model)) {
            rawMax = historyDays - 79;
        } else if (historyDays < 110) {
            rawMax = 0;
        } else if (historyDays <= 142) {
            rawMax = Math.min(32, historyDays - 109);
        } else {
            rawMax = (historyDays - 77) / 2;
        }
        return (int) Math.max(0, Math.min(MAX_HORIZON_CAP, rawMax));
    }

    private static String selectRecommendedModel(boolean hasTransactions, long availableDays, int maxHorizon) {
        if (!hasTransactions) {
            return null;
        }
        if (availableDays >= minRequiredHistoryDays("ensemble_ml", maxHorizon)) {
            return "ensemble_ml";
        }
        if (availableDays >= minRequiredHistoryDays("drift_calendar", maxHorizon)) {
            return "drift_calendar";
        }
        if (availableDays >= minRequiredHistoryDays("naive", maxHorizon)) {
            return "naive";
        }
        return null;
    }

    private static String buildReadinessGuidance(
            String model,
            int maxHorizon,
            long availableDays,
            long txCount,
            int minRequired,
            int maxSupportedHorizon,
            boolean ready,
            String recommendedModel) {
        if (txCount == 0) {
            return "No recorded cash movements exist yet up to this cutoff date. Record actual transactions or invoice payments and set an opening cash balance before generating a cash-flow forecast.";
        }
        if (ready) {
            return String.format(
                    "%d daily observations with %d recorded transaction(s) satisfy the %d-day minimum for %s up to +%dd.",
                    availableDays, txCount, minRequired, model, maxHorizon);
        }
        if (recommendedModel != null) {
            return String.format(
                    "%d daily observations are currently available, below the %d days required for %s at +%dd. You can run the %s baseline now or collect %d more daily observations.",
                    availableDays, minRequired, model, maxHorizon, recommendedModel, Math.max(0, minRequired - availableDays));
        }
        return String.format(
                "Insufficient history for calibrated forecasting (%d day(s) available across %d transaction(s); at least %d consecutive daily observations are needed for %s at +%dd, or %d days for the simplest naive persistence baseline). Rely on deterministic cash flow and AR/AP aging until more history is recorded.",
                availableDays, txCount, minRequired, model, maxHorizon, minRequiredHistoryDays("naive", 1));
    }

    static List<Integer> parseHorizons(String raw) {
        if (raw == null) {
            return DEFAULT_HORIZONS;
        }
        if (raw.isBlank()) {
            throw new IllegalArgumentException("horizons must contain comma-separated integers between 1 and 365");
        }
        String[] tokens = raw.split(",", -1);
        if (tokens.length > MAX_HORIZONS) {
            throw new IllegalArgumentException("At most " + MAX_HORIZONS + " horizons may be requested at once");
        }
        List<Integer> parsed = new ArrayList<>(tokens.length);
        Set<Integer> seen = new LinkedHashSet<>();
        for (String token : tokens) {
            String trimmed = token.trim();
            if (trimmed.isEmpty()) {
                throw new IllegalArgumentException("horizons must not contain empty values");
            }
            final int horizon;
            try {
                horizon = Integer.parseInt(trimmed);
            } catch (NumberFormatException ex) {
                throw new IllegalArgumentException("Invalid horizon integer: " + trimmed, ex);
            }
            if (horizon < 1 || horizon > 365) {
                throw new IllegalArgumentException("Each horizon must be between 1 and 365");
            }
            if (!seen.add(horizon)) {
                throw new IllegalArgumentException("Duplicate horizon is not allowed: " + horizon);
            }
            parsed.add(horizon);
        }
        return List.copyOf(parsed);
    }

    static String validateModel(String raw) {
        if (raw == null) {
            return DEFAULT_MODEL;
        }
        String trimmed = raw.trim();
        if (!ALLOWED_MODELS.contains(trimmed)) {
            throw new IllegalArgumentException(
                    "Unsupported forecast model; allowed values: drift_calendar, ridge_lag_calendar, naive, gbdt_direct, invoice_aware_ml, ensemble_ml");
        }
        return trimmed;
    }

    private static SmeForecastResponse toSmeForecastResponse(
            long smeId,
            LocalDate openingDate,
            BigDecimal openingAmount,
            LocalDate endDate,
            PythonForecastResponse downstream) {
        PythonModelMetadata pm = downstream.model();
        if (pm == null || downstream.forecasts().isEmpty()) {
            throw new DownstreamServiceException(
                    503, "FORECAST_SERVICE_UNAVAILABLE", ForecastClient.SERVICE_UNAVAILABLE_MESSAGE);
        }
        ModelMetadata modelMetadata = new ModelMetadata(
                pm.name(),
                pm.version(),
                pm.description(),
                pm.intervalMethod(),
                pm.minHistoryDays(),
                pm.residualWindowMax(),
                pm.usesOpenInvoices(),
                pm.openInvoiceCount(),
                pm.activeMembers(),
                pm.ensembleWeights());

        List<HorizonForecast> forecasts = downstream.forecasts().stream()
                .map(ForecastService::toHorizonForecast)
                .toList();

        return new SmeForecastResponse(
                smeId,
                openingDate,
                MoneyCodec.format(openingAmount),
                endDate,
                downstream.currency(),
                downstream.originDate(),
                downstream.historyStartDate(),
                downstream.historyDays(),
                modelMetadata,
                forecasts,
                downstream.disclaimer());
    }

    private static HorizonForecast toHorizonForecast(PythonHorizonForecast item) {
        if (item.interval80() == null || item.interval95() == null) {
            throw new DownstreamServiceException(
                    503, "FORECAST_SERVICE_UNAVAILABLE", ForecastClient.SERVICE_UNAVAILABLE_MESSAGE);
        }
        return new HorizonForecast(
                item.horizonDays(),
                item.targetDate(),
                normalizeMoney(item.predictedClosingBalance()),
                new IntervalBounds(
                        normalizeMoney(item.interval80().lower()),
                        normalizeMoney(item.interval80().upper())),
                new IntervalBounds(
                        normalizeMoney(item.interval95().lower()),
                        normalizeMoney(item.interval95().upper())),
                item.residualCount());
    }

    private static String normalizeMoney(String value) {
        try {
            return MoneyCodec.format(MoneyCodec.parseExact(value));
        } catch (IllegalArgumentException ex) {
            throw new DownstreamServiceException(
                    503, "FORECAST_SERVICE_UNAVAILABLE", ForecastClient.SERVICE_UNAVAILABLE_MESSAGE, ex);
        }
    }
}
