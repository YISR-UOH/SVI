/*
    en este componente se muestra a detalle la maquina seleccionada.
    datos por cuerpo, datos por mantenimiento, historial de mantenimientos, etc.
    Estructura de la pagina:
    - Header con un selector de maquinas
    - seccion resumen de la maquina (indisponibilidad, MTBF, MTTR, etc.)
    - Seccion de datos generales de la maquina (fallas por cuerpo, frecuencia de fallas, etc.)
    - grafico de top 5 cuerpos con mas fallas
        - grafico de fallas por cuerpo
        - grafico de frecuencia de fallas por cuerpo
*/

import { useEffect, useState } from "react";
import { getHandle, loadFromHandle, getMachineDetailData, getAvailableYears } from "@/utils/readFiles";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell,
  AreaChart,
  Area,
  Line,
  ReferenceLine,
} from "recharts";
import {
  Cpu,
  Zap,
  Cog,
  Clock,
  AlertCircle,
  RefreshCw,
  Activity,
  Timer,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Loader2,
  TrendingUp,
  TrendingDown,
  Minus,
  Hash,
  Calendar,
  ArrowUpDown,
  X,
} from "lucide-react";

// ═══════════════════════════════════════════════════════════════════════════════
// CONSTANTES
// ═══════════════════════════════════════════════════════════════════════════════

const SUPPORTED_MACHINES = [
  "TODAS",
  "CORRUG",
  "KBA",
  "WARD",
  "ISOWA",
  "MARTIN",
  "LAMINADORA",
  "ETERNA",
];

const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
];

const CHART_COLORS = {
  fallas: ["#3b82f6", "#06b6d4", "#10b981", "#f59e0b", "#ef4444"],
  tiempo: ["#8b5cf6", "#ec4899", "#f97316", "#14b8a6", "#6366f1"],
};

const TREND_CHANGE_THRESHOLD = 15;

// ═══════════════════════════════════════════════════════════════════════════════
// UTILIDADES Y FORMATEADORES
// ═══════════════════════════════════════════════════════════════════════════════

const formatHours = (value) => Number(value || 0).toFixed(2);
const formatPercent = (value) => `${Number(value || 0).toFixed(2)}%`;

const getPercentages = ({ h_indisponible_e = 0, h_indisponible_m = 0, h_programada = 0 }) => {
  const e = Number(h_indisponible_e || 0);
  const m = Number(h_indisponible_m || 0);
  const p = Number(h_programada || 0);
  if (p <= 0) return { total: 0, e: 0, m: 0 };
  return { total: ((e + m) / p) * 100, e: (e / p) * 100, m: (m / p) * 100 };
};

const getReliabilityKpis = ({ h_indisponible_e = 0, h_indisponible_m = 0, h_programada = 0, incident_count = 0 }) => {
  const downtime = Number(h_indisponible_e || 0) + Number(h_indisponible_m || 0);
  const incidents = Number(incident_count || 0);
  const operatingTime = Math.max(Number(h_programada || 0) - downtime, 0);
  if (incidents <= 0) return { mttr: 0, mtbf: 0, incidents: 0 };
  return { mttr: downtime / incidents, mtbf: operatingTime / incidents, incidents };
};

const getStatusColor = (percent) => {
  if (percent <= 2) return "emerald";
  if (percent <= 5) return "cyan";
  if (percent <= 10) return "amber";
  return "rose";
};

