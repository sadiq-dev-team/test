/**
 * Entrypoint Web App (doGet), penyisipan parsial HTML, pembungkus API aman,
 * dan seluruh fungsi publik yang dipanggil klien melalui google.script.run.
 */

function appError_(code, message, data) {
  const err = new Error(message || code);
  err.appCode = code;
  if (data !== undefined) err.appData = data;
  return err;
}

function api_(fn) {
  try {
    const result = fn();
    return serialize_({ ok: true, data: result });
  } catch (e) {
    const code = e && e.appCode ? String(e.appCode) : 'INTERNAL_ERROR';
    const message = e && e.message ? String(e.message) : 'Terjadi kesalahan pada server.';
    Logger.log('[SHUTTLE API ERROR] ' + code + ': ' + message + (e && e.stack ? '\n' + e.stack : ''));
    const errRes = {
      ok: false,
      code: code,
      message: code === 'INTERNAL_ERROR' ? 'Terjadi kesalahan sistem. Silakan coba lagi atau hubungi Admin.' : message
    };
    if (e && e.appData !== undefined) errRes.data = serialize_(e.appData);
    return errRes;
  }
}

function include_(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

const VIEWPORT_META_CONTENT_ = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no';

function escapeHtmlDiag_(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function doGet(e) {
  try {
    return HtmlService.createTemplateFromFile('index')
      .evaluate()
      .setTitle('School Shuttle Tracker — SADIQ')
      .addMetaTag('viewport', VIEWPORT_META_CONTENT_)
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  } catch (err) {
    Logger.log('[SHUTTLE doGet ERROR] ' + (err && err.stack ? err.stack : err));
    return HtmlService.createHtmlOutput(
      '<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><title>Diagnostik Deployment</title>' +
      '<style>body{font-family:system-ui,sans-serif;padding:24px;max-width:640px;margin:0 auto;background:#f9fafb;color:#111827}' +
      '.card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:20px}h1{font-size:18px;margin-top:0;color:#dc2626}</style></head>' +
      '<body><div class="card"><h1>Gagal Memuat Template Aplikasi</h1>' +
      '<p>Pastikan seluruh berkas <code>.html</code> (termasuk <code>index</code>, <code>tokens</code>, <code>style</code>, <code>icons</code>, dan semua <code>js-*</code>) sudah disalin ke proyek Apps Script.</p>' +
      '<pre style="white-space:pre-wrap;background:#f3f4f6;padding:12px;border-radius:8px">' + escapeHtmlDiag_(err && err.message ? err.message : err) + '</pre>' +
      '</div></body></html>'
    ).setTitle('Diagnostik — School Shuttle Tracker')
     .addMetaTag('viewport', VIEWPORT_META_CONTENT_)
     .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }
}

/* ============================================================================
 * Public RPC Endpoints (google.script.run)
 * ========================================================================== */

function apiGetBootstrap(opts) {
  return api_(function () {
    const options = opts || {};
    const requestedPortal = String(options.portalHint || '').toUpperCase();
    const mockRole = options.mockRole ? String(options.mockRole).toUpperCase() : '';
    const activeEmail = getActiveSessionEmail_();

    let settings = {};
    let configReady = true;
    let configError = '';
    const ssInfo = resolveSpreadsheetConfig_();
    try {
      settings = getSettingsMap_();
      // Pastikan tab Users juga tersedia
      readTable_(SHEET.USERS);
    } catch (e) {
      if (e && e.appCode === 'SHEET_NOT_FOUND' && !isPlaceholderId_(ssInfo.id)) {
        try {
          withLock_(function () {
            setupDatabase();
            seedDummyData();
          });
          settings = getSettingsMap_();
        } catch (setupErr) {
          configReady = false;
          configError = setupErr.message || 'Gagal menyiapkan 8 tab database otomatis.';
        }
      } else {
        configReady = false;
        configError = e.message || 'Spreadsheet belum dikonfigurasi.';
      }
    }

    if (requestedPortal === 'ORTU' || !activeEmail) {
      return {
        portalMode: 'ORTU',
        appBuildVersion: ENV_CONFIG.APP_BUILD_VERSION,
        dataVersion: configReady ? getDataVersion_() : '0',
        configReady: configReady,
        configError: configError,
        settings: settings,
        schoolName: settings.NAMA_SEKOLAH || ENV_CONFIG.SCHOOL_NAME,
        schoolCoords: parseCoords_(settings.KOORDINAT_SEKOLAH) || parseCoords_(ENV_CONFIG.DEFAULT_SCHOOL_COORDS)
      };
    }

    if (!configReady) {
      return {
        portalMode: 'SETUP_REQUIRED',
        appBuildVersion: ENV_CONFIG.APP_BUILD_VERSION,
        dataVersion: '0',
        email: activeEmail,
        configReady: false,
        configError: configError,
        storageDiagnostics: getStorageDiagnostics_()
      };
    }

    const actor = resolveInternalActor_(mockRole);
    if (!actor) {
      return {
        portalMode: 'ACCESS_DENIED',
        appBuildVersion: ENV_CONFIG.APP_BUILD_VERSION,
        dataVersion: getDataVersion_(),
        email: activeEmail,
        configReady: true
      };
    }

    const armadaRute = readTableCached_(SHEET.ARMADA_RUTE, 90).rows.filter(function (a) { return toBool_(a.Status_Aktif); });
    const siswaLookup = readTableCached_(SHEET.SISWA, 90).rows.filter(function (s) { return toBool_(s.Status_Aktif); }).map(function (s) {
      return {
        nis: String(s.NIS),
        namaSiswa: String(s.Nama_Siswa),
        kelas: String(s.Kelas || ''),
        idRutePagi: String(s.ID_Rute_Pagi || ''),
        idRutePulang: String(s.ID_Rute_Pulang || ''),
        urutanJemput: Number(s.Urutan_Jemput || 999)
      };
    });

    return {
      portalMode: 'INTERNAL',
      appBuildVersion: ENV_CONFIG.APP_BUILD_VERSION,
      dataVersion: getDataVersion_(),
      configReady: true,
      user: actor,
      settings: settings,
      schoolName: settings.NAMA_SEKOLAH || ENV_CONFIG.SCHOOL_NAME,
      schoolCoords: parseCoords_(settings.KOORDINAT_SEKOLAH) || parseCoords_(ENV_CONFIG.DEFAULT_SCHOOL_COORDS),
      armadaRute: armadaRute,
      siswaLookup: siswaLookup,
      manifestConfigs: getManifestConfigs_(),
      activeTrip: actor.role === ROLE.DRIVER || actor.isAdmin ? getActiveTripForActor_(actor) : null,
      liveMonitor: getLiveMonitorData_(actor),
      storageDiagnostics: actor.isAdmin ? getStorageDiagnostics_() : null
    };
  });
}

function apiParentLogin(nis, kodeUnik) {
  return api_(function () {
    return getParentMultiChildStatus_([{ nis: nis, kodeUnik: kodeUnik }]);
  });
}

function apiParentGetStatus(studentsList) {
  return api_(function () {
    return getParentMultiChildStatus_(studentsList);
  });
}

function apiStartTrip(payload, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER, ROLE.DRIVER], mockRole);
    return startTrip_(actor, payload);
  });
}

