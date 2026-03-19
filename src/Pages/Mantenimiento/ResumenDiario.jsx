import { useEffect, useMemo, useState, useRef, useCallback } from "react";
import { getHandle, loadFromHandle, getMaintenanceDailyRows } from "@/utils/readFiles";

const formatHours = (value) => Number(value || 0).toFixed(2);

// Caché a nivel de módulo para persistir entre montajes
let rowsCache = null;

export default function ResumenDiario() {
  const [rows, setRows] = useState(rowsCache || []);
  const [loading, setLoading] = useState(!rowsCache);
  const hasLoadedOnce = useRef(!!rowsCache);

  const loadData = useCallback(async () => {
    // Si ya tenemos caché, usar directamente
    if (rowsCache && rowsCache.length > 0) {
      setRows(rowsCache);
      setLoading(false);
      return;
    }
    
    if (!hasLoadedOnce.current) {
      setLoading(true);
    }
    
    try {
      const folderKey = "mantenimiento";
      const handle = await getHandle(folderKey);
      if (handle) {
        await loadFromHandle(handle, folderKey);
      }

      const dailyRows = await getMaintenanceDailyRows(folderKey);
      rowsCache = dailyRows;
      setRows(dailyRows);
      hasLoadedOnce.current = true;
    } catch (error) {
      console.error("Error cargando resumen diario:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const stats = useMemo(() => {
    const today = rows[0] || null;
    const week = rows.slice(0, 7).reduce(
      (acc, row) => {
        acc.e += row.h_indisponible_e;
        acc.m += row.h_indisponible_m;
        return acc;
      },
      { e: 0, m: 0 },
    );

    const month = rows
      .filter((row) => {
        if (!today) {
          return false;
        }
        return (
          row.date.getMonth() === today.date.getMonth() &&
          row.date.getFullYear() === today.date.getFullYear()
        );
      })
      .reduce(
        (acc, row) => {
          acc.e += row.h_indisponible_e;
          acc.m += row.h_indisponible_m;
          return acc;
        },
        { e: 0, m: 0 },
      );

    return { today, week, month };
  }, [rows]);

  if (loading) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col gap-4 p-6">
      <div className="bg-white rounded-lg shadow-md p-6">
        <h1 className="text-3xl font-bold text-gray-800 mb-4">Resumen Diario</h1>
        <p className="text-gray-600 text-lg mb-6">
          Reporte diario de indisponibilidad de mantenimiento
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <StatCard
            title="Último día"
            value={`E: ${formatHours(stats.today?.h_indisponible_e || 0)} | M: ${formatHours(stats.today?.h_indisponible_m || 0)}`}
          />
          <StatCard
            title="Últimos 7 días"
            value={`E: ${formatHours(stats.week.e)} | M: ${formatHours(stats.week.m)}`}
          />
          <StatCard
            title="Mes actual"
            value={`E: ${formatHours(stats.month.e)} | M: ${formatHours(stats.month.m)}`}
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-100 border-b-2 border-gray-300">
              <tr>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Fecha</th>
                <th className="px-4 py-3 text-right text-sm font-semibold text-gray-700">H. Programada</th>
                <th className="px-4 py-3 text-right text-sm font-semibold text-gray-700">H. Indisp. Eléctrica</th>
                <th className="px-4 py-3 text-right text-sm font-semibold text-gray-700">H. Indisp. Mecánica</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.fecha_key} className="border-b border-gray-200 hover:bg-gray-50">
                  <td className="px-4 py-3 text-sm text-gray-700">{row.date.toLocaleDateString()}</td>
                  <td className="px-4 py-3 text-sm text-gray-700 text-right">{formatHours(row.h_programada)}</td>
                  <td className="px-4 py-3 text-sm text-gray-700 text-right">{formatHours(row.h_indisponible_e)}</td>
                  <td className="px-4 py-3 text-sm text-gray-700 text-right">{formatHours(row.h_indisponible_m)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StatCard({ title, value }) {
  return (
    <div className="bg-blue-50 p-4 rounded-lg border border-blue-200">
      <h3 className="text-sm font-semibold text-blue-900 mb-2">{title}</h3>
      <p className="text-base font-bold text-blue-700">{value}</p>
    </div>
  );
}