const colorClasses = {
  emerald: { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-700", accent: "text-emerald-600", gradient: "from-emerald-500 to-teal-500", bar: "bg-emerald-500" },
  cyan: { bg: "bg-cyan-50", border: "border-cyan-200", text: "text-cyan-700", accent: "text-cyan-600", gradient: "from-cyan-500 to-blue-500", bar: "bg-cyan-500" },
  amber: { bg: "bg-amber-50", border: "border-amber-200", text: "text-amber-700", accent: "text-amber-600", gradient: "from-amber-500 to-orange-500", bar: "bg-amber-500" },
  rose: { bg: "bg-rose-50", border: "border-rose-200", text: "text-rose-700", accent: "text-rose-600", gradient: "from-rose-500 to-red-500", bar: "bg-rose-500" },
};

// ═══════════════════════════════════════════════════════════════════════════════
// ANÁLISIS DE TENDENCIA
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Ajuste polinómico cuadrático (y = ax² + bx + c) por mínimos cuadrados
 * con fallback lineal para series muy cortas.
 * @param {number[]} values
 * @returns {{ a: number, b: number, c: number, predict: (x:number) => number }}
 */
const fitQuadraticByIndex = (values) => {
  const n = values.length;

  if (n < 3) {
    const first = Number(values[0] || 0);
    const last = Number(values[n - 1] || 0);
    const b = n > 1 ? (last - first) / (n - 1) : 0;
    const c = first;
    return { a: 0, b, c, predict: (x) => b * x + c };
  }

  let sx = 0;
  let sx2 = 0;
  let sx3 = 0;
  let sx4 = 0;
  let sy = 0;
  let sxy = 0;
  let sx2y = 0;

  values.forEach((rawValue, i) => {
    const y = Number(rawValue || 0);
    const x = i;
    const x2 = x * x;

    sx += x;
    sx2 += x2;
    sx3 += x2 * x;
    sx4 += x2 * x2;
    sy += y;
    sxy += x * y;
    sx2y += x2 * y;
  });

  const det =
    n * (sx2 * sx4 - sx3 * sx3) -
    sx * (sx * sx4 - sx2 * sx3) +
    sx2 * (sx * sx3 - sx2 * sx2);

  if (Math.abs(det) < 1e-10) {
    const xMean = (n - 1) / 2;
    const yMean = sy / n;
    let numerator = 0;
    let denominator = 0;

    values.forEach((rawValue, i) => {
      const xDiff = i - xMean;
      const yDiff = Number(rawValue || 0) - yMean;
      numerator += xDiff * yDiff;
      denominator += xDiff * xDiff;
    });

    const b = denominator !== 0 ? numerator / denominator : 0;
    const c = yMean - b * xMean;
    return { a: 0, b, c, predict: (x) => b * x + c };
  }

  const detC =
    sy * (sx2 * sx4 - sx3 * sx3) -
    sx * (sxy * sx4 - sx3 * sx2y) +
    sx2 * (sxy * sx3 - sx2 * sx2y);

  const detB =
    n * (sxy * sx4 - sx3 * sx2y) -
    sy * (sx * sx4 - sx2 * sx3) +
    sx2 * (sx * sx2y - sxy * sx2);

  const detA =
    n * (sx2 * sx2y - sxy * sx3) -
    sx * (sx * sx2y - sxy * sx2) +
    sy * (sx * sx3 - sx2 * sx2);

  const c = detC / det;
  const b = detB / det;
  const a = detA / det;

  return { a, b, c, predict: (x) => a * x * x + b * x + c };
};

/**
 * Calcula la tendencia temporal usando regresión cuadrática
 * @param {Array} events - Eventos ordenados cronológicamente con tiempo_h
 * @returns {{ slope: number, trend: 'increasing'|'decreasing'|'stable', percentChange: number, trendLine: Array }}
 */
const calculateTrend = (events) => {
  if (!events || events.length < 2) {
    return { slope: 0, trend: "stable", percentChange: 0, trendLine: [] };
  }

  // Ordenar por fecha
  const sorted = [...events].sort((a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0));
  const n = sorted.length;
  const values = sorted.map((e) => Number(e.tiempo_h || 0));
  const { predict } = fitQuadraticByIndex(values);
  
  // Calcular línea de tendencia para el gráfico
  const trendLine = sorted.map((event, i) => ({
    ...event,
    trendValue: predict(i),
  }));
  
  // Determinar tendencia
  const firstPredicted = predict(0);
  const lastPredicted = predict(n - 1);
  const slope = n > 1 ? (lastPredicted - firstPredicted) / (n - 1) : 0;
  const percentChange = firstPredicted !== 0 
    ? ((lastPredicted - firstPredicted) / Math.abs(firstPredicted)) * 100 
    : 0;
  
  let trend = "stable";
  if (Math.abs(percentChange) > TREND_CHANGE_THRESHOLD) {
    trend = lastPredicted > firstPredicted ? "increasing" : "decreasing";
  }
  
  return { slope, trend, percentChange, trendLine, intercept: firstPredicted };
};

/**
 * Calcula la tendencia de frecuencia de fallas (eventos por semana)
 * @param {Array} events - Eventos con fecha
 * @returns {{ trend: 'increasing'|'decreasing'|'stable', percentChange: number, weeklyData: Array }}
 */
const calculateFrequencyTrend = (events) => {
  if (!events || events.length < 2) {
    return { trend: "stable", percentChange: 0, weeklyData: [] };
  }

  // Ordenar por fecha
  const sorted = [...events].sort((a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0));
  
  // Agrupar por semana
  const weeklyGroups = {};
  sorted.forEach(event => {
    if (!event.date) return;
    const weekStart = new Date(event.date);
    weekStart.setDate(weekStart.getDate() - weekStart.getDay()); // Inicio de semana
    const weekKey = weekStart.toISOString().slice(0, 10);
    if (!weeklyGroups[weekKey]) {
      weeklyGroups[weekKey] = { date: weekStart, count: 0, totalTime: 0 };
    }
    weeklyGroups[weekKey].count++;
    weeklyGroups[weekKey].totalTime += event.tiempo_h || 0;
  });

  const weeklyData = Object.values(weeklyGroups).sort((a, b) => a.date - b.date);
  
  if (weeklyData.length < 2) {
    return { trend: "stable", percentChange: 0, weeklyData };
  }

  const n = weeklyData.length;
  const values = weeklyData.map((w) => Number(w.count || 0));
  const { predict } = fitQuadraticByIndex(values);

  const firstPredicted = predict(0);
  const lastPredicted = predict(n - 1);
  const slope = n > 1 ? (lastPredicted - firstPredicted) / (n - 1) : 0;
  const percentChange = firstPredicted !== 0 
    ? ((lastPredicted - firstPredicted) / Math.abs(firstPredicted)) * 100 
    : 0;
  
  let trend = "stable";
  if (Math.abs(percentChange) > TREND_CHANGE_THRESHOLD) {
    trend = lastPredicted > firstPredicted ? "increasing" : "decreasing";
  }
  
  return { trend, percentChange, weeklyData, slope };
};

// ═══════════════════════════════════════════════════════════════════════════════
// TOOLTIP CSS-ONLY
// ═══════════════════════════════════════════════════════════════════════════════

function Tooltip({ children, content, position = "top" }) {
  const pos = {
    top: "bottom-full left-1/2 -translate-x-1/2 mb-1.5",
    bottom: "top-full left-1/2 -translate-x-1/2 mt-1.5",
  };
  const arrow = {
    top: "top-full left-1/2 -translate-x-1/2 border-t-slate-800 border-x-transparent border-b-transparent",
    bottom: "bottom-full left-1/2 -translate-x-1/2 border-b-slate-800 border-x-transparent border-t-transparent",
  };
  return (
    <div className="relative group w-full">
      {children}
      <span className={`absolute ${pos[position]} pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-[100]`}>
        <span className="block px-2 py-1.5 text-xs font-medium text-white bg-slate-800 rounded-md shadow-lg whitespace-normal leading-snug w-max max-w-[200px]">
          {content}
        </span>
        <span className={`absolute w-0 h-0 border-4 ${arrow[position]}`} />
      </span>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPONENTES DE TARJETAS
// ═══════════════════════════════════════════════════════════════════════════════

function StatCard({ icon: Icon, label, value, subValue, color = "blue", tooltip }) {
  const gradients = {
    blue: "from-blue-500 to-blue-600",
    cyan: "from-cyan-500 to-cyan-600",
    amber: "from-amber-500 to-amber-600",
    rose: "from-rose-500 to-rose-600",
    violet: "from-violet-500 to-violet-600",
    emerald: "from-emerald-500 to-emerald-600",
  };

  const content = (
    <div className="w-full h-full bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className={`w-8 h-8 rounded-lg bg-gradient-to-br ${gradients[color]} flex items-center justify-center shadow-md`}>
          <Icon className="w-4 h-4 text-white" />
        </div>
        <span className="text-xs font-medium text-slate-500">{label}</span>
      </div>
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-bold text-slate-800">{value}</span>
        {subValue && <span className="text-xs text-slate-400">{subValue}</span>}
      </div>
    </div>
  );

  return tooltip ? <Tooltip content={tooltip}>{content}</Tooltip> : content;
}

function SpecialtyMiniCard({ tipo, downtime, incidents, percent }) {
  const isElectric = tipo === "FE";
  const Icon = isElectric ? Zap : Cog;
  const label = isElectric ? "Eléctrico" : "Mecánico";
  const color = isElectric ? "amber" : "cyan";

  return (
    <div className={`p-3 rounded-lg ${colorClasses[color].bg} border ${colorClasses[color].border}`}>
      <div className="flex items-center gap-2 mb-2">
        <Icon className={`w-4 h-4 ${colorClasses[color].accent}`} />
        <span className={`text-xs font-semibold ${colorClasses[color].text}`}>{label}</span>
      </div>
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div>
          <span className="text-slate-500 block">Tiempo</span>
          <span className="font-semibold text-slate-700">{formatHours(downtime)} h</span>
        </div>
        <div>
          <span className="text-slate-500 block">Incidentes</span>
          <span className="font-semibold text-slate-700">{incidents}</span>
        </div>
        <div>
          <span className="text-slate-500 block">% Indisp.</span>
          <span className="font-semibold text-slate-700">{formatPercent(percent)}</span>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MODAL DE PAUTAS (GENÉRICO)
// ═══════════════════════════════════════════════════════════════════════════════

function PautasModal({ isOpen, onClose, eventData, codItem }) {
  if (!isOpen || !eventData) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 pointer-events-none">
      {/* Backdrop */}
      <div
        className="absolute inset-0 pointer-events-auto"
        onClick={onClose}
      />
      {/* Modal */}
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg pointer-events-auto animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-4 border-b border-indigo-200 bg-indigo-50 rounded-t-2xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500 flex items-center justify-center shadow-md">
                <Activity className="w-5 h-5 text-white" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">
                  Pautas del Evento
                </h2>
                <p className="text-xs text-slate-500">
                  Código:{" "}
                  <span className="font-mono font-semibold text-slate-700">
                    {codItem?.cod}
                  </span>
                  {" — "}{eventData.fecha}
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-white/50 transition-colors"
            >
              <X className="w-5 h-5 text-slate-500" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          {/* Datos del evento seleccionado */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <span className="text-xs text-slate-500 block mb-1">Fecha</span>
              <span className="text-sm font-semibold text-slate-800">{eventData.fecha}</span>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <span className="text-xs text-slate-500 block mb-1">Duración</span>
              <span className="text-sm font-semibold text-slate-800">{eventData.tiempo} h</span>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <span className="text-xs text-slate-500 block mb-1">Hora inicio</span>
              <span className="text-sm font-mono font-semibold text-slate-800">{eventData.ini}</span>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <span className="text-xs text-slate-500 block mb-1">Hora fin</span>
              <span className="text-sm font-mono font-semibold text-slate-800">{eventData.fin}</span>
            </div>
          </div>

          {/* Descripción */}
          <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
            <span className="text-xs text-slate-500 block mb-1">Descripción</span>
            <span className="text-sm text-slate-700 leading-relaxed">{eventData.descripcion}</span>
          </div>

          {/* Placeholder para pautas */}
          <div className="bg-indigo-50 rounded-lg p-4 border border-indigo-200 text-center">
            <Activity className="w-8 h-8 text-indigo-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-indigo-700">Pautas de Mantenimiento</p>
            <p className="text-xs text-indigo-400 mt-1">
              Contenido de pautas para código{" "}
              <span className="font-mono font-semibold">{codItem?.cod}</span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MODAL DE DETALLE DE CÓDIGO
// ═══════════════════════════════════════════════════════════════════════════════

function CodeDetailModal({ isOpen, onClose, codItem, events, historicalEvents = [] }) {
  const [pautasModalOpen, setPautasModalOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState(null);

  if (!isOpen || !codItem) return null;

  // Filtrar eventos del mes actual por código y tipo (para mostrar)
  const filteredEvents = events.filter(
    (e) => e.cod === codItem.cod && e.tipo === codItem.tipo
  );

  // Filtrar eventos históricos (3 meses) por código y tipo (para tendencia)
  const historicalFiltered = (historicalEvents.length > 0 ? historicalEvents : events).filter(
    (e) => e.cod === codItem.cod && e.tipo === codItem.tipo
  );

  // Ordenar eventos del mes actual por fecha
  const sortedEvents = [...filteredEvents].sort(
    (a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0)
  );

  // Ordenar eventos históricos por fecha (para tendencia)
  const sortedHistorical = [...historicalFiltered].sort(
    (a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0)
  );

  // Calcular tendencia de DURACIÓN con datos históricos (3 meses)
  const { trend: durationTrend, percentChange: durationPercentChange } = calculateTrend(sortedHistorical);
  
  // Calcular tendencia de FRECUENCIA con datos históricos (3 meses)
  const { trend: frequencyTrend, percentChange: frequencyPercentChange } = calculateFrequencyTrend(sortedHistorical);
  
  // Calcular línea de tendencia solo para eventos del mes actual
  const { trendLine: currentTrendLine } = calculateTrend(sortedEvents);

  // Preparar datos para el gráfico (solo mes actual)
  const chartData = sortedEvents.map((event, idx) => ({
    idx,
    fecha: event.date?.toLocaleDateString("es-ES", { day: "2-digit", month: "short" }) || "-",
    tiempo: Number((event.tiempo_h || 0).toFixed(2)),
    trendValue: currentTrendLine[idx]?.trendValue
      ? Number(currentTrendLine[idx].trendValue.toFixed(2))
      : 0,
    descripcion: event.descripcion || "-",
    ini: event.ini?.slice(0, 5) || "-",
    fin: event.fin?.slice(0, 5) || "-",
    fecha_real: event.fecha_real,
  }));

  // Cálculos de resumen (solo mes actual)
  const totalTiempo = sortedEvents.reduce((sum, e) => sum + (e.tiempo_h || 0), 0);
  const promedioTiempo = sortedEvents.length > 0 ? totalTiempo / sortedEvents.length : 0;
  const minTiempo = sortedEvents.length > 0 ? Math.min(...sortedEvents.map((e) => e.tiempo_h || 0)) : 0;
  const maxTiempo = sortedEvents.length > 0 ? Math.max(...sortedEvents.map((e) => e.tiempo_h || 0)) : 0;
  const primerEvento = sortedEvents[0]?.date;
  const ultimoEvento = sortedEvents[sortedEvents.length - 1]?.date;
  
  // Cantidad de eventos históricos usados para tendencia
  const historicalCount = sortedHistorical.length;

  const isElectric = codItem.tipo === "FE";
  const colorScheme = isElectric ? "amber" : "cyan";
  const chartColor = isElectric ? "#f59e0b" : "#06b6d4";
  const durationTrendColor = durationTrend === "increasing" ? "#ef4444" : durationTrend === "decreasing" ? "#10b981" : "#64748b";

  const DurationTrendIcon = durationTrend === "increasing" ? TrendingUp : durationTrend === "decreasing" ? TrendingDown : Minus;
  const FrequencyTrendIcon = frequencyTrend === "increasing" ? TrendingUp : frequencyTrend === "decreasing" ? TrendingDown : Minus;

  const formatDateFull = (date) => {
    if (!date) return "-";
    return date.toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" });
  };
  const handleClick = (event) => {
    if (event?.activeLabel !== undefined) {
      const data = chartData.find((d) => d.idx === Number(event.activeLabel)) ?? chartData[event.activeLabel];
      console.log({ data });
      if (data) {
        setSelectedEvent(data);
        setPautasModalOpen(true);
      }
    }
  };
  
  return (
    <>
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={onClose}
      />
      {/* Modal */}
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[85vh] overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div
          className={`p-4 border-b ${colorClasses[colorScheme].border} ${colorClasses[colorScheme].bg}`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-lg bg-gradient-to-br ${colorClasses[colorScheme].gradient} flex items-center justify-center shadow-md`}
              >
                {isElectric ? (
                  <Zap className="w-5 h-5 text-white" />
                ) : (
                  <Cog className="w-5 h-5 text-white" />
                )}
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                  Código: <span className="font-mono">{codItem.cod}</span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full ${isElectric ? "bg-amber-200 text-amber-800" : "bg-cyan-200 text-cyan-800"}`}
                  >
                    {isElectric ? "Eléctrico" : "Mecánico"}
                  </span>
                </h2>
                <p className="text-xs text-slate-500">
                  {codItem.cuerpo && (
                    <span className="font-medium text-slate-600">
                      Cuerpo: {codItem.cuerpo} •{" "}
                    </span>
                  )}
                  {sortedEvents.length} eventos registrados
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-white/50 transition-colors"
            >
              <X className="w-5 h-5 text-slate-500" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 overflow-y-auto max-h-[calc(85vh-80px)]">
          {/* KPIs del código */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <span className="text-xs text-slate-500 block mb-1">
                Total Eventos
              </span>
              <span className="text-xl font-bold text-slate-800">
                {sortedEvents.length}
              </span>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <span className="text-xs text-slate-500 block mb-1">
                Tiempo Total
              </span>
              <span className="text-xl font-bold text-slate-800">
                {formatHours(totalTiempo)}
              </span>
              <span className="text-xs text-slate-400 ml-1">h</span>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <span className="text-xs text-slate-500 block mb-1">
                Promedio
              </span>
              <span className="text-xl font-bold text-slate-800">
                {formatHours(promedioTiempo)}
              </span>
              <span className="text-xs text-slate-400 ml-1">h/evento</span>
            </div>
          </div>

          {/* Tarjetas de Tendencias */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
            {/* Tendencia de Frecuencia */}
            <div
              className={`rounded-lg p-3 border ${
                frequencyTrend === "increasing"
                  ? "bg-rose-50 border-rose-200"
                  : frequencyTrend === "decreasing"
                    ? "bg-emerald-50 border-emerald-200"
                    : "bg-slate-50 border-slate-200"
              }`}
            >
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle className="w-4 h-4 text-slate-500" />
                <span className="text-xs font-semibold text-slate-700">
                  Tendencia de Frecuencia
                </span>
                <span className="text-[10px] text-slate-400 ml-auto">
                  (3 meses)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <FrequencyTrendIcon
                  className={`w-6 h-6 ${
                    frequencyTrend === "increasing"
                      ? "text-rose-500"
                      : frequencyTrend === "decreasing"
                        ? "text-emerald-500"
                        : "text-slate-400"
                  }`}
                />
                <span
                  className={`text-2xl font-bold ${
                    frequencyTrend === "increasing"
                      ? "text-rose-600"
                      : frequencyTrend === "decreasing"
                        ? "text-emerald-600"
                        : "text-slate-600"
                  }`}
                >
                  {Math.abs(frequencyPercentChange).toFixed(0)}%
                </span>
                <span
                  className={`text-sm ${
                    frequencyTrend === "increasing"
                      ? "text-rose-500"
                      : frequencyTrend === "decreasing"
                        ? "text-emerald-500"
                        : "text-slate-400"
                  }`}
                >
                  {frequencyTrend === "increasing"
                    ? "Aumentando"
                    : frequencyTrend === "decreasing"
                      ? "Disminuyendo"
                      : "Estable"}
                </span>
              </div>
              <p className="text-[10px] text-slate-400 mt-1">
                Cantidad de fallas por semana
              </p>
            </div>

            {/* Tendencia de Duración */}
            <div
              className={`rounded-lg p-3 border ${
                durationTrend === "increasing"
                  ? "bg-rose-50 border-rose-200"
                  : durationTrend === "decreasing"
                    ? "bg-emerald-50 border-emerald-200"
                    : "bg-slate-50 border-slate-200"
              }`}
            >
              <div className="flex items-center gap-2 mb-2">
                <Clock className="w-4 h-4 text-slate-500" />
                <span className="text-xs font-semibold text-slate-700">
                  Tendencia de Duración
                </span>
                <span className="text-[10px] text-slate-400 ml-auto">
                  (3 meses)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <DurationTrendIcon
                  className={`w-6 h-6 ${
                    durationTrend === "increasing"
                      ? "text-rose-500"
                      : durationTrend === "decreasing"
                        ? "text-emerald-500"
                        : "text-slate-400"
                  }`}
                />
                <span
                  className={`text-2xl font-bold ${
                    durationTrend === "increasing"
                      ? "text-rose-600"
                      : durationTrend === "decreasing"
                        ? "text-emerald-600"
                        : "text-slate-600"
                  }`}
                >
                  {Math.abs(durationPercentChange).toFixed(0)}%
                </span>
                <span
                  className={`text-sm ${
                    durationTrend === "increasing"
                      ? "text-rose-500"
                      : durationTrend === "decreasing"
                        ? "text-emerald-500"
                        : "text-slate-400"
                  }`}
                >
                  {durationTrend === "increasing"
                    ? "Aumentando"
                    : durationTrend === "decreasing"
                      ? "Disminuyendo"
                      : "Estable"}
                </span>
              </div>
              <p className="text-[10px] text-slate-400 mt-1">
                Tiempo de cada falla (horas)
              </p>
            </div>
          </div>
          <p className="text-[10px] text-slate-400 text-center mb-4">
            Basado en {historicalCount} eventos históricos
          </p>

          {/* Rango de fechas y min/max */}
          <div className="flex flex-wrap gap-4 mb-4 text-xs text-slate-500">
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              <span>
                Primer evento:{" "}
                <strong className="text-slate-700">
                  {formatDateFull(primerEvento)}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              <span>
                Último evento:{" "}
                <strong className="text-slate-700">
                  {formatDateFull(ultimoEvento)}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>
                Rango:{" "}
                <strong className="text-slate-700">
                  {formatHours(minTiempo)}h - {formatHours(maxTiempo)}h
                </strong>
              </span>
            </div>
          </div>

          {/* Gráfico de timeline */}
          {chartData.length > 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-4 mb-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-blue-500" />
                  Línea de Tiempo - Duración por Evento
                </h3>
                <div className="flex items-center gap-3 text-xs">
                  <div className="flex items-center gap-1">
                    <div
                      className="w-3 h-3 rounded"
                      style={{ backgroundColor: chartColor }}
                    />
                    <span className="text-slate-500">Duración</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <div
                      className="w-3 h-0.5"
                      style={{ backgroundColor: durationTrendColor }}
                    />
                    <span className="text-slate-500">Tendencia</span>
                  </div>
                </div>
              </div>
              <ResponsiveContainer width="100%" height={250}>
                <AreaChart
                  data={chartData}
                  margin={{ top: 10, right: 20, left: 0, bottom: 0 }}
                  onClick={handleClick}
                >
                  <defs>
                    <linearGradient
                      id={`colorTiempo-${codItem.cod}`}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                      tooltiptype="none"
                    >
                      <stop
                        offset="5%"
                        stopColor={chartColor}
                        stopOpacity={0.3}
                      />
                      <stop
                        offset="95%"
                        stopColor={chartColor}
                        stopOpacity={0}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="idx"
                    tick={{ fontSize: 10, fill: "#64748b" }}
                    axisLine={{ stroke: "#e2e8f0" }}
                    type="category"
                    tickFormatter={(value) => {
                      const event = chartData.find((d) => d.idx === value);
                      return event ? event.fecha : value;
                    }}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: "#64748b" }}
                    tickLine={false}
                    axisLine={{ stroke: "#e2e8f0" }}
                    unit=" h"
                  />
                  <RechartsTooltip
                    contentStyle={{
                      fontSize: 11,
                      borderRadius: 8,
                      border: "1px solid #f0e4e2",
                      boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                    }}
                    formatter={(value, name) => {
                      if (name === "trendValue") return [null, null];
                      return [formatHours(value) + " h", "Duración"];
                    }}
                    labelFormatter={(label) => {
                      const event = chartData.find((d) => d.idx === label);
                      return event
                        ? `${event.fecha} (${event.ini} - ${event.fin})`
                        : label;
                    }}
                  />
                  {/* Línea de tendencia - renderizada primero (detrás) sin capturar eventos */}
                  {chartData.length >= 2 && (
                    <Line
                      type="monotone"
                      dataKey="trendValue"
                      stroke={durationTrendColor}
                      strokeWidth={2}
                      strokeDasharray="5 5"
                      dot={false}
                      activeDot={false}
                      isAnimationActive={false}
                      style={{ pointerEvents: "none" }}
                    />
                  )}
                  <Area
                    type="monotone"
                    dataKey="tiempo"
                    stroke={chartColor}
                    strokeWidth={2}
                    fillOpacity={1}
                    fill={`url(#colorTiempo-${codItem.cod})`}
                    dot={{ fill: chartColor, strokeWidth: 2, r: 4 }}
                    activeDot={{ r: 7, strokeWidth: 2, fill: "#ef4444" }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="bg-slate-50 rounded-xl border border-slate-200 p-8 text-center mb-4">
              <Activity className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm text-slate-400">
                Sin datos suficientes para el gráfico
              </p>
            </div>
          )}

          {/* Tabla de eventos del código */}
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-500" />
              Historial de Eventos
            </h3>
            <div className="overflow-x-auto max-h-48 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-white z-10">
                  <tr className="border-b border-slate-200">
                    <th className="text-left py-2 px-2 text-slate-500 font-medium">
                      Fecha
                    </th>
                    <th className="text-left py-2 px-2 text-slate-500 font-medium">
                      Descripción
                    </th>
                    <th className="text-center py-2 px-2 text-slate-500 font-medium">
                      Hora
                    </th>
                    <th className="text-right py-2 px-2 text-slate-500 font-medium">
                      Duración
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedEvents.map((event, idx) => (
                    <tr
                      key={idx}
                      className="border-b border-slate-100 hover:bg-slate-50"
                    >
                      <td className="py-2 px-2 text-slate-600">
                        {event.date?.toLocaleDateString("es-ES", {
                          day: "2-digit",
                          month: "short",
                        }) || "-"}
                      </td>
                      <td
                        className="py-2 px-2 text-slate-600 max-w-[200px] truncate"
                        title={event.descripcion}
                      >
                        {event.descripcion || "-"}
                      </td>
                      <td className="py-2 px-2 text-center text-slate-500 font-mono">
                        {event.ini?.slice(0, 5) || "-"} -{" "}
                        {event.fin?.slice(0, 5) || "-"}
                      </td>
                      <td className="py-2 px-2 text-right font-semibold text-slate-700">
                        {formatHours(event.tiempo_h)} h
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
    <PautasModal
      isOpen={pautasModalOpen}
      onClose={() => setPautasModalOpen(false)}
      eventData={selectedEvent}
      codItem={codItem}
    />
    </>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPONENTE DE TABLA POR CÓDIGO
// ═══════════════════════════════════════════════════════════════════════════════

function CodTable({ data, onRowClick }) {
  const [sortConfig, setSortConfig] = useState({ key: "fallas", direction: "desc" });

  if (!data || data.length === 0) {
    return (
      <div className="text-center py-6 text-slate-400 text-sm">
        Sin datos de fallas por código
      </div>
    );
  }

  const sortedData = [...data].sort((a, b) => {
    const aVal = a[sortConfig.key];
    const bVal = b[sortConfig.key];
    if (sortConfig.direction === "asc") {
      return typeof aVal === "string" ? aVal.localeCompare(bVal) : aVal - bVal;
    }
    return typeof aVal === "string" ? bVal.localeCompare(aVal) : bVal - aVal;
  });

  const maxFallas = Math.max(...data.map((d) => d.fallas));

  const handleSort = (key) => {
    setSortConfig((prev) => ({
      key,
      direction: prev.key === key && prev.direction === "desc" ? "asc" : "desc",
    }));
  };
  const SortHeader = ({ label, sortKey, align = "left" }) => (
    <th
      onClick={() => handleSort(sortKey)}
      className={`text-${align} py-2 px-2 text-slate-500 font-medium cursor-pointer hover:text-slate-700 select-none`}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sortConfig.key === sortKey ? (
          sortConfig.direction === "desc" ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-30" />
        )}
      </span>
    </th>
  );

  return (
    <div className="overflow-x-auto max-h-80 overflow-y-auto">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-white z-10">
          <tr className="border-b border-slate-200">
            <SortHeader label="Código" sortKey="cod" />
            <SortHeader label="Tipo" sortKey="tipo" />
            <SortHeader label="Cuerpo" sortKey="cuerpo" />
            <SortHeader label="Fallas" sortKey="fallas" align="right" />
            <SortHeader label="Tiempo Total" sortKey="tiempoTotal" align="right" />
            <SortHeader label="Promedio" sortKey="tiempoPromedio" align="right" />
            <th className="py-2 px-2 text-slate-500 font-medium w-24">Frecuencia</th>
          </tr>
        </thead>
        <tbody>
          {sortedData.map((item, idx) => {
            const barWidth = maxFallas > 0 ? (item.fallas / maxFallas) * 100 : 0;
            const isElectric = item.tipo === "FE";

            return (
              <tr 
                key={`${item.cod}-${idx}`} 
                className="border-b border-slate-100 hover:bg-slate-50 transition-colors cursor-pointer"
                onClick={() => onRowClick?.(item)}
              >
                <td className="py-2 px-2 font-mono font-semibold text-slate-700">{item.cod}</td>
                <td className="py-2 px-2">
                  <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${isElectric ? "bg-amber-100 text-amber-700" : "bg-cyan-100 text-cyan-700"}`}>
                    {isElectric ? <Zap className="w-3 h-3" /> : <Cog className="w-3 h-3" />}
                    {isElectric ? "Elec" : "Mec"}
                  </span>
                </td>
                <td className="py-2 px-2 text-slate-600 max-w-[120px] truncate" title={item.cuerpo || "-"}>{item.cuerpo || "-"}</td>
                <td className="py-2 px-2 text-right font-semibold text-slate-700">{item.fallas}</td>
                <td className="py-2 px-2 text-right text-slate-600">{formatHours(item.tiempoTotal)} h</td>
                <td className="py-2 px-2 text-right text-slate-600">{formatHours(item.tiempoPromedio)} h</td>
                <td className="py-2 px-2">
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${isElectric ? "bg-amber-400" : "bg-cyan-400"}`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPONENTE DE EVENTOS RECIENTES
// ═══════════════════════════════════════════════════════════════════════════════

function RecentEventsTable({ events, showMachine = false }) {
  const [sortConfig, setSortConfig] = useState({ key: "date", direction: "desc" });

  if (!events || events.length === 0) {
    return (
      <div className="text-center py-6 text-slate-400 text-sm">
        Sin eventos recientes
      </div>
    );
  }

  const formatDate = (date) => {
    if (!date) return "-";
    return date.toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
  };

  const sortedEvents = [...events].sort((a, b) => {
    let aVal = a[sortConfig.key];
    let bVal = b[sortConfig.key];
    
    // Handle date comparison
    if (sortConfig.key === "date") {
      aVal = aVal?.getTime() || 0;
      bVal = bVal?.getTime() || 0;
    }
    
    if (sortConfig.direction === "asc") {
      return typeof aVal === "string" ? (aVal || "").localeCompare(bVal || "") : aVal - bVal;
    }
    return typeof aVal === "string" ? (bVal || "").localeCompare(aVal || "") : bVal - aVal;
  });

  const handleSort = (key) => {
    setSortConfig((prev) => ({
      key,
      direction: prev.key === key && prev.direction === "desc" ? "asc" : "desc",
    }));
  };

  const SortHeader = ({ label, sortKey, align = "left" }) => (
    <th
      onClick={() => handleSort(sortKey)}
      className={`text-${align} py-2 px-2 text-slate-500 font-medium cursor-pointer hover:text-slate-700 select-none`}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sortConfig.key === sortKey ? (
          sortConfig.direction === "desc" ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-30" />
        )}
      </span>
    </th>
  );

  return (
    <div className="overflow-x-auto max-h-64 overflow-y-auto">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-white z-10">
          <tr className="border-b border-slate-200">
            <SortHeader label="Fecha" sortKey="date" />
            {showMachine && <SortHeader label="Máquina" sortKey="maq" />}
            <SortHeader label="Código" sortKey="cod" />
            <SortHeader label="Cuerpo" sortKey="cuerpo" />
            <SortHeader label="Descripción" sortKey="descripcion" />
            <th className="text-center py-2 px-2 text-slate-500 font-medium">Hora</th>
            <SortHeader label="Tiempo" sortKey="tiempo_h" align="right" />
          </tr>
        </thead>
        <tbody>
          {sortedEvents.map((event, idx) => {
            const isElectric = event.tipo === "FE";
            return (
              <tr key={idx} className="border-b border-slate-100 hover:bg-slate-50 transition-colors">
                <td className="py-2 px-2 text-slate-600">{formatDate(event.date)}</td>
                {showMachine && <td className="py-2 px-2 font-medium text-slate-700">{event.maq}</td>}
                <td className="py-2 px-2">
                  <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-mono ${isElectric ? "bg-amber-100 text-amber-700" : "bg-cyan-100 text-cyan-700"}`}>
                    {event.cod}
                  </span>
                </td>
                <td className="py-2 px-2 text-slate-600 max-w-[100px] truncate" title={event.cuerpo || "-"}>
                  {event.cuerpo || "-"}
                </td>
                <td className="py-2 px-2 text-slate-600 max-w-[200px] truncate" title={event.descripcion}>
                  {event.descripcion || "-"}
                </td>
                <td className="py-2 px-2 text-center text-slate-500 font-mono">
                  {event.ini?.slice(0, 5)} - {event.fin?.slice(0, 5)}
                </td>
                <td className="py-2 px-2 text-right font-semibold text-slate-700">{formatHours(event.tiempo_h)} h</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// GRÁFICOS CON RECHARTS
// ═══════════════════════════════════════════════════════════════════════════════

function Top5FallasChart({ data }) {
  const top5 = data
    .sort((a, b) => b.fallas - a.fallas)
    .slice(0, 5)
    .map((d) => ({ name: d.cod, fallas: d.fallas, tipo: d.tipo }));

  if (top5.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-slate-400 text-sm">
        Sin datos
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={top5} layout="vertical" margin={{ top: 5, right: 30, left: 40, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis type="number" tick={{ fontSize: 11, fill: "#64748b" }} />
        <YAxis dataKey="name" type="category" tick={{ fontSize: 11, fill: "#64748b" }} width={60} />
        <RechartsTooltip
          contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #e2e8f0" }}
          formatter={(value, name) => [`${value} fallas`, "Cantidad"]}
        />
        <Bar dataKey="fallas" radius={[0, 4, 4, 0]}>
          {top5.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={CHART_COLORS.fallas[index % CHART_COLORS.fallas.length]} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function Top5TiempoChart({ data }) {
  const top5 = data
    .sort((a, b) => b.tiempoTotal - a.tiempoTotal)
    .slice(0, 5)
    .map((d) => ({ name: d.cod, tiempo: Number(d.tiempoTotal.toFixed(2)), tipo: d.tipo }));

  if (top5.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-slate-400 text-sm">
        Sin datos
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={top5} layout="vertical" margin={{ top: 5, right: 30, left: 40, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis type="number" tick={{ fontSize: 11, fill: "#64748b" }} unit=" h" />
        <YAxis dataKey="name" type="category" tick={{ fontSize: 11, fill: "#64748b" }} width={60} />
        <RechartsTooltip
          contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #e2e8f0" }}
          formatter={(value, name) => [`${value} h`, "Tiempo"]}
        />
        <Bar dataKey="tiempo" radius={[0, 4, 4, 0]}>
          {top5.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={CHART_COLORS.tiempo[index % CHART_COLORS.tiempo.length]} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPONENTE PRINCIPAL
// ═══════════════════════════════════════════════════════════════════════════════

export default function Maquinas() {
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [machineData, setMachineData] = useState(null);
  const [selectedMachine, setSelectedMachine] = useState("TODAS");
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [error, setError] = useState(null);
  const [chartFilter, setChartFilter] = useState("all"); // "all" | "FE" | "FM"
  const [availableYears, setAvailableYears] = useState([new Date().getFullYear()]);
  const [selectedCod, setSelectedCod] = useState(null); // Código seleccionado para modal
  const [historicalEvents, setHistoricalEvents] = useState([]); // Eventos de 3 meses para tendencia

  const loadData = async (maq, month, year) => {
    // Solo mostrar loading completo en carga inicial
    if (!machineData) {
      setLoading(true);
    } else {
      setIsRefreshing(true);
    }
    setError(null);
    try {
      const folderKey = "mantenimiento";
      const handle = await getHandle(folderKey);
      if (handle) await loadFromHandle(handle, folderKey);
      
      // Cargar años disponibles
      const years = await getAvailableYears(folderKey);
      if (years.length > 0) {
        setAvailableYears(years);
        // Si el año seleccionado no está disponible, usar el más reciente
        if (!years.includes(year)) {
          year = years[0];
          setSelectedYear(year);
        }
      }
      
      // Cargar datos del mes actual
      const data = await getMachineDetailData(folderKey, maq, month, year);
      setMachineData(data);
      // Cargar datos históricos (3 meses para tendencia)
      const allHistoricalEvents = [...(data.recentEvents || [])];
      
      // Calcular y cargar 2 meses anteriores
      for (let i = 1; i <= 2; i++) {
        let prevMonth = month - i;
        let prevYear = year;
        if (prevMonth < 0) {
          prevMonth += 12;
          prevYear -= 1;
        }
        
        try {
          const prevData = await getMachineDetailData(folderKey, maq, prevMonth, prevYear);
          if (prevData.recentEvents) {
            allHistoricalEvents.push(...prevData.recentEvents);
          }
        } catch (err) {
          // Ignorar errores de datos históricos no disponibles
          console.log(`Sin datos históricos para ${MONTHS[prevMonth]} ${prevYear}`);
        }
      }
      
      setHistoricalEvents(allHistoricalEvents);
    } catch (err) {
      console.error("Error al cargar datos de máquina:", err);
      setError("Error cargando datos. Vuelve a seleccionar la carpeta en Inicio.");
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadData(selectedMachine, selectedMonth, selectedYear);
  }, [selectedMachine, selectedMonth, selectedYear]);

  const handleMachineChange = (e) => {
    setSelectedMachine(e.target.value);
  };

  const handleMonthChange = (e) => {
    setSelectedMonth(Number(e.target.value));
  };

  const handleYearChange = (e) => {
    setSelectedYear(Number(e.target.value));
  };

  // Obtener etiqueta del período seleccionado
  const getPeriodLabel = () => {
    return `${MONTHS[selectedMonth]} ${selectedYear}`;
  };

  // Obtener nombre amigable de la máquina
  const getMachineLabel = () => {
    return selectedMachine === "TODAS" ? "Todas las máquinas" : selectedMachine;
  };

  // Loading state (solo para carga inicial)
  if (loading && !machineData) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-50 to-blue-50/30">
        <div className="flex flex-col items-center gap-3">
          <div className="relative w-12 h-12">
            <div className="w-12 h-12 rounded-full border-3 border-blue-100" />
            <div className="absolute inset-0 w-12 h-12 rounded-full border-3 border-transparent border-t-blue-500 animate-spin" />
            <Cpu className="absolute inset-0 m-auto w-5 h-5 text-blue-500" />
          </div>
          <p className="text-sm font-medium text-slate-600">Cargando datos de {getMachineLabel()}...</p>
        </div>
      </div>
    );
  }

  // Error state
  if (error) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-50 to-rose-50/30 p-4">
        <div className="bg-white rounded-xl shadow-md border border-rose-100 p-5 max-w-sm text-center">
          <AlertCircle className="w-10 h-10 text-rose-500 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-800 mb-1">Error al cargar</h3>
          <p className="text-sm text-slate-600 mb-4">{error}</p>
          <button
            onClick={() => loadData(selectedMachine, selectedMonth, selectedYear)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-blue-500 to-cyan-500 text-white text-sm font-medium rounded-lg hover:from-blue-600 hover:to-cyan-600 transition-all"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </button>
        </div>
      </div>
    );
  }

  // No data state
  if (!machineData || machineData.totals.incident_count === 0) {
    return (
      <div className="w-full min-h-full p-3 md:p-4 bg-gradient-to-br from-slate-50 via-blue-50/20 to-cyan-50/30">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-cyan-500 flex items-center justify-center shadow-md">
              <Cpu className="w-4.5 h-4.5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-800 leading-tight">Detalle de Máquina</h1>
              <p className="text-xs text-slate-500">Análisis por cuerpo - {getPeriodLabel()}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <select
                value={selectedMonth}
                onChange={handleMonthChange}
                className="pl-3 pr-7 py-2 text-sm rounded-lg bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 cursor-pointer appearance-none"
              >
                {MONTHS.map((month, idx) => (
                  <option key={idx} value={idx}>{month}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            </div>
            <div className="relative">
              <select
                value={selectedYear}
                onChange={handleYearChange}
                className="pl-3 pr-7 py-2 text-sm rounded-lg bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 cursor-pointer appearance-none"
              >
                {availableYears.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            </div>
            <div className="relative">
              <select
                value={selectedMachine}
                onChange={handleMachineChange}
                className="pl-3 pr-8 py-2 text-sm rounded-lg bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 cursor-pointer appearance-none font-semibold"
              >
                {SUPPORTED_MACHINES.map((maq) => (
                  <option key={maq} value={maq}>{maq}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            </div>
          </div>
        </header>

        <div className="bg-white rounded-xl shadow-md border border-slate-200 p-5 text-center">
          <Cpu className="w-10 h-10 text-blue-500 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-800 mb-1">Sin datos para {getMachineLabel()}</h3>
          <p className="text-sm text-slate-600">No hay eventos registrados en {getPeriodLabel()}.</p>
        </div>
      </div>
    );
  }

  // Calculate KPIs
  const { totals, codStats, recentEvents } = machineData;
  const percentages = getPercentages(totals);
  const kpis = getReliabilityKpis(totals);
  const statusColor = getStatusColor(percentages.total);
  console.log("Datos de máquina:", machineData);
  return (
    <div className={`w-full min-h-full p-3 md:p-4 bg-gradient-to-br from-slate-50 via-blue-50/20 to-cyan-50/30 transition-opacity duration-300 ${isRefreshing ? 'opacity-60' : 'opacity-100'}`}>
      {/* HEADER */}
      <header className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-cyan-500 flex items-center justify-center shadow-md">
            {isRefreshing ? (
              <RefreshCw className="w-4.5 h-4.5 text-white animate-spin" />
            ) : (
              <Cpu className="w-4.5 h-4.5 text-white" />
            )}
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-800 leading-tight">Detalle de Máquina</h1>
            <p className="text-xs text-slate-500">Análisis por cuerpo - {getPeriodLabel()}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <select
              value={selectedMonth}
              onChange={handleMonthChange}
              className="pl-3 pr-7 py-2 text-sm rounded-lg bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 cursor-pointer appearance-none"
            >
              {MONTHS.map((month, idx) => (
                <option key={idx} value={idx}>{month}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          </div>
          <div className="relative">
            <select
              value={selectedYear}
              onChange={handleYearChange}
              className="pl-3 pr-7 py-2 text-sm rounded-lg bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 cursor-pointer appearance-none"
            >
              {availableYears.map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          </div>
          <div className="relative">
            <select
              value={selectedMachine}
              onChange={handleMachineChange}
              className="pl-3 pr-8 py-2 text-sm rounded-lg bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 cursor-pointer appearance-none font-semibold"
            >
              {SUPPORTED_MACHINES.map((maq) => (
                <option key={maq} value={maq}>{maq}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          </div>
        </div>
      </header>

      {/* NOMBRE DE MÁQUINA */}
      <div className={`mb-4 p-3 rounded-xl ${colorClasses[statusColor].bg} border ${colorClasses[statusColor].border}`}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-lg bg-gradient-to-br ${colorClasses[statusColor].gradient} flex items-center justify-center`}>
              <Cpu className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-800">{getMachineLabel()}</h2>
              <p className={`text-xs ${colorClasses[statusColor].accent}`}>{getPeriodLabel()}</p>
            </div>
          </div>
          <div className="text-right">
            <span className={`text-2xl font-bold ${colorClasses[statusColor].accent}`}>{formatPercent(percentages.total)}</span>
            <p className="text-xs text-slate-500">Indisponibilidad</p>
          </div>
        </div>
      </div>

      {/* KPIs PRINCIPALES */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <StatCard
          icon={AlertTriangle}
          label="Total Incidentes"
          value={totals.incident_count}
          color={statusColor}
          tooltip="Número total de fallas registradas"
        />
        <StatCard
          icon={Clock}
          label="Tiempo Indisp."
          value={formatHours(totals.h_indisponible_e + totals.h_indisponible_m)}
          subValue="horas"
          color="rose"
          tooltip="Tiempo total de indisponibilidad"
        />
        <StatCard
          icon={Timer}
          label="MTTR"
          value={formatHours(kpis.mttr)}
          subValue="h/falla"
          color="amber"
          tooltip="Tiempo promedio de reparación"
        />
        <StatCard
          icon={Activity}
          label="MTBF"
          value={formatHours(kpis.mtbf)}
          subValue="h/falla"
          color="emerald"
          tooltip="Tiempo promedio entre fallas"
        />
      </section>

      {/* DESGLOSE POR ESPECIALIDAD */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
        <SpecialtyMiniCard
          tipo="FE"
          downtime={totals.h_indisponible_e}
          incidents={totals.incidents_e}
          percent={percentages.e}
        />
        <SpecialtyMiniCard
          tipo="FM"
          downtime={totals.h_indisponible_m}
          incidents={totals.incidents_m}
          percent={percentages.m}
        />
      </section>

      {/* GRÁFICOS TOP 5 */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-3 mb-4">
        {/* Toggle de filtros */}
        <div className="lg:col-span-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-700">Top 5 Análisis</h3>
          <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1">
            <button
              onClick={() => setChartFilter("all")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                chartFilter === "all"
                  ? "bg-white text-slate-800 shadow-sm"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              Todo
            </button>
            <button
              onClick={() => setChartFilter("FE")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all flex items-center gap-1 ${
                chartFilter === "FE"
                  ? "bg-amber-500 text-white shadow-sm"
                  : "text-slate-500 hover:text-amber-600"
              }`}
            >
              <Zap className="w-3 h-3" /> Eléctrico
            </button>
            <button
              onClick={() => setChartFilter("FM")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all flex items-center gap-1 ${
                chartFilter === "FM"
                  ? "bg-cyan-500 text-white shadow-sm"
                  : "text-slate-500 hover:text-cyan-600"
              }`}
            >
              <Cog className="w-3 h-3" /> Mecánico
            </button>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <div className="flex items-center gap-2 mb-3">
            <Hash className="w-4 h-4 text-blue-500" />
            <h3 className="text-sm font-semibold text-slate-800">Top 5 Códigos por Fallas</h3>
            {chartFilter !== "all" && (
              <span className={`text-xs px-1.5 py-0.5 rounded ${chartFilter === "FE" ? "bg-amber-100 text-amber-700" : "bg-cyan-100 text-cyan-700"}`}>
                {chartFilter === "FE" ? "Eléctrico" : "Mecánico"}
              </span>
            )}
          </div>
          <Top5FallasChart data={chartFilter === "all" ? codStats : codStats.filter(d => d.tipo === chartFilter)} />
        </div>
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <div className="flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-violet-500" />
            <h3 className="text-sm font-semibold text-slate-800">Top 5 Códigos por Tiempo</h3>
            {chartFilter !== "all" && (
              <span className={`text-xs px-1.5 py-0.5 rounded ${chartFilter === "FE" ? "bg-amber-100 text-amber-700" : "bg-cyan-100 text-cyan-700"}`}>
                {chartFilter === "FE" ? "Eléctrico" : "Mecánico"}
              </span>
            )}
          </div>
          <Top5TiempoChart data={chartFilter === "all" ? codStats : codStats.filter(d => d.tipo === chartFilter)} />
        </div>
      </section>

      {/* TABLA DE FALLAS POR CÓDIGO */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 mb-4">
        <div className="flex items-center gap-2 mb-3">
          <TrendingUp className="w-4 h-4 text-cyan-500" />
          <h3 className="text-sm font-semibold text-slate-800">Detalle por Código (Cuerpo)</h3>
          {chartFilter !== "all" && (
            <span className={`text-xs px-1.5 py-0.5 rounded ${chartFilter === "FE" ? "bg-amber-100 text-amber-700" : "bg-cyan-100 text-cyan-700"}`}>
              {chartFilter === "FE" ? "Eléctrico" : "Mecánico"}
            </span>
          )}
          <span className="text-xs text-slate-400 ml-auto">
            {(chartFilter === "all" ? codStats : codStats.filter(d => d.tipo === chartFilter)).length} códigos registrados
          </span>
        </div>
        <CodTable 
          data={chartFilter === "all" ? codStats : codStats.filter(d => d.tipo === chartFilter)} 
          onRowClick={setSelectedCod}
        />
      </section>

      {/* EVENTOS RECIENTES */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
        <div className="flex items-center gap-2 mb-3">
          <AlertCircle className="w-4 h-4 text-rose-500" />
          <h3 className="text-sm font-semibold text-slate-800">Eventos del Período</h3>
          <span className="text-xs text-slate-400 ml-auto">{recentEvents.length} eventos en {getPeriodLabel()}</span>
        </div>
        <RecentEventsTable events={recentEvents} showMachine={selectedMachine === "TODAS"} />
      </section>

      {/* MODAL DE DETALLE DE CÓDIGO */}
      <CodeDetailModal
        isOpen={!!selectedCod}
        onClose={() => setSelectedCod(null)}
        codItem={selectedCod}
        events={recentEvents}
        historicalEvents={historicalEvents}
      />
    </div>
  );
}