/**
 * Unit tests ringan untuk dijalankan manual dari editor Google Apps Script.
 */
function runShuttleUnitTests() {
  const results = [];

  function assert(name, cond) {
    results.push({ name: name, pass: Boolean(cond) });
    if (!cond) throw new Error('Test failed: ' + name);
  }

  // 1. Cek parsing koordinat
  const c1 = parseCoords_('-5.044500, 119.571671');
  assert('parseCoords_ valid', c1 && c1.lat === -5.0445 && c1.lng === 119.571671);
  assert('parseCoords_ invalid returns null', parseCoords_('invalid') === null);

  // 2. Cek placeholder detector
  assert('isPlaceholderId_ detects default', isPlaceholderId_('MASUKKAN_ID_GOOGLE_SHEET_DI_SINI'));
  assert('isPlaceholderId_ accepts real id', !isPlaceholderId_('1AbCdEfGhIjKlMnOpQrStUvWxYz1234567890'));

  // 3. Cek QR generator murni JS
  const qr = qrSvgAndGif_('{"v":1,"nis":"240101","token":"SDQ-240101"}');
  assert('qrSvgAndGif_ builds svg', qr.svg.indexOf('<svg') === 0 && qr.svg.indexOf('</svg>') !== -1);
  assert('qrSvgAndGif_ builds gif data uri', qr.gifDataUri.indexOf('data:image/gif;base64,') === 0);

  // 4. Cek toMinutesBetween_
  assert('toMinutesBetween_ computes minutes', toMinutesBetween_('06:15:00', '06:50:00') === 35);

  Logger.log('All Shuttle unit tests passed: ' + JSON.stringify(results));
  return results;
}
