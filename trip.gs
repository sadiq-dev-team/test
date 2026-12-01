/**
 * Logika Operasional Perjalanan (Trip Pagi/Pulang), Checkpoint, Checklist Siswa,
 * Live GPS (CacheService 15 detik + Live_GPS), Sinkronisasi Offline Queue,
 * dan Endpoint Status Publik Orang Tua.
 */

function getLiveGpsMap_() {
  const cached = cacheGet_('shuttle:live_gps_all');
  if (cached) return cached;
  const map = {};
  readTable_(SHEET.LIVE_GPS).rows.forEach(function (r) {
    const id = String(r.ID_Mobil || '').trim();
    if (id) {
      map[id] = {
        idMobil: id,
        idTripAktif: String(r.ID_Trip_Aktif || ''),
        lat: parseFloat(r.Latitude),
        lng: parseFloat(r.Longitude),
        checkpoint: String(r.Status_Checkpoint || ''),
        lastUpdated: String(r.Last_Updated || '')
      };
    }
  });
  cachePut_('shuttle:live_gps_all', map, 12);
  return map;
}

function updateLiveGpsCacheAndSheet_(idMobil, idTripAktif, lat, lng, checkpoint) {
  const nowStr = nowIso_();
  const payload = {
    ID_Mobil: String(idMobil || '').trim(),
    ID_Trip_Aktif: String(idTripAktif || ''),
    Latitude: lat !== undefined && lat !== null && !isNaN(Number(lat)) ? Number(lat) : '',
    Longitude: lng !== undefined && lng !== null && !isNaN(Number(lng)) ? Number(lng) : '',
    Status_Checkpoint: String(checkpoint || ''),
    Last_Updated: nowStr
  };
  upsertRowByKey_(SHEET.LIVE_GPS, 'ID_Mobil', payload);

  const map = getLiveGpsMap_();
  map[payload.ID_Mobil] = {
    idMobil: payload.ID_Mobil,
    idTripAktif: payload.ID_Trip_Aktif,
    lat: payload.Latitude === '' ? null : Number(payload.Latitude),
    lng: payload.Longitude === '' ? null : Number(payload.Longitude),
    checkpoint: payload.Status_Checkpoint,
    lastUpdated: payload.Last_Updated
  };
  cachePut_('shuttle:live_gps_all', map, 12);
  return map[payload.ID_Mobil];
}

function getTodayExceptionsMap_(tanggal) {
  const tgl = tanggal || todayIso_();
  const rows = readTable_(SHEET.PENGECUALIAN).rows;
  const map = {};
  rows.forEach(function (r) {
    if (fmtCellDate_(r.Tanggal) === tgl) {
      const nis = String(r.NIS || '').trim();
      if (!map[nis]) map[nis] = [];
      map[nis].push({
        idException: String(r.ID_Exception || ''),
        sesi: String(r.Sesi || '').toUpperCase(),
        alasan: String(r.Alasan || ''),
        catatan: String(r.Catatan || ''),
        diinputOleh: String(r.Diinput_Oleh || '')
      });
    }
  });
  return map;
}

function matchSessionException_(exceptionList, sesi) {
  if (!exceptionList || !exceptionList.length) return null;
  for (let i = 0; i < exceptionList.length; i++) {
    if (exceptionList[i].sesi === SESI.KEDUANYA || exceptionList[i].sesi === sesi) {
      return exceptionList[i];
    }
  }
  return null;
}

