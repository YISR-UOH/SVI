import { useEffect, useState, useRef, useCallback } from "react";
import { getHandle, loadFromHandle, getMaintenanceDashboardData, getMachineEvents, getMachinesByDate } from "@/utils/readFiles";
import {
  Wrench,
  Calendar,
  Clock,
  Zap,
  Cog,
  TrendingUp,
  TrendingDown,
  Minus,
  AlertCircle,
  RefreshCw,
  Activity,
  Timer,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
} from "lucide-react";

// ═══════════════════════════════════════════════════════════════════════════════
// UTILIDADES Y FORMATEADORES
// ═══════════════════════════════════════════════════════════════════════════════

const formatHours = (value) => Number(value || 0).toFixed(2);
const formatPercent = (value) => `${Number(value || 0).toFixed(2)}%`;
const formatHoursMetric = (value) => `${formatHours(value)} h`;

const capitalize = (str) => {
  if (!str) return "";
  return str.charAt(0).toUpperCase() + str.slice(1);
};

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

const getReliabilityKpisBySpecialty = (data) => {
  const hE = Number(data.h_indisponible_e || 0);
  const hM = Number(data.h_indisponible_m || 0);
  const hProg = Number(data.h_programada || 0);
  const incE = Number(data.incident_count_e || data.incidents_e || 0);
  const incM = Number(data.incident_count_m || data.incidents_m || 0);
  const totalInc = Number(data.incident_count || 0);

  // Si no hay conteos separados, estimar proporcionalmente
  const totalDown = hE + hM;
  const estimatedIncE = incE > 0 ? incE : (totalDown > 0 && totalInc > 0 ? Math.round((hE / totalDown) * totalInc) : 0);
  const estimatedIncM = incM > 0 ? incM : (totalDown > 0 && totalInc > 0 ? Math.round((hM / totalDown) * totalInc) : 0);

  return {
    e: {
      downtime: hE,
      percent: hProg > 0 ? (hE / hProg) * 100 : 0,
      mttr: estimatedIncE > 0 ? hE / estimatedIncE : 0,
      mtbf: estimatedIncE > 0 ? Math.max(hProg - hE, 0) / estimatedIncE : 0,
      incidents: estimatedIncE,
    },
    m: {
      downtime: hM,
      percent: hProg > 0 ? (hM / hProg) * 100 : 0,
      mttr: estimatedIncM > 0 ? hM / estimatedIncM : 0,
      mtbf: estimatedIncM > 0 ? Math.max(hProg - hM, 0) / estimatedIncM : 0,
      incidents: estimatedIncM,
    },
  };
};

const getStatusColor = (percent) => {
  if (percent <= 2.5) return "emerald";
  if (percent <= 2.75) return "orange";
  if (percent < 2.75) return "amber";
  return "rose";
};

