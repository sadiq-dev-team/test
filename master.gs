/**
 * Pengelolaan Master Data (Users, Armada_Rute, Siswa), Feature Flag & Settings,
 * serta manajemen dinamis Variabel ID Spreadsheet & Folder Drive QR/Foto.
 */

function getManifestConfigs_() {
  const settings = getSettingsMap_();
  const hasRaw = Object.prototype.hasOwnProperty.call(settings, 'MANIFEST_CONFIGS_JSON');
  const raw = String(settings.MANIFEST_CONFIGS_JSON || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch (ignore) {}
  } else if (hasRaw && settings.MANIFEST_CONFIGS_JSON === '[]') {
    return [];
  }

  const list = [];
  const armadaRows = readTableCached_(SHEET.ARMADA_RUTE, 90).rows.filter(function (a) { return toBool_(a.Status_Aktif); });
  const siswaRows = readTableCached_(SHEET.SISWA, 90).rows.filter(function (s) { return toBool_(s.Status_Aktif); });
  armadaRows.forEach(function (r) {
    const idRute = String(r.ID_Rute || '').trim();
    if (!idRute) return;
    const pagiNis = siswaRows.filter(function (s) { return String(s.ID_Rute_Pagi || '').trim() === idRute; })
      .sort(function (a, b) { return Number(a.Urutan_Jemput || 999) - Number(b.Urutan_Jemput || 999); })
      .map(function (s) { return String(s.NIS || '').trim(); });
    const pulangNis = siswaRows.filter(function (s) { return String(s.ID_Rute_Pulang || '').trim() === idRute; })
      .sort(function (a, b) { return Number(a.Urutan_Jemput || 999) - Number(b.Urutan_Jemput || 999); })
      .map(function (s) { return String(s.NIS || '').trim(); });
    if (pagiNis.length) {
      list.push({
        idManifest: 'MNF-' + idRute + '-PAGI',
        labelManifest: 'Penjemputan · ' + String(r.Nama_Rute || idRute),
        idRute: idRute,
        sesi: SESI.PAGI,
        nisList: pagiNis,
        updatedAt: '',
        updatedBy: 'Default Rute'
      });
    }
    if (pulangNis.length) {
      list.push({
        idManifest: 'MNF-' + idRute + '-PULANG',
        labelManifest: 'Pengantaran · ' + String(r.Nama_Rute || idRute),
        idRute: idRute,
        sesi: SESI.PULANG,
        nisList: pulangNis,
        updatedAt: '',
        updatedBy: 'Default Rute'
      });
    }
  });
  return list;
}

function saveManifestConfig_(actor, payload) {
  return withLock_(function () {
    const p = payload || {};
    const labelManifest = String(p.labelManifest || '').trim();
    const idRute = String(p.idRute || '').trim();
    const sesi = String(p.sesi || SESI.KEDUANYA).trim().toUpperCase();
    const rawNis = Array.isArray(p.nisList) ? p.nisList : [];
    const seen = {};
    const nisList = [];
    rawNis.forEach(function (n) {
      const clean = String(n || '').trim();
      if (clean && !seen[clean]) {
        seen[clean] = true;
        nisList.push(clean);
      }
    });

    if (!labelManifest) throw appError_('INVALID_INPUT', 'Label/Nama Manifest wajib diisi.');
    if (!idRute) throw appError_('INVALID_INPUT', 'Rute & Armada wajib dipilih.');
    if ([SESI.PAGI, SESI.PULANG, SESI.KEDUANYA].indexOf(sesi) === -1) {
      throw appError_('INVALID_INPUT', 'Sesi manifest tidak valid.');
    }
    if (!nisList.length) throw appError_('INVALID_INPUT', 'Pilih minimal 1 siswa untuk manifest perjalanan ini.');

    const list = getManifestConfigs_().slice();
    const idManifest = String(p.idManifest || '').trim() || generateId_('MNF');
    const savedObj = {
      idManifest: idManifest,
      labelManifest: labelManifest,
      idRute: idRute,
      sesi: sesi,
      nisList: nisList,
      updatedAt: nowIso_(),
      updatedBy: (actor && (actor.nama || actor.email)) || 'Internal'
    };

    const idx = list.findIndex(function (m) { return String(m.idManifest) === idManifest; });
    if (idx !== -1) list[idx] = savedObj;
    else list.unshift(savedObj);

    saveSettings_({ MANIFEST_CONFIGS_JSON: JSON.stringify(list) });
    return { item: savedObj, manifestConfigs: list };
  });
}

