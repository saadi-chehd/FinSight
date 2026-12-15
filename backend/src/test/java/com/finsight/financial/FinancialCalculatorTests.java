package com.finsight.financial;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static com.finsight.financial.FinancialModels.*;
import static org.junit.jupiter.api.Assertions.*;

class FinancialCalculatorTests {
    final FinancialCalculator calculator = new FinancialCalculator();
    final LocalDate start = LocalDate.of(2026, 1, 10);
    static BigDecimal money(String value) { return new BigDecimal(value); }
    OpeningCash opening(String amount) { return new OpeningCash(start, "USD", money(amount)); }
    Movement movement(long id, int day, Direction direction, String amount, Long invoice) {
        return new Movement(id, invoice, start.plusDays(day), "USD", direction, money(amount));
    }
    CashFlowReport flow(String opening, int lastDay, List<Movement> movements, String threshold) {
        return calculator.cashFlow(1, opening(opening), start.plusDays(lastDay), movements, money(threshold), 3660);
    }
    Invoice invoice(long id, Direction direction, String amount, PaymentStatus status, LocalDate issued, LocalDate due) {
        return new Invoice(id, "INV-" + id, "USD", direction, money(amount), issued, due, status);
    }
    Invoice invoice(long id, String amount, PaymentStatus status) {
        return invoice(id, Direction.INFLOW, amount, status, start.minusDays(10), start);
    }
    InvoiceSummary summary(LocalDate asOf, List<Invoice> invoices, List<Movement> payments) {
        return calculator.invoiceSummary(1, "USD", asOf, invoices, payments);
    }
    InvoiceBucket bucket(InvoiceSummary summary, Direction direction, PaymentStatus status) {
        return summary.buckets().stream().filter(b -> b.direction() == direction && b.status() == status).findFirst().orElseThrow();
    }

    @Test
    void rollsForwardMultipleMovementsAndEmptyDaysWithInclusiveBoundaries() {
        var report = flow("100.00", 2, List.of(
            movement(1,0,Direction.INFLOW,"20.10",null), movement(2,0,Direction.INFLOW,"30.00",null),
            movement(3,0,Direction.OUTFLOW,"5.05",null), movement(4,2,Direction.OUTFLOW,"200.00",null),
            movement(5,-1,Direction.INFLOW,"999.00",null), movement(6,3,Direction.INFLOW,"999.00",null)), "0.00");
        assertEquals(3, report.days().size());
        assertEquals(money("50.10"), report.days().get(0).inflow());
        assertEquals(money("5.05"), report.days().get(0).outflow());
        assertEquals(money("45.05"), report.days().get(0).netMovement());
        assertEquals(money("145.05"), report.days().get(0).closingBalance());
        assertEquals(money("145.05"), report.days().get(1).openingBalance());
        assertEquals(money("0.00"), report.days().get(1).netMovement());
        assertEquals(money("145.05"), report.days().get(1).closingBalance());
        assertEquals(money("-54.95"), report.days().get(2).closingBalance());
        assertEquals(start.plusDays(2), report.days().get(2).date());
        assertEquals(1, report.warnings().size());
        assertEquals(WarningKind.POTENTIAL_CASH_SHORTFALL, report.warnings().get(0).kind());
        assertEquals(money("54.95"), report.warnings().get(0).gapToThreshold());
    }

    @Test
    void emptyReportRetainsRequiredOpeningBalanceWithoutInventingMovements() {
        var report = flow("0.00", 1, List.of(), "0.00");
        assertEquals(2, report.days().size());
        assertEquals(money("0.00"), report.days().get(1).closingBalance());
        assertTrue(report.warnings().isEmpty());
    }

    @Test
    void acceptsNegativeOpeningCashAndWarnsOnEmptyDay() {
        var report = flow("-10.00", 0, List.of(), "0.00");
        assertEquals(money("-10.00"), report.days().get(0).closingBalance());
        assertEquals(WarningKind.POTENTIAL_CASH_SHORTFALL, report.warnings().get(0).kind());
    }

