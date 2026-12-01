/**
 * Inisialisasi struktur 8 tab Google Sheets, proteksi/styling header,
 * validasi dropdown, pengisian data sampel, dan diagnostik koneksi Storage ID.
 */

const SCHEMA_DEF_ = Object.freeze({
  Users: ['Email_Sekolah', 'Nama', 'Role', 'ID_Armada_Default', 'Status_Aktif'],
  Armada_Rute: ['ID_Rute', 'Nama_Rute', 'ID_Mobil', 'Plat_Nomor', 'Nama_Mobil', 'Kapasitas', 'Email_Driver_Default', 'Status_Aktif'],
  Siswa: [
    'NIS', 'Kode_Unik_Ortu', 'Nama_Siswa', 'Kelas',
    'ID_Rute_Pagi', 'ID_Rute_Pulang', 'Urutan_Jemput',
    'Alamat_Singkat', 'Koordinat_Rumah', 'No_WA_Ortu',
    'Status_Aktif', 'QR_Token', 'QR_File_ID'
  ],
  Pengecualian_Harian: ['ID_Exception', 'Tanggal', 'NIS', 'Sesi', 'Alasan', 'Catatan', 'Diinput_Oleh', 'Timestamp'],
  Trip_Harian: ['ID_Trip', 'Tanggal', 'Sesi', 'ID_Mobil', 'ID_Rute', 'Email_Driver', 'Status_Trip', 'Waktu_Berangkat', 'Waktu_Tiba', 'Catatan'],
  Log_Siswa: ['ID_Log', 'ID_Trip', 'Tanggal', 'Sesi', 'NIS', 'Status_Siswa', 'Waktu_Naik', 'Waktu_Turun', 'Metode_Verifikasi', 'URL_Foto_Drive', 'Petugas'],
  Live_GPS: ['ID_Mobil', 'ID_Trip_Aktif', 'Latitude', 'Longitude', 'Status_Checkpoint', 'Last_Updated'],
  Settings: ['Key', 'Value', 'Keterangan']
});

/**
 * Membentuk 8 tab wajib secara idempoten (aman dijalankan berulang kali).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [ssOverride]
 * @returns {{ spreadsheetName: string, createdTabs: string[], verifiedTabs: string[] }}
 */
function setupDatabase(ssOverride) {
  const ss = ssOverride || getDb_();
  const createdTabs = [];
  const verifiedTabs = [];

  Object.keys(SCHEMA_DEF_).forEach(function (tabName) {
    const expected = SCHEMA_DEF_[tabName];
    let ws = ss.getSheetByName(tabName);
    if (!ws) {
      ws = ss.insertSheet(tabName);
      ws.getRange(1, 1, 1, expected.length).setValues([expected]);
      formatHeaderRow_(ws, expected.length);
      createdTabs.push(tabName);
    } else {
      const lastCol = Math.max(ws.getLastColumn(), 1);
      const existingHeaders = ws.getLastRow() >= 1
        ? ws.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h || '').trim(); })
        : [];
      const missing = expected.filter(function (col) {
        return existingHeaders.indexOf(col) === -1;
      });
      if (existingHeaders.length === 0 || (existingHeaders.length === 1 && !existingHeaders[0])) {
        ws.getRange(1, 1, 1, expected.length).setValues([expected]);
        formatHeaderRow_(ws, expected.length);
      } else if (missing.length > 0) {
        const startCol = existingHeaders.filter(Boolean).length + 1;
        ws.getRange(1, startCol, 1, missing.length).setValues([missing]);
        formatHeaderRow_(ws, startCol + missing.length - 1);
      }
      verifiedTabs.push(tabName);
    }
  });

  // Hapus sheet bawaan kosong ('Sheet1') bila 8 tab utama sudah terbentuk
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1 && defaultSheet.getLastRow() === 0) {
    try {
      ss.deleteSheet(defaultSheet);
    } catch (ignore) {}
  }

  // Pastikan kunci Settings awal terisi jika belum ada
  const settingsTable = readTable_(SHEET.SETTINGS, ss);
  const existingKeys = {};
  settingsTable.rows.forEach(function (r) {
    if (r.Key) existingKeys[String(r.Key).trim()] = true;
  });
  const missingSettings = [];
  DEFAULT_SETTINGS.forEach(function (item) {
    if (!existingKeys[item.Key]) {
      missingSettings.push(item);
    }
  });
  if (missingSettings.length > 0) {
    appendRows_(SHEET.SETTINGS, missingSettings, ss);
  }
  clearSettingsCache_();

  return {
    spreadsheetName: ss.getName(),
    spreadsheetId: ss.getId(),
    createdTabs: createdTabs,
    verifiedTabs: verifiedTabs
  };
}