function buildTripBundle_(tripRow) {
  const idTrip = String(tripRow.ID_Trip);
  const idRute = String(tripRow.ID_Rute);
  const idMobil = String(tripRow.ID_Mobil);
  const sesi = String(tripRow.Sesi).toUpperCase();
  const tanggal = fmtCellDate_(tripRow.Tanggal);

  const armadaRows = readTable_(SHEET.ARMADA_RUTE).rows;
  let ruteInfo = null;
  for (let i = 0; i < armadaRows.length; i++) {
    if (String(armadaRows[i].ID_Rute) === idRute) {
      ruteInfo = armadaRows[i];
      break;
    }
  }

  const siswaByNis = {};
  readTable_(SHEET.SISWA).rows.forEach(function (s) {
    siswaByNis[String(s.NIS || '').trim()] = s;
  });

  const excMap = getTodayExceptionsMap_(tanggal);
  const logs = readTable_(SHEET.LOG_SISWA).rows.filter(function (l) {
    return String(l.ID_Trip) === idTrip;
  });

  const manifest = logs.map(function (l) {
    const nis = String(l.NIS || '').trim();
    const s = siswaByNis[nis] || {};
    const rawExc = matchSessionException_(excMap[nis], sesi);
    const curLogStatus = String(l.Status_Siswa || STUDENT_STATUS.MENUNGGU);
    const isTransferredHere = rawExc && rawExc.alasan === 'PINDAH_ARMADA' &&
      (curLogStatus === STUDENT_STATUS.NAIK || curLogStatus === STUDENT_STATUS.TURUN || String(rawExc.catatan || '').indexOf(idTrip) !== -1);
    const exc = isTransferredHere ? null : rawExc;
    return {
      idLog: String(l.ID_Log || ''),
      idTrip: idTrip,
      nis: nis,
      namaSiswa: String(s.Nama_Siswa || nis),
      kelas: String(s.Kelas || ''),
      urutanJemput: Number(s.Urutan_Jemput || 999),
      alamatSingkat: String(s.Alamat_Singkat || ''),
      koordinatRumah: String(s.Koordinat_Rumah || ''),
      noWaOrtu: String(s.No_WA_Ortu || ''),
      qrToken: String(s.QR_Token || ''),
      statusSiswa: exc && curLogStatus === STUDENT_STATUS.MENUNGGU ? STUDENT_STATUS.BATAL_JEMPUT : curLogStatus,
      waktuNaik: String(l.Waktu_Naik || ''),
      waktuTurun: String(l.Waktu_Turun || ''),
      metodeVerifikasi: String(l.Metode_Verifikasi || 'CHECKLIST'),
      urlFotoDrive: String(l.URL_Foto_Drive || ''),
      petugas: String(l.Petugas || ''),
      exception: exc
    };
  }).sort(function (a, b) {
    const aExc = a.statusSiswa === STUDENT_STATUS.BATAL_JEMPUT ? 1 : 0;
    const bExc = b.statusSiswa === STUDENT_STATUS.BATAL_JEMPUT ? 1 : 0;
    if (aExc !== bExc) return aExc - bExc;
    return a.urutanJemput - b.urutanJemput;
  });

  const gpsMap = getLiveGpsMap_();
  const gps = gpsMap[idMobil] || null;
  const checkpoints = sesi === SESI.PAGI ? CHECKPOINTS_PAGI : CHECKPOINTS_PULANG;
  const rawCatatan = String(tripRow.Catatan || '');
  const labelMatch = rawCatatan.match(/^\[Manifest:\s*([^\]]+)\]/);

  return {
    idTrip: idTrip,
    tanggal: tanggal,
    sesi: sesi,
    idMobil: idMobil,
    namaMobil: ruteInfo ? String(ruteInfo.Nama_Mobil || idMobil) : idMobil,
    platNomor: ruteInfo ? String(ruteInfo.Plat_Nomor || '') : '',
    idRute: idRute,
    namaRute: ruteInfo ? String(ruteInfo.Nama_Rute || idRute) : idRute,
    labelManifest: labelMatch ? labelMatch[1].trim() : '',
    emailDriver: String(tripRow.Email_Driver || ''),
    statusTrip: String(tripRow.Status_Trip || ''),
    waktuBerangkat: String(tripRow.Waktu_Berangkat || ''),
    waktuTiba: String(tripRow.Waktu_Tiba || ''),
    catatan: rawCatatan,
    checkpointSaatIni: gps && gps.idTripAktif === idTrip ? gps.checkpoint : checkpoints[0],
    checkpoints: checkpoints,
    gps: gps,
    manifest: manifest
  };
}

