import * as XLSX from "xlsx";
import {
  ensureMaintenanceSchema,
  queryRows,
  executeSQL,
  getFileSignatures,
  upsertFileSignature,
  deleteFileData,
  exportFolderToParquet,
  importFolderFromParquet,
  folderHasData,
} from "@/utils/duckdb";

const DB_NAME = "FileHandlesDB";
const STORE_NAME = "handles";

const SUPPORTED_MACHINES = new Set([
  "CORRUG",
  "KBA",
  "WARD",
  "ISOWA",
  "MARTIN",
  "LAMINADORA",
  "ETERNA",
]);

const hydratedFolders = new Set();

// Lock para prevenir ejecuciones concurrentes de loadFiles por carpeta
const loadingFolders = new Map();

// ═══════════════════════════════════════════════════════════════════════════════
// SISTEMA DE INICIALIZACIÓN - evita cargas duplicadas de carpetas
// ═══════════════════════════════════════════════════════════════════════════════

// Carpetas ya inicializadas completamente (archivos leídos desde FileSystem)
const initializedFolders = new Set();
// Promises en progreso de inicialización (evita race conditions)
const initializingFolders = new Map();

// ═══════════════════════════════════════════════════════════════════════════════
// CACHÉ EN MEMORIA DE RESULTADOS DE CONSULTAS
// ═══════════════════════════════════════════════════════════════════════════════

const queryCache = new Map();
const buildCacheKey = (...parts) => parts.map(p => String(p ?? '')).join('\x00');
const getFromCache = (key) => queryCache.get(key);
const setInCache = (key, value) => { queryCache.set(key, value); return value; };
const invalidateQueryCache = () => queryCache.clear();