    @Test
    void decimalArithmeticIsExactAndThresholdComparisonIsStrict() {
        var exact = flow("0.00",0,List.of(movement(1,0,Direction.INFLOW,"0.10",null),movement(2,0,Direction.INFLOW,"0.20",null)),"0.30");
        assertEquals(money("0.30"),exact.days().get(0).closingBalance());
        assertTrue(exact.warnings().isEmpty());
        var buffer = flow("0.30",0,List.of(),"0.31");
        assertEquals(WarningKind.BELOW_CONFIGURED_BUFFER,buffer.warnings().get(0).kind());
        assertEquals(money("0.01"),buffer.warnings().get(0).gapToThreshold());
    }

    @Test
    void leapDayIsIncludedAsCalendarDate() {
        var report = calculator.cashFlow(1,new OpeningCash(LocalDate.of(2024,2,28),"USD",money("1.00")),
            LocalDate.of(2024,3,1),List.of(),money("0.00"),3);
        assertEquals(LocalDate.of(2024,2,29),report.days().get(1).date());
        assertEquals(3,report.days().size());
    }

    @Test
    void maximumBalancedDailyFlowsAreAllowedWithoutIntermediateRounding() {
        var report = flow("0.00",0,List.of(movement(1,0,Direction.INFLOW,Money.MAX.toPlainString(),null),
            movement(2,0,Direction.OUTFLOW,Money.MAX.toPlainString(),null)),"0.00");
        assertEquals(money("0.00"),report.days().get(0).closingBalance());
    }

    @ParameterizedTest
    @ValueSource(strings={"1.001","100000000000000000.00","-100000000000000000.00"})
    void invalidOpeningMoneyIsRejected(String value) {
        assertThrows(IllegalArgumentException.class, () -> flow(value,0,List.of(),"0.00"));
    }

    @ParameterizedTest
    @ValueSource(strings={"0.00","-0.01","1.001","100000000000000000.00"})
    void invalidMovementAmountsAreRejected(String value) {
        assertThrows(IllegalArgumentException.class, () -> flow("0.00",0,List.of(movement(1,0,Direction.INFLOW,value,null)),"0.00"));
    }

    @ParameterizedTest
    @ValueSource(strings={"-0.01","0.001","100000000000000000.00"})
    void invalidThresholdsFailInsteadOfBeingRoundedOrDefaulted(String value) {
        assertThrows(IllegalArgumentException.class, () -> flow("0.00",0,List.of(),value));
    }

    @Test
    void invalidDatesIdsCurrenciesAndMissingInputsFailExplicitly() {
        assertThrows(IllegalArgumentException.class, () -> flow("0.00",-1,List.of(),"0.00"));
        assertThrows(IllegalArgumentException.class, () -> calculator.cashFlow(1,opening("0.00"),start.plusDays(3),List.of(),money("0.00"),3));
        assertThrows(IllegalArgumentException.class, () -> calculator.cashFlow(0,opening("0.00"),start,List.of(),money("0.00"),3));
        assertThrows(IllegalArgumentException.class, () -> calculator.cashFlow(1,null,start,List.of(),money("0.00"),3));
        assertThrows(IllegalArgumentException.class, () -> flow("0.00",0,null,"0.00"));
        assertThrows(IllegalArgumentException.class, () -> calculator.cashFlow(1,new OpeningCash(start,"JPY",money("1.00")),start,List.of(),money("0.00"),3));
        assertThrows(IllegalArgumentException.class, () -> flow("0.00",0,List.of(new Movement(1,null,start,"EUR",Direction.INFLOW,money("1.00"))),"0.00"));
        assertThrows(IllegalArgumentException.class, () -> flow("0.00",0,List.of(new Movement(1,null,start,"USD",null,money("1.00"))),"0.00"));
        var duplicate = movement(1,0,Direction.INFLOW,"1.00",null);
        assertThrows(IllegalArgumentException.class, () -> flow("0.00",0,List.of(duplicate,duplicate),"0.00"));
    }

    @Test
    void calculatedTotalsAndClosingOverflowAreRejected() {
        assertThrows(IllegalArgumentException.class, () -> flow(Money.MAX.toPlainString(),0,List.of(movement(1,0,Direction.INFLOW,"0.01",null)),"0.00"));
        assertThrows(IllegalArgumentException.class, () -> flow("0.00",0,List.of(movement(1,0,Direction.INFLOW,Money.MAX.toPlainString(),null),movement(2,0,Direction.INFLOW,"0.01",null)),"0.00"));
    }

