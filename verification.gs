/**
 * Modul Verifikasi Lanjutan (Admin-Only Beta Flag):
 * 1) Generator QR Code murni JS (tanpa API eksternal) + simpan file SVG/GIF ke DRIVE_FOLDER_QR_ID
 * 2) Verifikasi Scan QR siswa pada trip aktif
 * 3) Upload Foto Bukti Serah-Terima JPEG terkompresi ke subfolder YYYY-MM-DD/ di DRIVE_FOLDER_FOTO_ID
 *
 * Bagian encoder QR Code diadaptasi dari qrcode-generator (MIT License) oleh Kazuhiko Arase.
 */

function makeStudentQrPayload_(studentRow) {
  const nis = String(studentRow.NIS || '').trim();
  const token = String(studentRow.QR_Token || '').trim() || ('SDQ-' + nis + '-' + String(studentRow.Kode_Unik_Ortu || '0000').trim());
  return JSON.stringify({ v: 1, nis: nis, token: token });
}

function qrSvgAndGif_(text) {
  const qr = shuttleQrVendor_(0, 'M');
  qr.addData(String(text || ''));
  qr.make();
  const count = qr.getModuleCount();
  const cell = 6;
  const margin = 12;
  const size = count * cell + margin * 2;
  const parts = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" width="' + size + '" height="' + size + '" shape-rendering="crispEdges">',
    '<rect width="' + size + '" height="' + size + '" fill="#ffffff"/>'
  ];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        parts.push('<rect x="' + (margin + c * cell) + '" y="' + (margin + r * cell) + '" width="' + cell + '" height="' + cell + '" fill="#111827"/>');
      }
    }
  }
  parts.push('</svg>');
  return {
    svg: parts.join(''),
    gifDataUri: qr.createDataURL(4, 8)
  };
}

function generateAndStoreStudentQr_(nis) {
  return withLock_(function () {
    const folderId = getDriveFolderId_('QR');
    const folder = DriveApp.getFolderById(folderId);
    const siswaRows = readTable_(SHEET.SISWA).rows;
    let student = null;
    for (let i = 0; i < siswaRows.length; i++) {
      if (String(siswaRows[i].NIS || '').trim() === String(nis || '').trim()) {
        student = siswaRows[i];
        break;
      }
    }
    if (!student) throw appError_('NOT_FOUND', 'Siswa dengan NIS "' + nis + '" tidak ditemukan.');

    const qrToken = String(student.QR_Token || '').trim() || ('SDQ-' + student.NIS + '-' + Math.random().toString(36).slice(2, 6).toUpperCase());
    student.QR_Token = qrToken;
    const payload = makeStudentQrPayload_(student);
    const rendered = qrSvgAndGif_(payload);

    const safeName = String(student.Nama_Siswa || student.NIS).replace(/[^A-Za-z0-9_-]+/g, '_');
    const fileName = 'QR_' + student.NIS + '_' + safeName + '.svg';

    // Hapus file QR lama jika digenerate ulang
    if (student.QR_File_ID) {
      try {
        DriveApp.getFileById(String(student.QR_File_ID)).setTrashed(true);
      } catch (ignore) {}
    }

    const blob = Utilities.newBlob(rendered.svg, 'image/svg+xml', fileName);
    const file = folder.createFile(blob);
    applySafeWorkspaceAcl_(file);

    upsertRowByKey_(SHEET.SISWA, 'NIS', {
      NIS: student.NIS,
      QR_Token: qrToken,
      QR_File_ID: file.getId()
    });

    return {
      nis: String(student.NIS),
      namaSiswa: String(student.Nama_Siswa),
      kelas: String(student.Kelas || ''),
      qrToken: qrToken,
      qrPayload: payload,
      qrFileId: file.getId(),
      qrFileUrl: file.getUrl(),
      qrDataUri: rendered.gifDataUri,
      qrSvg: rendered.svg
    };
  });
}

