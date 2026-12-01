/**
 * Lapisan akses data Google Sheets (batch getValues/setValues), LockService,
 * CacheService, serta helper tanggal & waktu WITA.
 */

function cacheGet_(key) {
  try {
    const raw = CacheService.getScriptCache().get(String(key));
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function cachePut_(key, data, ttlSeconds) {
  try {
    const json = JSON.stringify(data);
    if (json && json.length < 95000) {
      CacheService.getScriptCache().put(String(key), json, ttlSeconds || 60);
    }
  } catch (e) {
    Logger.log('cachePut_ warning: ' + e);
  }
}

function cacheRemove_(key) {
  try {
    CacheService.getScriptCache().remove(String(key));
  } catch (e) {
    // ignore
  }
}

function getDataVersion_() {
  const mem = cacheGet_('shuttle:data_ver');
  if (mem) return String(mem);
  let ver = '1';
  try {
    const propVer = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.DATA_VERSION);
    if (propVer) ver = String(propVer);
    else PropertiesService.getScriptProperties().setProperty(PROP_KEYS.DATA_VERSION, ver);
  } catch (ignore) {}
  cachePut_('shuttle:data_ver', ver, 300);
  return ver;
}

function bumpDataVersion_() {
  const nextVer = String(Date.now());
  try {
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.DATA_VERSION, nextVer);
  } catch (ignore) {}
  cachePut_('shuttle:data_ver', nextVer, 300);
  return nextVer;
}

function readTableCached_(sheetName, ttlSeconds, ssOverride) {
  if (ssOverride) return readTable_(sheetName, ssOverride);
  const ver = getDataVersion_();
  const key = 'shuttle:tbl:' + ver + ':' + sheetName;
  const cached = cacheGet_(key);
  if (cached && cached.headers && cached.rows) return cached;

  const tbl = readTable_(sheetName);
  const slim = { headers: tbl.headers, rows: tbl.rows };
  cachePut_(key, slim, ttlSeconds || 90);
  return slim;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(12000);
    return fn();
  } catch (e) {
    if (e && e.appCode) throw e;
    if (String(e).indexOf('Lock') !== -1 || String(e).indexOf('timeout') !== -1) {
      throw appError_('LOCK_TIMEOUT', 'Server sedang memproses transaksi petugas lain. Silakan coba sesaat lagi.');
    }
    throw e;
  } finally {
    try {
      lock.releaseLock();
    } catch (ignore) {}
  }
}

function todayIso_() {
  return Utilities.formatDate(new Date(), ENV_CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function nowTimeStr_() {
  return Utilities.formatDate(new Date(), ENV_CONFIG.TIMEZONE, 'HH:mm:ss');
}

function nowIso_() {
  return Utilities.formatDate(new Date(), ENV_CONFIG.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function fmtCellDate_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, ENV_CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return s;
}

function fmtCellTime_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, ENV_CONFIG.TIMEZONE, 'HH:mm:ss');
  }
  return String(val).trim();
}

function toBool_(val) {
  if (val === true) return true;
  if (val === false || val === null || val === undefined) return false;
  const s = String(val).trim().toUpperCase();
  return s === 'TRUE' || s === '1' || s === 'YES' || s === 'YA';
}