function apiGetActiveTrip(tripId, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER, ROLE.DRIVER, ROLE.GURU], mockRole);
    return getActiveTripForActor_(actor, tripId);
  });
}

function apiUpdateCheckpoint(tripId, checkpoint, lat, lng, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.DRIVER], mockRole);
    return updateCheckpoint_(actor, tripId, checkpoint, lat, lng);
  });
}

function apiUpdateStudentStatus(payload, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.DRIVER], mockRole);
    return updateStudentStatus_(actor, payload);
  });
}

function apiBatchDropAllStudents(tripId, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.DRIVER], mockRole);
    return batchDropAllStudents_(actor, tripId);
  });
}

function apiAddStudentToTrip(tripId, nis, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.DRIVER], mockRole);
    return addStudentToTrip_(actor, tripId, nis);
  });
}

function apiEndTrip(tripId, catatan, forceConfirm, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.DRIVER], mockRole);
    return endTrip_(actor, tripId, catatan, forceConfirm);
  });
}

function apiPingGps(payload, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.DRIVER], mockRole);
    return updateLiveGpsCacheAndSheet_(payload.idMobil, payload.idTrip, payload.lat, payload.lng, payload.checkpoint);
  });
}

function apiSyncOfflineQueue(items, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.DRIVER], mockRole);
    return syncOfflineQueue_(actor, items);
  });
}

function apiGetLiveMonitor(mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER, ROLE.DRIVER, ROLE.GURU], mockRole);
    return getLiveMonitorData_(actor);
  });
}

function apiListExceptions(filters, mockRole) {
  return api_(function () {
    requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER, ROLE.DRIVER, ROLE.GURU], mockRole);
    return listExceptions_(filters);
  });
}

