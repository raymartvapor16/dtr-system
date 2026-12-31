import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite';
import { openDB } from 'idb';
import initSqlJs, { type Database as SqlJsDatabase, type SqlValue } from 'sql.js';
import { DEFAULT_BUILTIN_TEMPLATES, SQLITE_SCHEMA_STATEMENTS } from './schema';

const IDB_NAME = 'dtr_scanner_sqlite_store';
const IDB_STORE = 'databases';
const IDB_KEY = 'dtr_system.sqlite';
const NATIVE_DB_NAME = 'dtr_system_db';

export type SqlParam = string | number | null | Uint8Array;

export interface SqlEngineStatus {
  mode: 'capacitor_native_sqlite' | 'wasm_sqlite_indexeddb' | 'wasm_sqlite_memory';
  dbName: string;
  sizeBytes: number;
  ready: boolean;
}

class EmbeddedSqliteEngine {
  private nativeDb: SQLiteDBConnection | null = null;
  private nativeConn: SQLiteConnection | null = null;
  private wasmDb: SqlJsDatabase | null = null;
  private mode: SqlEngineStatus['mode'] = 'wasm_sqlite_memory';
  private initPromise: Promise<void> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  async init(options?: { memoryOnly?: boolean }): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.doInit(options?.memoryOnly ?? false);
    return this.initPromise;
  }

  private async doInit(memoryOnly: boolean): Promise<void> {
    const isNativePhone = !memoryOnly && typeof window !== 'undefined' && Capacitor.isNativePlatform();

    if (isNativePhone) {
      try {
        this.nativeConn = new SQLiteConnection(CapacitorSQLite);
        const ret = await this.nativeConn.checkConnectionsConsistency();
        const isConn = (await this.nativeConn.isConnection(NATIVE_DB_NAME, false)).result;
        if (ret.result && isConn) {
          this.nativeDb = await this.nativeConn.retrieveConnection(NATIVE_DB_NAME, false);
        } else {
          this.nativeDb = await this.nativeConn.createConnection(
            NATIVE_DB_NAME,
            false,
            'no-encryption',
            1,
            false
          );
        }
        await this.nativeDb.open();
        this.mode = 'capacitor_native_sqlite';
        await this.applySchema();
        await this.seedBuiltinTemplates();
        return;
      } catch (err) {
        console.warn('[SQLite] Native Capacitor SQLite unavailable, falling back to WASM SQLite:', err);
      }
    }

    // Embedded SQLite via WebAssembly (works 100% offline in mobile PWA, WebView, Desktop, and Vitest)
    const SQL = await initSqlJs({
      locateFile: (file: string) => {
        // In browser / PWA, load from local /public/sql-wasm.wasm (zero CDN dependency!)
        if (typeof window !== 'undefined' && window.location?.protocol?.startsWith('http')) {
          return `/${file}`;
        }
        // In Node / Vitest, let sql.js resolve from node_modules
        return `node_modules/sql.js/dist/${file}`;
      },
    });

    let savedBytes: Uint8Array | null = null;
    if (!memoryOnly && typeof indexedDB !== 'undefined') {
      try {
        savedBytes = await this.loadFromIndexedDb();
        this.mode = 'wasm_sqlite_indexeddb';
      } catch (err) {
        console.warn('[SQLite] IndexedDB unavailable, using in-memory SQLite:', err);
        this.mode = 'wasm_sqlite_memory';
      }
    } else {
      this.mode = 'wasm_sqlite_memory';
    }

    this.wasmDb = savedBytes ? new SQL.Database(savedBytes) : new SQL.Database();
    await this.applySchema();
    await this.seedBuiltinTemplates();
    if (this.mode === 'wasm_sqlite_indexeddb') {
      await this.persistNow();
    }
  }

  private async applySchema(): Promise<void> {
    for (const stmt of SQLITE_SCHEMA_STATEMENTS) {
      await this.execute(stmt);
    }
  }

  private async seedBuiltinTemplates(): Promise<void> {
    const existing = await this.query<{ cnt: number }>('SELECT COUNT(*) as cnt FROM dtr_templates');
    if ((existing[0]?.cnt ?? 0) > 0) return;

    const now = new Date().toISOString();
    for (const tpl of DEFAULT_BUILTIN_TEMPLATES) {
      await this.execute(
        `INSERT OR IGNORE INTO dtr_templates
          (id, name, company_name, format_type, is_two_up, column_mapping_json, header_signatures_json, time_format_hint, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tpl.id,
          tpl.name,
          tpl.companyName,
          tpl.formatType,
          tpl.isTwoUp,
          JSON.stringify(tpl.columnMapping),
          JSON.stringify(tpl.headerSignatures),
          tpl.timeFormatHint,
          now,
          now,
        ]
      );
    }
  }

  async execute(sql: string, params: SqlParam[] = []): Promise<void> {
    await this.ensureReady();
    if (this.nativeDb) {
      await this.nativeDb.run(sql, params as unknown[]);
      return;
    }
    if (!this.wasmDb) throw new Error('SQLite database not initialized');
    this.wasmDb.run(sql, params as SqlValue[]);
    this.schedulePersist();
  }

  async query<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    await this.ensureReady();
    if (this.nativeDb) {
      const res = await this.nativeDb.query(sql, params as unknown[]);
      return (res.values ?? []) as T[];
    }
    if (!this.wasmDb) throw new Error('SQLite database not initialized');
    const stmt = this.wasmDb.prepare(sql);
    try {
      if (params.length > 0) {
        stmt.bind(params as SqlValue[]);
      }
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  async exportDatabaseBytes(): Promise<Uint8Array> {
    await this.ensureReady();
    if (this.wasmDb) {
      return this.wasmDb.export();
    }
    throw new Error('Binary export is available in WASM SQLite mode; on native phones use OS backup or JSON export.');
  }

  async importDatabaseBytes(bytes: Uint8Array): Promise<void> {
    if (this.nativeDb) {
      throw new Error('Direct binary import is only supported in WASM SQLite mode.');
    }
    const SQL = await initSqlJs({
      locateFile: (file: string) => `/${file}`,
    });
    if (this.wasmDb) {
      this.wasmDb.close();
    }
    this.wasmDb = new SQL.Database(bytes);
    await this.applySchema();
    await this.persistNow();
  }

  getStatus(): SqlEngineStatus {
    const sizeBytes = this.wasmDb ? this.wasmDb.export().byteLength : 0;
    return {
      mode: this.mode,
      dbName: this.mode === 'capacitor_native_sqlite' ? NATIVE_DB_NAME : IDB_KEY,
      sizeBytes,
      ready: Boolean(this.nativeDb || this.wasmDb),
    };
  }

  async resetForTests(): Promise<void> {
    if (this.wasmDb) {
      this.wasmDb.close();
      this.wasmDb = null;
    }
    this.initPromise = null;
    await this.init({ memoryOnly: true });
  }

  private async ensureReady(): Promise<void> {
    if (!this.nativeDb && !this.wasmDb) {
      await this.init();
    }
  }

  private schedulePersist(): void {
    if (this.mode !== 'wasm_sqlite_indexeddb') return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      void this.persistNow();
    }, 200);
  }

  async persistNow(): Promise<void> {
    if (this.mode !== 'wasm_sqlite_indexeddb' || !this.wasmDb) return;
    try {
      const data = this.wasmDb.export();
      const idb = await openDB(IDB_NAME, 1, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        },
      });
      await idb.put(IDB_STORE, data, IDB_KEY);
    } catch (err) {
      console.error('[SQLite] Failed to persist database to IndexedDB:', err);
    }
  }

  private async loadFromIndexedDb(): Promise<Uint8Array | null> {
    const idb = await openDB(IDB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      },
    });
    const stored = await idb.get(IDB_STORE, IDB_KEY);
    if (stored instanceof Uint8Array) return stored;
    if (stored instanceof ArrayBuffer) return new Uint8Array(stored);
    return null;
  }
}

export const sqliteEngine = new EmbeddedSqliteEngine();
