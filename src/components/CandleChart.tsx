/* גרף נרות אינטראקטיבי (TradingView Lightweight Charts) עם שכבות ניתוח: EMA, תמיכה/התנגדות, FVG, Order Blocks, נזילות, מבנה שוק, פיבונאצ׳י ותבניות */
import { useEffect, useRef } from 'react';
import {
  createChart, CrosshairMode, LineStyle,
  type IChartApi, type ISeriesApi, type IPriceLine, type ISeriesPrimitive, type SeriesAttachedParameter, type SeriesMarker, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import type { Analysis, Candle, Zone } from '../../shared/types';
import { useI18n } from '../i18n';

export type Layer = 'ema' | 'sr' | 'fvg' | 'ob' | 'liquidity' | 'structure' | 'fib' | 'patterns' | 'swings';
export const ALL_LAYERS: Layer[] = ['ema', 'sr', 'fvg', 'ob', 'liquidity', 'structure', 'fib', 'patterns', 'swings'];

const TZ = -new Date().getTimezoneOffset() * 60; // הצגה בשעון המקומי
const ts = (t: number) => (t + TZ) as UTCTimestamp;

const ZONE_COLORS: Record<string, [string, string]> = {
  'fvg1': ['rgba(34,197,94,0.13)', 'rgba(34,197,94,0.75)'], 'fvg-1': ['rgba(239,68,68,0.13)', 'rgba(239,68,68,0.75)'],
  'ob1': ['rgba(59,130,246,0.16)', 'rgba(96,165,250,0.9)'], 'ob-1': ['rgba(249,115,22,0.16)', 'rgba(251,146,60,0.9)'],
  'liquidity1': ['rgba(212,175,55,0.10)', 'rgba(233,199,102,0.9)'], 'liquidity-1': ['rgba(212,175,55,0.10)', 'rgba(233,199,102,0.9)'],
};

/* מצייר מלבנים של אזורים מזמן ההתחלה ועד הקצה הימני של הגרף */
class ZonesPrimitive implements ISeriesPrimitive<Time> {
  zones: Zone[] = [];
  private p: SeriesAttachedParameter<Time> | null = null;
  attached(p: SeriesAttachedParameter<Time>) { this.p = p; }
  detached() { this.p = null; }
  set(z: Zone[]) { this.zones = z; this.p?.requestUpdate(); }
  updateAllViews() {}
  paneViews() {
    const self = this;
    return [{
      zOrder: () => 'bottom' as const,
      renderer: () => ({
        draw(target: any) {
          const p = self.p;
          if (!p) return;
          target.useBitmapCoordinateSpace((scope: any) => {
            const ctx: CanvasRenderingContext2D = scope.context;
            const hr = scope.horizontalPixelRatio, vr = scope.verticalPixelRatio;
            const width = scope.bitmapSize.width;
            for (const z of self.zones) {
              const x = p.chart.timeScale().timeToCoordinate(ts(z.startTime));
              const y1 = p.series.priceToCoordinate(z.top), y2 = p.series.priceToCoordinate(z.bottom);
              if (y1 === null || y2 === null) continue;
              const x0 = x === null ? 0 : Math.max(0, x * hr);
              const [fill, stroke] = ZONE_COLORS[z.type + z.dir] || ZONE_COLORS.fvg1;
              const top = Math.min(y1, y2) * vr, h = Math.max(2, Math.abs(y2 - y1) * vr);
              ctx.globalAlpha = z.state === 'fresh' ? 1 : 0.55;
              ctx.fillStyle = fill;
              ctx.fillRect(x0, top, width - x0, h);
              ctx.strokeStyle = stroke; ctx.lineWidth = 1 * hr;
              ctx.setLineDash(z.state === 'fresh' ? [] : [4 * hr, 3 * hr]);
              ctx.strokeRect(x0, top, width - x0, h);
              ctx.setLineDash([]);
              ctx.fillStyle = stroke;
              ctx.font = `${10 * vr}px Inter, Heebo, sans-serif`;
              ctx.fillText(z.label, x0 + 4 * hr, top + 11 * vr);
              ctx.globalAlpha = 1;
            }
          });
        },
      }),
    }];
  }
}

interface Props { candles: Candle[]; analysis: Analysis | null; layers: Set<Layer>; height?: number }

export function CandleChart({ candles, analysis, layers, height = 460 }: Props) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const emas = useRef<ISeriesApi<'Line'>[]>([]);
  const zones = useRef(new ZonesPrimitive());
  const lines = useRef<IPriceLine[]>([]);
  const loaded = useRef<{ first: number; len: number }>({ first: 0, len: 0 });

  useEffect(() => {
    const c = createChart(box.current!, {
      autoSize: true,
      layout: { background: { color: '#0b0d10' }, textColor: '#9aa3ae', fontFamily: 'Inter, Heebo, sans-serif', fontSize: 11 },
      grid: { vertLines: { color: '#14181d' }, horzLines: { color: '#14181d' } },
      rightPriceScale: { borderColor: '#262c35', scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: '#262c35', timeVisible: true, secondsVisible: false, rightOffset: 8 },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: '#d4af3766', labelBackgroundColor: '#7d6419' }, horzLine: { color: '#d4af3766', labelBackgroundColor: '#7d6419' } },
      localization: { priceFormatter: (p: number) => p.toFixed(2) },
    });
    const s = c.addCandlestickSeries({ upColor: '#22c55e', downColor: '#ef4444', borderVisible: false, wickUpColor: '#22c55e', wickDownColor: '#ef4444', priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
    s.attachPrimitive(zones.current);
    emas.current = ['#e9c766', '#60a5fa', '#c084fc'].map(color => c.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }));
    chart.current = c; series.current = s;
    return () => { c.remove(); chart.current = null; series.current = null; loaded.current = { first: 0, len: 0 }; };
  }, []);

  // נרות: setData בטעינה, update לנר האחרון בעדכון חי
  useEffect(() => {
    const s = series.current;
    if (!s || !candles.length) return;
    const bars = candles.map(k => ({ time: ts(k.time), open: k.open, high: k.high, low: k.low, close: k.close }));
    const L = loaded.current;
    if (L.first === candles[0].time && (candles.length === L.len || candles.length === L.len + 1) && L.len) {
      if (candles.length === L.len + 1) s.update(bars[bars.length - 2]);
      s.update(bars[bars.length - 1]);
    } else {
      s.setData(bars);
      chart.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 160), to: bars.length + 6 });
    }
    loaded.current = { first: candles[0].time, len: candles.length };
  }, [candles]);

  // שכבות ניתוח
  useEffect(() => {
    const s = series.current;
    if (!s) return;
    for (const l of lines.current) s.removePriceLine(l);
    lines.current = [];
    const a = analysis;
    const on = (l: Layer) => layers.has(l) && !!a;
    // EMA
    const keys = ['ema20', 'ema50', 'ema200'] as const;
    emas.current.forEach((ls, i) => {
      if (!on('ema')) { ls.setData([]); return; }
      const arr = a!.series[keys[i]];
      ls.setData(arr.map((v, j) => (v == null ? null : { time: ts(a!.series.times[j]), value: v })).filter(Boolean) as { time: UTCTimestamp; value: number }[]);
    });
    // אזורים
    zones.current.set(a ? a.zones.filter(z => (z.type === 'fvg' && on('fvg')) || (z.type === 'ob' && on('ob')) || (z.type === 'liquidity' && on('liquidity'))) : []);
    // תמיכה/התנגדות
    if (on('sr')) for (const l of a!.levels) lines.current.push(s.createPriceLine({
      price: l.price, color: l.kind === 'resistance' ? '#ef4444' : '#22c55e', lineWidth: l.touches >= 3 ? 2 : 1, lineStyle: LineStyle.Solid, axisLabelVisible: true,
      title: `${l.kind === 'resistance' ? 'R' : 'S'} ×${l.touches}`,
    }));
    if (on('fib') && a!.fib) for (const f of a!.fib.levels) lines.current.push(s.createPriceLine({
      price: f.price, color: f.r === 0.5 || f.r === 0.618 ? '#d4af37' : '#7d6419', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: `Fib ${f.r}`,
    }));
    // סמנים
    const markers: SeriesMarker<Time>[] = [];
    if (on('structure')) for (const e of a!.structure) markers.push({ time: ts(e.time), position: e.dir === 1 ? 'aboveBar' : 'belowBar', color: e.type === 'CHoCH' ? '#e9c766' : e.dir === 1 ? '#22c55e' : '#ef4444', shape: 'square', size: 0.6, text: e.type });
    if (on('swings')) for (const sw of a!.swings) markers.push({ time: ts(sw.time), position: sw.type === 'high' ? 'aboveBar' : 'belowBar', color: '#6b7480', shape: 'circle', size: 0.4 });
    if (on('patterns')) {
      for (const p of a!.patterns) if (p.dir !== 0) markers.push({ time: ts(p.time), position: p.dir === 1 ? 'belowBar' : 'aboveBar', color: p.dir === 1 ? '#22c55e' : '#ef4444', shape: p.dir === 1 ? 'arrowUp' : 'arrowDown', text: t('pat.' + p.name) });
      for (const b of a!.breakouts) markers.push({ time: ts(b.time), position: b.dir === 1 ? 'belowBar' : 'aboveBar', color: b.kind === 'false' ? '#f59e0b' : '#e9c766', shape: 'circle', text: b.kind === 'false' ? 'FB' : 'BO' });
    }
    markers.sort((x, y) => (x.time as number) - (y.time as number));
    s.setMarkers(markers);
  }, [analysis, layers, t]);

  return <div ref={box} dir="ltr" style={{ height }} className="w-full" />;
}