// Flags para evitar re-verificaciones de tablas auxiliares ya cargadas
let codigosLoaded = false;
let ordenesLoaded = false;

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function storeHandle(key, handle) {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).put(handle, key);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getHandle(key) {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readonly");
  const request = tx.objectStore(STORE_NAME).get(key);
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const toSqlValue = (value) => {
  if (value === null || value === undefined) {
    return "NULL";
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }

  return `'${String(value).replaceAll("'", "''")}'`;
};

const chunkArray = (array, size) => {
  const chunks = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
};

const insertRows = async (table, columns, rows) => {
  if (!Array.isArray(rows) || rows.length === 0) {
    return;
  }

  const chunks = chunkArray(rows, 250);
  for (const rowsChunk of chunks) {
    const values = rowsChunk
      .map((row) => {
        const rowValues = columns.map((column) => toSqlValue(row[column]));
        return `(${rowValues.join(",")})`;
      })
      .join(",\n");

    await executeSQL(`
      INSERT INTO ${table} (${columns.join(",")})
      VALUES ${values};
    `);
  }
};

const parseDecimal = (value) => {
  if (typeof value === "string") {
    return parseFloat(value.replace(",", "."));
  }
  return Number(value);
};

const convertToTime = (time) => {
  if (typeof time === "number") {
    const date = XLSX.SSF.parse_date_code(time);
    if (!date) {
      return null;
    }
    const hours = String(date.H || 0).padStart(2, "0");
    const minutes = String(date.M || 0).padStart(2, "0");
    const seconds = String(date.S || 0).padStart(2, "0");
    return `${hours}:${minutes}:${seconds}`;
  }

  if (typeof time === "string") {
    const parts = time.trim().split(":");
    if (parts.length === 2) {
      return `${parts[0].padStart(2, "0")}:${parts[1].padStart(2, "0")}:00`;
    }
    if (parts.length === 3) {
      return `${parts[0].padStart(2, "0")}:${parts[1].padStart(2, "0")}:${parts[2].padStart(2, "0")}`;
    }
  }

  return null;
};

const normalizeFechaKey = (fechaRaw, inicio) => {
  if (typeof fechaRaw === "number") {
    const date = XLSX.SSF.parse_date_code(fechaRaw);
    if (!date) {
      return null;
    }

    const dt = new Date(date.y, date.m - 1, date.d);
    if (inicio && inicio < "06:00:00") {
      dt.setDate(dt.getDate() - 1);
    }

    const day = String(dt.getDate()).padStart(2, "0");
    const month = String(dt.getMonth() + 1).padStart(2, "0");
    const year = dt.getFullYear();
    return `${day}_${month}_${year}`;
  }

  if (typeof fechaRaw === "string" && fechaRaw.includes("_")) {
    return fechaRaw;
  }

  return null;
};

const rowFromSheet = (sheet, rowIndex, range) => {
  const rowData = {};

  for (let column = range.s.c; column <= range.e.c; column += 1) {
    const cell = sheet[XLSX.utils.encode_cell({ c: column, r: rowIndex })];
    const headerCell = sheet[XLSX.utils.encode_cell({ c: column, r: 0 })];
    const header = headerCell ? headerCell.v.toString().toUpperCase() : `UNKNOWN_${column}`;
    rowData[header] = cell ? cell.v : null;
  }

  return rowData;
};

const extractKiwiRows = (workbook, folderKey, fileName, signature) => {
  const sheet = workbook?.Sheets?.KIWI;
  if (!sheet || !sheet["!ref"]) {
    return [];
  }

  const range = XLSX.utils.decode_range(sheet["!ref"]);
  const dedup = new Set();
  const rows = [];

  for (let rowIndex = range.s.r + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const rowData = rowFromSheet(sheet, rowIndex, range);

    const cod = rowData["COD"] ? rowData["COD"].toString().toUpperCase().trim() : null;
    if (!cod || (!cod.startsWith("FE") && !cod.startsWith("FM"))) {
      continue;
    }

    const tiempo = Number(rowData["TIEMPO"] || 0);
    if (!Number.isFinite(tiempo) || tiempo <= 0.0833) {
      continue;
    }

    const maq = rowData["MÁQ"] ? rowData["MÁQ"].toString().toUpperCase() : null;
    if (!maq || !SUPPORTED_MACHINES.has(maq)) {
      continue;
    }

    const inicio = convertToTime(rowData["INI"]);
    const fin = convertToTime(rowData["FIN"]);
    if (!inicio || !fin) {
      continue;
    }

    const fechaKey = normalizeFechaKey(rowData["FECHA"], inicio);
    if (!fechaKey) {
      continue;
    }
    const fecha_real = normalizeFechaKey(rowData["FECHA"], "12:00:00");

    const dedupKey = `${fechaKey}|${maq}|${inicio}|${fin}`;
    if (dedup.has(dedupKey)) {
      continue;
    }
    dedup.add(dedupKey);

    rows.push({
      folder_key: folderKey,
      source_file: fileName,
      file_signature: signature,
      fecha_key: fechaKey,
      maq,
      cod,
      tipo: cod.startsWith("FE") ? "FE" : "FM",
      descripcion: rowData["DESCRIPCION"] ?? null,
      ini: inicio,
      fin,
      tiempo_h: tiempo,
      fecha_real: fecha_real,
    });
  }

  return rows;
};

const extractProgrammedRows = (workbook, folderKey, fileName, signature) => {
  const sheet = workbook?.Sheets?.["H PROGAMADAS"] || workbook?.Sheets?.["H PROGRAMADAS"];
  if (!sheet || !sheet["!ref"]) {
    return [];
  }

  const range = XLSX.utils.decode_range(sheet["!ref"]);
  const rows = [];

  for (let rowIndex = range.s.r + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const rowData = rowFromSheet(sheet, rowIndex, range);

    if (!rowData["FECHA"]) {
      continue;
    }

    const date = XLSX.SSF.parse_date_code(rowData["FECHA"]);
    if (!date) {
      continue;
    }

    const day = String(date.d).padStart(2, "0");
    const month = String(date.m).padStart(2, "0");
    const year = date.y;
    const fechaKey = `${day}_${month}_${year}`;

    const corrug = parseDecimal(rowData["CORRUG"] || 0);
    const kba = parseDecimal(rowData["KBA"] || 0);
    const ward = parseDecimal(rowData["WARD"] || 0);
    const isowa = parseDecimal(rowData["ISOWA"] || 0);
    const martin = parseDecimal(rowData["MARTIN"] || 0);
    const eterna = parseDecimal(rowData["ETERNA"] || 0);
    const laminadora = parseDecimal(rowData["LAMINADORA"] || 0);

    rows.push({
      folder_key: folderKey,
      source_file: fileName,
      file_signature: signature,
      fecha_key: fechaKey,
      corrug,
      kba,
      ward,
      isowa,
      martin,
      eterna,
      laminadora,
      total: corrug + kba + ward + isowa + martin + eterna + laminadora,
    });
  }

  return rows;
};

// ═══════════════════════════════════════════════════════════════════════════════
// EXTRACCIÓN DE CÓDIGOS (CODIGOS.xlsb)
// ═══════════════════════════════════════════════════════════════════════════════

const CODIGOS_STORAGE_KEY = "codigos_lookup";
const ORDENES_STORAGE_KEY = "ordenes_lookup";

const extractCodigosRows = (workbook) => {
  // Buscar hoja "Sheet1" o similar
  const sheetName = workbook?.SheetNames?.[0] || "Sheet1";
  const sheet = workbook?.Sheets?.[sheetName];
  if (!sheet || !sheet["!ref"]) {
    console.warn("[Codigos] No se encontró hoja válida");
    return [];
  }

  const range = XLSX.utils.decode_range(sheet["!ref"]);
  const rows = [];
  // Obtener headers para debug y buscar la columna de cuerpo/area
  const headers = {};
  for (let col = range.s.c; col <= range.e.c; col += 1) {
    const headerCell = sheet[XLSX.utils.encode_cell({ c: col, r: 0 })];
    if (headerCell) {
      headers[col] = headerCell.v.toString().toUpperCase();
    }
  }

  // Buscar la columna de "cuerpo/area" de forma flexible
  const getCuerpoColumn = (rowData) => {
    // Intentar varios nombres posibles (ya en mayúsculas por rowFromSheet)
    const possibleNames = [
      "AREA DE ORIGEN",
      "ÁREA DE ORIGEN", 
      "AREA_DE_ORIGEN",
      "AREAORIGEN",
      "AREA ORIGEN",
      "CUERPO",
      "AREA",
      "ÁREA"
    ];
    
    for (const name of possibleNames) {
      if (rowData[name] !== undefined && rowData[name] !== null) {
        return rowData[name].toString().trim();
      }
    }
    
    // Buscar cualquier columna que contenga "AREA" o "ORIGEN"
    for (const key of Object.keys(rowData)) {
      if (key.includes("AREA") || key.includes("ORIGEN") || key.includes("ÁREA")) {
        return rowData[key]?.toString().trim() || null;
      }
    }
    
    return null;
  }; 

  for (let rowIndex = range.s.r + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const rowData = rowFromSheet(sheet, rowIndex, range);

    const cod = rowData["COD"] ? rowData["COD"].toString().toUpperCase().trim() : null;
    const cuerpo = rowData["Area de origen"] ? rowData["Area de origen"].toString().trim() : getCuerpoColumn(rowData);
    const nombre_pauta = rowData["NOMBRE_PAUTA"]
      ? rowData["NOMBRE_PAUTA"].toString().trim()
      : null;
    if (!cod) {
      continue;
    }

    rows.push({ cod, cuerpo, nombre_pauta });
  }

  return rows;
};

const insertCodigosRows = async (rows) => {
  if (!Array.isArray(rows) || rows.length === 0) {
    return;
  }

  invalidateQueryCache();
  // Limpiar tabla existente
  await executeSQL(`DELETE FROM codigos_lookup;`);

  const chunks = chunkArray(rows, 250);
  for (const rowsChunk of chunks) {
    const values = rowsChunk
      .map((row) => `(${toSqlValue(row.cod)}, ${toSqlValue(row.cuerpo)}, ${toSqlValue(row.nombre_pauta)})`)
      .join(",\n");

    await executeSQL(`
      INSERT INTO codigos_lookup (cod, cuerpo, nombre_pauta)
      VALUES ${values};
    `);
  }
  codigosLoaded = true;
};

const saveCodigosToLocalStorage = (rows) => {
  try {
    localStorage.setItem(CODIGOS_STORAGE_KEY, JSON.stringify(rows));
  } catch (error) {
    console.warn("[Codigos] Error guardando en localStorage:", error);
  }
};

const loadCodigosFromLocalStorage = async () => {
  if (codigosLoaded) return true;

  try {
    const stored = localStorage.getItem(CODIGOS_STORAGE_KEY);
    if (!stored) {
      return false;
    }

    const rows = JSON.parse(stored);
    if (!Array.isArray(rows) || rows.length === 0) {
      return false;
    }

    // Asegurar que DuckDB y el schema estén listos
    await ensureMaintenanceSchema();

    // Verificar si la tabla ya tiene datos
    const existing = await queryRows(`SELECT COUNT(*) AS cnt FROM codigos_lookup;`);
    if (Number(existing[0]?.cnt || 0) > 0) {
      codigosLoaded = true;
      return true;
    }

    await insertCodigosRows(rows);
    return true;
  } catch (error) {
    console.warn("[Codigos] Error cargando desde localStorage:", error);
    return false;
  }
};

const processCodigosFile = async (file) => {
  try {
    
    // Asegurar que DuckDB y el schema estén listos
    await ensureMaintenanceSchema();
    
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array" });
    const rows = extractCodigosRows(workbook);

    if (rows.length > 0) {
      await insertCodigosRows(rows);
      saveCodigosToLocalStorage(rows);
    }

    return rows.length;
  } catch (error) {
    console.error("[Codigos] Error procesando archivo:", error);
    return 0;
  }
};

// ═══════════════════════════════════════════════════════════════════════════════
// EXTRACCIÓN DE ÓRDENES (ORDENES.xlsb / ORDENES.xlsx — hoja DB_OT)
// ═══════════════════════════════════════════════════════════════════════════════

const getColValue = (rowData, ...keys) => {
  for (const key of keys) {
    if (key in rowData && rowData[key] !== null && rowData[key] !== undefined) {
      return rowData[key];
    }
  }
  return null;
};

const convertToDateStr = (value) => {
  if (typeof value === "number") {
    const date = XLSX.SSF.parse_date_code(value);
    if (!date) return null;
    const day = String(date.d).padStart(2, "0");
    const month = String(date.m).padStart(2, "0");
    return `${day}/${month}/${date.y}`;
  }
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  return null;
};

const extractOrdenesRows = (workbook) => {
  const sheet = workbook?.Sheets?.["DB_OT"];
  if (!sheet || !sheet["!ref"]) {
    console.warn("[Ordenes] No se encontró hoja DB_OT");
    return [];
  }

  const range = XLSX.utils.decode_range(sheet["!ref"]);
  const rows = [];

  for (let rowIndex = range.s.r + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const rowData = rowFromSheet(sheet, rowIndex, range);

    const numero_orden = getColValue(rowData, "ORDEN");
    if (!numero_orden) continue;

    const strVal = (v) => (v !== null && v !== undefined ? String(v).trim() : null);

    rows.push({
      numero_orden: strVal(numero_orden),
      descripcion_tipo_orden: strVal(getColValue(rowData, "DESCRIPCION")),
      descripcion_numero_activo: strVal(
        getColValue(rowData, "DESCRIPCION_CUERPO"),
      ),
      est_ot: strVal(getColValue(rowData, "ESTADO")),
      cat_04: strVal(getColValue(rowData, "CAT_04")),
      asignada_a: strVal(getColValue(rowData, "ASIGNADO_A")),
      supervisor: strVal(getColValue(rowData, "SUPERVISOR")),
      numero_unidad: strVal(getColValue(rowData, "N_UNIDAD")),
      fecha_orden: convertToDateStr(getColValue(rowData, "FECHA_ORDEN")),
      fecha_finalizacion: convertToDateStr(
        getColValue(rowData, "FECHA_FINALIZACION"),
      ),
      problema: strVal(getColValue(rowData, "PROBLEMA")),
      comentario_estado: strVal(getColValue(rowData, "COMENTARIO_ESTADO")),
      equipos: strVal(getColValue(rowData, "EQUIPOS")),
    });
  }

  return rows;
};

const insertOrdenesRows = async (rows) => {
  if (!Array.isArray(rows) || rows.length === 0) return;

  invalidateQueryCache();
  await executeSQL(`DELETE FROM ordenes;`);

  const columns = [
    "ORDEN",
    "DESCRIPCION",
    "DESCRIPCION_CUERPO",
    "ESTADO",
    "CAT_04",
    "ASIGNADO_A",
    "SUPERVISOR",
    "N_UNIDAD",
    "FECHA_ORDEN",
    "FECHA_FINALIZACION",
    "problema",
    "COMENTARIO_ESTADO",
    "EQUIPOS",
  ];
  const rowToColumnMap = {
    ORDEN: "numero_orden",
    DESCRIPCION: "descripcion_tipo_orden",
    DESCRIPCION_CUERPO: "descripcion_numero_activo",
    ESTADO: "est_ot",
    CAT_04: "cat_04",
    ASIGNADO_A: "asignada_a",
    SUPERVISOR: "supervisor",
    N_UNIDAD: "numero_unidad",
    FECHA_ORDEN: "fecha_orden",
    FECHA_FINALIZACION: "fecha_finalizacion",
    problema: "problema",
    COMENTARIO_ESTADO: "comentario_estado",
    EQUIPOS: "equipos",
  };

  const chunks = chunkArray(rows, 250);
  for (const rowsChunk of chunks) {
    const values = rowsChunk
      .map(
        (row) => `(${columns.map((col) => toSqlValue(row[rowToColumnMap[col]])).join(", ")})`,
      )
      .join(",\n");
    await executeSQL(
      `INSERT INTO ordenes (${columns.join(", ")}) VALUES ${values};`,
    );
  }
  ordenesLoaded = true;
};

const saveOrdenesToLocalStorage = (rows) => {
  try {
    localStorage.setItem(ORDENES_STORAGE_KEY, JSON.stringify(rows));
  } catch (error) {
    console.warn("[Ordenes] Error guardando en localStorage:", error);
  }
};

const loadOrdenesFromLocalStorage = async () => {
  if (ordenesLoaded) return true;

  try {
    const stored = localStorage.getItem(ORDENES_STORAGE_KEY);
    if (!stored) return false;

    const rows = JSON.parse(stored);
    if (!Array.isArray(rows) || rows.length === 0) return false;

    await ensureMaintenanceSchema();

    const existing = await queryRows(`SELECT COUNT(*) AS cnt FROM ordenes;`);
    if (Number(existing[0]?.cnt || 0) > 0) {
      ordenesLoaded = true;
      return true;
    }

    await insertOrdenesRows(rows);
    return true;
  } catch (error) {
    console.warn("[Ordenes] Error cargando desde localStorage:", error);
    return false;
  }
};

const processOrdenesFile = async (file) => {
  try {
    await ensureMaintenanceSchema();

    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array" });
    const rows = extractOrdenesRows(workbook);

    if (rows.length > 0) {
      await insertOrdenesRows(rows);
      saveOrdenesToLocalStorage(rows);
    }
    return rows.length;
  } catch (error) {
    console.error("[Ordenes] Error procesando archivo:", error);
    return 0;
  }
};

const buildSignature = (file) => `${file.name}|${file.size}|${file.lastModified}`;

const ensureParquetHydration = async (folderKey) => {
  if (hydratedFolders.has(folderKey)) {
    return;
  }

  const hasData = await folderHasData(folderKey);
  if (!hasData) {
    await importFolderFromParquet(folderKey);
  }

  hydratedFolders.add(folderKey);
};

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;

export async function loadFiles(files, folderKey, onProgress) {
  // Si ya hay una carga en progreso para esta carpeta, esperar a que termine
  if (loadingFolders.has(folderKey)) {
    return loadingFolders.get(folderKey);
  }

  const loadPromise = (async () => {
    await ensureMaintenanceSchema();
    await ensureParquetHydration(folderKey);

    const signatures = await getFileSignatures(folderKey);
    const signaturesMap = new Map(signatures.map((row) => [row.source_file, row.file_signature]));

    const sourceFiles = Array.from(files || []);
    const total = sourceFiles.length || 1;
    let completed = 0;
    let changed = 0;

    for (const file of sourceFiles) {
      const signature = buildSignature(file);
      const previous = signaturesMap.get(file.name);

      if (previous !== signature) {
        changed += 1;
        await deleteFileData(folderKey, file.name);
        invalidateQueryCache();

        const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
        const kiwiRows = extractKiwiRows(workbook, folderKey, file.name, signature);
        const programmedRows = extractProgrammedRows(workbook, folderKey, file.name, signature);

        await insertRows(
          "kiwi_events",
          [
            "folder_key",
            "source_file",
            "file_signature",
            "fecha_key",
            "maq",
            "cod",
            "tipo",
            "descripcion",
            "ini",
            "fin",
            "tiempo_h",
            "fecha_real",
          ],
          kiwiRows,
        );

        await insertRows(
          "programmed_hours",
          [
            "folder_key",
            "source_file",
            "file_signature",
            "fecha_key",
            "corrug",
            "kba",
            "ward",
            "isowa",
            "martin",
            "eterna",
            "laminadora",
            "total",
          ],
          programmedRows,
        );

        await upsertFileSignature(folderKey, file.name, signature);
      }

      completed += 1;
      if (onProgress) {
        onProgress((completed / total) * 100, folderKey);
      }
    }

    if (changed > 0) {
      await exportFolderToParquet(folderKey);
    }

    return { processed: sourceFiles.length, changed };
  })();

  loadingFolders.set(folderKey, loadPromise);

  try {
    return await loadPromise;
  } finally {
    loadingFolders.delete(folderKey);
  }
}

export async function loadFromHandle(handle, folderKey, onProgress) {
  // ══════════════════════════════════════════════════════════════════════════════
  // OPTIMIZACIÓN: Si la carpeta ya fue inicializada, retornar inmediatamente
  // ══════════════════════════════════════════════════════════════════════════════
  if (initializedFolders.has(folderKey)) {
    return true;
  }
  
  // Si hay una inicialización en progreso, esperar a que termine
  if (initializingFolders.has(folderKey)) {
    return initializingFolders.get(folderKey);
  }
  
  // Crear promise de inicialización y guardarla
  const initPromise = (async () => {
    const files = [];
    let codigosFile = null;
    let ordenesFile = null;

    try {
      if ((await handle.queryPermission({ mode: "read" })) !== "granted") {
        if ((await handle.requestPermission({ mode: "read" })) !== "granted") {
          throw new Error("Permiso denegado");
        }
      }

      for await (const [name, entry] of handle.entries()) {
        if (
          entry.kind === "file" &&
          name.endsWith(".xlsb") &&
          !name.includes(".DS_Store") &&
          !name.startsWith("~") &&
          !name.endsWith(".tmp")
        ) {
          const file = await entry.getFile();
          // Detectar archivo CODIGOS.xlsb (case-insensitive)
          if (name.toUpperCase() === "CODIGOS.XLSB") {
            codigosFile = file;
          } else if (name.toUpperCase().startsWith("ORDENES")) {
            ordenesFile = file;
          } else {
            files.push(file);
          }
        }
      }

      // Primero cargar los archivos principales (esto inicializa DuckDB correctamente)
      await loadFiles(files, folderKey, onProgress);

      // Después procesar CODIGOS.xlsb (DuckDB ya está listo)
      if (codigosFile) {
        await processCodigosFile(codigosFile);
      } else {
        // Si no hay archivo CODIGOS.xlsb, intentar cargar desde localStorage
        await loadCodigosFromLocalStorage();
      }

      // Procesar ORDENES (DuckDB ya está listo)
      if (ordenesFile) {
        await processOrdenesFile(ordenesFile);
      } else {
        await loadOrdenesFromLocalStorage();
      }

      // Marcar como inicializada exitosamente
      initializedFolders.add(folderKey);
      return true;
    } catch (error) {
      console.error("Error loading from handle:", error);
      return false;
    }
  })();
  
  initializingFolders.set(folderKey, initPromise);
  
  try {
    return await initPromise;
  } finally {
    initializingFolders.delete(folderKey);
  }
}

export async function getFolderFiles(folderKey) {
  await ensureMaintenanceSchema();
  await ensureParquetHydration(folderKey);
  const rows = await getFileSignatures(folderKey);
  return rows.map((row) => ({
    fileName: row.source_file,
    signature: row.file_signature,
    processedAt: row.processed_at,
  }));
}

export async function clearFileData(folderKey) {
  await ensureMaintenanceSchema();
  await executeSQL(`
    DELETE FROM kiwi_events WHERE folder_key = ${quote(folderKey)};
    DELETE FROM programmed_hours WHERE folder_key = ${quote(folderKey)};
    DELETE FROM file_signatures WHERE folder_key = ${quote(folderKey)};
  `);
  // Limpiar caches y flags para permitir re-carga
  invalidateQueryCache();
  initializedFolders.delete(folderKey);
  hydratedFolders.delete(folderKey);
}

const toDate = (dateKey) => {
  if (!dateKey || typeof dateKey !== "string") {
    return null;
  }

  const parts = dateKey.split("_");
  if (parts.length !== 3) {
    return null;
  }

  const [dd, mm, yyyy] = parts;
  const date = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  return Number.isNaN(date.getTime()) ? null : date;
};

export async function getMaintenanceDailyRows(folderKey = "mantenimiento") {
  const _cacheKey = buildCacheKey('getMaintenanceDailyRows', folderKey);
  const _cached = getFromCache(_cacheKey);
  if (_cached) return _cached;

  await ensureMaintenanceSchema();
  await ensureParquetHydration(folderKey);

  const rows = await queryRows(`
    WITH events AS (
      SELECT
        fecha_key,
        MIN(fecha_real) AS fecha_real,
        SUM(CASE WHEN tipo = 'FE' THEN tiempo_h ELSE 0 END) AS h_indisponible_e,
        SUM(CASE WHEN tipo = 'FM' THEN tiempo_h ELSE 0 END) AS h_indisponible_m,
        COUNT(*) AS incident_count
      FROM kiwi_events
      WHERE folder_key = ${quote(folderKey)}
      GROUP BY fecha_key
    ),
    programadas AS (
      SELECT
        fecha_key,
        SUM(total) AS h_programada
      FROM programmed_hours
      WHERE folder_key = ${quote(folderKey)}
      GROUP BY fecha_key
    )
    SELECT
      COALESCE(events.fecha_key, programadas.fecha_key) AS fecha_key,
      events.fecha_real AS fecha_real,
      COALESCE(events.h_indisponible_e, 0) AS h_indisponible_e,
      COALESCE(events.h_indisponible_m, 0) AS h_indisponible_m,
      COALESCE(events.incident_count, 0) AS incident_count,
      COALESCE(programadas.h_programada, 0) AS h_programada
    FROM events
    FULL OUTER JOIN programadas ON events.fecha_key = programadas.fecha_key
    WHERE COALESCE(programadas.h_programada, 0) > 0;
  `);

  return setInCache(_cacheKey, rows
    .map((row) => ({
      fecha_key: row.fecha_key,
      date: toDate(row.fecha_real || row.fecha_key),
      h_indisponible_e: Number(row.h_indisponible_e || 0),
      h_indisponible_m: Number(row.h_indisponible_m || 0),
      incident_count: Number(row.incident_count || 0),
      h_programada: Number(row.h_programada || 0),
    }))
    .filter((row) => row.date)
    .sort((a, b) => b.date - a.date));
}

export async function getMaintenanceDashboardData(folderKey = "mantenimiento") {
  const [dailyRows, dailyRowsByMachine] = await Promise.all([
    getMaintenanceDailyRows(folderKey),
    getMaintenanceDailyRowsByMachine(folderKey),
  ]);
  
  if (dailyRows.length === 0) {
    return {
      latest: null,
      monthTotals: { h_indisponible_e: 0, h_indisponible_m: 0, h_programada: 0, incident_count: 0 },
      yearTotals: { h_indisponible_e: 0, h_indisponible_m: 0, h_programada: 0, incident_count: 0 },
      kpis: {
        day: { mttr: 0, mtbf: 0, incidents: 0 },
        month: { mttr: 0, mtbf: 0, incidents: 0 },
        year: { mttr: 0, mtbf: 0, incidents: 0 },
      },
      latestByMachine: [],
      dailyRows,
      dailyRowsByMachine,
    };
  }

  const latest = dailyRows[0];

  const monthRows = dailyRows.filter(
    (row) =>
      row.date.getMonth() === latest.date.getMonth() &&
      row.date.getFullYear() === latest.date.getFullYear(),
  );

  const yearRows = dailyRows.filter(
    (row) => row.date.getFullYear() === latest.date.getFullYear(),
  );

  const sumRows = (rows) =>
    rows.reduce(
      (acc, row) => ({
        h_indisponible_e: acc.h_indisponible_e + row.h_indisponible_e,
        h_indisponible_m: acc.h_indisponible_m + row.h_indisponible_m,
        incident_count: acc.incident_count + Number(row.incident_count || 0),
        h_programada: acc.h_programada + row.h_programada,
      }),
      { h_indisponible_e: 0, h_indisponible_m: 0, incident_count: 0, h_programada: 0 },
    );

  const toKpi = (totals) => {
    const downtime = Number(totals.h_indisponible_e || 0) + Number(totals.h_indisponible_m || 0);
    const incidents = Number(totals.incident_count || 0);
    const operatingTime = Math.max(Number(totals.h_programada || 0) - downtime, 0);

    if (incidents <= 0) {
      return { mttr: 0, mtbf: 0, incidents: 0 };
    }

    return {
      mttr: downtime / incidents,
      mtbf: operatingTime / incidents,
      incidents,
    };
  };

  const monthTotals = sumRows(monthRows);
  const yearTotals = sumRows(yearRows);

  const latestByMachineQuery = await queryRows(`
    SELECT
      maq,
      SUM(CASE WHEN tipo = 'FE' THEN tiempo_h ELSE 0 END) AS h_indisponible_e,
      SUM(CASE WHEN tipo = 'FM' THEN tiempo_h ELSE 0 END) AS h_indisponible_m
    FROM kiwi_events
    WHERE folder_key = ${quote(folderKey)}
      AND fecha_key = ${quote(latest.fecha_key)}
    GROUP BY maq
    ORDER BY maq;
  `);

  // Crear mapa de datos existentes
  const machineDataMap = {};
  for (const row of latestByMachineQuery) {
    machineDataMap[row.maq] = {
      h_indisponible_e: Number(row.h_indisponible_e || 0),
      h_indisponible_m: Number(row.h_indisponible_m || 0),
    };
  }

  // Incluir todas las máquinas soportadas
  const latestByMachine = Array.from(SUPPORTED_MACHINES).map((maq) => ({
    maq,
    h_indisponible_e: machineDataMap[maq]?.h_indisponible_e || 0,
    h_indisponible_m: machineDataMap[maq]?.h_indisponible_m || 0,
  }));

  return {
    latest,
    monthTotals,
    yearTotals,
    kpis: {
      day: toKpi(latest),
      month: toKpi(monthTotals),
      year: toKpi(yearTotals),
    },
    latestByMachine,
    dailyRows,
    dailyRowsByMachine,
  };
}

export async function getMachineEvents(folderKey, fechaKey, maq) {
  const _cacheKey = buildCacheKey('getMachineEvents', folderKey, fechaKey, maq);
  const _cached = getFromCache(_cacheKey);
  if (_cached) return _cached;

  await ensureMaintenanceSchema();
  await loadCodigosFromLocalStorage();

  const rows = await queryRows(`
    SELECT
      TRIM(e.cod) AS cod,
      e.tipo,
      e.descripcion,
      e.ini,
      e.fin,
      e.tiempo_h,
      cl.cuerpo,
      cl.nombre_pauta
    FROM kiwi_events e
    LEFT JOIN codigos_lookup cl ON TRIM(e.cod) = cl.cod
    WHERE e.folder_key = ${quote(folderKey)}
      AND e.fecha_key = ${quote(fechaKey)}
      AND e.maq = ${quote(maq)}
    ORDER BY e.ini;
  `);

  return setInCache(_cacheKey, rows.map((row) => ({
    cod: row.cod,
    tipo: row.tipo,
    cuerpo: row.cuerpo || null,
    descripcion: row.descripcion,
    ini: row.ini,
    fin: row.fin,
    tiempo_h: Number(row.tiempo_h || 0),
  })));
}

export async function getMachinesByDate(folderKey, fechaKey) {
  await ensureMaintenanceSchema();

  const rows = await queryRows(`
    SELECT
      maq,
      SUM(CASE WHEN tipo = 'FE' THEN tiempo_h ELSE 0 END) AS h_indisponible_e,
      SUM(CASE WHEN tipo = 'FM' THEN tiempo_h ELSE 0 END) AS h_indisponible_m
    FROM kiwi_events
    WHERE folder_key = ${quote(folderKey)}
      AND fecha_key = ${quote(fechaKey)}
    GROUP BY maq
    ORDER BY maq;
  `);

  // Crear mapa de datos existentes
  const machineDataMap = {};
  for (const row of rows) {
    machineDataMap[row.maq] = {
      h_indisponible_e: Number(row.h_indisponible_e || 0),
      h_indisponible_m: Number(row.h_indisponible_m || 0),
    };
  }

  // Devolver todas las máquinas soportadas
  return Array.from(SUPPORTED_MACHINES).map((maq) => ({
    maq,
    h_indisponible_e: machineDataMap[maq]?.h_indisponible_e || 0,
    h_indisponible_m: machineDataMap[maq]?.h_indisponible_m || 0,
    fecha_key: fechaKey,
  }));
}

export async function getMaintenanceDailyRowsByMachine(folderKey = "mantenimiento") {
  const _cacheKey = buildCacheKey('getMaintenanceDailyRowsByMachine', folderKey);
  const _cached = getFromCache(_cacheKey);
  if (_cached) return _cached;

  await ensureMaintenanceSchema();
  await ensureParquetHydration(folderKey);

  // Map de máquinas a columnas en programmed_hours
  const machineColumnMap = {
    "CORRUG": "corrug",
    "KBA": "kba",
    "WARD": "ward",
    "ISOWA": "isowa",
    "MARTIN": "martin",
    "ETERNA": "eterna",
    "LAMINADORA": "laminadora",
  };

  // Obtener eventos por máquina y fecha
  const eventsRows = await queryRows(`
    SELECT
      fecha_key,
      maq,
      SUM(CASE WHEN tipo = 'FE' THEN tiempo_h ELSE 0 END) AS h_indisponible_e,
      SUM(CASE WHEN tipo = 'FM' THEN tiempo_h ELSE 0 END) AS h_indisponible_m,
      COUNT(*) AS incident_count
    FROM kiwi_events
    WHERE folder_key = ${quote(folderKey)}
    GROUP BY fecha_key, maq;
  `);

  // Obtener horas programadas por fecha
  const programmedRows = await queryRows(`
    SELECT
      fecha_key,
      corrug, kba, ward, isowa, martin, eterna, laminadora
    FROM programmed_hours
    WHERE folder_key = ${quote(folderKey)};
  `);

  // Crear mapa de eventos por fecha y máquina
  const eventsMap = {};
  for (const row of eventsRows) {
    const key = `${row.fecha_key}_${row.maq}`;
    eventsMap[key] = {
      h_indisponible_e: Number(row.h_indisponible_e || 0),
      h_indisponible_m: Number(row.h_indisponible_m || 0),
      incident_count: Number(row.incident_count || 0),
    };
  }

  // Generar filas para TODAS las combinaciones de fecha y máquina con horas programadas
  // Esto asegura que h_programada se cuente incluso en días sin eventos
  const result = [];
  for (const progRow of programmedRows) {
    const fechaKey = progRow.fecha_key;
    const date = toDate(fechaKey);
    if (!date) continue;

    for (const [maq, col] of Object.entries(machineColumnMap)) {
      const hProg = Number(progRow[col] || 0);
      // Solo incluir si hay horas programadas para esta máquina en este día
      if (hProg > 0) {
        const eventKey = `${fechaKey}_${maq}`;
        const events = eventsMap[eventKey] || { h_indisponible_e: 0, h_indisponible_m: 0, incident_count: 0 };
        result.push({
          fecha_key: fechaKey,
          date,
          maq,
          h_indisponible_e: events.h_indisponible_e,
          h_indisponible_m: events.h_indisponible_m,
          incident_count: events.incident_count,
          h_programada: hProg,
        });
      }
    }
  }

  return setInCache(_cacheKey, result.sort((a, b) => b.date - a.date));
}

export async function getMachineDetailData(folderKey = "mantenimiento", maq, month = null, year = null) {
  const _cacheKey = buildCacheKey('getMachineDetailData', folderKey, maq, month, year);
  const _cached = getFromCache(_cacheKey);
  if (_cached) return _cached;

  await ensureMaintenanceSchema();
  await ensureParquetHydration(folderKey);

  // Asegurar que los códigos estén cargados desde localStorage
  await loadCodigosFromLocalStorage();

  // Map de máquinas a columnas en programmed_hours
  const machineColumnMap = {
    "CORRUG": "corrug",
    "KBA": "kba",
    "WARD": "ward",
    "ISOWA": "isowa",
    "MARTIN": "martin",
    "ETERNA": "eterna",
    "LAMINADORA": "laminadora",
  };

  const isAllMachines = maq === "TODAS";
  const col = isAllMachines ? "total" : (machineColumnMap[maq] || maq.toLowerCase());
  const maqFilter = isAllMachines ? "" : ` AND maq = ${quote(maq)}`;

  // Construir filtro de fecha si se especifica mes y año
  // fecha_real tiene formato DD_MM_YYYY (fecha calendario real del evento)
  let dateFilter = "";
  let dateFilterProgrammed = "";
  if (month !== null && year !== null) {
    const monthStr = String(month + 1).padStart(2, "0");
    const pattern = `%_${monthStr}_${year}`;
    dateFilter = ` AND fecha_real LIKE ${quote(pattern)}`;
    dateFilterProgrammed = ` AND fecha_key LIKE ${quote(pattern)}`;
  }

  // Ejecutar todas las consultas independientes en paralelo
  const [codStats, totalsQuery, programmedQuery, dailyQuery, recentEvents] = await Promise.all([
    // Estadísticas por código (cuerpo) - filtrado por mes/año
    queryRows(`
      SELECT
        TRIM(e.cod) AS cod,
        e.tipo,
        cl.cuerpo,
        COUNT(*) AS fallas,
        SUM(e.tiempo_h) AS tiempo_total,
        AVG(e.tiempo_h) AS tiempo_promedio,
        cl.nombre_pauta
      FROM kiwi_events e
      LEFT JOIN codigos_lookup cl ON TRIM(e.cod) = cl.cod
      WHERE e.folder_key = ${quote(folderKey)}${maqFilter.replace(/\bmaq\b/g, 'e.maq')}${dateFilter.replace(/\bfecha_real\b/g, 'e.fecha_real')}
      GROUP BY TRIM(e.cod), e.tipo, cl.cuerpo, cl.nombre_pauta
      ORDER BY fallas DESC;
    `),
    // Totales de la máquina filtrados
    queryRows(`
      SELECT
        SUM(CASE WHEN tipo = 'FE' THEN tiempo_h ELSE 0 END) AS h_indisponible_e,
        SUM(CASE WHEN tipo = 'FM' THEN tiempo_h ELSE 0 END) AS h_indisponible_m,
        COUNT(*) AS incident_count,
        COUNT(CASE WHEN tipo = 'FE' THEN 1 END) AS incidents_e,
        COUNT(CASE WHEN tipo = 'FM' THEN 1 END) AS incidents_m
      FROM kiwi_events
      WHERE folder_key = ${quote(folderKey)}${maqFilter}${dateFilter};
    `),
    // Horas programadas filtradas para la máquina
    queryRows(`
      SELECT SUM(${col}) AS h_programada
      FROM programmed_hours
      WHERE folder_key = ${quote(folderKey)}${dateFilterProgrammed};
    `),
    // Datos diarios para tendencia (del mes/año seleccionado)
    queryRows(`
      SELECT
        fecha_key,
        MIN(fecha_real) AS fecha_real,
        SUM(CASE WHEN tipo = 'FE' THEN tiempo_h ELSE 0 END) AS h_indisponible_e,
        SUM(CASE WHEN tipo = 'FM' THEN tiempo_h ELSE 0 END) AS h_indisponible_m,
        COUNT(*) AS incident_count
      FROM kiwi_events
      WHERE folder_key = ${quote(folderKey)}${maqFilter}${dateFilter}
      GROUP BY fecha_key
      ORDER BY MIN(fecha_real) DESC;
    `),
    // Eventos del período
    queryRows(`
      SELECT
        e.fecha_key,
        ${isAllMachines ? "e.maq," : ""}
        TRIM(e.cod) AS cod,
        e.tipo,
        e.descripcion,
        e.ini,
        e.fin,
        e.tiempo_h,
        cl.cuerpo,
        e.fecha_real,
        cl.nombre_pauta
      FROM kiwi_events e
      LEFT JOIN codigos_lookup cl ON TRIM(e.cod) = cl.cod
      WHERE e.folder_key = ${quote(folderKey)}${maqFilter.replace(/\bmaq\b/g, 'e.maq')}${dateFilter.replace(/\bfecha_real\b/g, 'e.fecha_real')}
      ORDER BY e.fecha_real DESC, e.ini DESC
    `),
  ]);
  const totals = totalsQuery[0] || {};
  const programmed = programmedQuery[0] || {};

  const result = {
    maq,
    month,
    year,
    totals: {
      h_indisponible_e: Number(totals.h_indisponible_e || 0),
      h_indisponible_m: Number(totals.h_indisponible_m || 0),
      incident_count: Number(totals.incident_count || 0),
      incidents_e: Number(totals.incidents_e || 0),
      incidents_m: Number(totals.incidents_m || 0),
      h_programada: Number(programmed.h_programada || 0),
    },
    codStats: codStats.map((row) => ({
      cod: row.cod,
      tipo: row.tipo,
      cuerpo: row.cuerpo || null,
      fallas: Number(row.fallas || 0),
      tiempoTotal: Number(row.tiempo_total || 0),
      tiempoPromedio: Number(row.tiempo_promedio || 0),
      nombrePauta: row.nombre_pauta || null,
    })),
    dailyData: dailyQuery.map((row) => ({
      fecha_key: row.fecha_key,
      date: toDate(row.fecha_real || row.fecha_key),
      h_indisponible_e: Number(row.h_indisponible_e || 0),
      h_indisponible_m: Number(row.h_indisponible_m || 0),
      incident_count: Number(row.incident_count || 0),
    })).filter((row) => row.date),
    recentEvents: recentEvents.map((row) => ({
      fecha_key: row.fecha_key,
      date: toDate(row.fecha_real || row.fecha_key),
      maq: row.maq || maq,
      cod: row.cod,
      tipo: row.tipo,
      cuerpo: row.cuerpo || null,
      descripcion: row.descripcion,
      ini: row.ini,
      fin: row.fin,
      tiempo_h: Number(row.tiempo_h || 0),
      fecha_real: row.fecha_real,
      nombrePauta: row.nombre_pauta || null,
    })),
  };
  
  return setInCache(_cacheKey, result);
}

export async function getAvailableYears(folderKey = "mantenimiento") {
  const _cacheKey = buildCacheKey('getAvailableYears', folderKey);
  const _cached = getFromCache(_cacheKey);
  if (_cached) return _cached;

  await ensureMaintenanceSchema();
  await ensureParquetHydration(folderKey);

  // Extraer años únicos de fecha_real (formato DD_MM_YYYY)
  const rows = await queryRows(`
    SELECT DISTINCT CAST(SPLIT_PART(fecha_real, '_', 3) AS INTEGER) AS year
    FROM kiwi_events
    WHERE folder_key = ${quote(folderKey)}
    ORDER BY year DESC;
  `);

  return setInCache(_cacheKey, rows.map(r => r.year).filter(y => y && y > 2000));
}

export async function queryOrdenesForPauta({ especialidad, nombrePauta, fechaReal, maquina }) {
  const _cacheKey = buildCacheKey('queryOrdenesForPauta', especialidad, nombrePauta, fechaReal, maquina);
  const _cached = getFromCache(_cacheKey);
  if (_cached) return _cached;


  await ensureMaintenanceSchema();
  await loadOrdenesFromLocalStorage();

  const filters = [];

  if (especialidad) {
    filters.push(`CAT_04 = ${toSqlValue(especialidad)}`);
  }


  if (nombrePauta !== null && nombrePauta.trim() !== "") {
    //nombrePauta puede tener "," lo que significa que queremos buscar varias pautas, entonces separamos por "," y buscamos cada una con OR
    const pautas = nombrePauta.split(",").map(p => p.trim()).filter(p => p);
    if (pautas.length > 0) {
      const pautaFilters = pautas.map(p => `DESCRIPCION_CUERPO ILIKE ${toSqlValue('%' + p + '%')}`);
      filters.push(`(${pautaFilters.join(' OR ')})`);
    } else {
      filters.push(`DESCRIPCION_CUERPO ILIKE ${toSqlValue('%' + nombrePauta + '%')}`);
    }
  }

  if (fechaReal) {
    // filtrar las fechas menores o iguales a la fecha real seleccionada
    filters.push(`FECHA_ORDEN <= ${toSqlValue(fechaReal)}`);
  }

  if (maquina && maquina !== "TODAS") {
    filters.push(`EQUIPOS ILIKE ${toSqlValue('%' + maquina + '%')}`);
  }

  const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
  const rows = await queryRows(`
    SELECT *
    FROM ordenes
    ${where}
    ORDER BY FECHA_ORDEN DESC, FECHA_FINALIZACION DESC, ORDEN DESC;
  `);

  return setInCache(_cacheKey, rows.map((row) => ({
    numero_orden: row.ORDEN ?? null,
    descripcion_tipo_orden: row.DESCRIPCION ?? null,
    descripcion_numero_activo: row.DESCRIPCION_CUERPO ?? null,
    est_ot: row.ESTADO ?? null,
    cat_04: row.CAT_04 ?? null,
    asignada_a: row.ASIGNADO_A ?? null,
    supervisor: row.SUPERVISOR ?? null,
    numero_unidad: row.N_UNIDAD ?? null,
    fecha_orden: row.FECHA_ORDEN ?? null,
    fecha_finalizacion: row.FECHA_FINALIZACION ?? null,
    problema: row.problema ?? null,
    comentario_estado: row.COMENTARIO_ESTADO ?? null,
    equipos: row.EQUIPOS ?? null,
  })));
}