function startTrip_(actor, payload) {
  return withLock_(function () {
    const idRute = String(payload && payload.idRute ? payload.idRute : '').trim();
    const sesi = String(payload && payload.sesi ? payload.sesi : SESI.PAGI).trim().toUpperCase();
    const idManifest = String(payload && payload.idManifest ? payload.idManifest : '').trim();
    const labelManifest = String(payload && payload.labelManifest ? payload.labelManifest : '').trim();
    const customNisList = Array.isArray(payload && payload.nisList) ? payload.nisList.map(function (n) { return String(n || '').trim(); }).filter(Boolean) : [];
    const tanggal = todayIso_();
    if (!idRute) throw appError_('INVALID_INPUT', 'Rute harus dipilih sebelum memulai perjalanan.');
    if (sesi !== SESI.PAGI && sesi !== SESI.PULANG) throw appError_('INVALID_INPUT', 'Sesi harus PAGI atau PULANG.');

    const armadaRows = readTable_(SHEET.ARMADA_RUTE).rows;
    let rute = null;
    for (let i = 0; i < armadaRows.length; i++) {
      if (String(armadaRows[i].ID_Rute).trim() === idRute && toBool_(armadaRows[i].Status_Aktif)) {
        rute = armadaRows[i];
        break;
      }
    }
    if (!rute) throw appError_('NOT_FOUND', 'Rute aktif tidak ditemukan.');

    const idMobil = String(payload.idMobil || rute.ID_Mobil || '').trim();
    const trips = readTable_(SHEET.TRIP).rows;
    for (let i = 0; i < trips.length; i++) {
      const t = trips[i];
      if (fmtCellDate_(t.Tanggal) === tanggal &&
          String(t.Sesi).toUpperCase() === sesi &&
          String(t.ID_Rute).trim() === idRute &&
          String(t.Status_Trip).toUpperCase() !== TRIP_STATUS.SELESAI) {
        return buildTripBundle_(t);
      }
    }

    let resolvedNisList = customNisList;
    let resolvedLabel = labelManifest;
    if (idManifest && !resolvedNisList.length) {
      const preset = getManifestConfigs_().find(function (m) { return String(m.idManifest) === idManifest; });
      if (preset) {
        resolvedNisList = Array.isArray(preset.nisList) ? preset.nisList.map(String) : [];
        if (!resolvedLabel) resolvedLabel = String(preset.labelManifest || '');
      }
    }

    const baseNote = String(payload.catatan || '').trim();
    const fullNote = resolvedLabel
      ? ('[Manifest: ' + resolvedLabel + ']' + (baseNote ? ' ' + baseNote : ''))
      : baseNote;

    const idTrip = generateId_('TRP');
    const waktuBerangkat = nowTimeStr_();
    const initialCheckpoint = sesi === SESI.PAGI ? CHECKPOINTS_PAGI[0] : CHECKPOINTS_PULANG[0];
    const tripObj = {
      ID_Trip: idTrip,
      Tanggal: tanggal,
      Sesi: sesi,
      ID_Mobil: idMobil,
      ID_Rute: idRute,
      Email_Driver: actor.email,
      Status_Trip: TRIP_STATUS.BERANGKAT,
      Waktu_Berangkat: waktuBerangkat,
      Waktu_Tiba: '',
      Catatan: fullNote
    };
    appendRows_(SHEET.TRIP, [tripObj]);

    const excMap = getTodayExceptionsMap_(tanggal);
    const activeSiswa = readTable_(SHEET.SISWA).rows.filter(function (s) { return toBool_(s.Status_Aktif); });
    let siswaRows = [];
    if (resolvedNisList.length > 0) {
      const byNis = {};
      activeSiswa.forEach(function (s) { byNis[String(s.NIS || '').trim()] = s; });
      const seenNis = {};
      resolvedNisList.forEach(function (nis) {
        if (!seenNis[nis] && byNis[nis]) {
          seenNis[nis] = true;
          siswaRows.push(byNis[nis]);
        }
      });
    } else {
      siswaRows = activeSiswa.filter(function (s) {
        const routeCol = sesi === SESI.PAGI ? s.ID_Rute_Pagi : s.ID_Rute_Pulang;
        return String(routeCol || '').trim() === idRute;
      });
    }

    const newLogs = siswaRows.map(function (s, idx) {
      const nis = String(s.NIS || '').trim();
      const exc = matchSessionException_(excMap[nis], sesi);
      return {
        ID_Log: idTrip + '-L' + String(idx + 1).padStart(3, '0'),
        ID_Trip: idTrip,
        Tanggal: tanggal,
        Sesi: sesi,
        NIS: nis,
        Status_Siswa: exc ? STUDENT_STATUS.BATAL_JEMPUT : STUDENT_STATUS.MENUNGGU,
        Waktu_Naik: '',
        Waktu_Turun: '',
        Metode_Verifikasi: 'CHECKLIST',
        URL_Foto_Drive: '',
        Petugas: exc ? exc.diinputOleh : ''
      };
    });
    if (newLogs.length > 0) appendRows_(SHEET.LOG_SISWA, newLogs);

    const settings = getSettingsMap_();
    const school = parseCoords_(settings.KOORDINAT_SEKOLAH) || parseCoords_(ENV_CONFIG.DEFAULT_SCHOOL_COORDS);
    const lat = payload.lat !== undefined && payload.lat !== null ? payload.lat : (school ? school.lat : '');
    const lng = payload.lng !== undefined && payload.lng !== null ? payload.lng : (school ? school.lng : '');
    updateLiveGpsCacheAndSheet_(idMobil, idTrip, lat, lng, initialCheckpoint);

    return buildTripBundle_(tripObj);
  });
}

function getActiveTripForActor_(actor, tripIdOpt) {
  const trips = readTable_(SHEET.TRIP).rows;
  const tanggal = todayIso_();

  if (tripIdOpt) {
    for (let i = 0; i < trips.length; i++) {
      if (String(trips[i].ID_Trip) === String(tripIdOpt)) {
        return buildTripBundle_(trips[i]);
      }
    }
    return null;
  }

  for (let i = trips.length - 1; i >= 0; i--) {
    const t = trips[i];
    if (fmtCellDate_(t.Tanggal) === tanggal && String(t.Status_Trip).toUpperCase() !== TRIP_STATUS.SELESAI) {
      if (actor.role === ROLE.DRIVER) {
        if (String(t.Email_Driver).toLowerCase() === actor.email ||
            (actor.idArmadaDefault && String(t.ID_Mobil) === actor.idArmadaDefault)) {
          return buildTripBundle_(t);
        }
      } else {
        return buildTripBundle_(t);
      }
    }
  }
  return null;
}