function formatHeaderRow_(ws, colCount) {
  try {
    const rng = ws.getRange(1, 1, 1, colCount);
    rng.setFontWeight('bold');
    rng.setBackground('#eff6ff');
    rng.setFontColor('#1e3a8a');
    ws.setFrozenRows(1);
  } catch (ignore) {}
}

/**
 * Mengisi data sampel awal (2 armada, 3 rute, ~12 siswa, 4 akun peran) secara idempoten.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [ssOverride]
 */
function seedDummyData(ssOverride) {
  const ss = ssOverride || getDb_();
  setupDatabase(ss);

  const effectiveEmail = (Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
  const sampleUsers = [
    { Email_Sekolah: 'admin.shuttle@sadiq.sch.id', Nama: 'Admin Operasional SADIQ', Role: 'ADMIN', ID_Armada_Default: '', Status_Aktif: 'TRUE' },
    { Email_Sekolah: 'manager.armada@sadiq.sch.id', Nama: 'Koordinator Armada Maros', Role: 'MANAGER', ID_Armada_Default: '', Status_Aktif: 'TRUE' },
    { Email_Sekolah: 'driver1@sadiq.sch.id', Nama: 'Pak Rahman (Driver 1)', Role: 'DRIVER', ID_Armada_Default: 'MBL-01', Status_Aktif: 'TRUE' },
    { Email_Sekolah: 'driver2@sadiq.sch.id', Nama: 'Pak Hendra (Driver 2)', Role: 'DRIVER', ID_Armada_Default: 'MBL-02', Status_Aktif: 'TRUE' },
    { Email_Sekolah: 'piket@sadiq.sch.id', Nama: 'Ustadzah Aisyah (Guru Piket)', Role: 'GURU', ID_Armada_Default: '', Status_Aktif: 'TRUE' }
  ];
  if (effectiveEmail && !sampleUsers.some(function (u) { return u.Email_Sekolah.toLowerCase() === effectiveEmail; })) {
    sampleUsers.unshift({
      Email_Sekolah: effectiveEmail,
      Nama: 'Administrator Utama',
      Role: 'ADMIN',
      ID_Armada_Default: '',
      Status_Aktif: 'TRUE'
    });
  }

  const existingUsers = {};
  readTable_(SHEET.USERS, ss).rows.forEach(function (r) {
    existingUsers[String(r.Email_Sekolah || '').toLowerCase()] = true;
  });
  const newUsers = sampleUsers.filter(function (u) { return !existingUsers[u.Email_Sekolah.toLowerCase()]; });
  if (newUsers.length > 0) appendRows_(SHEET.USERS, newUsers, ss);

  const sampleArmada = [
    { ID_Rute: 'RT-01', Nama_Rute: 'Maros Kota — Turikale', ID_Mobil: 'MBL-01', Plat_Nomor: 'DD 1421 SDQ', Nama_Mobil: 'Hiace Maros 01', Kapasitas: 14, Email_Driver_Default: 'driver1@sadiq.sch.id', Status_Aktif: 'TRUE' },
    { ID_Rute: 'RT-02', Nama_Rute: 'Mandai — Sudiang', ID_Mobil: 'MBL-02', Plat_Nomor: 'DD 1422 SDQ', Nama_Mobil: 'Luxio Maros 02', Kapasitas: 8, Email_Driver_Default: 'driver2@sadiq.sch.id', Status_Aktif: 'TRUE' },
    { ID_Rute: 'RT-03', Nama_Rute: 'Moncongloe — Pattene', ID_Mobil: 'MBL-01', Plat_Nomor: 'DD 1421 SDQ', Nama_Mobil: 'Hiace Maros 01', Kapasitas: 14, Email_Driver_Default: 'driver1@sadiq.sch.id', Status_Aktif: 'TRUE' }
  ];
  const existingRute = {};
  readTable_(SHEET.ARMADA_RUTE, ss).rows.forEach(function (r) {
    existingRute[String(r.ID_Rute || '').trim()] = true;
  });
  const newRute = sampleArmada.filter(function (r) { return !existingRute[r.ID_Rute]; });
  if (newRute.length > 0) appendRows_(SHEET.ARMADA_RUTE, newRute, ss);

  const sampleSiswa = [
    { NIS: '240101', Kode_Unik_Ortu: '4821', Nama_Siswa: 'Ahmad Fatih Al-Ghazali', Kelas: '4A SD', ID_Rute_Pagi: 'RT-01', ID_Rute_Pulang: 'RT-01', Urutan_Jemput: 1, Alamat_Singkat: 'Jl. Jenderal Sudirman No. 12, Turikale', Koordinat_Rumah: '-5.0042, 119.5731', No_WA_Ortu: '6281241001001', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240101-A1', QR_File_ID: '' },
    { NIS: '240102', Kode_Unik_Ortu: '4821', Nama_Siswa: 'Aisyah Humaira Al-Ghazali', Kelas: '2B SD', ID_Rute_Pagi: 'RT-01', ID_Rute_Pulang: 'RT-01', Urutan_Jemput: 2, Alamat_Singkat: 'Jl. Jenderal Sudirman No. 12, Turikale', Koordinat_Rumah: '-5.0042, 119.5731', No_WA_Ortu: '6281241001001', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240102-A2', QR_File_ID: '' },
    { NIS: '240103', Kode_Unik_Ortu: '7392', Nama_Siswa: 'Muhammad Rayyan Pratama', Kelas: '5A SD', ID_Rute_Pagi: 'RT-01', ID_Rute_Pulang: 'RT-01', Urutan_Jemput: 3, Alamat_Singkat: 'Perum Bukit Maros Indah Blok C4', Koordinat_Rumah: '-5.0124, 119.5762', No_WA_Ortu: '6281241001002', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240103-B3', QR_File_ID: '' },
    { NIS: '240104', Kode_Unik_Ortu: '1954', Nama_Siswa: 'Zahra Khairunnisa', Kelas: '3A SD', ID_Rute_Pagi: 'RT-01', ID_Rute_Pulang: 'RT-01', Urutan_Jemput: 4, Alamat_Singkat: 'Jl. Azalea Raya No. 8, Pettuadae', Koordinat_Rumah: '-5.0195, 119.5701', No_WA_Ortu: '6281241001003', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240104-C4', QR_File_ID: '' },
    { NIS: '240105', Kode_Unik_Ortu: '6108', Nama_Siswa: 'Bilal Abdurrahman', Kelas: '1A SD', ID_Rute_Pagi: 'RT-02', ID_Rute_Pulang: 'RT-02', Urutan_Jemput: 1, Alamat_Singkat: 'Komp. Bandara Residence Blok B2, Mandai', Koordinat_Rumah: '-5.0681, 119.5523', No_WA_Ortu: '6281241001004', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240105-D5', QR_File_ID: '' },
    { NIS: '240106', Kode_Unik_Ortu: '3375', Nama_Siswa: 'Nayla Putri Ramadhani', Kelas: '6B SD', ID_Rute_Pagi: 'RT-02', ID_Rute_Pulang: 'RT-02', Urutan_Jemput: 2, Alamat_Singkat: 'Perum Nusa Harapan Permai, Sudiang', Koordinat_Rumah: '-5.0842, 119.5381', No_WA_Ortu: '6281241001005', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240106-E6', QR_File_ID: '' },
    { NIS: '240107', Kode_Unik_Ortu: '8420', Nama_Siswa: 'Zayd Arsyad Hakim', Kelas: 'TAUD B', ID_Rute_Pagi: 'RT-02', ID_Rute_Pulang: 'RT-02', Urutan_Jemput: 3, Alamat_Singkat: 'Jl. Poros Makassar-Maros Km 19', Koordinat_Rumah: '-5.0590, 119.5594', No_WA_Ortu: '6281241001006', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240107-F7', QR_File_ID: '' },
    { NIS: '240108', Kode_Unik_Ortu: '5519', Nama_Siswa: 'Hafshah Salsabila', Kelas: '4B SD', ID_Rute_Pagi: 'RT-02', ID_Rute_Pulang: 'RT-02', Urutan_Jemput: 4, Alamat_Singkat: 'Jl. Dg. Ramang Sudiang No. 21', Koordinat_Rumah: '-5.0751, 119.5419', No_WA_Ortu: '6281241001007', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240108-G8', QR_File_ID: '' },
    { NIS: '240109', Kode_Unik_Ortu: '2940', Nama_Siswa: 'Umar Al-Faruq', Kelas: '3B SD', ID_Rute_Pagi: 'RT-03', ID_Rute_Pulang: 'RT-03', Urutan_Jemput: 1, Alamat_Singkat: 'Perum Moncongloe Bulu Asri No. 5', Koordinat_Rumah: '-5.1251, 119.5912', No_WA_Ortu: '6281241001008', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240109-H9', QR_File_ID: '' },
    { NIS: '240110', Kode_Unik_Ortu: '9042', Nama_Siswa: 'Maryam Az-Zahra', Kelas: '2A SD', ID_Rute_Pagi: 'RT-03', ID_Rute_Pulang: 'RT-03', Urutan_Jemput: 2, Alamat_Singkat: 'Jl. Poros Moncongloe Lappara', Koordinat_Rumah: '-5.1112, 119.5844', No_WA_Ortu: '6281241001009', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240110-J0', QR_File_ID: '' },
    { NIS: '240111', Kode_Unik_Ortu: '1163', Nama_Siswa: 'Ibrahim Khalilullah', Kelas: '5B SD', ID_Rute_Pagi: 'RT-03', ID_Rute_Pulang: 'RT-03', Urutan_Jemput: 3, Alamat_Singkat: 'Pattene Permai Blok D7', Koordinat_Rumah: '-5.0910, 119.5790', No_WA_Ortu: '6281241001010', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240111-K1', QR_File_ID: '' },
    { NIS: '240112', Kode_Unik_Ortu: '7748', Nama_Siswa: 'Khadijah Azzahra', Kelas: '1B SD', ID_Rute_Pagi: 'RT-01', ID_Rute_Pulang: 'RT-03', Urutan_Jemput: 5, Alamat_Singkat: 'Jl. Garuda Maros No. 17', Koordinat_Rumah: '-5.0255, 119.5698', No_WA_Ortu: '6281241001011', Status_Aktif: 'TRUE', QR_Token: 'SDQ-240112-L2', QR_File_ID: '' }
  ];
  const existingSiswa = {};
  readTable_(SHEET.SISWA, ss).rows.forEach(function (r) {
    existingSiswa[String(r.NIS || '').trim()] = true;
  });
  const newSiswa = sampleSiswa.filter(function (s) { return !existingSiswa[s.NIS]; });
  if (newSiswa.length > 0) appendRows_(SHEET.SISWA, newSiswa, ss);

  // Inisialisasi baris awal Live_GPS per armada agar tidak kosong
  const existingGps = {};
  readTable_(SHEET.LIVE_GPS, ss).rows.forEach(function (r) {
    existingGps[String(r.ID_Mobil || '').trim()] = true;
  });
  const schoolCoords = parseCoords_(ENV_CONFIG.DEFAULT_SCHOOL_COORDS) || { lat: -5.0445, lng: 119.571671 };
  const initialGps = [];
  ['MBL-01', 'MBL-02'].forEach(function (mId) {
    if (!existingGps[mId]) {
      initialGps.push({
        ID_Mobil: mId,
        ID_Trip_Aktif: '',
        Latitude: schoolCoords.lat,
        Longitude: schoolCoords.lng,
        Status_Checkpoint: 'Siaga di Sekolah',
        Last_Updated: nowIso_()
      });
    }
  });
  if (initialGps.length > 0) appendRows_(SHEET.LIVE_GPS, initialGps, ss);

  return {
    usersAdded: newUsers.length,
    ruteAdded: newRute.length,
    siswaAdded: newSiswa.length,
    gpsAdded: initialGps.length
  };
}

/**
 * Menguji aksesibilitas ID Spreadsheet dan Folder Drive QR/Foto (opsional override sementara).
 * @param {{ spreadsheetId?: string, driveFolderQrId?: string, driveFolderFotoId?: string }} [overrides]
 */
function testStorageConnection_(overrides) {
  const diag = getStorageDiagnostics_();
  const ssId = overrides && overrides.spreadsheetId ? String(overrides.spreadsheetId).trim() : diag.spreadsheetId;
  const qrId = overrides && overrides.driveFolderQrId ? String(overrides.driveFolderQrId).trim() : diag.driveFolderQrId;
  const fotoId = overrides && overrides.driveFolderFotoId ? String(overrides.driveFolderFotoId).trim() : diag.driveFolderFotoId;

  const result = {
    spreadsheet: { id: ssId, ok: false, name: '', missingTabs: [], message: '' },
    qrFolder: { id: qrId, ok: false, name: '', message: '' },
    fotoFolder: { id: fotoId, ok: false, name: '', message: '' }
  };

  if (isPlaceholderId_(ssId)) {
    result.spreadsheet.message = 'ID Google Sheets masih kosong/placeholder.';
  } else {
    try {
      const ss = SpreadsheetApp.openById(ssId);
      const existingNames = ss.getSheets().map(function (s) { return s.getName(); });
      const missing = Object.keys(SCHEMA_DEF_).filter(function (t) {
        return existingNames.indexOf(t) === -1;
      });
      result.spreadsheet.ok = true;
      result.spreadsheet.name = ss.getName();
      result.spreadsheet.missingTabs = missing;
      result.spreadsheet.message = missing.length === 0
        ? 'Terhubung & seluruh 8 tab tersedia.'
        : 'Terhubung, namun ' + missing.length + ' tab belum dibuat (' + missing.join(', ') + ').';
    } catch (e) {
      result.spreadsheet.message = 'Gagal membuka Spreadsheet: ' + e.message;
    }
  }

  function checkFolder_(targetId, box, label) {
    if (isPlaceholderId_(targetId)) {
      box.message = label + ' masih kosong/placeholder.';
      return;
    }
    try {
      const folder = DriveApp.getFolderById(targetId);
      box.ok = true;
      box.name = folder.getName();
      box.message = 'Terhubung ke folder "' + folder.getName() + '".';
    } catch (e) {
      box.message = 'Gagal mengakses folder: ' + e.message;
    }
  }

  checkFolder_(qrId, result.qrFolder, 'ID Folder QR');
  checkFolder_(fotoId, result.fotoFolder, 'ID Folder Foto');

  return result;
}