const colorClasses = {
  emerald: { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-700", accent: "text-emerald-600", gradient: "from-emerald-500 to-teal-500" },
  cyan: { bg: "bg-cyan-50", border: "border-cyan-200", text: "text-cyan-700", accent: "text-cyan-600", gradient: "from-cyan-500 to-blue-500" },
  amber: { bg: "bg-amber-50", border: "border-amber-200", text: "text-amber-700", accent: "text-amber-600", gradient: "from-amber-500 to-orange-500" },
  rose: { bg: "bg-rose-50", border: "border-rose-200", text: "text-rose-700", accent: "text-rose-600", gradient: "from-rose-500 to-red-500" },
  orange: { bg: "bg-orange-50", border: "border-orange-200", text: "text-orange-700", accent: "text-orange-600", gradient: "from-orange-500 to-yellow-500" },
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
    <span className="relative inline-flex group">
      {children}
      <span className={`absolute ${pos[position]} pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-[100]`}>
        <span className="block px-2 py-1.5 text-xs font-medium text-white bg-slate-800 rounded-md shadow-lg whitespace-normal leading-snug w-max max-w-[200px]">
          {content}
        </span>
        <span className={`absolute w-0 h-0 border-4 ${arrow[position]}`} />
      </span>
    </span>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPONENTE PRINCIPAL
// ═══════════════════════════════════════════════════════════════════════════════

// Caché a nivel de módulo para persistir entre montajes del componente
let dashboardCache = null;

export default function Mantenimiento() {
  const [loading, setLoading] = useState(!dashboardCache);
  const [dashboard, setDashboard] = useState(dashboardCache);
  const [error, setError] = useState(null);
  const [selectedDate, setSelectedDate] = useState(null);
  const [machinesData, setMachinesData] = useState([]);
  const [loadingMachines, setLoadingMachines] = useState(false);
  const hasLoadedOnce = useRef(!!dashboardCache);

  const loadData = useCallback(async (forceRefresh = false) => {
    // Si ya tenemos datos en caché y no es forzado, usarlos
    if (!forceRefresh && dashboardCache) {
      setDashboard(dashboardCache);
      setLoading(false);
      return;
    }
    
    if (!hasLoadedOnce.current) {
      setLoading(true);
    }
    setError(null);
    
    try {
      const folderKey = "mantenimiento";
      const handle = await getHandle(folderKey);
      if (handle) await loadFromHandle(handle, folderKey);
      const data = await getMaintenanceDashboardData(folderKey);
      
      // Guardar en caché
      dashboardCache = data;
      setDashboard(data);
      hasLoadedOnce.current = true;
    } catch (err) {
      console.error("Error al inicializar Mantenimiento:", err);
      setError("Error cargando archivos. Vuelve a seleccionar la carpeta en Inicio.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  if (loading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-50 to-blue-50/30">
        <div className="flex flex-col items-center gap-3">
          <div className="relative w-12 h-12">
            <div className="w-12 h-12 rounded-full border-3 border-blue-100" />
            <div className="absolute inset-0 w-12 h-12 rounded-full border-3 border-transparent border-t-blue-500 animate-spin" />
            <Wrench className="absolute inset-0 m-auto w-5 h-5 text-blue-500" />
          </div>
          <p className="text-sm font-medium text-slate-600">Cargando datos...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-50 to-rose-50/30 p-4">
        <div className="bg-white rounded-xl shadow-md border border-rose-100 p-5 max-w-sm text-center">
          <AlertCircle className="w-10 h-10 text-rose-500 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-800 mb-1">Error al cargar</h3>
          <p className="text-sm text-slate-600 mb-4">{error}</p>
          <button onClick={() => loadData(true)} className="inline-flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-blue-500 to-cyan-500 text-white text-sm font-medium rounded-lg hover:from-blue-600 hover:to-cyan-600 transition-all">
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </button>
        </div>
      </div>
    );
  }

  if (!dashboard?.latest) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-50 to-blue-50/30 p-4">
        <div className="bg-white rounded-xl shadow-md border border-slate-200 p-5 max-w-sm text-center">
          <Wrench className="w-10 h-10 text-blue-500 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-800 mb-1">Sin datos</h3>
          <p className="text-sm text-slate-600">Selecciona una carpeta de mantenimiento en Inicio.</p>
        </div>
      </div>
    );
  }

  // Usar la fecha seleccionada o la última disponible
  const currentDate = selectedDate || dashboard.latest.date;
  const selectedYear = currentDate.getFullYear();
  const selectedMonth = currentDate.getMonth();

  // Helper para calcular totales de un conjunto de filas
  const calculateTotals = (rows) => rows.reduce(
    (acc, row) => ({
      h_indisponible_e: acc.h_indisponible_e + Number(row.h_indisponible_e || 0),
      h_indisponible_m: acc.h_indisponible_m + Number(row.h_indisponible_m || 0),
      incident_count: acc.incident_count + Number(row.incident_count || 0),
      h_programada: acc.h_programada + Number(row.h_programada || 0),
    }),
    { h_indisponible_e: 0, h_indisponible_m: 0, incident_count: 0, h_programada: 0 }
  );

  // Calcular datos del día seleccionado
  const dayKey = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}-${String(currentDate.getDate()).padStart(2, "0")}`;
  // fecha_key formato DD_MM_YYYY para queries
  const fechaKeyForQuery = `${String(currentDate.getDate()).padStart(2, "0")}_${String(currentDate.getMonth() + 1).padStart(2, "0")}_${currentDate.getFullYear()}`;
  const dayData = dashboard.dailyRows.find(row => {
    const rowKey = `${row.date.getFullYear()}-${String(row.date.getMonth() + 1).padStart(2, "0")}-${String(row.date.getDate()).padStart(2, "0")}`;
    return rowKey === dayKey;
  }) || { h_indisponible_e: 0, h_indisponible_m: 0, incident_count: 0, h_programada: 0, date: currentDate };

  // Calcular datos del mes seleccionado
  const monthRows = dashboard.dailyRows.filter(
    row => row.date.getFullYear() === selectedYear && row.date.getMonth() === selectedMonth
  );
  const monthTotals = calculateTotals(monthRows);

  // Calcular datos del año seleccionado
  const yearRows = dashboard.dailyRows.filter(row => row.date.getFullYear() === selectedYear);
  const yearTotals = calculateTotals(yearRows);

  // Obtener rango de fechas disponibles
  const availableDates = dashboard.dailyRows.map(r => r.date).sort((a, b) => a - b);
  const minDate = availableDates[0];
  const maxDate = availableDates[availableDates.length - 1];

  const handleDateChange = async (e) => {
    const [year, month, day] = e.target.value.split("-").map(Number);
    const newDate = new Date(year, month - 1, day);
    setSelectedDate(newDate);
    
    // Cargar máquinas para la nueva fecha (formato DD_MM_YYYY)
    const newFechaKey = `${String(day).padStart(2, "0")}_${String(month).padStart(2, "0")}_${year}`;
    setLoadingMachines(true);
    try {
      const machines = await getMachinesByDate("mantenimiento", newFechaKey);
      setMachinesData(machines);
    } catch (err) {
      console.error("Error cargando máquinas:", err);
      setMachinesData([]);
    } finally {
      setLoadingMachines(false);
    }
  };

  const formatDateForInput = (date) => {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };

  // Calcular los últimos 3 meses desde la fecha seleccionada (considerando cambio de año)
  const trendMonths = [];
  for (let i = 2; i >= 0; i--) {
    const d = new Date(selectedYear, selectedMonth - i, 1);
    trendMonths.push({ year: d.getFullYear(), month: d.getMonth() });
  }

  const monthlyTrend = trendMonths.map(({ year, month }) => {
    const rows = dashboard.dailyRows.filter(
      (row) => row.date.getFullYear() === year && row.date.getMonth() === month
    );
    const totals = calculateTotals(rows);
    return {
      year,
      month,
      monthLabel: capitalize(new Date(year, month, 1).toLocaleDateString("es-ES", { month: "short" })),
      ...getPercentages(totals),
      ...getReliabilityKpis(totals),
    };
  }).map((item, idx, results) => {
    const prev = results[idx - 1];
    return { ...item, deltaTotal: prev ? item.total - prev.total : null };
  });

  return (
    <div className="w-full min-h-full p-3 md:p-4 bg-gradient-to-br from-slate-50 via-blue-50/20 to-cyan-50/30">
      {/* HEADER COMPACTO */}
      <header className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-cyan-500 flex items-center justify-center shadow-md">
            <Wrench className="w-4.5 h-4.5 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-800 leading-tight">Mantenimiento</h1>
            <p className="text-xs text-slate-500">Disponibilidad y confiabilidad</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="relative">
            <input
              type="date"
              value={formatDateForInput(currentDate)}
              min={minDate ? formatDateForInput(minDate) : undefined}
              max={maxDate ? formatDateForInput(maxDate) : undefined}
              onChange={handleDateChange}
              className="pl-7 pr-2 py-1.5 text-xs rounded-lg bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 cursor-pointer"
            />
            <Calendar className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-blue-500 pointer-events-none" />
          </div>
        </div>
      </header>

      {/* TARJETAS UNIFICADAS POR PERÍODO */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-3 mb-3">
        <UnifiedPeriodCard
          period="day"
          date={currentDate}
          totals={dayData}
          color="blue"
        />
        <UnifiedPeriodCard
          period="month"
          date={currentDate}
          totals={monthTotals}
          color="cyan"
        />
        <UnifiedPeriodCard
          period="year"
          date={currentDate}
          totals={yearTotals}
          color="teal"
        />
      </section>

      {/* TENDENCIA + MÁQUINAS */}
      <div className="grid grid-cols-1 gap-2">
        {/* TENDENCIA MENSUAL */}
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-3">
          <div className="flex items-center gap-2 mb-2">
            <TrendingUp className="w-4 h-4 text-violet-500" />
            <h2 className="text-sm font-semibold text-slate-800">Tendencia</h2>
            <span className="text-xs text-slate-400">Últimos 3 meses</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {monthlyTrend.map((item, idx) => (
              <TrendCard key={`${item.year}-${item.month}`} data={item} isLatest={idx === monthlyTrend.length - 1} />
            ))}
          </div>
        </section>

        {/* DETALLE POR MÁQUINA */}
          {loadingMachines ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="w-5 h-5 text-blue-500 animate-spin" />
              <span className="ml-2 text-sm text-slate-500">Cargando máquinas...</span>
            </div>
          ) : (
            <div className="space-y-2">
              {(selectedDate && machinesData.length > 0 ? machinesData : dashboard.latestByMachine).map((row) => (
                <MachineRow
                  key={row.maq}
                  data={row}
                  fechaKey={fechaKeyForQuery}
                  currentDate={currentDate}
                  dailyRowsByMachine={dashboard.dailyRowsByMachine}
                />
              ))}
              {selectedDate && machinesData.length === 0 && !loadingMachines && (
                <p className="text-xs text-slate-500 text-center py-4">Sin datos de máquinas para esta fecha</p>
              )}
            </div>
          )}

      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPONENTES COMPACTOS
// ═══════════════════════════════════════════════════════════════════════════════

function UnifiedPeriodCard({ period, date, totals, color }) {
  const gradients = { blue: "from-blue-500 to-blue-600", cyan: "from-cyan-500 to-cyan-600", teal: "from-teal-500 to-teal-600" };
  const getPeriodLabel = () => {
    if (period === "day") {
      return capitalize(date.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
    } else if (period === "month") {
      return capitalize(date.toLocaleDateString("es-ES", { month: "long", year: "numeric" }));
    }
    return date.getFullYear().toString();
  };

  const percentages = getPercentages(totals);
  const kpis = getReliabilityKpis(totals);
  const bySpecialty = getReliabilityKpisBySpecialty(totals);
  const statusColor = getStatusColor(percentages.total);
  const colors = colorClasses[statusColor];

  return (
    <div className="relative bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Header con gradiente */}
      <div className={`bg-gradient-to-r ${gradients[color]} px-3 py-2`}>
        <p className="text-xs font-semibold text-white/80">
          {period === "day" ? "Día" : period === "month" ? "Mes" : "Año"}
        </p>
        <p className="text-sm font-bold text-white truncate">
          {getPeriodLabel()}
        </p>
      </div>

      <div className="p-3 space-y-2">
        {/* KPIs Globales de Planta */}
        <div className="flex gap-1.5 items-stretch">
          {/* Indisponibilidad */}
          <div className={`flex-[2] rounded-lg p-2 ${colors.bg} text-center flex flex-col justify-center`}>
            <p className="text-[11px] text-slate-500 mb-0.5">Indisponibilidad</p>
            <div className="flex items-baseline justify-center gap-0.5">
              <span className={`text-lg font-bold ${colors.accent}`}>
                {percentages.total.toFixed(2)}
              </span>
              <span className={`text-xs ${colors.text}`}>%</span>
            </div>
          </div>
          {/* MTTR */}
          <Tooltip content="MTTR: Tiempo promedio de reparación." position="top">
            <div className="flex-1 rounded-lg p-2 bg-blue-50/70 cursor-help text-center flex flex-col justify-center">
              <p className="text-[11px] text-blue-600 flex items-center justify-center gap-0.5">
                <Timer className="w-3 h-3" /> MTTR
              </p>
              <p className="text-xs font-bold text-slate-800">
                {formatHoursMetric(kpis.mttr)}
              </p>
            </div>
          </Tooltip>
          {/* MTBF */}
          <Tooltip content="MTBF: Tiempo entre fallas." position="top">
            <div className="flex-1 rounded-lg p-2 bg-cyan-50/70 cursor-help text-center flex flex-col justify-center">
              <p className="text-[11px] text-cyan-600 flex items-center justify-center gap-0.5">
                <Activity className="w-3 h-3" /> MTBF
              </p>
              <p className="text-xs font-bold text-slate-800">
                {formatHoursMetric(kpis.mtbf)}
              </p>
            </div>
          </Tooltip>
          {/* Detenciones (Eventos) */}
          <div className="flex-1 rounded-lg p-2 bg-slate-50 text-center flex flex-col justify-center">
            <p className="text-[11px] text-slate-500 flex items-center justify-center gap-0.5">
              <AlertTriangle className="w-3 h-3" /> Detenciones
            </p>
            <p className="text-sm font-bold text-slate-700">
              {kpis.incidents}
            </p>
          </div>
        </div>

        {/* Segmentación por Especialidad */}
        <div className="grid grid-cols-2 gap-1.5">
          {/* Eléctrico */}
          <SpecialtySection
            type="Eléctrico"
            icon={<Zap className="w-3.5 h-3.5 text-amber-500" />}
            data={bySpecialty.e}
            bgColor="bg-amber-50/50"
            borderColor="border-amber-200"
          />
          {/* Mecánico */}
          <SpecialtySection
            type="Mecánico"
            icon={<Cog className="w-3.5 h-3.5 text-slate-500" />}
            data={bySpecialty.m}
            bgColor="bg-slate-50/70"
            borderColor="border-slate-200"
          />
        </div>
      </div>
    </div>
  );
}

function SpecialtySection({ type, icon, data, bgColor, borderColor }) {
  const statusColor = getStatusColor(data.percent);
  const colors = colorClasses[statusColor];

  return (
    <div className={`rounded-lg border ${borderColor} ${bgColor} p-1.5 flex-1`}>
      <div className="flex items-center gap-1 mb-1.5">
        {icon}
        <span className="text-xs font-semibold text-slate-700">{type}</span>
        <span className="ml-auto text-[11px] text-slate-500">
          <AlertTriangle className="w-3 h-3 inline mr-0.5" />{data.incidents}
        </span>
      </div>
      <div className="flex gap-1">
        {/* Indisponibilidad */}
        <div className="flex-1 bg-white/80 rounded px-1 py-0.5 text-center">
          <p className="text-[9px] text-slate-400">Indisp.</p>
          <p className={`text-xs font-bold ${colors.accent}`}>
            {data.percent.toFixed(2)}%
          </p>
        </div>
        {/* MTTR */}
        <div className="flex-1 bg-white/80 rounded px-1 py-0.5 text-center">
          <p className="text-[9px] text-slate-400">MTTR</p>
          <p className="text-xs font-bold text-slate-700">
            {formatHours(data.mttr)}h
          </p>
        </div>
        {/* MTBF */}
        <div className="flex-1 bg-white/80 rounded px-1 py-0.5 text-center">
          <p className="text-[9px] text-slate-400">MTBF</p>
          <p className="text-xs font-bold text-slate-700">
            {formatHours(data.mtbf)}h
          </p>
        </div>
      </div>
    </div>
  );
}

function TrendCard({ data, isLatest }) {
  const statusColor = getStatusColor(data.total);
  const colors = colorClasses[statusColor];

  return (
    <div className={`relative rounded-lg border p-2 ${isLatest ? `${colors.border} ${colors.bg}` : "border-slate-200 bg-white"}`}>
      {isLatest && <span className="absolute -top-1.5 right-1.5 px-1.5 py-0.5 text-[10px] font-bold bg-blue-500 text-white rounded">HOY</span>}
      <p className="text-xs font-semibold text-slate-700 mb-1">{data.monthLabel}</p>
      <div className="flex items-baseline gap-0.5">
        <span className={`text-lg font-bold ${colors.accent}`}>{Number(data.total).toFixed(1)}</span>
        <span className="text-xs text-slate-500">%</span>
      </div>
      {data.deltaTotal !== null && (
        <span className={`inline-flex items-center gap-0.5 mt-1 text-[11px] font-medium ${data.deltaTotal > 0 ? "text-rose-600" : data.deltaTotal < 0 ? "text-emerald-600" : "text-slate-500"}`}>
          {data.deltaTotal > 0 ? <TrendingUp className="w-3 h-3" /> : data.deltaTotal < 0 ? <TrendingDown className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
          {data.deltaTotal > 0 ? "+" : ""}{data.deltaTotal.toFixed(1)} pp
        </span>
      )}
    </div>
  );
}

function MachineRow({ data, fechaKey, currentDate, dailyRowsByMachine }) {
  const [expanded, setExpanded] = useState(false);
  const [events, setEvents] = useState(null);
  const [loadingEvents, setLoadingEvents] = useState(false);

  const totalHours = Number(data.h_indisponible_e || 0) + Number(data.h_indisponible_m || 0);

  // Filtrar filas para esta máquina específica
  const machineRows = (dailyRowsByMachine || []).filter(row => row.maq === data.maq);
  
  const selectedYear = currentDate.getFullYear();
  const selectedMonth = currentDate.getMonth();
  
  // Helper para calcular totales
  const calculateTotals = (rows) => rows.reduce(
    (acc, row) => ({
      h_indisponible_e: acc.h_indisponible_e + Number(row.h_indisponible_e || 0),
      h_indisponible_m: acc.h_indisponible_m + Number(row.h_indisponible_m || 0),
      incident_count: acc.incident_count + Number(row.incident_count || 0),
      h_programada: acc.h_programada + Number(row.h_programada || 0),
    }),
    { h_indisponible_e: 0, h_indisponible_m: 0, incident_count: 0, h_programada: 0 }
  );

  // Día
  const dayKey = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}-${String(currentDate.getDate()).padStart(2, "0")}`;
  const dayData = machineRows.find(row => {
    const rowKey = `${row.date.getFullYear()}-${String(row.date.getMonth() + 1).padStart(2, "0")}-${String(row.date.getDate()).padStart(2, "0")}`;
    return rowKey === dayKey;
  }) || { h_indisponible_e: 0, h_indisponible_m: 0, incident_count: 0, h_programada: 0, date: currentDate };

  // Mes
  const monthRows = machineRows.filter(
    row => row.date.getFullYear() === selectedYear && row.date.getMonth() === selectedMonth
  );
  const monthTotals = calculateTotals(monthRows);

  // Año
  const yearRows = machineRows.filter(row => row.date.getFullYear() === selectedYear);
  const yearTotals = calculateTotals(yearRows);

  // Colores por período basados en porcentaje de indisponibilidad
  const dayPercent = getPercentages(dayData);
  const monthPercent = getPercentages(monthTotals);
  const yearPercent = getPercentages(yearTotals);
  
  const dayColor = colorClasses[getStatusColor(dayPercent.total)];
  const monthColor = colorClasses[getStatusColor(monthPercent.total)];
  const yearColor = colorClasses[getStatusColor(yearPercent.total)];

  // Tendencia últimos 3 meses
  const trendMonths = [];
  for (let i = 2; i >= 0; i--) {
    const d = new Date(selectedYear, selectedMonth - i, 1);
    trendMonths.push({ year: d.getFullYear(), month: d.getMonth() });
  }

  const machineTrend = trendMonths.map(({ year, month }) => {
    const rows = machineRows.filter(
      (row) => row.date.getFullYear() === year && row.date.getMonth() === month
    );
    const totals = calculateTotals(rows);
    return {
      year,
      month,
      monthLabel: capitalize(new Date(year, month, 1).toLocaleDateString("es-ES", { month: "short" })),
      ...getPercentages(totals),
      ...getReliabilityKpis(totals),
    };
  }).map((item, idx, results) => {
    const prev = results[idx - 1];
    return { ...item, deltaTotal: prev ? item.total - prev.total : null };
  });

  const handleToggle = async () => {
    if (!expanded && events === null) {
      setLoadingEvents(true);
      try {
        const evts = await getMachineEvents("mantenimiento", fechaKey, data.maq);
        setEvents(evts);
      } catch (err) {
        console.error("Error cargando eventos:", err);
        setEvents([]);
      } finally {
        setLoadingEvents(false);
      }
    }
    setExpanded(!expanded);
  };

  return (
    <div className="rounded-xl border border-slate-200 overflow-hidden bg-white shadow-sm">
      <button
        onClick={handleToggle}
        className="w-full flex items-center gap-2 px-3 py-2.5 bg-gradient-to-r from-slate-50 to-white hover:from-slate-100 hover:to-slate-50 transition-colors text-left"
      >
        <div className="flex flex-row items-center gap-0.5" title="Día | Mes | Año">
          <div
            className={`w-1.5 h-8 rounded-full bg-gradient-to-b ${dayColor.gradient}`}
            title={`Día: ${dayPercent.total.toFixed(1)}%`}
          />
          <div
            className={`w-1.5 h-8 rounded-full bg-gradient-to-b ${monthColor.gradient}`}
            title={`Mes: ${monthPercent.total.toFixed(1)}%`}
          />
          <div
            className={`w-1.5 h-8 rounded-full bg-gradient-to-b ${yearColor.gradient}`}
            title={`Año: ${yearPercent.total.toFixed(1)}%`}
          />
        </div>

        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-slate-800 truncate">
            {data.maq}
          </p>
          <p className="text-xs text-slate-500">
            Total día: {formatHours(totalHours)} h
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <span className="text-slate-600 flex items-center gap-1">
            <Zap className="w-3.5 h-3.5 text-amber-500" />{" "}
            {formatHours(data.h_indisponible_e)}h
          </span>
          <span className="text-slate-600 flex items-center gap-1">
            <Cog className="w-3.5 h-3.5 text-slate-400" />{" "}
            {formatHours(data.h_indisponible_m)}h
          </span>
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-400" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-slate-100 bg-slate-50/30">
          {/* Tarjetas de Período: Día, Mes, Año */}
          <div className="p-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
              <MachinePeriodCard
                period="day"
                date={currentDate}
                totals={dayData}
                color="blue"
              />
              <MachinePeriodCard
                period="month"
                date={currentDate}
                totals={monthTotals}
                color="cyan"
              />
              <MachinePeriodCard
                period="year"
                date={currentDate}
                totals={yearTotals}
                color="teal"
              />
            </div>

            {/* Tendencia Mensual */}
            <div className="bg-white rounded-lg border border-slate-200 p-2 mb-3">
              <div className="flex items-center gap-1.5 mb-2">
                <TrendingUp className="w-3.5 h-3.5 text-violet-500" />
                <span className="text-xs font-semibold text-slate-700">
                  Tendencia
                </span>
                <span className="text-[11px] text-slate-400">
                  Últimos 3 meses
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {machineTrend.map((item, idx) => (
                  <MiniTrendCard
                    key={`${item.year}-${item.month}`}
                    data={item}
                    isLatest={idx === machineTrend.length - 1}
                  />
                ))}
              </div>
            </div>

            {/* Eventos */}
            <div className="bg-white rounded-lg border border-slate-200 p-2">
              <div className="flex items-center gap-1.5 mb-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                <span className="text-xs font-semibold text-slate-700">
                  Eventos del día
                </span>
              </div>
              {loadingEvents ? (
                <div className="flex items-center justify-center py-3">
                  <Loader2 className="w-4 h-4 text-blue-500 animate-spin" />
                  <span className="ml-2 text-xs text-slate-500">
                    Cargando eventos...
                  </span>
                </div>
              ) : events && events.length > 0 ? (
                <div className="space-y-1 max-h-[200px] overflow-y-auto">
                  {events.map((evt, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 px-2 py-1.5 rounded bg-slate-50 text-xs"
                    >
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded text-[11px] font-medium ${evt.tipo === "FE" ? "bg-amber-100 text-amber-700" : "bg-slate-200 text-slate-700"}`}
                      >
                        {evt.tipo}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p
                          className="text-slate-700 truncate"
                          title={evt.descripcion}
                        >
                          <span className="font-mono font-medium">{evt.cod}</span>
                          {evt.cuerpo && <span className="text-slate-400 ml-1">({evt.cuerpo})</span>}
                        </p>
                        <p className="text-slate-500 truncate" title={evt.descripcion}>
                          {evt.descripcion || "-"}
                        </p>
                        <p className="text-slate-400">
                          {evt.ini} - {evt.fin}
                        </p>
                      </div>
                      <span className="shrink-0 font-semibold text-slate-600">
                        {formatHours(evt.tiempo_h)} h
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500 text-center py-2">
                  Sin eventos registrados
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Tarjeta de período compacta para máquinas
function MachinePeriodCard({ period, date, totals, color }) {
  const gradients = { blue: "from-blue-500 to-blue-600", cyan: "from-cyan-500 to-cyan-600", teal: "from-teal-500 to-teal-600" };

  const getPeriodLabel = () => {
    if (period === "day") {
      return capitalize(date.toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" }));
    } else if (period === "month") {
      return capitalize(date.toLocaleDateString("es-ES", { month: "short", year: "numeric" }));
    }
    return date.getFullYear().toString();
  };

  const percentages = getPercentages(totals);
  const kpis = getReliabilityKpis(totals);
  const bySpecialty = getReliabilityKpisBySpecialty(totals);
  const statusColor = getStatusColor(percentages.total);
  const colors = colorClasses[statusColor];

  return (
    <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
      {/* Header */}
      <div className={`bg-gradient-to-r ${gradients[color]} px-2 py-1`}>
        <p className="text-[11px] font-medium text-white/80">
          {period === "day" ? "Día" : period === "month" ? "Mes" : "Año"}
        </p>
        <p className="text-xs font-bold text-white truncate">{getPeriodLabel()}</p>
      </div>

      <div className="p-2 space-y-1.5">
        {/* KPIs principales */}
        <div className="flex gap-1">
          <div className={`flex-1 rounded p-1 ${colors.bg} text-center`}>
            <p className="text-[9px] text-slate-500">Indisp.</p>
            <p className={`text-xs font-bold ${colors.accent}`}>{percentages.total.toFixed(1)}%</p>
          </div>
          <div className="flex-1 rounded p-1 bg-blue-50/70 text-center">
            <p className="text-[9px] text-blue-600">MTTR</p>
            <p className="text-xs font-bold text-slate-700">{formatHours(kpis.mttr)}h</p>
          </div>
          <div className="flex-1 rounded p-1 bg-cyan-50/70 text-center">
            <p className="text-[9px] text-cyan-600">MTBF</p>
            <p className="text-xs font-bold text-slate-700">{formatHours(kpis.mtbf)}h</p>
          </div>
        </div>

        {/* Por especialidad */}
        <div className="flex gap-1">
          <div className="flex-1 rounded bg-amber-50/50 p-1">
            <div className="flex items-center gap-0.5 mb-0.5">
              <Zap className="w-2.5 h-2.5 text-amber-500" />
              <span className="text-[9px] font-medium text-slate-600">Eléc.</span>
            </div>
            <p className={`text-[11px] font-bold ${colorClasses[getStatusColor(bySpecialty.e.percent)].accent}`}>
              {bySpecialty.e.percent.toFixed(1)}%
            </p>
          </div>
          <div className="flex-1 rounded bg-slate-50 p-1">
            <div className="flex items-center gap-0.5 mb-0.5">
              <Cog className="w-2.5 h-2.5 text-slate-500" />
              <span className="text-[9px] font-medium text-slate-600">Mec.</span>
            </div>
            <p className={`text-[11px] font-bold ${colorClasses[getStatusColor(bySpecialty.m.percent)].accent}`}>
              {bySpecialty.m.percent.toFixed(1)}%
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

// Mini tarjeta de tendencia para máquinas
function MiniTrendCard({ data, isLatest }) {
  const statusColor = getStatusColor(data.total);
  const colors = colorClasses[statusColor];

  return (
    <div className={`relative rounded p-1.5 ${isLatest ? `${colors.border} ${colors.bg} border` : "border border-slate-200 bg-white"}`}>
      {isLatest && <span className="absolute -top-1 right-1 px-1 py-0.5 text-[9px] font-bold bg-blue-500 text-white rounded">HOY</span>}
      <p className="text-[11px] font-semibold text-slate-700">{data.monthLabel}</p>
      <div className="flex items-baseline gap-0.5">
        <span className={`text-sm font-bold ${colors.accent}`}>{Number(data.total).toFixed(1)}</span>
        <span className="text-[10px] text-slate-500">%</span>
      </div>
      {data.deltaTotal !== null && (
        <span className={`inline-flex items-center gap-0.5 text-[10px] font-medium ${data.deltaTotal > 0 ? "text-rose-600" : data.deltaTotal < 0 ? "text-emerald-600" : "text-slate-500"}`}>
          {data.deltaTotal > 0 ? <TrendingUp className="w-2.5 h-2.5" /> : data.deltaTotal < 0 ? <TrendingDown className="w-2.5 h-2.5" /> : <Minus className="w-2.5 h-2.5" />}
          {data.deltaTotal > 0 ? "+" : ""}{data.deltaTotal.toFixed(1)}
        </span>
      )}
    </div>
  );
}
