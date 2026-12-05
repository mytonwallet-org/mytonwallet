import type { TeactNode } from '../../../lib/teact/teact';
import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from '../../../lib/teact/teact';

import type { ApiHistoryList } from '../../../api/types';

import buildClassName from '../../../util/buildClassName';
import { toNativeDigits } from '../../../util/nativeDigits';
import useTelegramMiniAppSwipeToClose from '../../../util/telegram/hooks/useTelegramMiniAppSwipeToClose';

import useLastCallback from '../../../hooks/useLastCallback';
import useUniqueId from '../../../hooks/useUniqueId';

import styles from './Plot.module.scss';

interface Point {
  x: number;
  y: number;
}

export interface PlotMarker {
  key: string;
  /** Unix seconds, as in `prices` */
  time: number;
  price: number;
  icon: string;
  tone: 'positive' | 'negative';
}

export interface PlotLevel {
  key: string;
  price: number;
  label: string;
  tone?: 'negative';
}

export interface PlotAnnotations {
  markers: PlotMarker[];
  levels: PlotLevel[];
}

interface OwnProps {
  prices: ApiHistoryList;
  /** How many leading prices belong to the underlying stock rather than the token */
  backfillCount?: number;
  /** `-1` when the pointer is away from the plot */
  selectedIndex: number;
  annotations?: PlotAnnotations;
  /** Fills the bubble that opens next to the selection with the markers of `keys`, the newest first */
  renderMarkerDetails?: (keys: string[]) => TeactNode;
  className?: string;
  onSelectIndex: (index: number) => void;
}

interface Scale {
  minValue: number;
  maxValue: number;
  valueRange: number;
  firstTimestamp: number;
  lastTimestamp: number;
  timeSpan: number;
  plotWidth: number;
}

type PlacedMarker = PlotMarker & Point;

type PlacedLevel = PlotLevel & {
  lineY?: number;
  labelY: number;
  pinnedDirection?: 'up' | 'down';
};

interface PlacedAnnotations {
  markers: PlacedMarker[];
  levels: PlacedLevel[];
}

const HEIGHT = 94;
// Keeps the end dot and its stroke inside the viewport
const EDGE_PADDING = 4;
const PLOT_HEIGHT = HEIGHT - EDGE_PADDING * 2;
const DOT_RADIUS = 3;
const SMOOTHING = 0.0001;
const MIN_VALUE_RANGE = 1e-9;
const DIMMED_OPACITY = 0.25;
const BACKFILL_OPACITY = 0.4;
const LEVEL_LABEL_SPACING = 18; // 1.125 rem
const MARKER_HIT_RADIUS = 10; // 0.625 rem
const DETAILS_GAP = 20; // 1.25 rem
const MAX_DETAILED_MARKERS = 3;