function generateBatchQr_(nisList) {
  const rows = readTable_(SHEET.SISWA).rows.filter(function (s) {
    if (!toBool_(s.Status_Aktif)) return false;
    if (nisList && nisList.length) return nisList.indexOf(String(s.NIS).trim()) !== -1;
    return true;
  });

  const folderId = resolveDriveFolderConfig_('QR').id;
  const hasFolder = !isPlaceholderId_(folderId);
  const results = [];

  for (let i = 0; i < rows.length; i++) {
    const s = rows[i];
    if (hasFolder) {
      results.push(generateAndStoreStudentQr_(s.NIS));
    } else {
      const payload = makeStudentQrPayload_(s);
      const rendered = qrSvgAndGif_(payload);
      results.push({
        nis: String(s.NIS),
        namaSiswa: String(s.Nama_Siswa),
        kelas: String(s.Kelas || ''),
        qrToken: String(s.QR_Token || ''),
        qrPayload: payload,
        qrFileId: '',
        qrFileUrl: '',
        qrDataUri: rendered.gifDataUri,
        qrSvg: rendered.svg
      });
    }
  }
  return { folderConfigured: hasFolder, items: results };
}

function verifyStudentQr_(actor, tripId, rawQrText, targetStatus) {
  const settings = getSettingsMap_();
  const qrEnabled = toBool_(settings.ENABLE_QR_VERIFICATION);
  if (!qrEnabled && !actor.isAdmin) {
    throw appError_('FEATURE_DISABLED', 'Fitur QR Verification masih dalam Mode Uji Coba Admin.');
  }

  const raw = String(rawQrText || '').trim();
  if (!raw) throw appError_('INVALID_INPUT', 'Kode QR kosong.');

  let parsedNis = '';
  let parsedToken = '';
  try {
    const obj = JSON.parse(raw);
    parsedNis = String(obj.nis || '').trim();
    parsedToken = String(obj.token || '').trim();
  } catch (ignore) {
    if (raw.indexOf('|') !== -1) {
      const p = raw.split('|');
      parsedNis = p[0].trim();
      parsedToken = p[1].trim();
    } else {
      parsedNis = raw;
      parsedToken = raw;
    }
  }

  const siswaRows = readTable_(SHEET.SISWA).rows;
  let matchedStudent = null;
  for (let i = 0; i < siswaRows.length; i++) {
    const s = siswaRows[i];
    const sNis = String(s.NIS || '').trim();
    const sTok = String(s.QR_Token || '').trim();
    if ((parsedNis && sNis === parsedNis) || (parsedToken && sTok && sTok === parsedToken)) {
      if (parsedToken && sTok && parsedToken !== sTok && parsedNis !== sNis) continue;
      matchedStudent = s;
      break;
    }
  }
  if (!matchedStudent) {
    throw appError_('QR_MISMATCH', 'QR Code tidak cocok dengan data siswa aktif.');
  }

  const saved = updateStudentStatus_(actor, {
    idTrip: tripId,
    nis: matchedStudent.NIS,
    statusSiswa: targetStatus || STUDENT_STATUS.NAIK,
    metodeVerifikasi: 'QR'
  });

  return {
    nis: String(matchedStudent.NIS),
    namaSiswa: String(matchedStudent.Nama_Siswa),
    log: saved
  };
}

function uploadVerificationPhoto_(actor, payload) {
  const settings = getSettingsMap_();
  const photoEnabled = toBool_(settings.ENABLE_PHOTO_UPLOAD);
  if (!photoEnabled && !actor.isAdmin) {
    throw appError_('FEATURE_DISABLED', 'Fitur Upload Foto masih dalam Mode Uji Coba Admin.');
  }

  const dataUrl = String(payload && payload.base64Data ? payload.base64Data : '').trim();
  const idTrip = String(payload && payload.idTrip ? payload.idTrip : '').trim();
  const nis = String(payload && payload.nis ? payload.nis : '').trim();
  const targetStatus = String(payload && payload.statusSiswa ? payload.statusSiswa : STUDENT_STATUS.TURUN).trim().toUpperCase();
  if (!dataUrl || !idTrip || !nis) {
    throw appError_('INVALID_INPUT', 'Data foto, ID Trip, dan NIS wajib lengkap.');
  }

  const rootFolderId = getDriveFolderId_('FOTO');
  const rootFolder = DriveApp.getFolderById(rootFolderId);
  const dateFolderName = todayIso_();
  const subIter = rootFolder.getFoldersByName(dateFolderName);
  const dateFolder = subIter.hasNext() ? subIter.next() : rootFolder.createFolder(dateFolderName);

  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  const mimeType = match ? match[1] : 'image/jpeg';
  const b64 = match ? match[2] : dataUrl;
  const bytes = Utilities.base64Decode(b64);
  const ext = mimeType.indexOf('png') !== -1 ? 'png' : 'jpg';
  const fileName = 'FOTO_' + dateFolderName + '_' + idTrip + '_' + nis + '.' + ext;

  const blob = Utilities.newBlob(bytes, mimeType, fileName);
  const file = dateFolder.createFile(blob);
  applySafeWorkspaceAcl_(file);

  const savedLog = updateStudentStatus_(actor, {
    idTrip: idTrip,
    nis: nis,
    statusSiswa: targetStatus,
    metodeVerifikasi: 'FOTO',
    urlFotoDrive: file.getUrl()
  });

  return {
    fileId: file.getId(),
    fileUrl: file.getUrl(),
    folderName: dateFolderName,
    log: savedLog
  };
}