    @Test
    void summarizesEffectiveStatusesPartialPaymentsOverpaymentsAndDirections() {
        var invoices = List.of(invoice(1,"100.00",PaymentStatus.PAID),invoice(2,"100.00",PaymentStatus.UNPAID),
            invoice(3,Direction.OUTFLOW,"80.00",PaymentStatus.PAID,start.minusDays(1),start),
            invoice(4,"20.00",PaymentStatus.UNPAID),invoice(5,"50.00",PaymentStatus.CANCELLED),
            invoice(6,Direction.INFLOW,"10.00",PaymentStatus.UNPAID,start.plusDays(2),start.plusDays(5)));
        var payments = List.of(movement(1,0,Direction.INFLOW,"40.00",2L),movement(2,1,Direction.INFLOW,"10.00",2L),
            movement(3,-1,Direction.OUTFLOW,"80.00",3L),movement(4,0,Direction.INFLOW,"25.00",4L),
            movement(5,2,Direction.INFLOW,"100.00",1L),movement(6,0,Direction.INFLOW,"7.00",null));
        var result = summary(start.plusDays(1),invoices,payments);
        assertEquals(5,result.invoices().size());
        assertEquals(6,result.buckets().size());
        assertTrue(result.invoices().get(0).statusMismatch());
        assertEquals(PaymentStatus.UNPAID,result.invoices().get(0).effectiveStatus());
        assertEquals(money("50.00"),result.invoices().get(1).outstanding());
        assertTrue(result.invoices().get(1).statusMismatch());
        assertEquals(money("5.00"),result.invoices().get(3).overpayment());
        assertFalse(result.invoices().get(3).overdue());
        assertEquals(PaymentStatus.CANCELLED,result.invoices().get(4).effectiveStatus());
        assertEquals(money("0.00"),result.invoices().get(4).outstanding());
        var partial = bucket(result,Direction.INFLOW,PaymentStatus.PARTIALLY_PAID);
        assertEquals(1,partial.count()); assertEquals(money("50.00"),partial.paidToDate());
        assertEquals(money("50.00"),partial.overdueOutstanding());
        assertEquals(1,partial.overdueCount());
        assertEquals(money("100.00"),bucket(result,Direction.INFLOW,PaymentStatus.UNPAID).outstanding());
        assertEquals(money("80.00"),bucket(result,Direction.OUTFLOW,PaymentStatus.PAID).paidToDate());
    }

    @Test
    void dueTodayIsNotOverdueAndDueYesterdayIsOverdueOnlyWhileOutstanding() {
        Invoice invoice = invoice(1,"100.00",PaymentStatus.UNPAID);
        assertFalse(summary(start,List.of(invoice),List.of()).invoices().get(0).overdue());
        assertTrue(summary(start.plusDays(1),List.of(invoice),List.of()).invoices().get(0).overdue());
        var paid = summary(start.plusDays(1),List.of(invoice),List.of(movement(1,1,Direction.INFLOW,"100.00",1L)));
        assertFalse(paid.invoices().get(0).overdue());
        assertEquals(PaymentStatus.PAID,paid.invoices().get(0).effectiveStatus());
    }

    @Test
    void partialPaymentCutoffIncludesAsOfDayAndExcludesLaterPayments() {
        var invoices = List.of(invoice(1,"100.00",PaymentStatus.PAID));
        var payments = List.of(movement(1,0,Direction.INFLOW,"40.00",1L),movement(2,1,Direction.INFLOW,"60.00",1L));
        assertEquals(money("60.00"),summary(start,invoices,payments).invoices().get(0).outstanding());
        assertEquals(PaymentStatus.PAID,summary(start.plusDays(1),invoices,payments).invoices().get(0).effectiveStatus());
    }