function updateCheckpoint_(actor, tripId, checkpoint, lat, lng) {
  return withLock_(function () {
    const tripTable = readTable_(SHEET.TRIP);
    let trip = null;
    for (let i = 0; i < tripTable.rows.length; i++) {
      if (String(tripTable.rows[i].ID_Trip) === String(tripId)) {
        trip = tripTable.rows[i];
        break;
      }
    }
    if (!trip) throw appError_('NOT_FOUND', 'Data perjalanan tidak ditemukan.');

    const cp = String(checkpoint || '').trim();
    const upperCur = String(trip.Status_Trip || '').toUpperCase();
    const nextTripStatus = cp.toLowerCase().indexOf('selesai') !== -1 || cp.toLowerCase().indexOf('kembali ke sekolah') !== -1
      ? upperCur || TRIP_STATUS.DALAM_PERJALANAN
      : (cp.indexOf('Jalan') === 0 ? TRIP_STATUS.DALAM_PERJALANAN : (upperCur || TRIP_STATUS.BERANGKAT));

    upsertRowByKey_(SHEET.TRIP, 'ID_Trip', {
      ID_Trip: trip.ID_Trip,
      Status_Trip: nextTripStatus
    });

    const gpsMap = getLiveGpsMap_();
    const cur = gpsMap[String(trip.ID_Mobil)] || {};
    const useLat = lat !== undefined && lat !== null && !isNaN(Number(lat)) ? Number(lat) : cur.lat;
    const useLng = lng !== undefined && lng !== null && !isNaN(Number(lng)) ? Number(lng) : cur.lng;
    const updatedGps = updateLiveGpsCacheAndSheet_(trip.ID_Mobil, trip.ID_Trip, useLat, useLng, cp);

    return { tripId: trip.ID_Trip, checkpoint: cp, gps: updatedGps };
  });
}

function updateStudentStatus_(actor, payload) {
  return withLock_(function () {
    const idLog = String(payload.idLog || '').trim();
    const idTrip = String(payload.idTrip || '').trim();
    const nis = String(payload.nis || '').trim();
    const newStatus = String(payload.statusSiswa || '').trim().toUpperCase();
    const metode = String(payload.metodeVerifikasi || 'CHECKLIST').trim().toUpperCase();
    const urlFoto = payload.urlFotoDrive !== undefined ? String(payload.urlFotoDrive) : undefined;

    if ([STUDENT_STATUS.MENUNGGU, STUDENT_STATUS.NAIK, STUDENT_STATUS.TURUN, STUDENT_STATUS.BATAL_JEMPUT].indexOf(newStatus) === -1) {
      throw appError_('INVALID_STATUS', 'Status siswa tidak valid: ' + newStatus);
    }

    const logTable = readTable_(SHEET.LOG_SISWA);
    let target = null;
    for (let i = 0; i < logTable.rows.length; i++) {
      const r = logTable.rows[i];
      if ((idLog && String(r.ID_Log) === idLog) || (idTrip && nis && String(r.ID_Trip) === idTrip && String(r.NIS) === nis)) {
        target = r;
        break;
      }
    }
    if (!target) throw appError_('NOT_FOUND', 'Log siswa pada trip ini tidak ditemukan.');

    const nowTime = nowTimeStr_();
    const updateObj = {
      ID_Log: target.ID_Log,
      Status_Siswa: newStatus,
      Metode_Verifikasi: metode,
      Petugas: actor.nama || actor.email
    };
    if (newStatus === STUDENT_STATUS.NAIK) {
      updateObj.Waktu_Naik = target.Waktu_Naik || nowTime;
    } else if (newStatus === STUDENT_STATUS.TURUN) {
      updateObj.Waktu_Naik = target.Waktu_Naik || nowTime;
      updateObj.Waktu_Turun = nowTime;
    } else if (newStatus === STUDENT_STATUS.MENUNGGU) {
      updateObj.Waktu_Naik = '';
      updateObj.Waktu_Turun = '';
    }
    if (urlFoto !== undefined) {
      updateObj.URL_Foto_Drive = urlFoto;
    }

    const saved = upsertRowByKey_(SHEET.LOG_SISWA, 'ID_Log', updateObj);
    return saved;
  });
}