function applySafeWorkspaceAcl_(file) {
  try {
    file.setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (ignore) {}
  }
}

/* ============================================================================
 * Vendored MIT qrcode-generator (Kazuhiko Arase) — Byte mode + GIF87a Data URI
 * ========================================================================== */
function shuttleQrVendor_(typeNumber, errorCorrectionLevel) {
  const PAD0 = 0xEC;
  const PAD1 = 0x11;
  let _typeNumber = typeNumber;
  const _errorCorrectionLevel = ShuttleQREc_[errorCorrectionLevel];
  let _modules = null;
  let _moduleCount = 0;
  let _dataCache = null;
  const _dataList = [];
  const _this = {};

  const makeImpl = function (test, maskPattern) {
    _moduleCount = _typeNumber * 4 + 17;
    _modules = new Array(_moduleCount);
    for (let row = 0; row < _moduleCount; row++) {
      _modules[row] = new Array(_moduleCount);
      for (let col = 0; col < _moduleCount; col++) _modules[row][col] = null;
    }
    setupPositionProbePattern(0, 0);
    setupPositionProbePattern(_moduleCount - 7, 0);
    setupPositionProbePattern(0, _moduleCount - 7);
    setupPositionAdjustPattern();
    setupTimingPattern();
    setupTypeInfo(test, maskPattern);
    if (_typeNumber >= 7) setupTypeNumber(test);
    if (_dataCache === null) _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
    mapData(_dataCache, maskPattern);
  };

  const setupPositionProbePattern = function (row, col) {
    for (let r = -1; r <= 7; r++) {
      if (row + r <= -1 || _moduleCount <= row + r) continue;
      for (let c = -1; c <= 7; c++) {
        if (col + c <= -1 || _moduleCount <= col + c) continue;
        if ((0 <= r && r <= 6 && (c === 0 || c === 6)) ||
            (0 <= c && c <= 6 && (r === 0 || r === 6)) ||
            (2 <= r && r <= 4 && 2 <= c && c <= 4)) {
          _modules[row + r][col + c] = true;
        } else {
          _modules[row + r][col + c] = false;
        }
      }
    }
  };

  const getBestMaskPattern = function () {
    let minLostPoint = 0;
    let pattern = 0;
    for (let i = 0; i < 8; i++) {
      makeImpl(true, i);
      const lostPoint = ShuttleQRUtil_.getLostPoint(_this);
      if (i === 0 || minLostPoint > lostPoint) {
        minLostPoint = lostPoint;
        pattern = i;
      }
    }
    return pattern;
  };

  const setupTimingPattern = function () {
    for (let r = 8; r < _moduleCount - 8; r++) {
      if (_modules[r][6] === null) _modules[r][6] = (r % 2 === 0);
    }
    for (let c = 8; c < _moduleCount - 8; c++) {
      if (_modules[6][c] === null) _modules[6][c] = (c % 2 === 0);
    }
  };

  const setupPositionAdjustPattern = function () {
    const pos = ShuttleQRUtil_.getPatternPosition(_typeNumber);
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        const row = pos[i];
        const col = pos[j];
        if (_modules[row][col] !== null) continue;
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            _modules[row + r][col + c] = (r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0));
          }
        }
      }
    }
  };

  const setupTypeNumber = function (test) {
    const bits = ShuttleQRUtil_.getBCHTypeNumber(_typeNumber);
    for (let i = 0; i < 18; i++) {
      const mod = (!test && ((bits >> i) & 1) === 1);
      _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
      _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
    }
  };

  const setupTypeInfo = function (test, maskPattern) {
    const data = (_errorCorrectionLevel << 3) | maskPattern;
    const bits = ShuttleQRUtil_.getBCHTypeInfo(data);
    for (let i = 0; i < 15; i++) {
      const mod = (!test && ((bits >> i) & 1) === 1);
      if (i < 6) _modules[i][8] = mod;
      else if (i < 8) _modules[i + 1][8] = mod;
      else _modules[_moduleCount - 15 + i][8] = mod;

      if (i < 8) _modules[8][_moduleCount - i - 1] = mod;
      else if (i < 9) _modules[8][15 - i - 1 + 1] = mod;
      else _modules[8][15 - i - 1] = mod;
    }
    _modules[_moduleCount - 8][8] = !test;
  };

  const mapData = function (data, maskPattern) {
    let inc = -1;
    let row = _moduleCount - 1;
    let bitIndex = 7;
    let byteIndex = 0;
    const maskFunc = ShuttleQRUtil_.getMaskFunction(maskPattern);
    for (let col = _moduleCount - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      while (true) {
        for (let c = 0; c < 2; c++) {
          if (_modules[row][col - c] === null) {
            let dark = false;
            if (byteIndex < data.length) dark = (((data[byteIndex] >>> bitIndex) & 1) === 1);
            if (maskFunc(row, col - c)) dark = !dark;
            _modules[row][col - c] = dark;
            bitIndex--;
            if (bitIndex === -1) {
              byteIndex++;
              bitIndex = 7;
            }
          }
        }
        row += inc;
        if (row < 0 || _moduleCount <= row) {
          row -= inc;
          inc = -inc;
          break;
        }
      }
    }
  };

  const createBytes = function (buffer, rsBlocks) {
    let offset = 0;
    let maxDcCount = 0;
    let maxEcCount = 0;
    const dcdata = new Array(rsBlocks.length);
    const ecdata = new Array(rsBlocks.length);
    for (let r = 0; r < rsBlocks.length; r++) {
      const dcCount = rsBlocks[r].dataCount;
      const ecCount = rsBlocks[r].totalCount - dcCount;
      maxDcCount = Math.max(maxDcCount, dcCount);
      maxEcCount = Math.max(maxEcCount, ecCount);
      dcdata[r] = new Array(dcCount);
      for (let i = 0; i < dcdata[r].length; i++) dcdata[r][i] = 0xff & buffer.getBuffer()[i + offset];
      offset += dcCount;
      const rsPoly = ShuttleQRUtil_.getErrorCorrectPolynomial(ecCount);
      const rawPoly = shuttleQrPoly_(dcdata[r], rsPoly.getLength() - 1);
      const modPoly = rawPoly.mod(rsPoly);
      ecdata[r] = new Array(rsPoly.getLength() - 1);
      for (let i = 0; i < ecdata[r].length; i++) {
        const modIndex = i + modPoly.getLength() - ecdata[r].length;
        ecdata[r][i] = (modIndex >= 0) ? modPoly.getAt(modIndex) : 0;
      }
    }
    let totalCodeCount = 0;
    for (let i = 0; i < rsBlocks.length; i++) totalCodeCount += rsBlocks[i].totalCount;
    const data = new Array(totalCodeCount);
    let index = 0;
    for (let i = 0; i < maxDcCount; i++) {
      for (let r = 0; r < rsBlocks.length; r++) if (i < dcdata[r].length) data[index++] = dcdata[r][i];
    }
    for (let i = 0; i < maxEcCount; i++) {
      for (let r = 0; r < rsBlocks.length; r++) if (i < ecdata[r].length) data[index++] = ecdata[r][i];
    }
    return data;
  };

  const createData = function (tNum, ecLevel, dataList) {
    const rsBlocks = ShuttleQRRsb_.getRSBlocks(tNum, ecLevel);
    const buffer = shuttleQrBitBuf_();
    for (let i = 0; i < dataList.length; i++) {
      const d = dataList[i];
      buffer.put(d.getMode(), 4);
      buffer.put(d.getLength(), ShuttleQRUtil_.getLengthInBits(d.getMode(), tNum));
      d.write(buffer);
    }
    let totalDataCount = 0;
    for (let i = 0; i < rsBlocks.length; i++) totalDataCount += rsBlocks[i].dataCount;
    if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) buffer.put(0, 4);
    while (buffer.getLengthInBits() % 8 !== 0) buffer.putBit(false);
    while (true) {
      if (buffer.getLengthInBits() >= totalDataCount * 8) break;
      buffer.put(PAD0, 8);
      if (buffer.getLengthInBits() >= totalDataCount * 8) break;
      buffer.put(PAD1, 8);
    }
    return createBytes(buffer, rsBlocks);
  };

  _this.addData = function (data) { _dataList.push(shuttleQrByte_(data)); _dataCache = null; };
  _this.isDark = function (row, col) { return _modules[row][col]; };
  _this.getModuleCount = function () { return _moduleCount; };
  _this.make = function () {
    if (_typeNumber < 1) {
      let t = 1;
      for (; t < 20; t++) {
        const rsBlocks = ShuttleQRRsb_.getRSBlocks(t, _errorCorrectionLevel);
        const buffer = shuttleQrBitBuf_();
        for (let i = 0; i < _dataList.length; i++) {
          const d = _dataList[i];
          buffer.put(d.getMode(), 4);
          buffer.put(d.getLength(), ShuttleQRUtil_.getLengthInBits(d.getMode(), t));
          d.write(buffer);
        }
        let totalDataCount = 0;
        for (let i = 0; i < rsBlocks.length; i++) totalDataCount += rsBlocks[i].dataCount;
        if (buffer.getLengthInBits() <= totalDataCount * 8) break;
      }
      _typeNumber = t;
    }
    makeImpl(false, getBestMaskPattern());
  };

  _this.createDataURL = function (cellSize, margin) {
    const cs = cellSize || 3;
    const mg = margin === undefined ? 8 : margin;
    const size = _this.getModuleCount() * cs + mg * 2;
    const min = mg;
    const max = size - mg;
    const gif = shuttleQrGif_(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (min <= x && x < max && min <= y && y < max) {
          gif.setPixel(x, y, _this.isDark(Math.floor((y - min) / cs), Math.floor((x - min) / cs)) ? 0 : 1);
        } else {
          gif.setPixel(x, y, 1);
        }
      }
    }
    return 'data:image/gif;base64,' + Utilities.base64Encode(gif.toBytes());
  };

  return _this;
}