    @Test
    void emptyInvoiceSummaryHasSixZeroBuckets() {
        var report = summary(start,List.of(),List.of());
        assertTrue(report.invoices().isEmpty());
        assertEquals(6,report.buckets().size());
        for (var bucket : report.buckets()) { assertEquals(0,bucket.count()); assertEquals(money("0.00"),bucket.outstanding()); }
    }

    @Test
    void rejectsInvalidInvoiceInputsRatherThanGuessing() {
        Invoice good = invoice(1,"100.00",PaymentStatus.UNPAID);
        assertThrows(IllegalArgumentException.class, () -> summary(null,List.of(good),List.of()));
        assertThrows(IllegalArgumentException.class, () -> summary(start,List.of(good,good),List.of()));
        assertThrows(IllegalArgumentException.class, () -> summary(start,List.of(invoice(1,Direction.INFLOW,"100.00",PaymentStatus.UNPAID,start,start.minusDays(1))),List.of()));
        assertThrows(IllegalArgumentException.class, () -> summary(start,List.of(invoice(1,"0.00",PaymentStatus.UNPAID)),List.of()));
        assertThrows(IllegalArgumentException.class, () -> summary(start,List.of(good),List.of(movement(1,0,Direction.INFLOW,"1.00",99L))));
        assertThrows(IllegalArgumentException.class, () -> summary(start,List.of(good),List.of(movement(1,0,Direction.OUTFLOW,"1.00",1L))));
    }

    @Test
    void aggregateInvoiceOverflowIsExplicit() {
        assertThrows(IllegalArgumentException.class, () -> summary(start,List.of(invoice(1,Money.MAX.toPlainString(),PaymentStatus.UNPAID),invoice(2,"0.01",PaymentStatus.UNPAID)),List.of()));
    }

    @Test
    void invalidServiceConfigurationFailsAtConstruction() {
        assertThrows(IllegalArgumentException.class, () -> new FinancialReportService(null,calculator,money("-1.00"),10));
        assertThrows(IllegalArgumentException.class, () -> new FinancialReportService(null,calculator,money("0.00"),0));
    }

    @Test
    void computesDeterministicArApAgingBucketsAtExactBoundaryDays() {
        LocalDate asOf = LocalDate.of(2026, 6, 30);
        LocalDate issued = LocalDate.of(2026, 1, 1);
        var invoices = List.of(
            invoice(1, Direction.INFLOW, "100.00", PaymentStatus.UNPAID, issued, asOf),                  // 0d -> NOT_YET_DUE
            invoice(2, Direction.INFLOW, "200.00", PaymentStatus.UNPAID, issued, asOf.minusDays(1)),      // 1d -> DAYS_1_30
            invoice(3, Direction.INFLOW, "300.00", PaymentStatus.PARTIALLY_PAID, issued, asOf.minusDays(30)), // 30d -> DAYS_1_30 (after 50 payment -> 250)
            invoice(4, Direction.INFLOW, "400.00", PaymentStatus.UNPAID, issued, asOf.minusDays(31)),     // 31d -> DAYS_31_60
            invoice(5, Direction.INFLOW, "500.00", PaymentStatus.UNPAID, issued, asOf.minusDays(61)),     // 61d -> DAYS_61_90
            invoice(6, Direction.INFLOW, "600.00", PaymentStatus.UNPAID, issued, asOf.minusDays(91)),     // 91d -> OVER_90
            invoice(7, Direction.INFLOW, "700.00", PaymentStatus.PAID, issued, asOf.minusDays(120)),      // paid -> excluded
            invoice(8, Direction.INFLOW, "800.00", PaymentStatus.CANCELLED, issued, asOf.minusDays(120)), // cancelled -> excluded
            invoice(9, Direction.OUTFLOW, "150.00", PaymentStatus.UNPAID, issued, asOf.plusDays(10)),     // -10d -> NOT_YET_DUE AP
            invoice(10, Direction.OUTFLOW, "250.00", PaymentStatus.UNPAID, issued, asOf.minusDays(90))    // 90d -> DAYS_61_90 AP
        );
        var payments = List.of(
            new Movement(1, 3L, issued.plusDays(5), "USD", Direction.INFLOW, money("50.00")),
            new Movement(2, 7L, issued.plusDays(5), "USD", Direction.INFLOW, money("700.00"))
        );

        AgingReport aging = calculator.agingReport(1L, "USD", asOf, invoices, payments);

        assertEquals(6, aging.receivables().openCount());
        assertEquals(money("2050.00"), aging.receivables().totalOutstanding());
        assertEquals(5, aging.receivables().overdueCount());
        assertEquals(money("1950.00"), aging.receivables().overdueOutstanding());

        assertEquals(money("100.00"), agingBucket(aging.receivables(), AgingBucketKind.NOT_YET_DUE).outstanding());
        assertEquals(money("450.00"), agingBucket(aging.receivables(), AgingBucketKind.DAYS_1_30).outstanding());
        assertEquals(2, agingBucket(aging.receivables(), AgingBucketKind.DAYS_1_30).count());
        assertEquals(money("400.00"), agingBucket(aging.receivables(), AgingBucketKind.DAYS_31_60).outstanding());
        assertEquals(money("500.00"), agingBucket(aging.receivables(), AgingBucketKind.DAYS_61_90).outstanding());
        assertEquals(money("600.00"), agingBucket(aging.receivables(), AgingBucketKind.OVER_90).outstanding());

        assertEquals(2, aging.payables().openCount());
        assertEquals(money("400.00"), aging.payables().totalOutstanding());
        assertEquals(1, aging.payables().overdueCount());
        assertEquals(money("250.00"), aging.payables().overdueOutstanding());
        assertEquals(money("150.00"), agingBucket(aging.payables(), AgingBucketKind.NOT_YET_DUE).outstanding());
        assertEquals(money("250.00"), agingBucket(aging.payables(), AgingBucketKind.DAYS_61_90).outstanding());
    }

