/**
 * Modul Pelaporan & Rekapitulasi (Cetak A4):
 * 1) Riwayat Keberangkatan & Kedatangan per Mobil (Trip_Harian)
 * 2) Log Harian Antar-Jemput Siswa (Log_Siswa + Pengecualian_Harian)
 * 3) Rekap Kehadiran Antar-Jemput Bulanan
 */

function toMinutesBetween_(t1, t2) {
  if (!t1 || !t2) return null;
  const p1 = String(t1).split(':').map(Number);
  const p2 = String(t2).split(':').map(Number);
  if (p1.length < 2 || p2.length < 2 || isNaN(p1[0]) || isNaN(p2[0])) return null;
  const diff = (p2[0] * 60 + p2[1]) - (p1[0] * 60 + p1[1]);
  return diff >= 0 ? diff : null;
}

function buildReportData_(reportType, filters) {
  const f = filters || {};
  const startDate = f.startDate ? String(f.startDate).trim() : '';
  const endDate = f.endDate ? String(f.endDate).trim() : '';
  const month = f.month ? String(f.month).trim() : todayIso_().slice(0, 7);
  const idMobilFilter = f.idMobil ? String(f.idMobil).trim() : '';
  const sesiFilter = f.sesi ? String(f.sesi).trim().toUpperCase() : '';
  const kelasFilter = f.kelas ? String(f.kelas).trim() : '';
  const statusFilter = f.statusSiswa ? String(f.statusSiswa).trim().toUpperCase() : '';

  const armadaByRute = {};
  readTableCached_(SHEET.ARMADA_RUTE, 90).rows.forEach(function (a) {
    armadaByRute[String(a.ID_Rute)] = a;
  });

  if (reportType === 'trip_history') {
    const trips = readTableCached_(SHEET.TRIP, 60).rows.filter(function (t) {
      const d = fmtCellDate_(t.Tanggal);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      if (idMobilFilter && String(t.ID_Mobil) !== idMobilFilter) return false;
      if (sesiFilter && String(t.Sesi).toUpperCase() !== sesiFilter) return false;
      return true;
    }).map(function (t) {
      const r = armadaByRute[String(t.ID_Rute)] || {};
      const dur = toMinutesBetween_(t.Waktu_Berangkat, t.Waktu_Tiba);
      return {
        tanggal: fmtCellDate_(t.Tanggal),
        sesi: String(t.Sesi || ''),
        mobil: String(r.Nama_Mobil || t.ID_Mobil || ''),
        rute: String(r.Nama_Rute || t.ID_Rute || ''),
        driver: String(t.Email_Driver || ''),
        berangkat: String(t.Waktu_Berangkat || '-'),
        tiba: String(t.Waktu_Tiba || '-'),
        durasi: dur !== null ? (dur + ' menit') : '-',
        status: String(t.Status_Trip || '')
      };
    }).sort(function (a, b) {
      return String(b.tanggal + b.berangkat).localeCompare(String(a.tanggal + a.berangkat));
    });

    return {
      title: 'Riwayat Keberangkatan & Kedatangan Armada',
      columns: ['Tanggal', 'Sesi', 'Mobil', 'Rute', 'Driver', 'Berangkat', 'Tiba', 'Durasi', 'Status'],
      rows: trips.map(function (x) {
        return [x.tanggal, x.sesi, x.mobil, x.rute, x.driver, x.berangkat, x.tiba, x.durasi, x.status];
      })
    };
  }

  const siswaRows = readTableCached_(SHEET.SISWA, 90).rows;
  const siswaMap = {};
  siswaRows.forEach(function (s) {
    siswaMap[String(s.NIS).trim()] = s;
  });

  if (reportType === 'daily_student_log') {
    const targetDate = f.tanggal ? String(f.tanggal).trim() : todayIso_();
    const targetSesi = f.sesi ? String(f.sesi).trim().toUpperCase() : '';
    const logs = readTableCached_(SHEET.LOG_SISWA, 45).rows.filter(function (l) {
      if (fmtCellDate_(l.Tanggal) !== targetDate) return false;
      if (targetSesi && String(l.Sesi).toUpperCase() !== targetSesi) return false;
      return true;
    });
    const excMap = getTodayExceptionsMap_(targetDate);

    const logByKey = {};
    logs.forEach(function (l) {
      logByKey[String(l.NIS).trim() + '|' + String(l.Sesi).toUpperCase()] = l;
    });

    const outRows = [];
    siswaRows.filter(function (s) {
      if (!toBool_(s.Status_Aktif)) return false;
      if (kelasFilter && String(s.Kelas) !== kelasFilter) return false;
      return true;
    }).forEach(function (s) {
      const nis = String(s.NIS).trim();
      const sesis = targetSesi ? [targetSesi] : [SESI.PAGI, SESI.PULANG];
      sesis.forEach(function (se) {
        const l = logByKey[nis + '|' + se];
        const exc = matchSessionException_(excMap[nis], se);
        let statusAkhir = 'Belum Tercatat';
        if (l) statusAkhir = String(l.Status_Siswa);
        else if (exc) statusAkhir = 'BATAL (' + exc.alasan + ')';

        if (statusFilter) {
          const su = statusAkhir.toUpperCase();
          if (statusFilter === 'NAIK' && su !== 'NAIK') return;
          if (statusFilter === 'TURUN' && su !== 'TURUN') return;
          if (statusFilter === 'BATAL' && su.indexOf('BATAL') === -1) return;
          if (statusFilter === 'BELUM' && su.indexOf('BELUM') === -1 && su !== 'MENUNGGU') return;
        }

        outRows.push([
          targetDate,
          se,
          nis,
          String(s.Nama_Siswa || ''),
          String(s.Kelas || ''),
          statusAkhir,
          l ? String(l.Waktu_Naik || '-') : '-',
          l ? String(l.Waktu_Turun || '-') : '-',
          l ? String(l.Metode_Verifikasi || 'CHECKLIST') : (exc ? 'PENGECUALIAN' : '-'),
          l ? String(l.Petugas || '-') : (exc ? exc.diinputOleh : '-')
        ]);
      });
    });

    return {
      title: 'Log Harian Antar-Jemput Siswa (' + targetDate + ')',
      columns: ['Tanggal', 'Sesi', 'NIS', 'Nama Siswa', 'Kelas', 'Status Akhir', 'Naik', 'Turun', 'Metode', 'Petugas'],
      rows: outRows
    };
  }

  // monthly_recap
  const logsMonth = readTableCached_(SHEET.LOG_SISWA, 60).rows.filter(function (l) {
    return fmtCellDate_(l.Tanggal).slice(0, 7) === month;
  });
  const excMonth = readTableCached_(SHEET.PENGECUALIAN, 60).rows.filter(function (e) {
    return fmtCellDate_(e.Tanggal).slice(0, 7) === month;
  });

  const stats = {};
  siswaRows.filter(function (s) {
    if (!toBool_(s.Status_Aktif)) return false;
    if (kelasFilter && String(s.Kelas) !== kelasFilter) return false;
    return true;
  }).forEach(function (s) {
    const nis = String(s.NIS).trim();
    stats[nis] = {
      nis: nis,
      nama: String(s.Nama_Siswa || ''),
      kelas: String(s.Kelas || ''),
      pagiHadir: 0,
      pulangHadir: 0,
      batalIzin: 0,
      totalTrip: 0
    };
  });

  logsMonth.forEach(function (l) {
    const nis = String(l.NIS).trim();
    if (!stats[nis]) return;
    const st = String(l.Status_Siswa).toUpperCase();
    const se = String(l.Sesi).toUpperCase();
    if (st === STUDENT_STATUS.NAIK || st === STUDENT_STATUS.TURUN) {
      if (se === SESI.PAGI) stats[nis].pagiHadir++;
      else stats[nis].pulangHadir++;
      stats[nis].totalTrip++;
    } else if (st === STUDENT_STATUS.BATAL_JEMPUT) {
      stats[nis].batalIzin++;
      stats[nis].totalTrip++;
    }
  });

  excMonth.forEach(function (e) {
    const nis = String(e.NIS).trim();
    if (stats[nis] && stats[nis].batalIzin === 0) {
      stats[nis].batalIzin++;
    }
  });

  const recapRows = Object.keys(stats).map(function (nis) {
    const st = stats[nis];
    const hadir = st.pagiHadir + st.pulangHadir;
    const denom = hadir + st.batalIzin;
    const pct = denom > 0 ? Math.round((hadir / denom) * 100) + '%' : '-';
    return [st.nis, st.nama, st.kelas, String(st.pagiHadir), String(st.pulangHadir), String(st.batalIzin), pct];
  });

  return {
    title: 'Rekap Kehadiran Antar-Jemput Bulanan (' + month + ')',
    columns: ['NIS', 'Nama Siswa', 'Kelas', 'Sesi Pagi', 'Sesi Pulang', 'Izin / Batal', 'Kehadiran (%)'],
    rows: recapRows
  };
}