const ShuttleQRMode_ = { MODE_8BIT_BYTE: 1 << 2 };
const ShuttleQREc_ = { M: 0 };

const ShuttleQRUtil_ = (function () {
  const PATTERN_POSITION_TABLE = [
    [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54],
    [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70],
    [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]
  ];
  const G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | 1;
  const G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | 1;
  const G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);
  const getBCHDigit = function (data) {
    let digit = 0;
    while (data !== 0) { digit++; data >>>= 1; }
    return digit;
  };
  return {
    getBCHTypeInfo: function (data) {
      let d = data << 10;
      while (getBCHDigit(d) - getBCHDigit(G15) >= 0) d ^= (G15 << (getBCHDigit(d) - getBCHDigit(G15)));
      return ((data << 10) | d) ^ G15_MASK;
    },
    getBCHTypeNumber: function (data) {
      let d = data << 12;
      while (getBCHDigit(d) - getBCHDigit(G18) >= 0) d ^= (G18 << (getBCHDigit(d) - getBCHDigit(G18)));
      return (data << 12) | d;
    },
    getPatternPosition: function (t) { return PATTERN_POSITION_TABLE[t - 1]; },
    getMaskFunction: function (m) {
      switch (m) {
        case 0: return function (i, j) { return (i + j) % 2 === 0; };
        case 1: return function (i) { return i % 2 === 0; };
        case 2: return function (i, j) { return j % 3 === 0; };
        case 3: return function (i, j) { return (i + j) % 3 === 0; };
        case 4: return function (i, j) { return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0; };
        case 5: return function (i, j) { return (i * j) % 2 + (i * j) % 3 === 0; };
        case 6: return function (i, j) { return ((i * j) % 2 + (i * j) % 3) % 2 === 0; };
        default: return function (i, j) { return ((i * j) % 3 + (i + j) % 2) % 2 === 0; };
      }
    },
    getErrorCorrectPolynomial: function (ecLength) {
      let a = shuttleQrPoly_([1], 0);
      for (let i = 0; i < ecLength; i++) a = a.multiply(shuttleQrPoly_([1, ShuttleQRMath_.gexp(i)], 0));
      return a;
    },
    getLengthInBits: function (mode, type) { return type < 10 ? 8 : 16; },
    getLostPoint: function (qrCode) {
      const n = qrCode.getModuleCount();
      let lost = 0;
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          let same = 0;
          const dark = qrCode.isDark(r, c);
          for (let dr = -1; dr <= 1; dr++) {
            if (r + dr < 0 || n <= r + dr) continue;
            for (let dc = -1; dc <= 1; dc++) {
              if (c + dc < 0 || n <= c + dc || (dr === 0 && dc === 0)) continue;
              if (dark === qrCode.isDark(r + dr, c + dc)) same++;
            }
          }
          if (same > 5) lost += (3 + same - 5);
        }
      }
      return lost;
    }
  };
})();

