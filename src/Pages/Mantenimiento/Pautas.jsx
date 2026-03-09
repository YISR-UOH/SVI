import { useState, useEffect } from "react";
import {
  Activity,
  X,
  Loader2,
  ClipboardList,
  Calendar,
  User,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Clock,
} from "lucide-react";
import { queryOrdenesForPauta } from "@/utils/readFiles";

const STATUS_MAP = {
  "99": {
    label: "Realizada",
    badge: "bg-emerald-100 text-emerald-700 border border-emerald-200",
    Icon: CheckCircle2,
    iconCls: "text-emerald-500",
  },
  "98": {
    label: "No realizada",
    badge: "bg-red-100 text-red-700 border border-red-200",
    Icon: XCircle,
    iconCls: "text-red-500",
  },
  "55": {
    label: "Pendiente",
    badge: "bg-amber-100 text-amber-700 border border-amber-200",
    Icon: Clock,
    iconCls: "text-amber-500",
  },
};

const DEFAULT_STATUS = {
  label: null,
  badge: "bg-slate-100 text-slate-600 border border-slate-200",
  Icon: null,
  iconCls: "",
};

function getStatus(est_ot) {
  if (!est_ot && est_ot !== 0) return DEFAULT_STATUS;
  return STATUS_MAP[String(est_ot)] ?? { ...DEFAULT_STATUS, label: String(est_ot) };
}

export default function PautasModal({ isOpen, onClose, eventData, codItem, machineName }) {
  if (!isOpen || !eventData) return null;

  const [pautaEspecialidad, setPautaEspecialidad] = useState(
    codItem?.tipo === "FM" ? "MEP" : "ELP",
  );
  const [pautaNombre, setPautaNombre] = useState(codItem?.nombrePauta || "");
  const [pautaFechaReal] = useState(
    eventData.fecha_real || eventData.fecha,
  );
  const [ordenes, setOrdenes] = useState([]);
  const [loading, setLoading] = useState(false);

  console.log({ pautaEspecialidad, pautaNombre, pautaFechaReal, machineName });
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setOrdenes([]);

    queryOrdenesForPauta({
      especialidad: pautaEspecialidad,
      nombrePauta: pautaNombre,
      fechaReal: pautaFechaReal,
      maquina: machineName,
    })
      .then((rows) => { if (!cancelled) setOrdenes(rows); })
      .catch((err) => console.error("[Pautas] Error consultando órdenes:", err))
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, [pautaEspecialidad, pautaNombre, pautaFechaReal, machineName]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 pointer-events-none">
      <div className="absolute inset-0 pointer-events-auto" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl pointer-events-auto animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-4 border-b border-indigo-200 bg-indigo-50 rounded-t-2xl flex-shrink-0">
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
                  {" — "}
                  {eventData.fecha}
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

        {/* Event summary + filter controls */}
        <div className="p-4 border-b border-slate-100 flex-shrink-0 space-y-3">
          <div className="grid grid-cols-4 gap-2">
            <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
              <span className="text-xs text-slate-500 block">Fecha</span>
              <span className="text-sm font-semibold text-slate-800">
                {eventData.fecha}
              </span>
            </div>
            <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
              <span className="text-xs text-slate-500 block">Duración</span>
              <span className="text-sm font-semibold text-slate-800">
                {eventData.tiempo} h
              </span>
            </div>
            <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
              <span className="text-xs text-slate-500 block">Inicio</span>
              <span className="text-sm font-mono font-semibold text-slate-800">
                {eventData.ini}
              </span>
            </div>
            <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
              <span className="text-xs text-slate-500 block">Fin</span>
              <span className="text-sm font-mono font-semibold text-slate-800">
                {eventData.fin}
              </span>
            </div>
          </div>

          {/* Filtros */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-slate-500 block mb-1">
                Especialidad
              </label>
              <select
                value={pautaEspecialidad}
                onChange={(e) => setPautaEspecialidad(e.target.value)}
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-300"
              >
                <option value="">Todas</option>
                <option value="MEP">MEP</option>
                <option value="ELP">ELP</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-500 block mb-1">
                Referencia Cuerpo
              </label>
              <input
                type="text"
                value={pautaNombre}
                onChange={(e) => setPautaNombre(e.target.value)}
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                placeholder="Filtrar por nombre..."
              />
            </div>
          </div>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex items-center justify-center h-32 gap-3 text-indigo-500">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-sm">Buscando órdenes...</span>
            </div>
          ) : ordenes.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-32 gap-2 text-slate-400">
              <ClipboardList className="w-8 h-8" />
              <p className="text-sm">
                No se encontraron órdenes para los filtros aplicados
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                {ordenes.length} orden(es) encontrada(s)
              </p>
              {ordenes.map((orden, idx) => (
                <div
                  key={orden.numero_orden ?? idx}
                  className="border border-slate-200 rounded-xl p-4 space-y-2 hover:border-indigo-300 transition-colors"
                >
                  {/* OT header */}
                  {(() => {
                    const status = getStatus(orden.est_ot);
                    return (
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-xs text-slate-400">
                            Orden de trabajo
                          </span>
                          <p className="text-sm font-bold text-slate-800 font-mono">
                            {orden.numero_orden}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full font-medium flex-shrink-0 ${status.badge}`}
                        >
                          {status.Icon && (
                            <status.Icon className={`w-3 h-3 ${status.iconCls}`} />
                          )}
                          {status.label ?? orden.est_ot ?? "—"}
                        </span>
                      </div>
                    );
                  })()}

                  {/* Activo / tipo */}
                  {orden.descripcion_numero_activo && (
                    <p className="text-sm text-slate-700 leading-snug">
                      {orden.descripcion_numero_activo}
                    </p>
                  )}
                  {orden.descripcion_tipo_orden && (
                    <p className="text-xs text-indigo-600 font-medium">
                      {orden.descripcion_tipo_orden}
                    </p>
                  )}

                  {/* Fechas + asignación */}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                    <div className="flex items-center gap-1 text-slate-500">
                      <Calendar className="w-3 h-3 flex-shrink-0" />
                      <span>
                        Emitida:{" "}
                        <span className="text-slate-700 font-medium">
                          {orden.fecha_orden || "—"}
                        </span>
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-slate-500">
                      <Calendar className="w-3 h-3 flex-shrink-0" />
                      <span>
                        Cierre:{" "}
                        <span className="text-slate-700 font-medium">
                          {orden.fecha_finalizacion || "—"}
                        </span>
                      </span>
                    </div>
                    {orden.supervisor && (
                      <div className="flex items-center gap-1 text-slate-500">
                        <User className="w-3 h-3 flex-shrink-0" />
                        <span>{orden.supervisor}</span>
                      </div>
                    )}
                    {orden.asignada_a && (
                      <div className="flex items-center gap-1 text-slate-500">
                        <User className="w-3 h-3 flex-shrink-0" />
                        <span>{orden.asignada_a}</span>
                      </div>
                    )}
                    {orden.numero_unidad && (
                      <div className="text-slate-500 col-span-2">
                        Unidad:{" "}
                        <span className="text-slate-700 font-medium">
                          {orden.numero_unidad}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Problema / comentario */}
                  {(orden.comentario_estado) && (
                    <div className="bg-amber-50 rounded-lg p-2 border border-amber-100">
                      <div className="flex items-start gap-1">
                        <AlertCircle className="w-3 h-3 text-amber-500 mt-0.5 flex-shrink-0" />
                        <p className="text-xs text-amber-800 leading-relaxed">
                          {orden.comentario_estado}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