function addStudentToTrip_(actor, tripId, nis) {
  return withLock_(function () {
    const cleanTripId = String(tripId || '').trim();
    const cleanNis = String(nis || '').trim();
    if (!cleanTripId || !cleanNis) {
      throw appError_('INVALID_INPUT', 'Trip dan NIS siswa wajib dipilih.');
    }

    const tripRows = readTable_(SHEET.TRIP).rows;
    let trip = null;
    for (let i = 0; i < tripRows.length; i++) {
      if (String(tripRows[i].ID_Trip) === cleanTripId) {
        trip = tripRows[i];
        break;
      }
    }
    if (!trip || String(trip.Status_Trip).toUpperCase() === TRIP_STATUS.SELESAI) {
      throw appError_('NOT_FOUND', 'Perjalanan aktif tidak ditemukan atau sudah selesai.');
    }

    const siswaRows = readTable_(SHEET.SISWA).rows;
    let student = null;
    for (let j = 0; j < siswaRows.length; j++) {
      if (String(siswaRows[j].NIS || '').trim() === cleanNis && toBool_(siswaRows[j].Status_Aktif)) {
        student = siswaRows[j];
        break;
      }
    }
    if (!student) {
      throw appError_('NOT_FOUND', 'Siswa aktif dengan NIS ' + cleanNis + ' tidak ditemukan.');
    }

    const existingLogs = readTable_(SHEET.LOG_SISWA).rows.filter(function (l) {
      return String(l.ID_Trip) === cleanTripId;
    });
    const dup = existingLogs.some(function (l) {
      return String(l.NIS || '').trim() === cleanNis;
    });
    if (dup) {
      throw appError_('DUPLICATE_STUDENT', 'Siswa ' + student.Nama_Siswa + ' sudah terdaftar dalam manifest perjalanan ini.');
    }

    const nowTime = nowTimeStr_();
    const sesi = String(trip.Sesi || SESI.PAGI).toUpperCase();
    const tanggal = fmtCellDate_(trip.Tanggal) || todayIso_();
    const idLog = cleanTripId + '-L' + String(existingLogs.length + 1).padStart(3, '0') + String(Date.now()).slice(-2);
    const newLog = {
      ID_Log: idLog,
      ID_Trip: cleanTripId,
      Tanggal: tanggal,
      Sesi: sesi,
      NIS: cleanNis,
      Status_Siswa: STUDENT_STATUS.NAIK,
      Waktu_Naik: nowTime,
      Waktu_Turun: '',
      Metode_Verifikasi: 'CHECKLIST',
      URL_Foto_Drive: '',
      Petugas: actor.nama || actor.email
    };
    appendRows_(SHEET.LOG_SISWA, [newLog]);

    upsertRowByKey_(SHEET.PENGECUALIAN, 'ID_Exception', {
      ID_Exception: 'EXC-PA-' + cleanTripId + '-' + cleanNis,
      Tanggal: tanggal,
      NIS: cleanNis,
      Sesi: sesi,
      Alasan: 'PINDAH_ARMADA',
      Catatan: 'Pindah ke armada ' + String(trip.ID_Mobil || '') + ' [' + cleanTripId + ']',
      Diinput_Oleh: actor.nama || actor.email,
      Timestamp: nowIso_()
    });

    const allLogs = readTable_(SHEET.LOG_SISWA);
    if (allLogs.rows.length > 0) {
      const range = allLogs.sheet.getDataRange();
      const values = range.getValues();
      const headers = allLogs.headers;
      const tIdx = headers.indexOf('ID_Trip');
      const nIdx = headers.indexOf('NIS');
      const dIdx = headers.indexOf('Tanggal');
      const sIdx = headers.indexOf('Sesi');
      const stIdx = headers.indexOf('Status_Siswa');
      const pIdx = headers.indexOf('Petugas');
      let changed = false;
      for (let r = 1; r < values.length; r++) {
        if (String(values[r][tIdx]) !== cleanTripId &&
            String(values[r][nIdx]).trim() === cleanNis &&
            fmtCellDate_(values[r][dIdx]) === tanggal &&
            String(values[r][sIdx]).trim().toUpperCase() === sesi &&
            String(values[r][stIdx]).trim().toUpperCase() === STUDENT_STATUS.MENUNGGU) {
          values[r][stIdx] = STUDENT_STATUS.BATAL_JEMPUT;
          if (pIdx !== -1) values[r][pIdx] = actor.nama || actor.email;
          changed = true;
        }
      }
      if (changed) {
        range.setValues(values);
        bumpDataVersion_();
      }
    }

    return {
      idLog: idLog,
      idTrip: cleanTripId,
      nis: cleanNis,
      namaSiswa: String(student.Nama_Siswa || cleanNis),
      kelas: String(student.Kelas || ''),
      urutanJemput: Number(student.Urutan_Jemput || existingLogs.length + 1),
      alamatSingkat: String(student.Alamat_Singkat || ''),
      koordinatRumah: String(student.Koordinat_Rumah || ''),
      noWaOrtu: String(student.No_WA_Ortu || ''),
      qrToken: String(student.QR_Token || ''),
      statusSiswa: STUDENT_STATUS.NAIK,
      waktuNaik: nowTime,
      waktuTurun: '',
      metodeVerifikasi: 'CHECKLIST',
      urlFotoDrive: '',
      petugas: newLog.Petugas,
      exception: null
    };
  });
}