    @Test
    void multiYearMultiTransactionRollForwardPreservesExactTwoDecimalPrecisionWithoutDrift() {
        LocalDate startDate = LocalDate.of(2024, 1, 1);
        LocalDate endDate = LocalDate.of(2024, 12, 31); // leap year: 366 days
        List<Movement> movements = new java.util.ArrayList<>();
        BigDecimal expectedInflows = Money.ZERO;
        BigDecimal expectedOutflows = Money.ZERO;
        // Amounts deliberately chosen to trigger IEEE-754 binary floating-point drift if computed with double.
        String[] inflowAmounts = {"0.10", "0.20", "0.07", "19.99", "33.33", "0.01"};
        String[] outflowAmounts = {"0.03", "0.09", "14.45", "66.67", "0.02"};
        long id = 1;
        for (int day = 0; day < 366; day++) {
            LocalDate date = startDate.plusDays(day);
            if (day % 5 == 0) {
                continue; // empty day carries balance forward unchanged
            }
            String inAmt = inflowAmounts[day % inflowAmounts.length];
            movements.add(new Movement(id++, null, date, "USD", Direction.INFLOW, money(inAmt)));
            expectedInflows = expectedInflows.add(money(inAmt));
            if (day % 2 == 0) {
                String inAmt2 = inflowAmounts[(day + 2) % inflowAmounts.length];
                movements.add(new Movement(id++, null, date, "USD", Direction.INFLOW, money(inAmt2)));
                expectedInflows = expectedInflows.add(money(inAmt2));
            }
            String outAmt = outflowAmounts[day % outflowAmounts.length];
            movements.add(new Movement(id++, null, date, "USD", Direction.OUTFLOW, money(outAmt)));
            expectedOutflows = expectedOutflows.add(money(outAmt));
        }

        BigDecimal openingAmt = money("1000.05");
        CashFlowReport report = calculator.cashFlow(
            1L, new OpeningCash(startDate, "USD", openingAmt), endDate, movements, money("50.00"), 3660);

        assertEquals(366, report.days().size());
        assertEquals(LocalDate.of(2024, 2, 29), report.days().get(59).date());

        BigDecimal runningOpening = openingAmt;
        BigDecimal summedIn = Money.ZERO;
        BigDecimal summedOut = Money.ZERO;
        for (DailyCashFlow day : report.days()) {
            assertEquals(2, day.openingBalance().scale());
            assertEquals(2, day.inflow().scale());
            assertEquals(2, day.outflow().scale());
            assertEquals(2, day.netMovement().scale());
            assertEquals(2, day.closingBalance().scale());
            assertEquals(runningOpening, day.openingBalance());
            assertEquals(day.inflow().subtract(day.outflow()), day.netMovement());
            assertEquals(day.openingBalance().add(day.netMovement()), day.closingBalance());
            summedIn = summedIn.add(day.inflow());
            summedOut = summedOut.add(day.outflow());
            runningOpening = day.closingBalance();
        }

        assertEquals(expectedInflows, summedIn);
        assertEquals(expectedOutflows, summedOut);
        BigDecimal expectedClosing = openingAmt.add(expectedInflows).subtract(expectedOutflows);
        assertEquals(expectedClosing, report.days().get(report.days().size() - 1).closingBalance());
    }

