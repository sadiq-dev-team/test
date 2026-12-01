/**
 * ============================================================================
 * KONFIGURASI UTAMA & VARIABEL ID STORAGE — SCHOOL SHUTTLE TRACKER SADIQ
 * ============================================================================
 * Ubah 3 variabel ID di bawah ini untuk memindahkan / memperbarui sumber
 * Google Sheets maupun Folder Google Drive QR & Foto Verifikasi.
 *
 * Catatan:
 * - Admin juga dapat mengganti ID secara dinamis melalui Panel Pengaturan Admin
 *   di aplikasi (tersimpan di Script Properties / tab Settings) tanpa deploy ulang.
 * - Prioritas resolusi ID:
 *   1) Script Properties ('SHUTTLE_SPREADSHEET_ID', 'SHUTTLE_DRIVE_FOLDER_QR_ID', 'SHUTTLE_DRIVE_FOLDER_FOTO_ID')
 *   2) Tab 'Settings' (khusus Drive Folder QR & Foto)
 *   3) Nilai default ENV_CONFIG di bawah ini.
 */
const ENV_CONFIG = Object.freeze({
  APP_BUILD_VERSION: '2026.11.23-r7',
  SPREADSHEET_ID: 'MASUKKAN_ID_GOOGLE_SHEET_DI_SINI',
  DRIVE_FOLDER_QR_ID: 'MASUKKAN_ID_FOLDER_DRIVE_QR_DI_SINI',
  DRIVE_FOLDER_FOTO_ID: 'MASUKKAN_ID_FOLDER_DRIVE_FOTO_DI_SINI',
  RESTRICTED_DOMAIN: 'sadiq.sch.id',
  TIMEZONE: 'Asia/Makassar',
  SCHOOL_NAME: 'Sekolah Alam Darul Istiqamah (SADIQ)',
  DEFAULT_SCHOOL_COORDS: '-5.044500, 119.571671'
});

const PROP_KEYS = Object.freeze({
  SPREADSHEET_ID: 'SHUTTLE_SPREADSHEET_ID',
  DRIVE_FOLDER_QR_ID: 'SHUTTLE_DRIVE_FOLDER_QR_ID',
  DRIVE_FOLDER_FOTO_ID: 'SHUTTLE_DRIVE_FOLDER_FOTO_ID',
  DATA_VERSION: 'SHUTTLE_DATA_VERSION'
});

const SHEET = Object.freeze({
  USERS: 'Users',
  ARMADA_RUTE: 'Armada_Rute',
  SISWA: 'Siswa',
  PENGECUALIAN: 'Pengecualian_Harian',
  TRIP: 'Trip_Harian',
  LOG_SISWA: 'Log_Siswa',
  LIVE_GPS: 'Live_GPS',
  SETTINGS: 'Settings'
});

const ROLE = Object.freeze({
  ADMIN: 'ADMIN',
  MANAGER: 'MANAGER',
  DRIVER: 'DRIVER',
  GURU: 'GURU',
  ORTU: 'ORTU'
});

const SESI = Object.freeze({
  PAGI: 'PAGI',
  PULANG: 'PULANG',
  KEDUANYA: 'KEDUANYA'
});

const TRIP_STATUS = Object.freeze({
  BERANGKAT: 'BERANGKAT',
  DALAM_PERJALANAN: 'DALAM_PERJALANAN',
  SELESAI: 'SELESAI'
});

const STUDENT_STATUS = Object.freeze({
  MENUNGGU: 'MENUNGGU',
  NAIK: 'NAIK',
  TURUN: 'TURUN',
  BATAL_JEMPUT: 'BATAL_JEMPUT'
});

const CHECKPOINTS_PAGI = Object.freeze([
  'Persiapan Kendaraan',
  'Jalan - Penjemputan Siswa',
  'Selesai - Tiba di Sekolah'
]);

const CHECKPOINTS_PULANG = Object.freeze([
  'Persiapan - Siswa Naik di Sekolah',
  'Jalan - Pengantaran Siswa',
  'Kembali ke sekolah'
]);

const DEFAULT_SETTINGS = Object.freeze([
  { Key: 'ENABLE_QR_VERIFICATION', Value: 'FALSE', Keterangan: 'TRUE/FALSE — Jika FALSE, hanya tampil untuk ADMIN (Mode Uji Coba)' },
  { Key: 'ENABLE_PHOTO_UPLOAD', Value: 'FALSE', Keterangan: 'TRUE/FALSE — Jika FALSE, hanya tampil untuk ADMIN (Mode Uji Coba)' },
  { Key: 'GPS_INTERVAL_SECONDS', Value: '30', Keterangan: 'Interval kirim GPS otomatis dalam detik (min 15)' },
  { Key: 'DRIVE_FOLDER_QR_ID', Value: '', Keterangan: 'Opsional override ID Folder Drive penyimpan file QR Siswa' },
  { Key: 'DRIVE_FOLDER_FOTO_ID', Value: '', Keterangan: 'Opsional override ID Folder Drive penyimpan Foto Verifikasi' },
  { Key: 'KOORDINAT_SEKOLAH', Value: ENV_CONFIG.DEFAULT_SCHOOL_COORDS, Keterangan: 'Koordinat sekolah format: Lat, Lng' },
  { Key: 'NAMA_SEKOLAH', Value: ENV_CONFIG.SCHOOL_NAME, Keterangan: 'Nama sekolah yang tampil di header & cetak laporan' },
  { Key: 'MANIFEST_CONFIGS_JSON', Value: '', Keterangan: 'JSON daftar preset konfigurasi manifest perjalanan persisten' }
]);

