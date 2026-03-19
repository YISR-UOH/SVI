import * as duckdb from "@duckdb/duckdb-wasm";

// Import manual bundles (Vite): WASM + Worker como URL
import duckdb_wasm from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";
import mvp_worker from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";
import duckdb_wasm_eh from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import eh_worker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";

// ═══════════════════════════════════════════════════════════════════════════════
// FLAG DE RESET: 1 = limpiar OPFS al iniciar, 0 = comportamiento normal
// ═══════════════════════════════════════════════════════════════════════════════
const RESET_DB_ON_INIT = 1;

let db = null;
let connection = null;
let schemaReady = false;
let initPromise = null;

const DB_PATH = "opfs://svi_maintenance.duckdb";

const MANUAL_BUNDLES = {
  mvp: {
    mainModule: duckdb_wasm,
    mainWorker: mvp_worker,
  },
  eh: {
    mainModule: duckdb_wasm_eh,
    mainWorker: eh_worker,
  },
};

const toRows = (table) => {
  if (!table) {
    return [];
  }

  if (typeof table.toArray === "function") {
    return table.toArray().map((row) => {
      if (row && typeof row.toJSON === "function") {
        return row.toJSON();
      }
      return row;
    });
  }

  return [];
};

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;

export const initDuckDB = async () => {
  if (connection) {
    return { db, connection };
  }

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    // Si el flag está activo, limpiar OPFS antes de abrir la DB
    if (RESET_DB_ON_INIT) {
      try {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry("svi_maintenance.duckdb", { recursive: true });
        console.warn("[DuckDB] RESET_DB_ON_INIT activo: OPFS limpiado. Cambia el flag a 0 después del reset.");
      } catch {
        // El archivo puede no existir aún, ignorar
      }
    }

    if (!db) {
      const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
      const worker = new Worker(bundle.mainWorker);
      const logger = new duckdb.ConsoleLogger();

      db = new duckdb.AsyncDuckDB(logger, worker);
      await db.instantiate(bundle.mainModule, bundle.pthreadWorker);

      try {
        await db.open({
          path: DB_PATH,
          accessMode: duckdb.DuckDBAccessMode.READ_WRITE,
        });
      } catch (error) {
        console.warn("No se pudo abrir DuckDB persistente en OPFS. Se usará memoria.", error);
      }
    }

    if (!connection) {
      connection = await db.connect();
    }
    return { db, connection };
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
};

export const executeSQL = async (sql) => {
  const { connection: conn } = await initDuckDB();
  if (!conn) {
    throw new Error("DuckDB no pudo inicializar una conexión válida.");
  }
  return conn.query(sql);
};

export const queryRows = async (sql) => {
  const table = await executeSQL(sql);
  return toRows(table);
};

export const ensureMaintenanceSchema = async () => {
  if (schemaReady) {
    return;
  }

  await executeSQL(`
    CREATE TABLE IF NOT EXISTS kiwi_events (
      folder_key VARCHAR,
      source_file VARCHAR,
      file_signature VARCHAR,
      fecha_key VARCHAR,
      maq VARCHAR,
      cod VARCHAR,
      tipo VARCHAR,
      descripcion VARCHAR,
      ini VARCHAR,
      fin VARCHAR,
      tiempo_h DOUBLE,
      created_at TIMESTAMP DEFAULT NOW(),
      fecha_real VARCHAR
    );

    CREATE TABLE IF NOT EXISTS programmed_hours (
      folder_key VARCHAR,
      source_file VARCHAR,
      file_signature VARCHAR,
      fecha_key VARCHAR,
      corrug DOUBLE,
      kba DOUBLE,
      ward DOUBLE,
      isowa DOUBLE,
      martin DOUBLE,
      eterna DOUBLE,
      laminadora DOUBLE,
      total DOUBLE,
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS file_signatures (
      folder_key VARCHAR,
      source_file VARCHAR,
      file_signature VARCHAR,
      processed_at TIMESTAMP,
      PRIMARY KEY (folder_key, source_file)
    );

    CREATE TABLE IF NOT EXISTS codigos_lookup (
      cod VARCHAR PRIMARY KEY,
      cuerpo VARCHAR,
      nombre_pauta VARCHAR
    );

    CREATE TABLE IF NOT EXISTS ordenes (
      ORDEN VARCHAR,
      DESCRIPCION VARCHAR,
      DESCRIPCION_CUERPO VARCHAR,
      ESTADO VARCHAR,
      CAT_04 VARCHAR,
      ASIGNADO_A VARCHAR,
      SUPERVISOR VARCHAR,
      N_UNIDAD VARCHAR,
      FECHA_ORDEN VARCHAR,
      FECHA_FINALIZACION VARCHAR,
      problema VARCHAR,
      COMENTARIO_ESTADO VARCHAR,
      EQUIPOS VARCHAR
    );
  `);

  // Migraciones: agregar columnas nuevas a tablas existentes (OPFS puede tener schema viejo)
  await executeSQL(`
    ALTER TABLE kiwi_events ADD COLUMN IF NOT EXISTS fecha_real VARCHAR;
  `);
  await executeSQL(`
    ALTER TABLE codigos_lookup ADD COLUMN IF NOT EXISTS nombre_pauta VARCHAR;
  `);

  schemaReady = true;
};

export const upsertFileSignature = async (folderKey, sourceFile, signature) => {
  await executeSQL(`
    INSERT INTO file_signatures (folder_key, source_file, file_signature, processed_at)
    VALUES (${quote(folderKey)}, ${quote(sourceFile)}, ${quote(signature)}, NOW())
    ON CONFLICT (folder_key, source_file)
    DO UPDATE SET
      file_signature = excluded.file_signature,
      processed_at = excluded.processed_at;
  `);
};

export const getFileSignatures = async (folderKey) => {
  return queryRows(`
    SELECT source_file, file_signature, processed_at
    FROM file_signatures
    WHERE folder_key = ${quote(folderKey)}
    ORDER BY source_file;
  `);
};

export const deleteFileData = async (folderKey, sourceFile) => {
  await executeSQL(`
    DELETE FROM kiwi_events
    WHERE folder_key = ${quote(folderKey)} AND source_file = ${quote(sourceFile)};

    DELETE FROM programmed_hours
    WHERE folder_key = ${quote(folderKey)} AND source_file = ${quote(sourceFile)};
  `);
};

export const folderHasData = async (folderKey) => {
  const rows = await queryRows(`
    SELECT
      (SELECT COUNT(*) FROM kiwi_events WHERE folder_key = ${quote(folderKey)})
      +
      (SELECT COUNT(*) FROM programmed_hours WHERE folder_key = ${quote(folderKey)})
      AS total;
  `);

  return Number(rows?.[0]?.total || 0) > 0;
};

export const exportFolderToParquet = async (folderKey) => {
  // Skip parquet export - solo usar tablas en memoria
  // OPFS file handles requieren configuración específica en DuckDB-WASM
  // que no es compatible con todos los navegadores
  console.log(`[DuckDB] Datos de ${folderKey} guardados en memoria (parquet export deshabilitado)`);
  return { kiwiPath: null, programmedPath: null };
};

export const importFolderFromParquet = async (folderKey) => {
  // No-op: datos se mantienen en tablas en memoria
  // Ya no usamos archivos parquet por problemas de compatibilidad con OPFS
  console.log(`[DuckDB] Usando datos en memoria para ${folderKey}`);
};
