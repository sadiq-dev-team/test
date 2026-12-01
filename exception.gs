/**
 * Manajemen Pengecualian Harian (Izin, Sakit, Dijemput Orang Tua, Lainnya).
 * Dapat diakses seluruh peran internal (Admin, Manager, Driver, Guru Piket).
 */

function listExceptions_(filters) {
  const f = filters || {};
  const tglFilter = f.tanggal ? String(f.tanggal).trim() : '';
  const nisFilter = f.nis ? String(f.nis).trim() : '';

  const siswaMap = {};
  readTableCached_(SHEET.SISWA, 90).rows.forEach(function (s) {
    siswaMap[String(s.NIS || '').trim()] = {
      namaSiswa: String(s.Nama_Siswa || ''),
      kelas: String(s.Kelas || ''),
      idRutePagi: String(s.ID_Rute_Pagi || ''),
      idRutePulang: String(s.ID_Rute_Pulang || '')
    };
  });

  return readTableCached_(SHEET.PENGECUALIAN, 60).rows.filter(function (r) {
    const d = fmtCellDate_(r.Tanggal);
    if (tglFilter && d !== tglFilter) return false;
    if (nisFilter && String(r.NIS).trim() !== nisFilter) return false;
    return true;
  }).map(function (r) {
    const nis = String(r.NIS || '').trim();
    const s = siswaMap[nis] || {};
    return {
      idException: String(r.ID_Exception || ''),
      tanggal: fmtCellDate_(r.Tanggal),
      nis: nis,
      namaSiswa: s.namaSiswa || nis,
      kelas: s.kelas || '',
      sesi: String(r.Sesi || '').toUpperCase(),
      alasan: String(r.Alasan || '').toUpperCase(),
      catatan: String(r.Catatan || ''),
      diinputOleh: String(r.Diinput_Oleh || ''),
      timestamp: String(r.Timestamp || '')
    };
  }).sort(function (a, b) {
    return String(b.timestamp).localeCompare(String(a.timestamp));
  });
}

function saveException_(actor, payload) {
  return withLock_(function () {
    const nis = String(payload && payload.nis ? payload.nis : '').trim();
    const tanggal = fmtCellDate_(payload && payload.tanggal ? payload.tanggal : todayIso_());
    const sesi = String(payload && payload.sesi ? payload.sesi : SESI.KEDUANYA).trim().toUpperCase();
    const alasan = String(payload && payload.alasan ? payload.alasan : 'IZIN').trim().toUpperCase();
    const catatan = String(payload && payload.catatan ? payload.catatan : '').trim();

    if (!nis) throw appError_('INVALID_INPUT', 'Siswa wajib dipilih.');
    if ([SESI.PAGI, SESI.PULANG, SESI.KEDUANYA].indexOf(sesi) === -1) {
      throw appError_('INVALID_INPUT', 'Sesi pengecualian tidak valid.');
    }

    const idException = String(payload.idException || '').trim() || generateId_('EXC');
    const rowObj = {
      ID_Exception: idException,
      Tanggal: tanggal,
      NIS: nis,
      Sesi: sesi,
      Alasan: alasan,
      Catatan: catatan,
      Diinput_Oleh: actor.nama || actor.email,
      Timestamp: nowIso_()
    };

    upsertRowByKey_(SHEET.PENGECUALIAN, 'ID_Exception', rowObj);

    // Sinkronkan ke Log_Siswa jika sudah ada trip aktif hari ini yang masih MENUNGGU
    const logTable = readTable_(SHEET.LOG_SISWA);
    const statusIdx = logTable.headers.indexOf('Status_Siswa');
    const petugasIdx = logTable.headers.indexOf('Petugas');
    const nisIdx = logTable.headers.indexOf('NIS');
    const tglIdx = logTable.headers.indexOf('Tanggal');
    const sesiIdx = logTable.headers.indexOf('Sesi');

    if (logTable.rows.length > 0 && statusIdx !== -1) {
      const range = logTable.sheet.getDataRange();
      const values = range.getValues();
      let changed = false;
      for (let r = 1; r < values.length; r++) {
        const rowNis = String(values[r][nisIdx]).trim();
        const rowTgl = fmtCellDate_(values[r][tglIdx]);
        const rowSesi = String(values[r][sesiIdx]).trim().toUpperCase();
        const rowStatus = String(values[r][statusIdx]).trim().toUpperCase();
        if (rowNis === nis && rowTgl === tanggal && (sesi === SESI.KEDUANYA || rowSesi === sesi) && rowStatus === STUDENT_STATUS.MENUNGGU) {
          values[r][statusIdx] = STUDENT_STATUS.BATAL_JEMPUT;
          if (petugasIdx !== -1) values[r][petugasIdx] = actor.nama || actor.email;
          changed = true;
        }
      }
      if (changed) {
        range.setValues(values);
        bumpDataVersion_();
      }
    }

    return rowObj;
  });
}

function deleteException_(idException) {
  return withLock_(function () {
    const ok = deleteRowByKey_(SHEET.PENGECUALIAN, 'ID_Exception', idException);
    if (!ok) throw appError_('NOT_FOUND', 'Data pengecualian tidak ditemukan.');
    return { deleted: true, idException: idException };
  });
}