function Plot({
  prices, backfillCount = 0, selectedIndex, annotations, renderMarkerDetails, className, onSelectIndex,
}: OwnProps) {
  const containerRef = useRef<HTMLDivElement>();
  const [width, setWidth] = useState(0);

  const gradientId = useUniqueId('token-plot-gradient-');
  const pastClipId = useUniqueId('token-plot-past-');
  const restClipId = useUniqueId('token-plot-rest-');
  const backfillClipId = useUniqueId('token-plot-backfill-');
  const tokenClipId = useUniqueId('token-plot-token-');

  const { disableSwipeToClose, enableSwipeToClose } = useTelegramMiniAppSwipeToClose();

  // Leaving the screen mid-touch must not keep the gesture disabled
  useEffect(() => enableSwipeToClose, [enableSwipeToClose]);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;

    // The observer entry carries the size, so no layout read is needed
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  const markers = annotations?.markers;
  const scale = useMemo(
    () => (prices.length && width ? buildScale(prices, width, markers) : undefined),
    [prices, width, markers],
  );
  const points = useMemo(() => scale && buildPoints(prices, scale), [prices, scale]);

  // The paths depend on the data alone, while scrubbing only moves the clips and the dot
  const paths = useMemo(() => {
    if (!points) return undefined;

    const line = buildLinePath(points);
    const lastPoint = points[points.length - 1];

    return { line, area: `${line} L ${lastPoint.x} ${HEIGHT} L ${points[0].x} ${HEIGHT} Z` };
  }, [points]);

  const placedAnnotations = useMemo((): PlacedAnnotations | undefined => {
    if (!annotations || !scale) return undefined;

    return { markers: placeMarkers(annotations.markers, scale), levels: placeLevels(annotations.levels, scale) };
  }, [annotations, scale]);

  const handleMove = useLastCallback((e: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>) => {
    if (!points || points.length < 2) return;

    const { left } = e.currentTarget.getBoundingClientRect();
    const { clientX } = 'touches' in e ? e.touches[0] : e;

    onSelectIndex(findClosestIndex(points, clientX - left));
  });

  const handleTouchStart = useLastCallback((e: React.TouchEvent<HTMLDivElement>) => {
    handleMove(e);

    disableSwipeToClose();
  });

  const handleLeave = useLastCallback(() => {
    onSelectIndex(-1);

    enableSwipeToClose();
  });

  function renderSeries({ line, area }: { line: string; area: string }, isScrubbing: boolean) {
    return isScrubbing ? (
      <>
        <g clip-path={`url(#${pastClipId})`}>
          <path d={area} fill={`url(#${gradientId})`} />
          <path d={line} className={styles.line} />
        </g>
        <g clip-path={`url(#${restClipId})`} opacity={DIMMED_OPACITY}>
          <path d={area} fill={`url(#${gradientId})`} />
          <path d={line} className={styles.line} />
        </g>
      </>
    ) : (
      <>
        <path d={area} fill={`url(#${gradientId})`} />
        <path d={line} className={styles.line} />
      </>
    );
  }

  function renderPlot(allPoints: Point[], plotPaths: { line: string; area: string }) {
    const isScrubbing = selectedIndex >= 0 && selectedIndex < allPoints.length;
    const activeIndex = isScrubbing ? selectedIndex : allPoints.length - 1;
    const activePoint = allPoints[activeIndex];
    // The stock part runs up to the first token price, so the line stays continuous across the launch
    const launchX = backfillCount > 0 && backfillCount < allPoints.length ? allPoints[backfillCount].x : undefined;
    // A token without prices of its own in the period shows only the stock, which stays dimmed as a whole
    const seriesOpacity = backfillCount >= allPoints.length ? BACKFILL_OPACITY : undefined;
    const detailedMarkers = isScrubbing && renderMarkerDetails && placedAnnotations
      ? findMarkersNear(placedAnnotations.markers, activePoint.x, getMarkerHitRadius(scale!, allPoints.length))
      : undefined;

    return (
      <>
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          xmlns="http://www.w3.org/2000/svg"
          role="presentation"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style="stop-color: var(--color-accent); stop-opacity: 0.1" />
              <stop offset="1" style="stop-color: var(--color-accent); stop-opacity: 0" />
            </linearGradient>
            {isScrubbing && (
              <clipPath id={pastClipId}>
                <rect x="0" y="0" width={activePoint.x} height={HEIGHT} />
              </clipPath>
            )}
            {isScrubbing && (
              <clipPath id={restClipId}>
                <rect x={activePoint.x} y="0" width={Math.max(0, width - activePoint.x)} height={HEIGHT} />
              </clipPath>
            )}
            {launchX !== undefined && (
              <clipPath id={backfillClipId}>
                <rect x="0" y="0" width={launchX} height={HEIGHT} />
              </clipPath>
            )}
            {launchX !== undefined && (
              <clipPath id={tokenClipId}>
                <rect x={launchX} y="0" width={Math.max(0, width - launchX)} height={HEIGHT} />
              </clipPath>
            )}
          </defs>

          {placedAnnotations?.levels.map((level) => level.lineY !== undefined && (
            <line
              key={level.key}
              className={buildClassName(styles.levelLine, level.tone === 'negative' && styles.levelLineNegative)}
              x1="0"
              y1={level.lineY}
              x2={width}
              y2={level.lineY}
            />
          ))}

          {launchX === undefined ? (
            <g opacity={seriesOpacity}>
              {renderSeries(plotPaths, isScrubbing)}
            </g>
          ) : (
            <>
              <g clip-path={`url(#${backfillClipId})`} opacity={BACKFILL_OPACITY}>
                {renderSeries(plotPaths, isScrubbing)}
              </g>
              <g clip-path={`url(#${tokenClipId})`}>
                {renderSeries(plotPaths, isScrubbing)}
              </g>
            </>
          )}

          <circle
            className={styles.dot}
            cx={activePoint.x}
            cy={activePoint.y}
            r={DOT_RADIUS}
            opacity={activeIndex < backfillCount ? BACKFILL_OPACITY : undefined}
          />
        </svg>

        {placedAnnotations && renderAnnotations(
          placedAnnotations,
          isScrubbing ? activePoint.x : undefined,
          detailedMarkers,
        )}
        {Boolean(detailedMarkers?.length) && renderDetails(detailedMarkers, activePoint.x)}
      </>
    );
  }

  function renderAnnotations(
    { markers, levels }: PlacedAnnotations, dimmedAfterX?: number, detailedMarkers?: PlacedMarker[],
  ) {
    return (
      <>
        {levels.map((level) => (
          <span
            key={level.key}
            className={buildClassName(styles.levelLabel, level.tone === 'negative' && styles.levelLabelNegative)}
            style={`top: ${level.labelY}px`}
            aria-hidden
          >
            {level.pinnedDirection && (
              <i
                className={buildClassName('icon-chevron-down', level.pinnedDirection === 'up' && styles.levelChevronUp)}
              />
            )}
            {level.label}
          </span>
        ))}
        {markers.map((marker) => (
          <span
            key={marker.key}
            className={buildClassName(
              styles.marker,
              marker.tone === 'positive' && styles.markerPositive,
              marker.tone === 'negative' && styles.markerNegative,
              dimmedAfterX !== undefined && marker.x > dimmedAfterX && !detailedMarkers?.includes(marker)
              && styles.markerDimmed,
            )}
            style={`left: ${marker.x}px; top: ${marker.y}px`}
            aria-hidden
          >
            <i className={buildClassName(marker.icon, styles.markerIcon)} />
          </span>
        ))}
      </>
    );
  }

  function renderDetails(markers: PlacedMarker[], x: number) {
    const shownKeys = markers
      .slice(0, MAX_DETAILED_MARKERS)
      .sort((a, b) => b.time - a.time)
      .map(({ key }) => key);
    const hiddenCount = markers.length - shownKeys.length;
    const style = x < width / 2
      ? `left: ${x + DETAILS_GAP}px; transform: translateX(min(0px, calc(${width - x - DETAILS_GAP}px - 100%)))`
      : `right: ${width - x + DETAILS_GAP}px; transform: translateX(max(0px, calc(100% - ${x - DETAILS_GAP}px)))`;

    return (
      <div className={styles.details} style={style} aria-hidden>
        {renderMarkerDetails!(shownKeys)}
        {hiddenCount > 0 && <div className={styles.detailsMore}>{toNativeDigits(`+${hiddenCount}`)}</div>}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={buildClassName(styles.root, className)}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      onTouchStart={handleTouchStart}
      onTouchMove={handleMove}
      onTouchEnd={handleLeave}
      onTouchCancel={handleLeave}
    >
      {points && paths && renderPlot(points, paths)}
    </div>
  );
}

function buildScale(prices: ApiHistoryList, width: number, markers?: PlotMarker[]): Scale {
  const firstTimestamp = prices[0][0];
  const lastTimestamp = prices[prices.length - 1][0];

  let minValue = Infinity;
  let maxValue = -Infinity;
  for (const [, value] of prices) {
    if (value < minValue) minValue = value;
    if (value > maxValue) maxValue = value;
  }
  for (const { time, price } of markers ?? []) {
    if (time < firstTimestamp) continue;
    if (price < minValue) minValue = price;
    if (price > maxValue) maxValue = price;
  }

  return {
    minValue,
    maxValue,
    valueRange: Math.max(MIN_VALUE_RANGE, maxValue - minValue),
    firstTimestamp,
    lastTimestamp,
    // Points are spaced by time, so a stock backfill of trading days and a daily token series share one scale
    timeSpan: lastTimestamp - firstTimestamp,
    plotWidth: Math.max(0, width - EDGE_PADDING * 2),
  };
}

function buildPoints(prices: ApiHistoryList, scale: Scale) {
  return prices.map(([timestamp, value]): Point => ({ x: getX(scale, timestamp), y: getY(scale, value) }));
}

function placeMarkers(markers: PlotMarker[], scale: Scale) {
  return markers
    .filter(({ time }) => time >= scale.firstTimestamp)
    .sort((a, b) => a.time - b.time)
    .map((marker): PlacedMarker => ({
      ...marker,
      x: getX(scale, Math.min(marker.time, scale.lastTimestamp)),
      y: getY(scale, marker.price),
    }));
}

function placeLevels(levels: PlotLevel[], scale: Scale) {
  const middleValue = (scale.minValue + scale.maxValue) / 2;
  const byDistance = [...levels].sort((a, b) => Math.abs(b.price - middleValue) - Math.abs(a.price - middleValue));
  const placed: PlacedLevel[] = [];

  for (const level of byDistance) {
    const pinnedDirection = getPinnedDirection(level.price, scale);
    const y = pinnedDirection === 'up'
      ? EDGE_PADDING
      : pinnedDirection === 'down' ? EDGE_PADDING + PLOT_HEIGHT : getY(scale, level.price);
    let labelY = y;
    for (const other of placed) {
      if (Math.abs(other.labelY - labelY) < LEVEL_LABEL_SPACING) {
        labelY = labelY > HEIGHT / 2 ? other.labelY - LEVEL_LABEL_SPACING : other.labelY + LEVEL_LABEL_SPACING;
      }
    }

    placed.push({ ...level, lineY: pinnedDirection ? undefined : y, labelY, pinnedDirection });
  }

  return placed.reverse();
}

function getPinnedDirection(price: number, scale: Scale) {
  if (price > scale.maxValue) return 'up';
  if (price < scale.minValue) return 'down';
  return undefined;
}

function getX(scale: Scale, timestamp: number) {
  return EDGE_PADDING + (scale.timeSpan ? ((timestamp - scale.firstTimestamp) / scale.timeSpan) * scale.plotWidth : 0);
}

function getY(scale: Scale, value: number) {
  return EDGE_PADDING + PLOT_HEIGHT - ((value - scale.minValue) / scale.valueRange) * PLOT_HEIGHT;
}

function findClosestIndex(points: Point[], x: number) {
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].x < x) low = middle + 1;
    else high = middle;
  }

  return low > 0 && x - points[low - 1].x < points[low].x - x ? low - 1 : low;
}