function apiSaveException(payload, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER, ROLE.DRIVER, ROLE.GURU], mockRole);
    return saveException_(actor, payload);
  });
}

function apiDeleteException(idException, mockRole) {
  return api_(function () {
    requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER, ROLE.DRIVER, ROLE.GURU], mockRole);
    return deleteException_(idException);
  });
}

function apiGetMasterData(mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER], mockRole);
    return getMasterBundle_(actor);
  });
}

function apiSaveUser(payload) {
  return api_(function () {
    requireRealAdmin_();
    return saveUser_(payload);
  });
}

function apiDeleteUser(email) {
  return api_(function () {
    requireRealAdmin_();
    return deleteRowByKey_(SHEET.USERS, 'Email_Sekolah', email);
  });
}

function apiSaveArmadaRute(payload, mockRole) {
  return api_(function () {
    requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER], mockRole);
    return saveArmadaRute_(payload);
  });
}

function apiDeleteArmadaRute(idRute, mockRole) {
  return api_(function () {
    requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER], mockRole);
    return deleteRowByKey_(SHEET.ARMADA_RUTE, 'ID_Rute', idRute);
  });
}

function apiSaveStudent(payload) {
  return api_(function () {
    requireRealAdmin_();
    return saveStudent_(payload);
  });
}

function apiDeleteStudent(nis) {
  return api_(function () {
    requireRealAdmin_();
    return deleteRowByKey_(SHEET.SISWA, 'NIS', nis);
  });
}

function apiSaveSettings(updates) {
  return api_(function () {
    requireRealAdmin_();
    return saveSettings_(updates);
  });
}

function apiSaveManifestConfig(payload, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER, ROLE.DRIVER], mockRole);
    return saveManifestConfig_(actor, payload);
  });
}

function apiDeleteManifestConfig(idManifest, mockRole) {
  return api_(function () {
    requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER, ROLE.DRIVER], mockRole);
    return deleteManifestConfig_(idManifest);
  });
}

function apiSaveStorageIds(payload) {
  return api_(function () {
    const activeEmail = getActiveSessionEmail_();
    const diag = getStorageDiagnostics_();
    // Saat setup awal belum memiliki Spreadsheet, izinkan email domain @sadiq.sch.id mengatur ID
    if (diag.spreadsheetConfigured) {
      requireRealAdmin_();
    } else if (!activeEmail || activeEmail.split('@')[1] !== ENV_CONFIG.RESTRICTED_DOMAIN) {
      throw appError_('FORBIDDEN', 'Hanya akun domain sekolah yang dapat melakukan konfigurasi awal.');
    }
    return saveStorageIds_(payload);
  });
}

function apiTestStorageConnection(overrides) {
  return api_(function () {
    const diag = getStorageDiagnostics_();
    if (diag.spreadsheetConfigured) requireRealAdmin_();
    return testStorageConnection_(overrides);
  });
}

function apiRunSetupDatabase(withSeed) {
  return api_(function () {
    const diag = getStorageDiagnostics_();
    if (diag.spreadsheetConfigured) {
      try {
        requireRealAdmin_();
      } catch (e) {
        if (e.appCode !== 'SHEET_NOT_FOUND') throw e;
      }
    }
    const setupRes = setupDatabase();
    let seedRes = null;
    if (withSeed) {
      seedRes = seedDummyData();
    }
    return { setup: setupRes, seed: seedRes };
  });
}

function apiGenerateStudentQr(nis) {
  return api_(function () {
    requireRealAdmin_();
    return generateAndStoreStudentQr_(nis);
  });
}

function apiGenerateBatchQr(nisList) {
  return api_(function () {
    requireRealAdmin_();
    return generateBatchQr_(nisList);
  });
}

function apiVerifyStudentQr(tripId, qrPayload, targetStatus, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.DRIVER], mockRole);
    return verifyStudentQr_(actor, tripId, qrPayload, targetStatus);
  });
}

function apiUploadVerificationPhoto(payload, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.DRIVER], mockRole);
    return uploadVerificationPhoto_(actor, payload);
  });
}

function apiGetReport(reportType, filters, mockRole) {
  return api_(function () {
    const actor = requireInternalRole_([ROLE.ADMIN, ROLE.MANAGER, ROLE.GURU], mockRole);
    if (actor.role === ROLE.GURU && reportType === 'trip_history') {
      throw appError_('FORBIDDEN', 'Laporan riwayat armada khusus untuk Admin & Manager.');
    }
    return buildReportData_(reportType, filters);
  });
}
