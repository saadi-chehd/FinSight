package com.finsight.api;

import com.finsight.financial.FinancialModels.AgingBucketKind;
import com.finsight.financial.FinancialModels.AgingBucketSummary;
import com.finsight.financial.FinancialModels.AgingReport;
import com.finsight.financial.FinancialModels.CashFlowReport;
import com.finsight.financial.FinancialModels.DailyCashFlow;
import com.finsight.financial.FinancialModels.Direction;
import com.finsight.financial.FinancialModels.DirectionAging;
import com.finsight.financial.FinancialModels.InvoiceBucket;
import com.finsight.financial.FinancialModels.InvoicePosition;
import com.finsight.financial.FinancialModels.InvoiceSummary;
import com.finsight.financial.FinancialModels.LiquidityWarning;
import com.finsight.financial.FinancialModels.PaymentStatus;
import com.finsight.financial.FinancialModels.WarningKind;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

/** JSON response DTOs for SME financial APIs. */
public final class FinancialApiModels {
    private FinancialApiModels() { }

    public record SmeSummary(
        long id,
        String name,
        String currency,
        OffsetDateTime createdAt,
        boolean isSynthetic,
        OffsetDateTime archivedAt,
        LocalDate openingCashDate,
        String openingCashAmount,
        OffsetDateTime openingCashUpdatedAt
    ) {
        public SmeSummary(long id, String name, String currency, OffsetDateTime createdAt, boolean isSynthetic) {
            this(id, name, currency, createdAt, isSynthetic, null, null, null, null);
        }
    }

    public record OpeningCashView(LocalDate date, String currency, String amount) { }

    public record DailyCashFlowView(
        LocalDate date,
        String openingBalance,
        String inflow,
        String outflow,
        String netMovement,
        String closingBalance
    ) {
        static DailyCashFlowView from(DailyCashFlow day) {
            return new DailyCashFlowView(
                day.date(),
                MoneyCodec.format(day.openingBalance()),
                MoneyCodec.format(day.inflow()),
                MoneyCodec.format(day.outflow()),
                MoneyCodec.format(day.netMovement()),
                MoneyCodec.format(day.closingBalance())
            );
        }
    }

    public record LiquidityWarningView(
        LocalDate date,
        WarningKind kind,
        String closingBalance,
        String threshold,
        String gapToThreshold
    ) {
        static LiquidityWarningView from(LiquidityWarning warning) {
            return new LiquidityWarningView(
                warning.date(),
                warning.kind(),
                MoneyCodec.format(warning.closingBalance()),
                MoneyCodec.format(warning.threshold()),
                MoneyCodec.format(warning.gapToThreshold())
            );
        }
    }

    public record CashFlowResponse(
        long smeId,
        OpeningCashView opening,
        LocalDate endDate,
        String warningThreshold,
        List<DailyCashFlowView> days,
        List<LiquidityWarningView> warnings
    ) {
        public CashFlowResponse {
            days = List.copyOf(days);
            warnings = List.copyOf(warnings);
        }

        public static CashFlowResponse from(CashFlowReport report) {
            return new CashFlowResponse(
                report.smeId(),
                new OpeningCashView(
                    report.opening().date(),
                    report.opening().currency(),
                    MoneyCodec.format(report.opening().amount())
                ),
                report.endDate(),
                MoneyCodec.format(report.warningThreshold()),
                report.days().stream().map(DailyCashFlowView::from).toList(),
                report.warnings().stream().map(LiquidityWarningView::from).toList()
            );
        }
    }

    public record InvoiceBucketView(
        Direction direction,
        PaymentStatus status,
        long count,
        String faceAmount,
        String paidToDate,
        String outstanding,
        long overdueCount,
        String overdueOutstanding
    ) {
        static InvoiceBucketView from(InvoiceBucket bucket) {
            return new InvoiceBucketView(
                bucket.direction(),
                bucket.status(),
                bucket.count(),
                MoneyCodec.format(bucket.faceAmount()),
                MoneyCodec.format(bucket.paidToDate()),
                MoneyCodec.format(bucket.outstanding()),
                bucket.overdueCount(),
                MoneyCodec.format(bucket.overdueOutstanding())
            );
        }
    }

    public record InvoicePositionView(
        long id,
        String reference,
        Direction direction,
        LocalDate dueDate,
        PaymentStatus recordedStatus,
        PaymentStatus effectiveStatus,
        boolean statusMismatch,
        String faceAmount,
        String paidToDate,
        String outstanding,
        String overpayment,
        boolean overdue
    ) {
        static InvoicePositionView from(InvoicePosition position) {
            return new InvoicePositionView(
                position.id(),
                position.reference(),
                position.direction(),
                position.dueDate(),
                position.recordedStatus(),
                position.effectiveStatus(),
                position.statusMismatch(),
                MoneyCodec.format(position.faceAmount()),
                MoneyCodec.format(position.paidToDate()),
                MoneyCodec.format(position.outstanding()),
                MoneyCodec.format(position.overpayment()),
                position.overdue()
            );
        }
    }

    public record InvoiceSummaryResponse(
        long smeId,
        String currency,
        LocalDate asOfDate,
        List<InvoiceBucketView> buckets,
        List<InvoicePositionView> invoices
    ) {
        public InvoiceSummaryResponse {
            buckets = List.copyOf(buckets);
            invoices = List.copyOf(invoices);
        }

        public static InvoiceSummaryResponse from(InvoiceSummary summary) {
            return new InvoiceSummaryResponse(
                summary.smeId(),
                summary.currency(),
                summary.asOfDate(),
                summary.buckets().stream().map(InvoiceBucketView::from).toList(),
                summary.invoices().stream().map(InvoicePositionView::from).toList()
            );
        }
    }