    @Test
    void agingReportReconcilesWithSixBucketInvoiceSummaryAtAllBoundaryEdges() {
        LocalDate asOf = LocalDate.of(2026, 7, 15);
        LocalDate issued = LocalDate.of(2026, 1, 1);
        var invoices = List.of(
            // Receivables (INFLOW) hitting every exact boundary: -5, 0, 1, 30, 31, 60, 61, 90, 91 days past due
            invoice(1, Direction.INFLOW, "10.01", PaymentStatus.UNPAID, issued, asOf.plusDays(5)),
            invoice(2, Direction.INFLOW, "20.02", PaymentStatus.UNPAID, issued, asOf),
            invoice(3, Direction.INFLOW, "30.03", PaymentStatus.UNPAID, issued, asOf.minusDays(1)),
            invoice(4, Direction.INFLOW, "40.04", PaymentStatus.UNPAID, issued, asOf.minusDays(30)),
            invoice(5, Direction.INFLOW, "50.05", PaymentStatus.UNPAID, issued, asOf.minusDays(31)),
            invoice(6, Direction.INFLOW, "60.06", PaymentStatus.UNPAID, issued, asOf.minusDays(60)),
            invoice(7, Direction.INFLOW, "70.07", PaymentStatus.UNPAID, issued, asOf.minusDays(61)),
            invoice(8, Direction.INFLOW, "80.08", PaymentStatus.UNPAID, issued, asOf.minusDays(90)),
            invoice(9, Direction.INFLOW, "90.09", PaymentStatus.UNPAID, issued, asOf.minusDays(91)),
            // Payables (OUTFLOW) across boundaries plus partial, paid, cancelled, and future-issued
            invoice(10, Direction.OUTFLOW, "15.10", PaymentStatus.UNPAID, issued, asOf),
            invoice(11, Direction.OUTFLOW, "25.20", PaymentStatus.PARTIALLY_PAID, issued, asOf.minusDays(30)),
            invoice(12, Direction.OUTFLOW, "35.30", PaymentStatus.UNPAID, issued, asOf.minusDays(60)),
            invoice(13, Direction.OUTFLOW, "45.40", PaymentStatus.UNPAID, issued, asOf.minusDays(90)),
            invoice(14, Direction.OUTFLOW, "55.50", PaymentStatus.UNPAID, issued, asOf.minusDays(120)),
            invoice(15, Direction.OUTFLOW, "99.99", PaymentStatus.PAID, issued, asOf.minusDays(45)),
            invoice(16, Direction.INFLOW, "88.88", PaymentStatus.CANCELLED, issued, asOf.minusDays(100)),
            invoice(17, Direction.INFLOW, "77.77", PaymentStatus.UNPAID, asOf.plusDays(1), asOf.plusDays(10))
        );
        var payments = List.of(
            new Movement(1, 5L, issued.plusDays(20), "USD", Direction.INFLOW, money("10.05")), // partial AR -> 40.00 left
            new Movement(2, 11L, issued.plusDays(20), "USD", Direction.OUTFLOW, money("5.20")), // partial AP -> 20.00 left
            new Movement(3, 15L, issued.plusDays(20), "USD", Direction.OUTFLOW, money("99.99")), // paid AP -> 0.00 left
            new Movement(4, 9L, asOf.plusDays(1), "USD", Direction.INFLOW, money("90.09")) // post-cutoff payment ignored!
        );

        InvoiceSummary summary = calculator.invoiceSummary(1L, "USD", asOf, invoices, payments);
        AgingReport aging = calculator.agingReport(1L, "USD", asOf, invoices, payments);

        // Verify exact 6 invoice summary buckets (2 directions x 3 statuses)
        assertEquals(6, summary.buckets().size());
        assertEquals(5, aging.receivables().buckets().size());
        assertEquals(5, aging.payables().buckets().size());

        // Receivables exact buckets
        assertEquals(money("30.03"), agingBucket(aging.receivables(), AgingBucketKind.NOT_YET_DUE).outstanding());
        assertEquals(2, agingBucket(aging.receivables(), AgingBucketKind.NOT_YET_DUE).count());
        assertEquals(money("70.07"), agingBucket(aging.receivables(), AgingBucketKind.DAYS_1_30).outstanding());
        assertEquals(2, agingBucket(aging.receivables(), AgingBucketKind.DAYS_1_30).count());
        assertEquals(money("100.06"), agingBucket(aging.receivables(), AgingBucketKind.DAYS_31_60).outstanding());
        assertEquals(2, agingBucket(aging.receivables(), AgingBucketKind.DAYS_31_60).count());
        assertEquals(money("150.15"), agingBucket(aging.receivables(), AgingBucketKind.DAYS_61_90).outstanding());
        assertEquals(2, agingBucket(aging.receivables(), AgingBucketKind.DAYS_61_90).count());
        assertEquals(money("90.09"), agingBucket(aging.receivables(), AgingBucketKind.OVER_90).outstanding());
        assertEquals(1, agingBucket(aging.receivables(), AgingBucketKind.OVER_90).count());

        // Payables exact buckets
        assertEquals(money("15.10"), agingBucket(aging.payables(), AgingBucketKind.NOT_YET_DUE).outstanding());
        assertEquals(money("20.00"), agingBucket(aging.payables(), AgingBucketKind.DAYS_1_30).outstanding());
        assertEquals(money("35.30"), agingBucket(aging.payables(), AgingBucketKind.DAYS_31_60).outstanding());
        assertEquals(money("45.40"), agingBucket(aging.payables(), AgingBucketKind.DAYS_61_90).outstanding());
        assertEquals(money("55.50"), agingBucket(aging.payables(), AgingBucketKind.OVER_90).outstanding());

        // Exact reconciliation between 6-bucket InvoiceSummary and 5-bucket AR/AP AgingReport
        for (Direction direction : Direction.values()) {
            DirectionAging dirAging = direction == Direction.INFLOW ? aging.receivables() : aging.payables();
            BigDecimal summaryOutstanding = summary.buckets().stream()
                .filter(b -> b.direction() == direction)
                .map(InvoiceBucket::outstanding)
                .reduce(Money.ZERO, BigDecimal::add);
            BigDecimal summaryOverdue = summary.buckets().stream()
                .filter(b -> b.direction() == direction)
                .map(InvoiceBucket::overdueOutstanding)
                .reduce(Money.ZERO, BigDecimal::add);
            long summaryOverdueCount = summary.buckets().stream()
                .filter(b -> b.direction() == direction)
                .mapToLong(InvoiceBucket::overdueCount)
                .sum();
            BigDecimal agingBucketSum = dirAging.buckets().stream()
                .map(AgingBucketSummary::outstanding)
                .reduce(Money.ZERO, BigDecimal::add);
            long agingBucketCount = dirAging.buckets().stream()
                .mapToLong(AgingBucketSummary::count)
                .sum();

            assertEquals(summaryOutstanding, dirAging.totalOutstanding());
            assertEquals(agingBucketSum, dirAging.totalOutstanding());
            assertEquals(agingBucketCount, dirAging.openCount());
            assertEquals(summaryOverdue, dirAging.overdueOutstanding());
            assertEquals(summaryOverdueCount, dirAging.overdueCount());
        }
    }

    private static AgingBucketSummary agingBucket(DirectionAging aging, AgingBucketKind kind) {
        return aging.buckets().stream().filter(b -> b.bucket() == kind).findFirst().orElseThrow();
    }
}