function deleteManifestConfig_(idManifest) {
  return withLock_(function () {
    const cleanId = String(idManifest || '').trim();
    if (!cleanId) throw appError_('INVALID_INPUT', 'ID Manifest tidak ditemukan.');
    const nextList = getManifestConfigs_().filter(function (m) {
      return String(m.idManifest) !== cleanId;
    });
    saveSettings_({ MANIFEST_CONFIGS_JSON: JSON.stringify(nextList) });
    return { deleted: true, idManifest: cleanId, manifestConfigs: nextList };
  });
}

function getMasterBundle_(actor) {
  const settings = getSettingsMap_();
  const armadaRute = readTableCached_(SHEET.ARMADA_RUTE, 90).rows;
  const siswa = readTableCached_(SHEET.SISWA, 90).rows;
  const users = actor.isAdmin ? readTableCached_(SHEET.USERS, 90).rows : [];

  return {
    users: users,
    armadaRute: armadaRute,
    siswa: siswa,
    manifestConfigs: getManifestConfigs_(),
    settings: settings,
    storageDiagnostics: actor.isAdmin ? getStorageDiagnostics_() : null
  };
}

function saveUser_(payload) {
  return withLock_(function () {
    const email = String(payload && payload.Email_Sekolah ? payload.Email_Sekolah : '').trim().toLowerCase();
    if (!email || email.indexOf('@') === -1) throw appError_('INVALID_INPUT', 'Email sekolah tidak valid.');
    const obj = {
      Email_Sekolah: email,
      Nama: String(payload.Nama || '').trim() || email,
      Role: String(payload.Role || ROLE.GURU).trim().toUpperCase(),
      ID_Armada_Default: String(payload.ID_Armada_Default || '').trim(),
      Status_Aktif: toBool_(payload.Status_Aktif !== undefined ? payload.Status_Aktif : true) ? 'TRUE' : 'FALSE'
    };
    return upsertRowByKey_(SHEET.USERS, 'Email_Sekolah', obj);
  });
}

function saveArmadaRute_(payload) {
  return withLock_(function () {
    const idRute = String(payload && payload.ID_Rute ? payload.ID_Rute : '').trim() || ('RT-' + Math.random().toString(36).slice(2, 5).toUpperCase());
    const obj = {
      ID_Rute: idRute,
      Nama_Rute: String(payload.Nama_Rute || '').trim(),
      ID_Mobil: String(payload.ID_Mobil || '').trim(),
      Plat_Nomor: String(payload.Plat_Nomor || '').trim(),
      Nama_Mobil: String(payload.Nama_Mobil || '').trim(),
      Kapasitas: Number(payload.Kapasitas || 12),
      Email_Driver_Default: String(payload.Email_Driver_Default || '').trim().toLowerCase(),
      Status_Aktif: toBool_(payload.Status_Aktif !== undefined ? payload.Status_Aktif : true) ? 'TRUE' : 'FALSE'
    };
    if (!obj.Nama_Rute || !obj.ID_Mobil) {
      throw appError_('INVALID_INPUT', 'ID Mobil dan Nama Rute wajib diisi.');
    }
    return upsertRowByKey_(SHEET.ARMADA_RUTE, 'ID_Rute', obj);
  });
}