function isPlaceholderId_(val) {
  const s = String(val || '').trim();
  return !s || s.indexOf('MASUKKAN_ID_') === 0;
}

/**
 * Mengembalikan ID Spreadsheet aktif beserta sumber resolusinya.
 * @returns {{ id: string, source: string }}
 */
function resolveSpreadsheetConfig_() {
  const prop = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.SPREADSHEET_ID);
  if (prop && String(prop).trim()) {
    return { id: String(prop).trim(), source: 'ScriptProperties' };
  }
  return { id: String(ENV_CONFIG.SPREADSHEET_ID || '').trim(), source: 'config.gs' };
}

function getSpreadsheetId_() {
  const info = resolveSpreadsheetConfig_();
  if (isPlaceholderId_(info.id)) {
    throw appError_('CONFIG_MISSING', 'SPREADSHEET_ID belum diatur. Isi variabel ENV_CONFIG.SPREADSHEET_ID di config.gs atau atur melalui Panel Admin.');
  }
  return info.id;
}

function getDb_() {
  return SpreadsheetApp.openById(getSpreadsheetId_());
}

/**
 * Resolusi ID Folder Drive QR & Foto: ScriptProperties -> tab Settings -> config.gs.
 * @param {'QR'|'FOTO'} kind
 * @returns {{ id: string, source: string }}
 */
function resolveDriveFolderConfig_(kind) {
  const props = PropertiesService.getScriptProperties();
  const propKey = kind === 'QR' ? PROP_KEYS.DRIVE_FOLDER_QR_ID : PROP_KEYS.DRIVE_FOLDER_FOTO_ID;
  const settingKey = kind === 'QR' ? 'DRIVE_FOLDER_QR_ID' : 'DRIVE_FOLDER_FOTO_ID';
  const envVal = kind === 'QR' ? ENV_CONFIG.DRIVE_FOLDER_QR_ID : ENV_CONFIG.DRIVE_FOLDER_FOTO_ID;

  const propVal = props.getProperty(propKey);
  if (propVal && !isPlaceholderId_(propVal)) {
    return { id: String(propVal).trim(), source: 'ScriptProperties' };
  }

  try {
    const settings = getSettingsMap_();
    if (settings[settingKey] && !isPlaceholderId_(settings[settingKey])) {
      return { id: String(settings[settingKey]).trim(), source: 'Sheet Settings' };
    }
  } catch (ignore) {
    // Abaikan jika Sheet belum terhubung saat pengecekan awal
  }

  return { id: String(envVal || '').trim(), source: 'config.gs' };
}

function getDriveFolderId_(kind) {
  const info = resolveDriveFolderConfig_(kind);
  if (isPlaceholderId_(info.id)) {
    const label = kind === 'QR' ? 'DRIVE_FOLDER_QR_ID' : 'DRIVE_FOLDER_FOTO_ID';
    throw appError_('FOLDER_CONFIG_MISSING', label + ' belum diatur di config.gs, Script Properties, atau tab Settings.');
  }
  return info.id;
}

/**
 * Mengambil seluruh baris Settings sebagai map Key -> Value (dengan cache 5 menit).
 * @returns {Object<string, string>}
 */
function getSettingsMap_() {
  const cached = cacheGet_('shuttle:settings');
  if (cached) return cached;

  const map = {};
  DEFAULT_SETTINGS.forEach(function (d) {
    map[d.Key] = d.Value;
  });

  const table = readTableCached_(SHEET.SETTINGS, 120);
  table.rows.forEach(function (r) {
    const k = String(r.Key || '').trim();
    if (k) {
      map[k] = r.Value === undefined || r.Value === null ? '' : String(r.Value).trim();
    }
  });

  cachePut_('shuttle:settings', map, 300);
  return map;
}

function clearSettingsCache_() {
  cacheRemove_('shuttle:settings');
  bumpDataVersion_('SETTINGS');
}

function getStorageDiagnostics_() {
  const ssInfo = resolveSpreadsheetConfig_();
  const qrInfo = resolveDriveFolderConfig_('QR');
  const fotoInfo = resolveDriveFolderConfig_('FOTO');
  return {
    spreadsheetId: ssInfo.id,
    spreadsheetSource: ssInfo.source,
    spreadsheetConfigured: !isPlaceholderId_(ssInfo.id),
    driveFolderQrId: qrInfo.id,
    driveFolderQrSource: qrInfo.source,
    driveFolderQrConfigured: !isPlaceholderId_(qrInfo.id),
    driveFolderFotoId: fotoInfo.id,
    driveFolderFotoSource: fotoInfo.source,
    driveFolderFotoConfigured: !isPlaceholderId_(fotoInfo.id),
    defaultSpreadsheetId: ENV_CONFIG.SPREADSHEET_ID,
    defaultQrFolderId: ENV_CONFIG.DRIVE_FOLDER_QR_ID,
    defaultFotoFolderId: ENV_CONFIG.DRIVE_FOLDER_FOTO_ID
  };
}
