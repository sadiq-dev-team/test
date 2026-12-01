/**
 * Autentikasi Dual Deployment (Portal Internal @sadiq.sch.id & Portal Publik Orang Tua),
 * RBAC, Mode Simulasi Peran khusus Admin, dan validasi akses Orang Tua.
 */

function getActiveSessionEmail_() {
  try {
    return String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  } catch (e) {
    return '';
  }
}

function getEffectiveSessionEmail_() {
  try {
    return String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
  } catch (e) {
    return '';
  }
}

/**
 * Menentukan konteks user internal yang login berdasarkan tab Users.
 * Jika simulasi peran diminta, hanya diizinkan apabila email asli adalah ADMIN aktif.
 * @param {string} [requestedMockRole]
 */
function resolveInternalActor_(requestedMockRole) {
  const email = getActiveSessionEmail_();
  if (!email) return null;

  const domain = email.split('@')[1] || '';
  const users = readTableCached_(SHEET.USERS, 90).rows;
  let found = null;
  for (let i = 0; i < users.length; i++) {
    if (String(users[i].Email_Sekolah || '').trim().toLowerCase() === email && toBool_(users[i].Status_Aktif)) {
      found = {
        email: email,
        nama: String(users[i].Nama || email),
        role: String(users[i].Role || '').trim().toUpperCase(),
        idArmadaDefault: String(users[i].ID_Armada_Default || '').trim(),
        domainValid: domain === ENV_CONFIG.RESTRICTED_DOMAIN
      };
      break;
    }
  }

  // Auto-register pemilik skrip sebagai ADMIN HANYA jika tab Users benar-benar masih kosong
  if (!found && users.length === 0 && email === getEffectiveSessionEmail_()) {
    try {
      withLock_(function () {
        upsertRowByKey_(SHEET.USERS, 'Email_Sekolah', {
          Email_Sekolah: email,
          Nama: 'Administrator Utama',
          Role: ROLE.ADMIN,
          ID_Armada_Default: '',
          Status_Aktif: 'TRUE'
        });
      });
      found = {
        email: email,
        nama: 'Administrator Utama',
        role: ROLE.ADMIN,
        idArmadaDefault: '',
        domainValid: domain === ENV_CONFIG.RESTRICTED_DOMAIN
      };
    } catch (ignore) {}
  }

  if (!found) return null;

  const realRole = found.role;
  const isActualAdmin = realRole === ROLE.ADMIN;
  let effectiveRole = realRole;
  let isSimulated = false;
  if (isActualAdmin && requestedMockRole) {
    const cleanMock = String(requestedMockRole).trim().toUpperCase();
    if ([ROLE.ADMIN, ROLE.MANAGER, ROLE.DRIVER, ROLE.GURU, ROLE.ORTU].indexOf(cleanMock) !== -1 && cleanMock !== ROLE.ADMIN) {
      effectiveRole = cleanMock;
      isSimulated = true;
    }
  }

  return {
    email: found.email,
    nama: found.nama,
    realRole: realRole,
    role: effectiveRole,
    isActualAdmin: isActualAdmin,
    isAdmin: effectiveRole === ROLE.ADMIN,
    isSimulated: isSimulated,
    idArmadaDefault: found.idArmadaDefault
  };
}

function requireInternalRole_(allowedRoles, requestedMockRole) {
  const actor = resolveInternalActor_(requestedMockRole);
  if (!actor) {
    throw appError_('UNAUTHORIZED', 'Akses ditolak. Akun Google Workspace Anda belum terdaftar aktif di tab Users.');
  }
  if (allowedRoles && allowedRoles.length && allowedRoles.indexOf(actor.role) === -1 && !actor.isActualAdmin) {
    throw appError_('FORBIDDEN', 'Peran Anda (' + actor.role + ') tidak memiliki izin untuk aksi ini.');
  }
  return actor;
}

function requireRealAdmin_() {
  const actor = resolveInternalActor_();
  if (!actor || !actor.isActualAdmin) {
    throw appError_('FORBIDDEN', 'Aksi ini hanya diperbolehkan untuk akun ADMIN.');
  }
  return actor;
}

/**
 * Validasi kredensial Orang Tua (NIS + Kode_Unik_Ortu) tanpa membocorkan daftar siswa lain.
 * Dilengkapi perlindungan brute-force sederhana via CacheService.
 */
function authenticateParentStudent_(nis, kodeUnik) {
  const cleanNis = String(nis || '').trim();
  const cleanKode = String(kodeUnik || '').trim().toUpperCase();
  if (!cleanNis || !cleanKode) {
    throw appError_('INVALID_INPUT', 'NIS dan Kode Unik Siswa wajib diisi.');
  }

  const rateKey = 'shuttle:rl:' + cleanNis;
  const attempts = Number(cacheGet_(rateKey) || 0);
  if (attempts >= 15) {
    throw appError_('RATE_LIMITED', 'Terlalu banyak percobaan kode untuk NIS ini. Coba lagi dalam beberapa menit.');
  }

  const siswaRows = readTableCached_(SHEET.SISWA, 90).rows;
  for (let i = 0; i < siswaRows.length; i++) {
    const s = siswaRows[i];
    if (String(s.NIS || '').trim() === cleanNis && toBool_(s.Status_Aktif)) {
      const expected = String(s.Kode_Unik_Ortu || '').trim().toUpperCase();
      if (expected && expected === cleanKode) {
        return {
          nis: cleanNis,
          namaSiswa: String(s.Nama_Siswa || ''),
          kelas: String(s.Kelas || ''),
          idRutePagi: String(s.ID_Rute_Pagi || ''),
          idRutePulang: String(s.ID_Rute_Pulang || ''),
          alamatSingkat: String(s.Alamat_Singkat || ''),
          koordinatRumah: String(s.Koordinat_Rumah || ''),
          qrToken: String(s.QR_Token || '')
        };
      }
      cachePut_(rateKey, attempts + 1, 300);
      throw appError_('INVALID_CREDENTIALS', 'Kode Unik Siswa tidak cocok. Periksa kembali kartu siswa dari sekolah.');
    }
  }

  cachePut_(rateKey, attempts + 1, 300);
  throw appError_('STUDENT_NOT_FOUND', 'NIS tidak ditemukan atau status antar-jemput tidak aktif.');
}