function batchDropAllStudents_(actor, tripId) {
  return withLock_(function () {
    const table = readTable_(SHEET.LOG_SISWA);
    const headers = table.headers;
    const nowTime = nowTimeStr_();
    let updatedCount = 0;

    const statusIdx = headers.indexOf('Status_Siswa');
    const turunIdx = headers.indexOf('Waktu_Turun');
    const petugasIdx = headers.indexOf('Petugas');

    const fullRange = table.sheet.getDataRange();
    const values = fullRange.getValues();
    const idTripIdx = headers.indexOf('ID_Trip');

    for (let r = 1; r < values.length; r++) {
      if (String(values[r][idTripIdx]) === String(tripId) &&
          String(values[r][statusIdx]).toUpperCase() === STUDENT_STATUS.NAIK) {
        values[r][statusIdx] = STUDENT_STATUS.TURUN;
        if (turunIdx !== -1) values[r][turunIdx] = nowTime;
        if (petugasIdx !== -1) values[r][petugasIdx] = actor.nama || actor.email;
        updatedCount++;
      }
    }
    if (updatedCount > 0) {
      fullRange.setValues(values);
      bumpDataVersion_();
    }
    return { tripId: tripId, updatedCount: updatedCount, waktuTurun: nowTime };
  });
}

function endTrip_(actor, tripId, catatan, forceConfirm) {
  return withLock_(function () {
    const tripRows = readTable_(SHEET.TRIP).rows;
    let trip = null;
    for (let i = 0; i < tripRows.length; i++) {
      if (String(tripRows[i].ID_Trip) === String(tripId)) {
        trip = tripRows[i];
        break;
      }
    }
    if (!trip) throw appError_('NOT_FOUND', 'Trip tidak ditemukan.');

    const sesi = String(trip.Sesi || SESI.PAGI).toUpperCase();
    const logs = readTable_(SHEET.LOG_SISWA).rows.filter(function (l) {
      return String(l.ID_Trip) === String(tripId);
    });
    const stillOnBoard = logs.filter(function (l) {
      return String(l.Status_Siswa).toUpperCase() === STUDENT_STATUS.NAIK;
    });

    if (sesi === SESI.PULANG && stillOnBoard.length > 0 && !forceConfirm) {
      return {
        requiresConfirmation: true,
        onBoardCount: stillOnBoard.length,
        message: 'Masih ada ' + stillOnBoard.length + ' siswa berstatus NAIK yang belum ditandai TURUN.'
      };
    }

    const waktuTiba = nowTimeStr_();
    if (stillOnBoard.length > 0) {
      const logTable = readTable_(SHEET.LOG_SISWA);
      const headers = logTable.headers;
      const fullRange = logTable.sheet.getDataRange();
      const values = fullRange.getValues();
      const idTripIdx = headers.indexOf('ID_Trip');
      const statusIdx = headers.indexOf('Status_Siswa');
      const turunIdx = headers.indexOf('Waktu_Turun');
      const petugasIdx = headers.indexOf('Petugas');
      let changed = false;
      for (let r = 1; r < values.length; r++) {
        if (String(values[r][idTripIdx]) === String(tripId) &&
            String(values[r][statusIdx]).toUpperCase() === STUDENT_STATUS.NAIK) {
          values[r][statusIdx] = STUDENT_STATUS.TURUN;
          if (turunIdx !== -1) values[r][turunIdx] = waktuTiba;
          if (petugasIdx !== -1) values[r][petugasIdx] = actor.nama || actor.email;
          changed = true;
        }
      }
      if (changed) {
        fullRange.setValues(values);
        bumpDataVersion_();
      }
    }

    const finalCheckpoint = sesi === SESI.PULANG ? CHECKPOINTS_PULANG[2] : CHECKPOINTS_PAGI[2];
    upsertRowByKey_(SHEET.TRIP, 'ID_Trip', {
      ID_Trip: trip.ID_Trip,
      Status_Trip: TRIP_STATUS.SELESAI,
      Waktu_Tiba: waktuTiba,
      Catatan: catatan !== undefined ? String(catatan) : trip.Catatan
    });

    const gpsMap = getLiveGpsMap_();
    const cur = gpsMap[String(trip.ID_Mobil)] || {};
    updateLiveGpsCacheAndSheet_(trip.ID_Mobil, '', cur.lat || '', cur.lng || '', finalCheckpoint);

    return {
      requiresConfirmation: false,
      idTrip: trip.ID_Trip,
      sesi: sesi,
      statusTrip: TRIP_STATUS.SELESAI,
      waktuTiba: waktuTiba,
      finalCheckpoint: finalCheckpoint
    };
  });
}