    public record TransactionView(
        long id,
        Long invoiceId,
        LocalDate bookedDate,
        String currency,
        Direction direction,
        String transactionType,
        String amount,
        String description,
        OffsetDateTime voidedAt,
        String voidReason
    ) {
        public TransactionView(
            long id,
            Long invoiceId,
            LocalDate bookedDate,
            String currency,
            Direction direction,
            String transactionType,
            String amount,
            String description
        ) {
            this(id, invoiceId, bookedDate, currency, direction, transactionType, amount, description, null, null);
        }
    }

    public record TransactionsResponse(
        long smeId,
        String currency,
        LocalDate from,
        LocalDate to,
        List<TransactionView> transactions,
        Integer page,
        Integer size,
        long totalCount,
        int totalPages
    ) {
        public TransactionsResponse {
            transactions = List.copyOf(transactions);
        }

        public TransactionsResponse(
            long smeId,
            String currency,
            LocalDate from,
            LocalDate to,
            List<TransactionView> transactions
        ) {
            this(smeId, currency, from, to, transactions, null, null, transactions.size(), transactions.isEmpty() ? 0 : 1);
        }
    }

    public record AgingBucketView(
        AgingBucketKind bucket,
        String label,
        long count,
        String outstanding
    ) {
        static AgingBucketView from(AgingBucketSummary summary) {
            return new AgingBucketView(
                summary.bucket(),
                summary.label(),
                summary.count(),
                MoneyCodec.format(summary.outstanding())
            );
        }
    }

    public record DirectionAgingView(
        Direction direction,
        long openCount,
        String totalOutstanding,
        long overdueCount,
        String overdueOutstanding,
        List<AgingBucketView> buckets
    ) {
        public DirectionAgingView {
            buckets = List.copyOf(buckets);
        }

        static DirectionAgingView from(DirectionAging aging) {
            return new DirectionAgingView(
                aging.direction(),
                aging.openCount(),
                MoneyCodec.format(aging.totalOutstanding()),
                aging.overdueCount(),
                MoneyCodec.format(aging.overdueOutstanding()),
                aging.buckets().stream().map(AgingBucketView::from).toList()
            );
        }
    }

    public record AgingReportResponse(
        long smeId,
        String currency,
        LocalDate asOfDate,
        DirectionAgingView receivables,
        DirectionAgingView payables
    ) {
        public static AgingReportResponse from(AgingReport report) {
            return new AgingReportResponse(
                report.smeId(),
                report.currency(),
                report.asOfDate(),
                DirectionAgingView.from(report.receivables()),
                DirectionAgingView.from(report.payables())
            );
        }
    }

    public record FinancialSummaryResponse(
        long smeId,
        String name,
        String currency,
        boolean isSynthetic,
        OffsetDateTime archivedAt,
        LocalDate asOfDate,
        boolean cashFlowAvailable,
        OpeningCashView opening,
        String closingBalance,
        String totalInflows,
        String totalOutflows,
        String netCashMovement,
        long liquidityWarningCount,
        String receivablesOutstanding,
        String receivablesOverdue,
        long openReceivablesCount,
        String payablesOutstanding,
        String payablesOverdue,
        long openPayablesCount,
        long activeTransactionCount,
        DirectionAgingView receivablesAging,
        DirectionAgingView payablesAging
    ) {
        public static FinancialSummaryResponse from(
            SmeSummary sme,
            LocalDate asOfDate,
            CashFlowReport cashFlow,
            AgingReport aging,
            long activeTransactionCount
        ) {
            DirectionAgingView receivablesView = DirectionAgingView.from(aging.receivables());
            DirectionAgingView payablesView = DirectionAgingView.from(aging.payables());

            boolean hasCashFlow = cashFlow != null && !cashFlow.days().isEmpty();
            OpeningCashView openingView = null;
            String closing = null;
            String inflows = null;
            String outflows = null;
            String net = null;
            long warningCount = 0;

            if (hasCashFlow) {
                openingView = new OpeningCashView(
                    cashFlow.opening().date(),
                    cashFlow.opening().currency(),
                    MoneyCodec.format(cashFlow.opening().amount())
                );
                BigDecimal totalIn = MoneyCodec.ZERO;
                BigDecimal totalOut = MoneyCodec.ZERO;
                for (DailyCashFlow day : cashFlow.days()) {
                    totalIn = totalIn.add(day.inflow());
                    totalOut = totalOut.add(day.outflow());
                }
                BigDecimal endClosing = cashFlow.days().get(cashFlow.days().size() - 1).closingBalance();
                closing = MoneyCodec.format(endClosing);
                inflows = MoneyCodec.format(totalIn);
                outflows = MoneyCodec.format(totalOut);
                net = MoneyCodec.format(totalIn.subtract(totalOut));
                warningCount = cashFlow.warnings().size();
            }

            return new FinancialSummaryResponse(
                sme.id(),
                sme.name(),
                sme.currency(),
                sme.isSynthetic(),
                sme.archivedAt(),
                asOfDate,
                hasCashFlow,
                openingView,
                closing,
                inflows,
                outflows,
                net,
                warningCount,
                receivablesView.totalOutstanding(),
                receivablesView.overdueOutstanding(),
                receivablesView.openCount(),
                payablesView.totalOutstanding(),
                payablesView.overdueOutstanding(),
                payablesView.openCount(),
                activeTransactionCount,
                receivablesView,
                payablesView
            );
        }
    }
}