const ShuttleQRMath_ = (function () {
  const EXP = new Array(256);
  const LOG = new Array(256);
  for (let i = 0; i < 8; i++) EXP[i] = 1 << i;
  for (let i = 8; i < 256; i++) EXP[i] = EXP[i - 4] ^ EXP[i - 5] ^ EXP[i - 6] ^ EXP[i - 8];
  for (let i = 0; i < 255; i++) LOG[EXP[i]] = i;
  return {
    glog: function (n) { return LOG[n]; },
    gexp: function (n) { while (n < 0) n += 255; while (n >= 256) n -= 255; return EXP[n]; }
  };
})();

function shuttleQrPoly_(num, shift) {
  let offset = 0;
  while (offset < num.length && num[offset] === 0) offset++;
  const _num = new Array(num.length - offset + shift);
  for (let i = 0; i < num.length - offset; i++) _num[i] = num[i + offset];
  for (let i = num.length - offset; i < _num.length; i++) _num[i] = 0;
  return {
    getAt: function (i) { return _num[i]; },
    getLength: function () { return _num.length; },
    multiply: function (e) {
      const n = new Array(_num.length + e.getLength() - 1);
      for (let i = 0; i < n.length; i++) n[i] = 0;
      for (let i = 0; i < _num.length; i++) {
        for (let j = 0; j < e.getLength(); j++) n[i + j] ^= ShuttleQRMath_.gexp(ShuttleQRMath_.glog(_num[i]) + ShuttleQRMath_.glog(e.getAt(j)));
      }
      return shuttleQrPoly_(n, 0);
    },
    mod: function (e) {
      if (_num.length - e.getLength() < 0) return this;
      const ratio = ShuttleQRMath_.glog(_num[0]) - ShuttleQRMath_.glog(e.getAt(0));
      const n = _num.slice();
      for (let i = 0; i < e.getLength(); i++) n[i] ^= ShuttleQRMath_.gexp(ShuttleQRMath_.glog(e.getAt(i)) + ratio);
      return shuttleQrPoly_(n, 0).mod(e);
    }
  };
}