function syncOfflineQueue_(actor, items) {
  const list = Array.isArray(items) ? items : [];
  let processed = 0;
  const errors = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    try {
      if (item.type === 'STUDENT_STATUS') {
        updateStudentStatus_(actor, item.payload);
      } else if (item.type === 'CHECKPOINT') {
        updateCheckpoint_(actor, item.payload.tripId, item.payload.checkpoint, item.payload.lat, item.payload.lng);
      } else if (item.type === 'GPS_PING') {
        updateLiveGpsCacheAndSheet_(item.payload.idMobil, item.payload.idTrip, item.payload.lat, item.payload.lng, item.payload.checkpoint);
      }
      processed++;
    } catch (e) {
      errors.push({ index: i, type: item.type, message: e.message });
    }
  }
  return { processed: processed, failed: errors.length, errors: errors };
}

function getLiveMonitorData_(actor) {
  const armadaRows = readTableCached_(SHEET.ARMADA_RUTE, 90).rows.filter(function (a) { return toBool_(a.Status_Aktif); });
  const gpsMap = getLiveGpsMap_();
  const tanggal = todayIso_();
  const activeTrips = readTableCached_(SHEET.TRIP, 45).rows.filter(function (t) {
    return fmtCellDate_(t.Tanggal) === tanggal && String(t.Status_Trip).toUpperCase() !== TRIP_STATUS.SELESAI;
  });
  const logsToday = readTableCached_(SHEET.LOG_SISWA, 45).rows.filter(function (l) {
    return fmtCellDate_(l.Tanggal) === tanggal;
  });

  const fleetsByMobil = {};
  armadaRows.forEach(function (r) {
    const idMobil = String(r.ID_Mobil);
    if (!fleetsByMobil[idMobil]) {
      const g = gpsMap[idMobil] || {};
      fleetsByMobil[idMobil] = {
        idMobil: idMobil,
        namaMobil: String(r.Nama_Mobil || idMobil),
        platNomor: String(r.Plat_Nomor || ''),
        kapasitas: Number(r.Kapasitas || 0),
        rutes: [],
        gps: g,
        activeTrip: null
      };
    }
    fleetsByMobil[idMobil].rutes.push({
      idRute: String(r.ID_Rute),
      namaRute: String(r.Nama_Rute),
      emailDriver: String(r.Email_Driver_Default || '')
    });
  });

  activeTrips.forEach(function (t) {
    const idMobil = String(t.ID_Mobil);
    if (actor.role === ROLE.DRIVER && String(t.Email_Driver).toLowerCase() !== actor.email && idMobil !== actor.idArmadaDefault) {
      return;
    }
    const tripLogs = logsToday.filter(function (l) { return String(l.ID_Trip) === String(t.ID_Trip); });
    const naik = tripLogs.filter(function (l) { return l.Status_Siswa === STUDENT_STATUS.NAIK; }).length;
    const turun = tripLogs.filter(function (l) { return l.Status_Siswa === STUDENT_STATUS.TURUN; }).length;
    const batal = tripLogs.filter(function (l) { return l.Status_Siswa === STUDENT_STATUS.BATAL_JEMPUT; }).length;
    if (fleetsByMobil[idMobil]) {
      fleetsByMobil[idMobil].activeTrip = {
        idTrip: String(t.ID_Trip),
        sesi: String(t.Sesi),
        idRute: String(t.ID_Rute),
        emailDriver: String(t.Email_Driver),
        statusTrip: String(t.Status_Trip),
        waktuBerangkat: String(t.Waktu_Berangkat || ''),
        totalSiswa: tripLogs.length,
        naikCount: naik,
        turunCount: turun,
        batalCount: batal
      };
    }
  });

  let fleetList = Object.keys(fleetsByMobil).map(function (k) { return fleetsByMobil[k]; });
  if (actor.role === ROLE.DRIVER) {
    fleetList = fleetList.filter(function (f) {
      if (actor.idArmadaDefault && f.idMobil === actor.idArmadaDefault) return true;
      return f.rutes.some(function (r) {
        return String(r.emailDriver || '').toLowerCase() === actor.email;
      });
    });
  }

  return {
    tanggal: tanggal,
    fleets: fleetList,
    exceptionsToday: listExceptions_({ tanggal: tanggal })
  };
}

/**
 * Mengambil status terkini untuk 1 atau beberapa anak (Multi-Anak) dari CacheService & Sheets.
 * Hanya mengembalikan data kendaraan anak terkait — tidak membocorkan siswa lain.
 */