function saveStudent_(payload) {
  return withLock_(function () {
    const nis = String(payload && payload.NIS ? payload.NIS : '').trim();
    const nama = String(payload && payload.Nama_Siswa ? payload.Nama_Siswa : '').trim();
    if (!nis || !nama) throw appError_('INVALID_INPUT', 'NIS dan Nama Siswa wajib diisi.');

    const kodeUnik = String(payload.Kode_Unik_Ortu || '').trim().toUpperCase() || String(Math.floor(1000 + Math.random() * 9000));
    const qrToken = String(payload.QR_Token || '').trim() || ('SDQ-' + nis + '-' + kodeUnik);

    const obj = {
      NIS: nis,
      Kode_Unik_Ortu: kodeUnik,
      Nama_Siswa: nama,
      Kelas: String(payload.Kelas || '').trim(),
      ID_Rute_Pagi: String(payload.ID_Rute_Pagi || '').trim(),
      ID_Rute_Pulang: String(payload.ID_Rute_Pulang || '').trim(),
      Urutan_Jemput: Number(payload.Urutan_Jemput || 1),
      Alamat_Singkat: String(payload.Alamat_Singkat || '').trim(),
      Koordinat_Rumah: String(payload.Koordinat_Rumah || '').trim(),
      No_WA_Ortu: String(payload.No_WA_Ortu || '').trim().replace(/[^0-9]/g, ''),
      Status_Aktif: toBool_(payload.Status_Aktif !== undefined ? payload.Status_Aktif : true) ? 'TRUE' : 'FALSE',
      QR_Token: qrToken,
      QR_File_ID: String(payload.QR_File_ID || '').trim()
    };
    return upsertRowByKey_(SHEET.SISWA, 'NIS', obj);
  });
}

function saveSettings_(updates) {
  return withLock_(function () {
    const map = updates || {};
    const table = readTable_(SHEET.SETTINGS);
    const descByKey = {};
    DEFAULT_SETTINGS.forEach(function (d) { descByKey[d.Key] = d.Keterangan; });
    table.rows.forEach(function (r) { descByKey[r.Key] = r.Keterangan; });

    Object.keys(map).forEach(function (key) {
      upsertRowByKey_(SHEET.SETTINGS, 'Key', {
        Key: key,
        Value: String(map[key] === undefined || map[key] === null ? '' : map[key]).trim(),
        Keterangan: descByKey[key] || 'Pengaturan kustom'
      });
    });

    clearSettingsCache_();
    return getSettingsMap_();
  });
}

/**
 * Menyimpan atau mereset variabel ID Sheet & Folder Drive QR/Foto ke Script Properties (dan sinkron ke tab Settings).
 */
function saveStorageIds_(payload) {
  const props = PropertiesService.getScriptProperties();
  if (payload && payload.resetToDefault) {
    props.deleteProperty(PROP_KEYS.SPREADSHEET_ID);
    props.deleteProperty(PROP_KEYS.DRIVE_FOLDER_QR_ID);
    props.deleteProperty(PROP_KEYS.DRIVE_FOLDER_FOTO_ID);
    clearSettingsCache_();
    return getStorageDiagnostics_();
  }

  const ssId = String(payload && payload.spreadsheetId ? payload.spreadsheetId : '').trim();
  const qrId = String(payload && payload.driveFolderQrId ? payload.driveFolderQrId : '').trim();
  const fotoId = String(payload && payload.driveFolderFotoId ? payload.driveFolderFotoId : '').trim();

  if (ssId) props.setProperty(PROP_KEYS.SPREADSHEET_ID, ssId);
  else props.deleteProperty(PROP_KEYS.SPREADSHEET_ID);

  if (qrId) props.setProperty(PROP_KEYS.DRIVE_FOLDER_QR_ID, qrId);
  else props.deleteProperty(PROP_KEYS.DRIVE_FOLDER_QR_ID);

  if (fotoId) props.setProperty(PROP_KEYS.DRIVE_FOLDER_FOTO_ID, fotoId);
  else props.deleteProperty(PROP_KEYS.DRIVE_FOLDER_FOTO_ID);

  // Sinkronkan folder ID ke tab Settings jika Spreadsheet dapat diakses
  try {
    if (!isPlaceholderId_(resolveSpreadsheetConfig_().id)) {
      saveSettings_({
        DRIVE_FOLDER_QR_ID: qrId,
        DRIVE_FOLDER_FOTO_ID: fotoId
      });
    }
  } catch (ignore) {}

  clearSettingsCache_();
  return getStorageDiagnostics_();
}