const ShuttleQRRsb_ = (function () {
  const TABLE = [
    [1, 26, 16], [1, 44, 28], [1, 70, 44], [2, 50, 32], [2, 67, 43],
    [4, 43, 27], [4, 49, 31], [2, 60, 38, 2, 61, 39], [3, 58, 36, 2, 59, 37],
    [4, 69, 43, 1, 70, 44], [1, 80, 50, 4, 81, 51], [6, 58, 36, 2, 59, 37],
    [8, 59, 37, 1, 60, 38], [4, 64, 40, 5, 65, 41], [5, 65, 41, 5, 66, 42],
    [7, 73, 45, 3, 74, 46], [10, 74, 46, 1, 75, 47], [9, 69, 43, 4, 70, 44], [3, 70, 44, 11, 71, 45]
  ];
  return {
    getRSBlocks: function (t) {
      const rs = TABLE[t - 1];
      const list = [];
      for (let i = 0; i < rs.length / 3; i++) {
        for (let j = 0; j < rs[i * 3]; j++) list.push({ totalCount: rs[i * 3 + 1], dataCount: rs[i * 3 + 2] });
      }
      return list;
    }
  };
})();

function shuttleQrBitBuf_() {
  const _buf = [];
  let _len = 0;
  return {
    getBuffer: function () { return _buf; },
    getLengthInBits: function () { return _len; },
    put: function (num, length) { for (let i = 0; i < length; i++) this.putBit(((num >>> (length - i - 1)) & 1) === 1); },
    putBit: function (bit) {
      const idx = Math.floor(_len / 8);
      if (_buf.length <= idx) _buf.push(0);
      if (bit) _buf[idx] |= (0x80 >>> (_len % 8));
      _len++;
    }
  };
}