function getParentMultiChildStatus_(credentialsList) {
  const list = Array.isArray(credentialsList) ? credentialsList : [];
  if (!list.length) throw appError_('INVALID_INPUT', 'Daftar kredensial anak kosong.');

  const settings = getSettingsMap_();
  const schoolCoords = parseCoords_(settings.KOORDINAT_SEKOLAH) || parseCoords_(ENV_CONFIG.DEFAULT_SCHOOL_COORDS);
  const tanggal = todayIso_();
  const armadaRows = readTable_(SHEET.ARMADA_RUTE).rows;
  const usersByEmail = {};
  readTable_(SHEET.USERS).rows.forEach(function (u) {
    usersByEmail[String(u.Email_Sekolah || '').toLowerCase()] = String(u.Nama || '');
  });

  const tripsToday = readTable_(SHEET.TRIP).rows.filter(function (t) {
    return fmtCellDate_(t.Tanggal) === tanggal;
  });
  const logsToday = readTable_(SHEET.LOG_SISWA).rows.filter(function (l) {
    return fmtCellDate_(l.Tanggal) === tanggal;
  });
  const excMap = getTodayExceptionsMap_(tanggal);
  const gpsMap = getLiveGpsMap_();

  const children = list.map(function (cred) {
    const student = authenticateParentStudent_(cred.nis, cred.kodeUnik);
    const childLogs = logsToday.filter(function (l) { return String(l.NIS).trim() === student.nis; });
    const latestLog = childLogs.length ? childLogs[childLogs.length - 1] : null;

    let activeTrip = null;
    if (latestLog) {
      for (let i = 0; i < tripsToday.length; i++) {
        if (String(tripsToday[i].ID_Trip) === String(latestLog.ID_Trip)) {
          activeTrip = tripsToday[i];
          break;
        }
      }
    }
    if (!activeTrip) {
      for (let i = tripsToday.length - 1; i >= 0; i--) {
        const t = tripsToday[i];
        const expectedRute = String(t.Sesi).toUpperCase() === SESI.PAGI ? student.idRutePagi : student.idRutePulang;
        if (String(t.ID_Rute) === expectedRute && String(t.Status_Trip).toUpperCase() !== TRIP_STATUS.SELESAI) {
          activeTrip = t;
          break;
        }
      }
    }

    const targetRuteId = activeTrip ? String(activeTrip.ID_Rute) : (student.idRutePagi || student.idRutePulang);
    let ruteInfo = null;
    for (let i = 0; i < armadaRows.length; i++) {
      if (String(armadaRows[i].ID_Rute) === targetRuteId) {
        ruteInfo = armadaRows[i];
        break;
      }
    }

    const idMobil = activeTrip ? String(activeTrip.ID_Mobil) : (ruteInfo ? String(ruteInfo.ID_Mobil) : '');
    const gps = idMobil ? (gpsMap[idMobil] || null) : null;
    const driverEmail = activeTrip ? String(activeTrip.Email_Driver || '') : (ruteInfo ? String(ruteInfo.Email_Driver_Default || '') : '');
    const driverNama = usersByEmail[driverEmail.toLowerCase()] || driverEmail || 'Driver Sekolah';

    return {
      student: student,
      tanggal: tanggal,
      exceptionsToday: excMap[student.nis] || [],
      armada: ruteInfo ? {
        idMobil: idMobil,
        namaMobil: String(ruteInfo.Nama_Mobil || idMobil),
        platNomor: String(ruteInfo.Plat_Nomor || ''),
        idRute: String(ruteInfo.ID_Rute || ''),
        namaRute: String(ruteInfo.Nama_Rute || ''),
        driverNama: driverNama
      } : null,
      activeTrip: activeTrip ? {
        idTrip: String(activeTrip.ID_Trip),
        sesi: String(activeTrip.Sesi),
        statusTrip: String(activeTrip.Status_Trip),
        waktuBerangkat: String(activeTrip.Waktu_Berangkat || ''),
        waktuTiba: String(activeTrip.Waktu_Tiba || ''),
        checkpoint: gps && gps.idTripAktif === String(activeTrip.ID_Trip) ? gps.checkpoint : ''
      } : null,
      studentLog: latestLog ? {
        statusSiswa: String(latestLog.Status_Siswa || ''),
        waktuNaik: String(latestLog.Waktu_Naik || ''),
        waktuTurun: String(latestLog.Waktu_Turun || ''),
        metodeVerifikasi: String(latestLog.Metode_Verifikasi || '')
      } : null,
      liveGps: gps,
      schoolCoords: schoolCoords
    };
  });

  return {
    tanggal: tanggal,
    schoolName: settings.NAMA_SEKOLAH || ENV_CONFIG.SCHOOL_NAME,
    schoolCoords: schoolCoords,
    children: children
  };
}
