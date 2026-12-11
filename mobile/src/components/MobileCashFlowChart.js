import React, { useId, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Polygon,
  Stop,
} from 'react-native-svg';
import { COLORS, SPACING, TYPOGRAPHY, monoFont, tabularNums } from '../theme';
import { formatMoneyDisplay, parseMoneyToCents } from '../utils/money';

const VIEW_WIDTH = 360;
const VIEW_HEIGHT = 176;
const PAD = { top: 14, right: 12, bottom: 14, left: 12 };
const PLOT_WIDTH = VIEW_WIDTH - PAD.left - PAD.right;
const PLOT_HEIGHT = VIEW_HEIGHT - PAD.top - PAD.bottom;

function parseIsoDayMs(iso) {
  if (!iso) return 0;
  return Date.parse(`${iso}T00:00:00Z`);
}

function centsToPlotCoord(cents) {
  // Coordinate projection only; displayed monetary values always come from exact integer-cent strings.
  return Number(cents) / 100;
}

function buildSmoothSvgPath(pts, minY, maxY) {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`;
  }
  const clampY = (y) => Math.max(minY, Math.min(maxY, y));
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = Math.min(pts.length - 1, i + 2);
    const p3Pt = pts[p3];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3Pt.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3Pt.y - p1.y) / 6);
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

function buildPolygonPoints(anchor, forecastPts, lowKey, highKey) {
  if (!forecastPts.length) return '';
  const upper = [anchor, ...forecastPts.map((p) => ({ x: p.x, y: p[highKey] }))];
  const lower = [...forecastPts.map((p) => ({ x: p.x, y: p[lowKey] })).reverse(), anchor];
  return [...upper, ...lower].map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
}

export function MobileCashFlowChart({
  days = [],
  forecast = null,
  warningThreshold = '0.00',
  currency = 'USD',
  height = 176,
}) {
  const rawUid = useId();
  const gradId = `cfArea_${rawUid.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const model = useMemo(() => {
    if (!Array.isArray(days) || days.length === 0) return null;

    const originDate = forecast?.originDate || days[days.length - 1].date;
    let originIdx = days.findIndex((d) => d.date === originDate);
    if (originIdx < 0) originIdx = days.length - 1;

    // Downsample long histories (>72 days) while preserving start, originDate, and end points.
    let sampled = days;
    if (days.length > 72) {
      const step = Math.ceil(days.length / 64);
      const picked = new Set([0, originIdx, days.length - 1]);
      for (let i = 0; i < days.length; i += step) {
        picked.add(i);
      }
      sampled = Array.from(picked)
        .sort((a, b) => a - b)
        .map((idx) => days[idx]);
    }

    const histNodes = sampled.map((d) => {
      const cents = parseMoneyToCents(d.closingBalance ?? '0.00');
      return {
        date: d.date,
        ms: parseIsoDayMs(d.date),
        cents,
        val: centsToPlotCoord(cents),
      };
    });

    const sortedFc = Array.isArray(forecast?.forecasts)
      ? [...forecast.forecasts].sort((a, b) => a.horizonDays - b.horizonDays)
      : [];

    const fcNodes = sortedFc.map((f) => {
      const pointCents = parseMoneyToCents(f.predictedClosingBalance ?? '0.00');
      const low80Cents = f.interval80?.lower ? parseMoneyToCents(f.interval80.lower) : pointCents;
      const high80Cents = f.interval80?.upper ? parseMoneyToCents(f.interval80.upper) : pointCents;
      const low95Cents = f.interval95?.lower ? parseMoneyToCents(f.interval95.lower) : low80Cents;
      const high95Cents = f.interval95?.upper ? parseMoneyToCents(f.interval95.upper) : high80Cents;
      return {
        date: f.targetDate,
        horizonDays: f.horizonDays,
        ms: parseIsoDayMs(f.targetDate),
        val: centsToPlotCoord(pointCents),
        low80: centsToPlotCoord(low80Cents),
        high80: centsToPlotCoord(high80Cents),
        low95: centsToPlotCoord(low95Cents),
        high95: centsToPlotCoord(high95Cents),
      };
    });

    let minMs = histNodes[0].ms;
    let maxMs =
      fcNodes.length > 0
        ? Math.max(histNodes[histNodes.length - 1].ms, fcNodes[fcNodes.length - 1].ms)
        : histNodes[histNodes.length - 1].ms;
    if (maxMs <= minMs) {
      minMs -= 86400000;
      maxMs += 86400000;
    }

    let minCents = histNodes[0].cents;
    let maxCents = histNodes[0].cents;
    for (const d of days) {
      const c = parseMoneyToCents(d.closingBalance ?? '0.00');
      if (c < minCents) minCents = c;
      if (c > maxCents) maxCents = c;
    }

    let minVal = histNodes[0].val;
    let maxVal = histNodes[0].val;
    for (const p of histNodes) {
      if (p.val < minVal) minVal = p.val;
      if (p.val > maxVal) maxVal = p.val;
    }
    for (const f of fcNodes) {
      if (f.val < minVal) minVal = f.val;
      if (f.val > maxVal) maxVal = f.val;
      if (f.low95 < minVal) minVal = f.low95;
      if (f.high95 > maxVal) maxVal = f.high95;
      if (f.low80 < minVal) minVal = f.low80;
      if (f.high80 > maxVal) maxVal = f.high80;
    }

    const span = maxVal - minVal;
    const padVal = span > 0 ? span * 0.14 : Math.max(Math.abs(maxVal) * 0.12, 50);
    const yMin = minVal - padVal;
    const yMax = maxVal + padVal;

    const xScale = (ms) => PAD.left + ((ms - minMs) / (maxMs - minMs)) * PLOT_WIDTH;
    const yScale = (val) => PAD.top + PLOT_HEIGHT - ((val - yMin) / (yMax - yMin)) * PLOT_HEIGHT;

    const plottedHist = histNodes.map((p) => ({
      ...p,
      x: xScale(p.ms),
      y: yScale(p.val),
    }));

    const originNode =
      plottedHist.find((p) => p.date === originDate) || plottedHist[plottedHist.length - 1];

    const plottedFc = fcNodes.map((f) => ({
      ...f,
      x: xScale(f.ms),
      y: yScale(f.val),
      yLow80: yScale(f.low80),
      yHigh80: yScale(f.high80),
      yLow95: yScale(f.low95),
      yHigh95: yScale(f.high95),
    }));

    const histPath = buildSmoothSvgPath(plottedHist, PAD.top, PAD.top + PLOT_HEIGHT);
    const bottomY = PAD.top + PLOT_HEIGHT;
    const areaPath =
      plottedHist.length > 1
        ? `${histPath} L ${plottedHist[plottedHist.length - 1].x.toFixed(2)} ${bottomY.toFixed(2)} L ${plottedHist[0].x.toFixed(2)} ${bottomY.toFixed(2)} Z`
        : '';

    let fcPath = '';
    let band80Points = '';
    let band95Points = '';
    if (plottedFc.length > 0) {
      const anchor = { x: originNode.x, y: originNode.y };
      fcPath = [anchor, ...plottedFc]
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
        .join(' ');
      band95Points = buildPolygonPoints(anchor, plottedFc, 'yLow95', 'yHigh95');
      band80Points = buildPolygonPoints(anchor, plottedFc, 'yLow80', 'yHigh80');
    }

    const thresholdVal = centsToPlotCoord(parseMoneyToCents(warningThreshold || '0.00'));
    const thresholdVisible = thresholdVal >= yMin && thresholdVal <= yMax;
    const thresholdY = thresholdVisible ? yScale(thresholdVal) : null;

    const endDate =
      fcNodes.length > 0 ? fcNodes[fcNodes.length - 1].date : histNodes[histNodes.length - 1].date;

    return {
      plottedHist,
      plottedFc,
      originNode,
      originDate,
      startDate: days[0].date,
      endDate,
      histPath,
      areaPath,
      fcPath,
      band80Points,
      band95Points,
      thresholdY,
      hasForecast: plottedFc.length > 0,
    };
  }, [days, forecast, warningThreshold]);

  if (!model) {
    return null;
  }

  return (
    <View style={styles.container}>
      <View style={styles.chartWrap}>
        <Svg
          width="100%"
          height={height}
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          accessibilityLabel="Cash flow closing balance trajectory chart"
        >
          <Defs>
            <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={COLORS.chartFill} stopOpacity="0.14" />
              <Stop offset="65%" stopColor={COLORS.chartFill} stopOpacity="0.03" />
              <Stop offset="100%" stopColor={COLORS.chartFill} stopOpacity="0" />
            </LinearGradient>
          </Defs>

          {[0.25, 0.5, 0.75].map((ratio) => {
            const gridY = PAD.top + PLOT_HEIGHT * ratio;
            return (
              <Line
                key={ratio}
                x1={PAD.left}
                x2={VIEW_WIDTH - PAD.right}
                y1={gridY}
                y2={gridY}
                stroke={COLORS.chartGrid}
                strokeWidth="1"
              />
            );
          })}

          {model.thresholdY !== null && (
            <Line
              x1={PAD.left}
              x2={VIEW_WIDTH - PAD.right}
              y1={model.thresholdY}
              y2={model.thresholdY}
              stroke={COLORS.chartBuffer}
              strokeOpacity="0.75"
              strokeWidth="1.25"
              strokeDasharray="4 4"
            />
          )}

          {Boolean(model.band95Points) && (
            <Polygon points={model.band95Points} fill={COLORS.chartForecast} fillOpacity="0.10" />
          )}

          {Boolean(model.band80Points) && (
            <Polygon points={model.band80Points} fill={COLORS.chartForecast} fillOpacity="0.20" />
          )}

          {Boolean(model.areaPath) && <Path d={model.areaPath} fill={`url(#${gradId})`} />}

          {model.plottedHist.length > 1 && (
            <Path
              d={model.histPath}
              fill="none"
              stroke={COLORS.chartLine}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {Boolean(model.fcPath) && (
            <Path
              d={model.fcPath}
              fill="none"
              stroke={COLORS.chartForecast}
              strokeWidth="2"
              strokeDasharray="5 4"
              strokeLinecap="round"
            />
          )}

          {model.plottedFc.map((fp) => (
            <Circle
              key={`${fp.horizonDays}-${fp.date}`}
              cx={fp.x}
              cy={fp.y}
              r="3.2"
              fill={COLORS.chartForecast}
              stroke={COLORS.white}
              strokeWidth="1.4"
            />
          ))}

          {/* Origin marker */}
          <Circle
            cx={model.originNode.x}
            cy={model.originNode.y}
            r="9"
            fill="rgba(29, 78, 216, 0.16)"
          />
          <Circle
            cx={model.originNode.x}
            cy={model.originNode.y}
            r="4.5"
            fill={COLORS.chartLine}
            stroke={COLORS.white}
            strokeWidth="2"
          />
        </Svg>
      </View>

      <View style={styles.axisRow}>
        <Text style={styles.axisDate}>{model.startDate}</Text>
        <Text style={styles.axisDate}>Origin {model.originDate}</Text>
        <Text style={styles.axisDate}>{model.endDate}</Text>
      </View>

      <View style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.legendSwatch, { backgroundColor: COLORS.chartLine }]} />
          <Text style={styles.legendText}>Closing Cash</Text>
        </View>
        {model.hasForecast && (
          <>
            <View style={styles.legendItem}>
              <View style={[styles.legendSwatchDashed, { borderColor: COLORS.chartForecast }]} />
              <Text style={styles.legendText}>Forecast</Text>
            </View>
            <View style={styles.legendItem}>
              <View
                style={[
                  styles.legendBand,
                  {
                    backgroundColor: 'rgba(13, 148, 136, 0.24)',
                    borderColor: 'rgba(13, 148, 136, 0.42)',
                  },
                ]}
              />
              <Text style={styles.legendText}>80%</Text>
            </View>
            <View style={styles.legendItem}>
              <View
                style={[
                  styles.legendBand,
                  {
                    backgroundColor: 'rgba(13, 148, 136, 0.12)',
                    borderColor: 'rgba(13, 148, 136, 0.28)',
                  },
                ]}
              />
              <Text style={styles.legendText}>95%</Text>
            </View>
          </>
        )}
        {model.thresholdY !== null && (
          <View style={styles.legendItem}>
            <View style={[styles.legendSwatchDashed, { borderColor: COLORS.chartBuffer }]} />
            <Text style={styles.legendText}>
              Buffer ({formatMoneyDisplay(warningThreshold, currency)})
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: SPACING.sm,
  },
  chartWrap: {
    width: '100%',
    overflow: 'hidden',
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
    paddingHorizontal: SPACING.xs,
  },
  axisDate: {
    fontSize: 10.5,
    fontFamily: monoFont,
    color: COLORS.textMuted,
    ...tabularNums,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
    marginTop: SPACING.sm,
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendSwatch: {
    width: 12,
    height: 3,
    borderRadius: 2,
  },
  legendSwatchDashed: {
    width: 12,
    height: 0,
    borderTopWidth: 2,
    borderStyle: 'dashed',
  },
  legendBand: {
    width: 10,
    height: 10,
    borderRadius: 3,
    borderWidth: 1,
  },
  legendText: {
    ...TYPOGRAPHY.caption,
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
});

export default MobileCashFlowChart;