function shuttleQrByte_(data) {
  const bytes = Utilities.newBlob(data, 'text/plain; charset=utf-8').getBytes().map(function (b) { return b < 0 ? b + 256 : b; });
  return {
    getMode: function () { return ShuttleQRMode_.MODE_8BIT_BYTE; },
    getLength: function () { return bytes.length; },
    write: function (buf) { for (let i = 0; i < bytes.length; i++) buf.put(bytes[i], 8); }
  };
}

function shuttleQrGif_(width, height) {
  const _data = new Array(width * height);
  const writeWord = function (out, v) { out.push(v & 0xff, (v >>> 8) & 0xff); };
  const writeBytes = function (out, str) { for (let i = 0; i < str.length; i++) out.push(str.charCodeAt(i)); };
  const lzw = function (minCodeSize) {
    const out = [];
    const clearCode = 1 << minCodeSize;
    const endCode = clearCode + 1;
    let bitBuf = 0;
    let bitLen = 0;
    const pushBits = function (code, bits) {
      bitBuf |= (code << bitLen);
      bitLen += bits;
      while (bitLen >= 8) { out.push(bitBuf & 0xff); bitBuf >>>= 8; bitLen -= 8; }
    };
    let codeSize = minCodeSize + 1;
    let nextCode = endCode + 1;
    let dict = {};
    pushBits(clearCode, codeSize);
    let prefix = String(_data[0]);
    for (let i = 1; i < _data.length; i++) {
      const k = String(_data[i]);
      const combo = prefix + ',' + k;
      if (Object.prototype.hasOwnProperty.call(dict, combo)) {
        prefix = combo;
      } else {
        pushBits(prefix.indexOf(',') === -1 ? Number(prefix) : dict[prefix], codeSize);
        if (nextCode < 4096) {
          dict[combo] = nextCode++;
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
        } else {
          pushBits(clearCode, codeSize);
          dict = {};
          codeSize = minCodeSize + 1;
          nextCode = endCode + 1;
        }
        prefix = k;
      }
    }
    pushBits(prefix.indexOf(',') === -1 ? Number(prefix) : dict[prefix], codeSize);
    pushBits(endCode, codeSize);
    if (bitLen > 0) out.push(bitBuf & 0xff);
    return out;
  };
  return {
    setPixel: function (x, y, p) { _data[y * width + x] = p; },
    toBytes: function () {
      const out = [];
      writeBytes(out, 'GIF87a');
      writeWord(out, width);
      writeWord(out, height);
      out.push(0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0x2c);
      writeWord(out, 0); writeWord(out, 0); writeWord(out, width); writeWord(out, height);
      out.push(0x00, 0x02);
      const comp = lzw(2);
      for (let i = 0; i < comp.length; i += 255) {
        const chunk = comp.slice(i, i + 255);
        out.push(chunk.length);
        for (let j = 0; j < chunk.length; j++) out.push(chunk[j]);
      }
      out.push(0x00, 0x3b);
      return out.map(function (b) { return b > 127 ? b - 256 : b; });
    }
  };
}