function findMarkersNear(markers: PlacedMarker[], x: number, radius: number) {
  return markers
    .filter((marker) => Math.abs(marker.x - x) <= radius)
    .sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x) || b.time - a.time);
}

function getMarkerHitRadius(scale: Scale, pointCount: number) {
  return Math.max(MARKER_HIT_RADIUS, scale.plotWidth / Math.max(1, pointCount - 1) / 2);
}

/**
 * A B-spline through the samples: every vertex is approached by a cubic segment, which rounds the
 * corners without letting the curve drift away from the actual prices.
 */
function buildLinePath(points: Point[]) {
  if (points.length === 1) {
    const { x, y } = points[0];
    return `M ${x} ${y} L ${x} ${y}`;
  }

  const lastIndex = points.length - 1;
  const first = points[0];
  const distance = { x: points[lastIndex].x - first.x, y: points[lastIndex].y - first.y };

  function getBasisPoint(index: number) {
    const clamped = Math.max(0, Math.min(index, lastIndex));
    const point = points[clamped];
    const ratio = 1 - SMOOTHING;
    const tangent = clamped / lastIndex;

    return {
      x: ratio * point.x + (1 - ratio) * (first.x + tangent * distance.x),
      y: ratio * point.y + (1 - ratio) * (first.y + tangent * distance.y),
    };
  }

  function getCurve(index: number) {
    const current = getBasisPoint(index);
    const minus1 = getBasisPoint(index - 1);
    const minus2 = getBasisPoint(index - 2);

    const x1 = (2 * minus2.x + minus1.x) / 3;
    const y1 = (2 * minus2.y + minus1.y) / 3;
    const x2 = (minus2.x + 2 * minus1.x) / 3;
    const y2 = (minus2.y + 2 * minus1.y) / 3;
    const x3 = (minus2.x + 4 * minus1.x + current.x) / 6;
    const y3 = (minus2.y + 4 * minus1.y + current.y) / 6;

    return `C ${x1} ${y1} ${x2} ${y2} ${x3} ${y3}`;
  }

  let path = `M ${first.x} ${first.y}`;
  for (let index = 1; index <= points.length; index++) {
    path += ` ${getCurve(index)}`;
  }
  path += ` L ${points[lastIndex].x} ${points[lastIndex].y}`;

  return path;
}

export default memo(Plot);