function generateId_(prefix) {
  const stamp = Utilities.formatDate(new Date(), ENV_CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return (prefix || 'ID') + '-' + stamp + '-' + rand;
}

function getSheet_(sheetName, ssOverride) {
  const ss = ssOverride || getDb_();
  const ws = ss.getSheetByName(sheetName);
  if (!ws) {
    throw appError_('SHEET_NOT_FOUND', 'Tab "' + sheetName + '" tidak ditemukan. Jalankan Auto-Setup 8 Tab dari Pengaturan Admin.');
  }
  return ws;
}

/**
 * Membaca seluruh tabel dalam 1 panggilan batch getValues().
 * @param {string} sheetName
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [ssOverride]
 * @returns {{ sheet: GoogleAppsScript.Spreadsheet.Sheet, headers: string[], rows: Object[] }}
 */
function readTable_(sheetName, ssOverride) {
  const ws = getSheet_(sheetName, ssOverride);
  const lastRow = ws.getLastRow();
  const lastCol = ws.getLastColumn();
  if (lastRow < 1 || lastCol < 1) {
    return { sheet: ws, headers: [], rows: [] };
  }
  const values = ws.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0].map(function (h) {
    return String(h || '').trim();
  });
  const rows = [];
  for (let r = 1; r < values.length; r++) {
    const rowArr = values[r];
    let hasValue = false;
    const obj = { _row: r + 1 };
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      let v = rowArr[c];
      if (v !== '' && v !== null && v !== undefined) hasValue = true;
      if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime())) {
        if (key === 'Tanggal') v = fmtCellDate_(v);
        else if (key === 'Waktu_Berangkat' || key === 'Waktu_Tiba' || key === 'Waktu_Naik' || key === 'Waktu_Turun') v = fmtCellTime_(v);
        else v = Utilities.formatDate(v, ENV_CONFIG.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
      }
      obj[key] = v === null || v === undefined ? '' : v;
    }
    if (hasValue) rows.push(obj);
  }
  return { sheet: ws, headers: headers, rows: rows };
}

function appendRows_(sheetName, rowObjects, ssOverride) {
  if (!rowObjects || !rowObjects.length) return;
  const ws = getSheet_(sheetName, ssOverride);
  const lastCol = ws.getLastColumn();
  const headers = ws.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });
  const matrix = rowObjects.map(function (obj) {
    return headers.map(function (h) {
      return obj[h] !== undefined && obj[h] !== null ? obj[h] : '';
    });
  });
  const startRow = Math.max(ws.getLastRow() + 1, 2);
  ws.getRange(startRow, 1, matrix.length, headers.length).setValues(matrix);
  if (!ssOverride) bumpDataVersion_();
}

/**
 * Memperbarui baris berdasarkan keyColumn (atau menambah baru bila belum ada).
 */
function upsertRowByKey_(sheetName, keyColumn, rowObj, ssOverride) {
  const table = readTable_(sheetName, ssOverride);
  const headers = table.headers;
  const targetVal = String(rowObj[keyColumn] || '').trim();
  let matchRowIndex = -1;
  let existing = {};

  for (let i = 0; i < table.rows.length; i++) {
    if (String(table.rows[i][keyColumn] || '').trim() === targetVal) {
      matchRowIndex = table.rows[i]._row;
      existing = table.rows[i];
      break;
    }
  }

  const merged = Object.assign({}, existing, rowObj);
  const rowArr = headers.map(function (h) {
    return merged[h] !== undefined && merged[h] !== null ? merged[h] : '';
  });

  if (matchRowIndex > 1) {
    table.sheet.getRange(matchRowIndex, 1, 1, headers.length).setValues([rowArr]);
  } else {
    const startRow = Math.max(table.sheet.getLastRow() + 1, 2);
    table.sheet.getRange(startRow, 1, 1, headers.length).setValues([rowArr]);
  }
  if (!ssOverride) bumpDataVersion_();
  return merged;
}

function deleteRowByKey_(sheetName, keyColumn, keyValue, ssOverride) {
  const table = readTable_(sheetName, ssOverride);
  const target = String(keyValue || '').trim();
  for (let i = table.rows.length - 1; i >= 0; i--) {
    if (String(table.rows[i][keyColumn] || '').trim() === target) {
      table.sheet.deleteRow(table.rows[i]._row);
      if (!ssOverride) bumpDataVersion_();
      return true;
    }
  }
  return false;
}

function parseCoords_(str) {
  if (!str) return null;
  const parts = String(str).split(',').map(function (p) {
    return parseFloat(p.trim());
  });
  if (parts.length !== 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
  return { lat: parts[0], lng: parts[1] };
}

function serialize_(val) {
  return JSON.parse(JSON.stringify(val));
}
