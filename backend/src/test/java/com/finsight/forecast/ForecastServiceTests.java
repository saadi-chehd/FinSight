package com.finsight.forecast;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ForecastServiceTests {
    private static final List<String> ALL_MODELS = List.of(
            "naive",
            "drift_calendar",
            "ridge_lag_calendar",
            "gbdt_direct",
            "invoice_aware_ml",
            "ensemble_ml");

    @Test
    void minRequiredHistoryDaysMatchesPythonFormulaAcrossModelsAndHorizons() {
        // 7d, 14d, 30d, 60d exact boundaries matching forecasting/experiments/cash_flow_ml.py
        assertEquals(27, ForecastService.minRequiredHistoryDays("naive", 7));
        assertEquals(34, ForecastService.minRequiredHistoryDays("naive", 14));
        assertEquals(50, ForecastService.minRequiredHistoryDays("naive", 30));
        assertEquals(80, ForecastService.minRequiredHistoryDays("naive", 60));

        for (String cm1 : List.of("drift_calendar", "ridge_lag_calendar")) {
            assertEquals(86, ForecastService.minRequiredHistoryDays(cm1, 7));
            assertEquals(93, ForecastService.minRequiredHistoryDays(cm1, 14));
            assertEquals(109, ForecastService.minRequiredHistoryDays(cm1, 30));
            assertEquals(139, ForecastService.minRequiredHistoryDays(cm1, 60));
        }

        for (String cm2 : List.of("gbdt_direct", "invoice_aware_ml", "ensemble_ml")) {
            assertEquals(116, ForecastService.minRequiredHistoryDays(cm2, 7));
            assertEquals(123, ForecastService.minRequiredHistoryDays(cm2, 14));
            assertEquals(139, ForecastService.minRequiredHistoryDays(cm2, 30));
            assertEquals(197, ForecastService.minRequiredHistoryDays(cm2, 60));
        }
    }

    @Test
    void maxSupportedHorizonIsExactInverseOfMinRequiredHistoryDays() {
        for (String model : ALL_MODELS) {
            for (long days = 0; days <= 800; days++) {
                int maxH = ForecastService.maxSupportedHorizon(model, days);
                assertTrue(maxH >= 0 && maxH <= 365, "Out of range maxH for " + model + " days=" + days);
                if (maxH > 0) {
                    int reqAtMax = ForecastService.minRequiredHistoryDays(model, maxH);
                    assertTrue(
                            days >= reqAtMax,
                            "Expected days=" + days + " >= req(" + maxH + ")=" + reqAtMax + " for " + model);
                }
                if (maxH < 365) {
                    int reqAtNext = ForecastService.minRequiredHistoryDays(model, maxH + 1);
                    assertTrue(
                            days < reqAtNext,
                            "Expected days=" + days + " < req(" + (maxH + 1) + ")=" + reqAtNext + " for " + model);
                }
            }
        }
    }

    @Test
    void parseHorizonsAndValidateModelEnforceStrictContract() {
        assertEquals(List.of(7, 30), ForecastService.parseHorizons(null));
        assertEquals(List.of(7, 14, 30, 60), ForecastService.parseHorizons("7, 14, 30, 60"));
        assertThrows(IllegalArgumentException.class, () -> ForecastService.parseHorizons(""));
        assertThrows(IllegalArgumentException.class, () -> ForecastService.parseHorizons("7,7"));
        assertThrows(IllegalArgumentException.class, () -> ForecastService.parseHorizons("0"));
        assertThrows(IllegalArgumentException.class, () -> ForecastService.parseHorizons("366"));

        assertEquals("drift_calendar", ForecastService.validateModel(null));
        for (String model : ALL_MODELS) {
            assertEquals(model, ForecastService.validateModel(" " + model + " "));
        }
        assertThrows(IllegalArgumentException.class, () -> ForecastService.validateModel("arima"));
    }
}
