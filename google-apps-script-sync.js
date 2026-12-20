/**
 * Google Apps Script para Eco Aventura (RentFlow PWA)
 * ---------------------------------------------------
 * Instrucciones:
 * 1. Abrí tu Google Sheet -> menú "Extensiones" -> "Apps Script".
 * 2. Borrá todo lo que haya y pegá este código completo.
 * 3. Guardá (Ctrl+S) y hacé clic en "Implementar" -> "Nueva implementación".
 * 4. Tipo: "Aplicación web" | Ejecutar como: "Yo" | Quién tiene acceso: "Cualquier usuario".
 * 5. Copiá la URL que termina en /exec y pegala en RentFlow -> Configuración -> Datos -> Sincronización Google Sheets.
 */

const ID_COL = 26; // Columna Z para guardar el rentalId sin molestar A:H ni SUP (L:R)
const PINK_COLOR = '#d5a6bd'; // Magenta claro 2 (tono exacto de tu planilla)

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'eco-aventura-sync',
    message: 'Web App activa y lista para sincronizar.',
    archivoCierres: closingsFileUrl(),
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const data = JSON.parse(e.postData.contents);
    if (!data || data.action === 'ping') {
      return jsonResponse({ ok: true, message: 'pong' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    // Cierre de caja: resumen del turno en CIERRES y cada movimiento en CIERRES DETALLE
    if (data.action === 'cierre_caja') {
      return jsonResponse(writeClosing(getClosingsSpreadsheet(), data));
    }

    // Bungee, Palestra, Agua, Funda, Reposera, Sombrilla, Lancha y Rafting van cada uno a su cuadro
    const box = boxForTipo(data.tipo);
    if (data.action === 'create' && box) {
      return jsonResponse(writeToBox(ss, box, data));
    }
    if (data.rentalId && data.action !== 'create') {
      const boxRow = findBoxRowById(ss, data.rentalId);
      if (boxRow) {
        if (data.action === 'delete' || data.action === 'cancel') {
          deleteBoxRow(boxRow);
          return jsonResponse({ ok: true, action: 'delete', box: boxRow.box.title || boxRow.box.sheet, row: boxRow.row });
        }
        if (data.action === 'update_payment') {
          return jsonResponse(updateBoxPayment(boxRow, data));
        }
        // Terminar / cambiar horario no aplica a los cuadros de tickets y ventas
        return jsonResponse({ ok: true, action: data.action, box: boxRow.box.title || boxRow.box.sheet, skipped: true });
      }
    }

    const sheetName = data.sheetName || 'CARROS';
    let sheet = findSheetByNameFlexible(ss, sheetName);

    // Para SUP, si no existe pestaña SUP dedicada, usar KAYAK como respaldo
    if (!sheet && normalizeSheetKey(sheetName) === 'SUP') {
      sheet = findSheetByNameFlexible(ss, 'KAYAK');
    }

    if (data.action === 'delete' || data.action === 'cancel') {
      const found = findRentalAcrossSheets(ss, sheet, data.rentalId);
      if (!found) {
        return jsonResponse({ ok: false, error: 'No se encontró rentalId para eliminar: ' + data.rentalId });
      }
      // Elimina las celdas A:H y la columna Z de esa fila desplazando hacia arriba
      // sin afectar columnas L:R (por ejemplo SUP) y sin dejar marcas de "[CANCELADO]" ni "eliminado"
      found.sheet.getRange(found.rowIdx, 1, 1, 8).deleteCells(SpreadsheetApp.Dimension.ROWS);
      found.sheet.getRange(found.rowIdx, ID_COL, 1, 1).deleteCells(SpreadsheetApp.Dimension.ROWS);
      return jsonResponse({ ok: true, action: 'delete', row: found.rowIdx, sheet: found.sheet.getName() });
    }

    // Medio de pago corregido desde la caja: solo las columnas ef (G) y mp (H)
    if (data.action === 'update_payment') {
      const paid = findRentalAcrossSheets(ss, sheet, data.rentalId);
      if (!paid) {
        return jsonResponse({ ok: false, error: 'No se encontró rentalId para cambiar el pago: ' + data.rentalId });
      }
      paid.sheet.getRange(paid.rowIdx, 7, 1, 2).setValues([[data.ef || '', data.mp || '']]);
      return jsonResponse({ ok: true, action: 'update_payment', row: paid.rowIdx, sheet: paid.sheet.getName() });
    }

    if (!sheet) {
      return jsonResponse({ ok: false, error: 'Pestaña no encontrada: ' + sheetName });
    }

    if (data.action === 'create') {
      const targetRow = findNextEmptyRow(sheet);
      const rowValues = [[
        data.fecha || '',
        data.nombre || '',
        data.tipo || '',
        data.desde || '',
        data.hasta || '',
        Number(data.monto || 0),
        data.ef || '',
        data.mp || ''
      ]];

      sheet.getRange(targetRow, 1, 1, 8).setValues(rowValues);
      sheet.getRange(targetRow, 6).setNumberFormat('"$ "#,##0.00');
      sheet.getRange(targetRow, ID_COL).setValue(data.rentalId);

      return jsonResponse({ ok: true, action: 'create', row: targetRow, sheet: sheet.getName() });
    }

    // Buscar fila existente por rentalId en columna Z
    const rowIdx = findRowByRentalId(sheet, data.rentalId);
    if (rowIdx === -1) {
      return jsonResponse({ ok: false, error: 'No se encontró rentalId: ' + data.rentalId });
    }

    if (data.action === 'update_times') {
      if (data.desde) sheet.getRange(rowIdx, 4).setValue(data.desde);
      if (data.hasta) sheet.getRange(rowIdx, 5).setValue(data.hasta);
      return jsonResponse({ ok: true, action: 'update_times', row: rowIdx });
    }

    if (data.action === 'finish') {
      if (data.hasta) sheet.getRange(rowIdx, 5).setValue(data.hasta);
      if (typeof data.monto === 'number') {
        sheet.getRange(rowIdx, 6).setValue(data.monto).setNumberFormat('"$ "#,##0.00');
      }
      if (data.ef !== undefined) sheet.getRange(rowIdx, 7).setValue(data.ef);
      if (data.mp !== undefined) sheet.getRange(rowIdx, 8).setValue(data.mp);

      // Pintar de rosa los recuadros B:H al devolver el vehículo (dejando A libre para la fecha)
      sheet.getRange(rowIdx, 2, 1, 7).setBackground(PINK_COLOR);
      return jsonResponse({ ok: true, action: 'finish', row: rowIdx, painted: PINK_COLOR });
    }

    return jsonResponse({ ok: false, error: 'Acción desconocida' });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function findRentalAcrossSheets(ss, preferredSheet, rentalId) {
  if (!rentalId) return null;
  if (preferredSheet) {
    const idx = findRowByRentalId(preferredSheet, rentalId);
    if (idx !== -1) return { sheet: preferredSheet, rowIdx: idx };
  }
  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets[i];
    if (preferredSheet && s.getName() === preferredSheet.getName()) continue;
    const idx = findRowByRentalId(s, rentalId);
    if (idx !== -1) return { sheet: s, rowIdx: idx };
  }
  return null;
}

/**
 * Busca la primera fila libre mirando columnas A, B, C, D, F, G, H
 * (ignora fórmulas sueltas en E como "12:30:00 a.m." y no toca L:R donde está SUP).
 */
function findNextEmptyRow(sheet) {
  const maxRow = Math.max(sheet.getLastRow(), 2);
  const values = sheet.getRange(1, 1, maxRow, 8).getValues();

  let lastUsed = 2; // Fila 2 son los encabezados
  for (let r = 2; r < values.length; r++) {
    const row = values[r];
    const hasData =
      String(row[0]).trim() !== '' || // FECHA
      String(row[1]).trim() !== '' || // NOMBRE
      String(row[2]).trim() !== '' || // doble/simple
      String(row[3]).trim() !== '' || // DESDE
      String(row[5]).trim() !== '' || // $
      String(row[6]).trim() !== '' || // ef
      String(row[7]).trim() !== '';   // mp

    if (hasData) {
      lastUsed = r + 1; // 1-indexed
    }
  }
  return lastUsed + 1;
}

function findRowByRentalId(sheet, rentalId) {
  if (!rentalId) return -1;
  const lastRow = sheet.getLastRow();
  if (lastRow < 3) return -1;

  const ids = sheet.getRange(1, ID_COL, lastRow, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]).trim() === String(rentalId).trim()) {
      return i + 1;
    }
  }
  return -1;
}

function normalizeSheetKey(name) {
  return String(name || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Busca la pestaña de forma flexible: coincidencia exacta, sin tildes/mayúsculas,
 * o variantes singular/plural (ej. MONOPATIN <-> MONOPATINES).
 */
function findSheetByNameFlexible(ss, targetName) {
  const exact = ss.getSheetByName(targetName);
  if (exact) return exact;

  const targetKey = normalizeSheetKey(targetName);
  const aliases = {
    MONOPATIN: ['MONOPATIN', 'MONOPATINES', 'MONOPATIN ELECTRICO', 'MONOPATINES ELECTRICOS'],
    CARROS: ['CARROS', 'CARRO', 'CARRITOS'],
    KARTING: ['KARTING', 'KARTINGS'],
    KAYAK: ['KAYAK', 'KAYAKS'],
    SUP: ['SUP', 'STAND UP PADDLE', 'PADDLE'],
    OTROS: ['OTROS', 'OTRO', 'VARIOS'],
  };
  const candidates = aliases[targetKey] || [targetKey];

  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    const key = normalizeSheetKey(sheets[i].getName());
    if (candidates.indexOf(key) !== -1) {
      return sheets[i];
    }
  }
  return null;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}


/* ------------------------------------------------------------------
 * CUADROS: cada venta o ticket va al cuadro que tiene su nombre.
 * - En la pestaña OTROS: REPOSERAS, SOMBRILLAS, FUNDAS y AGUA (cuadros lado a lado,
 *   título en una fila y encabezados FECHA... en la de abajo).
 * - Pestañas propias: BUNGY, MURO (palestra), LANCHA y RAFTING (encabezados en la fila 1).
 * Si el cuadro o la pestaña no existe, se crea con sus encabezados.
 * El id de la app queda como nota en la celda FECHA de la fila (así se puede borrar después).
 * Nunca se escribe en una columna que tiene fórmula en la fila de arriba.
 * ------------------------------------------------------------------ */

const ID_NOTE_PREFIX = 'id:';

const BOXES = [
  {
    key: 'bungee', match: ['BUNGEE', 'BUNGY'], sheet: 'BUNGY', title: null,
    headers: ['FECHA', 'BUNGY', 'NUMERO INICIO', 'ULTIMO NUMERO', 'CANT. BUNGY', 'EFECTIVO', '$ ef', 'MP/TARJ', '$ mp'],
    fill: function (d) {
      // Cierre de caja: una fila con NUMERO INICIO, ULTIMO NUMERO y la cantidad del día
      if (d.resumen) return { 0: d.fecha, 1: d.nombre, 2: d.numInicio, 3: d.numFin, 4: d.cant };
      return { 0: d.fecha, 1: d.nombre, 5: d.monto, 6: d.ef, 7: d.mp };
    },
  },
  {
    key: 'palestra', match: ['PALESTRA', 'MURO'], sheet: 'MURO', title: null,
    headers: ['FECHA', 'MURO', 'NUMERO INICIO', 'ULTIMO NUMERO', '', 'EFE', '$', 'MP', '$'],
    fill: function (d) {
      // Cierre de caja: una fila con NUMERO INICIO, ULTIMO NUMERO y la cantidad del día
      if (d.resumen) return { 0: d.fecha, 1: d.nombre, 2: d.numInicio, 3: d.numFin, 4: d.cant };
      return { 0: d.fecha, 1: d.nombre, 5: d.monto, 6: d.ef, 7: d.mp };
    },
  },
  {
    key: 'lancha', match: ['PASEO EN LANCHA', 'LANCHA'], sheet: 'LANCHA', title: null,
    headers: ['FECHA', 'PAX', 'NOMBRE', 'CELU', 'TOTAL', 'SEÑA', 'EF/MP', 'PAGO A EZE', 'RESTA PAGAR'],
    fill: function (d) {
      // PAGO A EZE = lo que el cliente le paga al de la lancha (total menos la seña)
      return {
        0: d.fecha,
        1: d.cantidad,
        2: d.nombre === 'Paseo en lancha' ? '' : d.nombre,
        4: d.total,
        5: d.monto,
        6: d.ef ? 'EF' : 'MP',
        7: d.resta,
      };
    },
  },
  {
    key: 'rafting', match: ['RAFTING'], sheet: 'RAFTING', title: null,
    headers: ['FECHA', 'NOMBRE', 'PAX', 'SEÑA', 'PAGO TOTAL', 'PAGARON ECO', 'MODO', 'PAGARON POMELO', 'FORMA', 'MARINA'],
    fill: function (d) {
      return {
        0: d.fecha,
        1: d.nombre === 'Rafting' ? '' : d.nombre,
        2: d.cantidad,
        3: d.monto,
        4: d.total,
        5: d.monto,
        6: d.ef ? 'efectivo' : (d.mp === 'tar' ? 'tarjeta' : 'mp'),
        7: d.resta,
      };
    },
  },
  {
    key: 'reposera', match: ['REPOSERA'], sheet: 'OTROS', title: 'REPOSERAS',
    headers: ['FECHA', 'NOMBRE', 'CANTIDAD', 'desde', 'hasta', '$', 'pago'],
    fill: function (d) {
      return { 0: d.fecha, 1: d.nombre, 2: d.cantidad, 3: d.desde, 4: d.hasta, 5: d.monto, 6: d.pago };
    },
  },
  {
    key: 'sombrilla', match: ['SOMBRILLA'], sheet: 'OTROS', title: 'SOMBRILLAS',
    headers: ['FECHA', 'NOMBRE', 'CANTIDAD', 'desde', 'hasta', '$', 'pago'],
    fill: function (d) {
      return { 0: d.fecha, 1: d.nombre, 2: d.cantidad, 3: d.desde, 4: d.hasta, 5: d.monto, 6: d.pago };
    },
  },
  {
    key: 'remo', match: ['REMO'], sheet: 'OTROS', title: 'REMOS',
    headers: ['FECHA', 'NOMBRE', 'CANTIDAD', 'desde', 'hasta', '$', 'pago'],
    fill: function (d) {
      return { 0: d.fecha, 1: d.nombre, 2: d.cantidad, 3: d.desde, 4: d.hasta, 5: d.monto, 6: d.pago };
    },
  },
  {
    key: 'chaleco', match: ['CHALECO'], sheet: 'OTROS', title: 'CHALECOS',
    headers: ['FECHA', 'NOMBRE', 'CANTIDAD', 'desde', 'hasta', '$', 'pago'],
    fill: function (d) {
      return { 0: d.fecha, 1: d.nombre, 2: d.cantidad, 3: d.desde, 4: d.hasta, 5: d.monto, 6: d.pago };
    },
  },
  {
    key: 'funda', match: ['FUNDA', 'BOLSA'], sheet: 'OTROS', title: 'FUNDAS',
    headers: ['FECHA', 'CANTIDAD', 'TOTAL', 'pago'],
    fill: function (d) { return { 0: d.fecha, 1: d.cantidad, 2: d.monto, 3: d.pago }; },
  },
  {
    key: 'agua', match: ['AGUA'], sheet: 'OTROS', title: 'AGUA',
    headers: ['FECHA', 'CANTIDAD', 'EF', 'MP'],
    fill: function (d) {
      return { 0: d.fecha, 1: d.cantidad, 2: d.ef ? d.monto : '', 3: d.ef ? '' : d.monto };
    },
  },
];

function boxForTipo(tipo) {
  const t = normalizeSheetKey(tipo);
  if (!t) return null;
  for (let i = 0; i < BOXES.length; i++) {
    for (let j = 0; j < BOXES[i].match.length; j++) {
      if (t.indexOf(BOXES[i].match[j]) === 0) return BOXES[i];
    }
  }
  return null;
}

/** Pasa el pedido de la app (fecha, nombre, tipo, monto, ef, mp) a los datos del cuadro */
function boxData(data) {
  const qtyMatch = String(data.tipo || '').match(/x\s*(\d+)\s*$/i);
  const ef = String(data.ef || '').trim();
  const mp = String(data.mp || '').trim();
  return {
    fecha: data.fecha || '',
    nombre: data.nombre && data.nombre !== '-' ? data.nombre : '',
    // Pasajeros: la app los manda en "pax" (un chiquito cuenta 0.5); si no, se toman del "x3" del tipo
    cantidad: data.pax !== undefined && data.pax !== '' ? Number(data.pax) : qtyMatch ? Number(qtyMatch[1]) : 1,
    desde: data.desde || '',
    hasta: data.hasta || '',
    monto: Number(data.monto || 0),
    ef: ef,
    mp: mp,
    pago: ef && mp ? 'ef+' + mp : ef || mp,
    // Rafting: total (precio por persona según traslado) y lo que resta pagar
    total: data.total === undefined || data.total === '' ? undefined : Number(data.total),
    resta: data.resta === undefined || data.resta === '' ? undefined : Number(data.resta),
    // Cierre del día de bungee
    resumen: data.resumen === true,
    numInicio: data.numInicio === undefined || data.numInicio === '' ? undefined : Number(data.numInicio),
    numFin: data.numFin === undefined || data.numFin === '' ? undefined : Number(data.numFin),
    cant: data.cant === undefined || data.cant === '' ? undefined : Number(data.cant),
  };
}

/** Ubica el cuadro: { sheet, col (primera columna), headerRow, width }. Lo crea si no existe. */
function locateBox(ss, box, createIfMissing) {
  let sheet = findSheetByNameFlexible(ss, box.sheet);
  if (!sheet) {
    if (!createIfMissing) return null;
    sheet = ss.insertSheet(box.sheet);
    sheet.getRange(1, 1, 1, box.headers.length).setValues([box.headers]).setFontWeight('bold');
    return { sheet: sheet, col: 1, headerRow: 1, width: box.headers.length };
  }

  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const top = sheet.getRange(1, 1, Math.min(Math.max(sheet.getLastRow(), 1), 6), lastCol).getValues();

  if (!box.title) {
    // Pestaña propia: encabezados donde la columna A dice FECHA
    for (let r = 0; r < top.length; r++) {
      if (normalizeSheetKey(top[r][0]).indexOf('FECHA') === 0) {
        return { sheet: sheet, col: 1, headerRow: r + 1, width: headerWidth(top[r], 0, true) };
      }
    }
    return { sheet: sheet, col: 1, headerRow: 1, width: box.headers.length };
  }

  // Cuadro dentro de OTROS: buscar el título y debajo la fila con FECHA
  const wanted = normalizeSheetKey(box.title);
  for (let r = 0; r < top.length; r++) {
    for (let c = 0; c < lastCol; c++) {
      if (normalizeSheetKey(top[r][c]).indexOf(wanted) !== 0) continue;
      for (let h = r + 1; h < top.length; h++) {
        if (normalizeSheetKey(top[h][c]).indexOf('FECHA') === 0) {
          return { sheet: sheet, col: c + 1, headerRow: h + 1, width: headerWidth(top[h], c, false) };
        }
      }
    }
  }

  if (!createIfMissing) return null;
  // No existe: se crea a la derecha de lo que ya hay, con una columna de separación
  const startCol = lastCol + 2;
  sheet.getRange(2, startCol).setValue(box.title).setFontWeight('bold');
  sheet.getRange(3, startCol, 1, box.headers.length).setValues([box.headers]).setFontWeight('bold');
  return { sheet: sheet, col: startCol, headerRow: 3, width: box.headers.length };
}

function headerWidth(row, startIdx, allowGap) {
  let w = 0;
  for (let c = startIdx; c < row.length; c++) {
    if (String(row[c]).trim() === '' && w > 0) {
      // MURO tiene una columna sin título en el medio: en pestañas propias se acepta
      // un hueco de una columna. En OTROS no, porque el hueco separa un cuadro del otro.
      if (allowGap && c + 1 < row.length && String(row[c + 1]).trim() !== '') { w++; continue; }
      break;
    }
    w++;
  }
  return Math.max(w, 1);
}

/** Primera fila libre del cuadro (mirando solo las columnas que escribe la app) */
function nextBoxRow(loc, offsets) {
  const sheet = loc.sheet;
  const firstData = loc.headerRow + 1;
  const lastRow = Math.max(sheet.getLastRow(), firstData);
  const range = sheet.getRange(firstData, loc.col, lastRow - firstData + 1, loc.width);
  const values = range.getValues();
  // Las celdas con fórmula (ej. CANT. BUNGY ya copiada hacia abajo) no cuentan como usadas
  const formulas = range.getFormulas();
  let lastUsed = firstData - 1;
  for (let r = 0; r < values.length; r++) {
    for (let k = 0; k < offsets.length; k++) {
      if (offsets[k] < loc.width && !formulas[r][offsets[k]] && String(values[r][offsets[k]]).trim() !== '') {
        lastUsed = firstData + r;
        break;
      }
    }
  }
  return lastUsed + 1;
}

function writeToBox(ss, box, data, existingNote) {
  const loc = locateBox(ss, box, true);
  const fields = box.fill(boxData(data));
  const offsets = Object.keys(fields).map(Number).filter(function (o) {
    return fields[o] !== '' && fields[o] !== undefined && fields[o] !== null;
  });
  const row = nextBoxRow(loc, offsets);

  offsets.forEach(function (o) {
    // No pisar columnas con fórmula (por ejemplo CANT. BUNGY)
    if (row - 1 > loc.headerRow && loc.sheet.getRange(row - 1, loc.col + o).getFormula()) return;
    const cell = loc.sheet.getRange(row, loc.col + o);
    cell.setValue(fields[o]);
    if (!data.resumen && typeof fields[o] === 'number' && fields[o] >= 100) cell.setNumberFormat('"$ "#,##0.00');
  });

  const id = existingNote || (data.rentalId ? ID_NOTE_PREFIX + data.rentalId : '');
  if (id) loc.sheet.getRange(row, loc.col).setNote(id);
  return { ok: true, action: 'create', sheet: loc.sheet.getName(), box: box.title || box.sheet, row: row };
}

function findBoxRowById(ss, rentalId) {
  const target = ID_NOTE_PREFIX + String(rentalId).trim();
  for (let i = 0; i < BOXES.length; i++) {
    const loc = locateBox(ss, BOXES[i], false);
    if (!loc) continue;
    const firstData = loc.headerRow + 1;
    const lastRow = loc.sheet.getLastRow();
    if (lastRow < firstData) continue;
    const notes = loc.sheet.getRange(firstData, loc.col, lastRow - firstData + 1, 1).getNotes();
    for (let r = notes.length - 1; r >= 0; r--) {
      if (String(notes[r][0]).trim() === target) {
        return { box: BOXES[i], loc: loc, row: firstData + r };
      }
    }
  }
  return null;
}

/** Columnas de cada cuadro que dicen cómo se pagó (posición dentro del cuadro) */
const PAYMENT_OFFSETS = {
  bungee: [6, 7],
  palestra: [6, 7],
  lancha: [6],
  rafting: [6],
  reposera: [6],
  sombrilla: [6],
  remo: [6],
  chaleco: [6],
  funda: [3],
  agua: [2, 3], // acá la plata va en la columna EF o en la MP
};

/** Cambia el medio de pago de una fila ya anotada, sin tocar lo demás */
function updateBoxPayment(found, data) {
  const fields = found.box.fill(boxData(data));
  PAYMENT_OFFSETS[found.box.key].forEach(function (o) {
    const cell = found.loc.sheet.getRange(found.row, found.loc.col + o);
    if (cell.getFormula()) return;
    const value = fields[o] === undefined || fields[o] === null ? '' : fields[o];
    cell.setValue(value);
    if (typeof value === 'number') cell.setNumberFormat('"$ "#,##0.00');
  });
  return { ok: true, action: 'update_payment', box: found.box.title || found.box.sheet, row: found.row };
}

function deleteBoxRow(found) {
  found.loc.sheet
    .getRange(found.row, found.loc.col, 1, found.loc.width)
    .deleteCells(SpreadsheetApp.Dimension.ROWS);
}

/**
 * EJECUTAR UNA SOLA VEZ desde el editor de Apps Script (elegí esta función y tocá "Ejecutar").
 * Mueve las filas que la app dejó en la pestaña OTROS (abajo de REPOSERAS, columnas A:H)
 * a su cuadro: Bungee → BUNGY, Palestra → MURO, Agua → AGUA, Funda → FUNDAS,
 * Sombrilla → SOMBRILLAS, Lancha → LANCHA, Rafting → RAFTING.
 * Las reposeras que cargó la app se pasan al formato del cuadro REPOSERAS.
 * Las filas cargadas a mano no se tocan.
 */
function moverOtrosASusCuadros() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const otros = findSheetByNameFlexible(ss, 'OTROS');
  if (!otros) throw new Error('No encontré la pestaña OTROS');

  const lastRow = otros.getLastRow();
  if (lastRow < 4) return 'Nada para mover';
  const values = otros.getRange(1, 1, lastRow, 8).getValues();
  const ids = otros.getRange(1, ID_COL, lastRow, 1).getValues();

  const moved = [];
  // De abajo hacia arriba, para que borrar una fila no corra las que faltan
  for (let r = lastRow - 1; r >= 3; r--) {
    const row = values[r];
    const tipo = String(row[2] || '').trim();
    const box = boxForTipo(tipo);
    const id = String(ids[r][0] || '').trim();
    // Solo filas que cargó la app: tienen id en la columna Z y un tipo conocido en C
    if (!box || !id) continue;
    // Las reposeras cargadas a mano (sin id) quedan; las de la app se rehacen en formato del cuadro

    const fecha = row[0] instanceof Date
      ? Utilities.formatDate(row[0], ss.getSpreadsheetTimeZone(), 'dd/MM')
      : String(row[0] || '');
    const toTime = function (v) {
      return v instanceof Date ? Utilities.formatDate(v, ss.getSpreadsheetTimeZone(), 'HH:mm') : String(v || '');
    };

    // Sacar la fila de OTROS primero (A:H y el id en Z), después escribir en su cuadro
    otros.getRange(r + 1, 1, 1, 8).deleteCells(SpreadsheetApp.Dimension.ROWS);
    otros.getRange(r + 1, ID_COL, 1, 1).deleteCells(SpreadsheetApp.Dimension.ROWS);

    writeToBox(ss, box, {
      rentalId: id,
      fecha: fecha,
      nombre: String(row[1] || ''),
      tipo: tipo,
      desde: toTime(row[3]),
      hasta: toTime(row[4]),
      monto: Number(row[5] || 0),
      ef: String(row[6] || ''),
      mp: String(row[7] || ''),
    });
    moved.unshift(tipo + ' ' + fecha);
  }

  const msg = moved.length ? 'Movidas ' + moved.length + ' filas: ' + moved.join(', ') : 'Nada para mover';
  Logger.log(msg);
  return msg;
}

// ---------------------------------------------------------------------------
// Cierres de caja
// ---------------------------------------------------------------------------
const CIERRES_SHEET = 'CIERRES';
const CIERRES_DETALLE_SHEET = 'CIERRES DETALLE';
const CIERRES_HEADERS = [
  'Fecha', 'Hora', 'Cerró', 'Alquileres', 'Carritos', 'Detalle de alquileres', 'Ventas',
  'Efectivo', 'Transferencia', 'Tarjeta', 'Total ingresos', 'Gastos', 'Neto',
  'Efectivo contado', 'Diferencia', 'Notas', 'ID cierre'
];
const DETALLE_HEADERS = ['Fecha', 'Hora', 'Tipo', 'Concepto', 'Medio de pago', 'Monto', 'ID cierre'];
const SERVICIOS_SHEET = 'POR SERVICIO';
const SERVICIOS_HEADERS = ['Fecha', 'Servicio', 'Cantidad', 'Efectivo', 'Transferencia', 'Tarjeta', 'Total', 'ID cierre'];
const MONEY_FORMAT = '"$ "#,##0';

// Los cierres de caja van SIEMPRE a este Excel fijo (no a la planilla de alquileres).
// El script nunca crea archivos: si querés usar otro Excel, cambiá este ID
// (es la parte del link entre /d/ y /edit).
const CIERRES_FILE_ID = '1LX7hid5WqUZ0QLF1EJWBBe34aqNX3uVudpLzLPjB8Fg';

function getClosingsSpreadsheet() {
  const ss = SpreadsheetApp.openById(CIERRES_FILE_ID);
  // Si el Excel está recién creado, su primera hoja vacía pasa a ser CIERRES
  if (!ss.getSheetByName(CIERRES_SHEET)) {
    const first = ss.getSheets()[0];
    if (first && first.getLastRow() === 0) first.setName(CIERRES_SHEET);
  }
  return ss;
}

/** Link del Excel de cierres */
function closingsFileUrl() {
  return 'https://docs.google.com/spreadsheets/d/' + CIERRES_FILE_ID + '/edit';
}

function linkArchivoCierres() {
  const url = getClosingsSpreadsheet().getUrl();
  Logger.log(url);
  return url;
}

function getOrCreateSheetWithHeaders(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return sheet;
}

// ---------------------------------------------------------------------------
// Diseño del archivo de cierres
// ---------------------------------------------------------------------------
const VERDE_OSCURO = '#1f3b2d';
const COLOR_EFECTIVO = '#2e7d32';
const COLOR_TRANSFERENCIA = '#1565c0';
const COLOR_TARJETA = '#6a1b9a';
const MONEY_SIGNED_FORMAT = '"$ "#,##0;[Red]"- $ "#,##0;"$ 0"';
const DIFERENCIA_FORMAT = '[Color10]"+ $ "#,##0;[Red]"- $ "#,##0;[Color10]"✓ Justo"';
const RESUMEN_WIDTHS = [95, 60, 110, 85, 80, 280, 70, 115, 125, 105, 125, 100, 115, 125, 110, 240, 60];
const DETALLE_WIDTHS = [95, 60, 100, 340, 125, 115, 60];

/** Encabezado, anchos, colores y franjas de la hoja CIERRES */
function styleResumenSheet(sheet) {
  const n = CIERRES_HEADERS.length;
  sheet.setTabColor(VERDE_OSCURO);
  sheet.getRange(1, 1, 1, n).setValues([CIERRES_HEADERS])
    .setFontWeight('bold').setFontSize(11).setFontColor('#ffffff').setBackground(VERDE_OSCURO)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);
  sheet.getRange(1, 8).setBackground(COLOR_EFECTIVO);
  sheet.getRange(1, 9).setBackground(COLOR_TRANSFERENCIA);
  sheet.getRange(1, 10).setBackground(COLOR_TARJETA);
  sheet.setRowHeight(1, 42);
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(1);
  RESUMEN_WIDTHS.forEach((w, i) => sheet.setColumnWidth(i + 1, w));
  sheet.hideColumns(n);
  if (sheet.getBandings().length === 0) {
    const rows = Math.max(sheet.getMaxRows() - 1, 1);
    sheet.getRange(2, 1, rows, n)
      .applyRowBanding(SpreadsheetApp.BandingTheme.GREEN, false, false)
      .setFirstRowColor('#ffffff').setSecondRowColor('#eef6f0');
  }
}

/** Formato de filas de CIERRES (plata, colores por medio de pago, diferencia) */
function formatResumenRows(sheet, startRow, numRows) {
  if (numRows < 1) return;
  const n = CIERRES_HEADERS.length;
  const body = sheet.getRange(startRow, 1, numRows, n);
  body.setFontSize(11).setVerticalAlignment('middle').setFontColor('#1f2933');
  sheet.setRowHeights(startRow, numRows, 32);
  sheet.getRange(startRow, 1, numRows, 5).setHorizontalAlignment('center');
  sheet.getRange(startRow, 1, numRows, 1).setFontWeight('bold');
  sheet.getRange(startRow, 7, numRows, 1).setHorizontalAlignment('center');
  sheet.getRange(startRow, 6, numRows, 1).setWrap(true).setFontSize(10).setFontColor('#4b5563');
  sheet.getRange(startRow, 16, numRows, 1).setWrap(true).setFontSize(10).setFontColor('#4b5563');
  sheet.getRange(startRow, 8, numRows, 7).setNumberFormat(MONEY_FORMAT).setHorizontalAlignment('right');
  sheet.getRange(startRow, 8, numRows, 1).setFontColor(COLOR_EFECTIVO);
  sheet.getRange(startRow, 9, numRows, 1).setFontColor(COLOR_TRANSFERENCIA);
  sheet.getRange(startRow, 10, numRows, 1).setFontColor(COLOR_TARJETA);
  sheet.getRange(startRow, 11, numRows, 1).setFontWeight('bold');
  sheet.getRange(startRow, 12, numRows, 1).setFontColor('#b91c1c');
  sheet.getRange(startRow, 13, numRows, 1).setFontWeight('bold').setFontColor(VERDE_OSCURO);
  sheet.getRange(startRow, 15, numRows, 1).setNumberFormat(DIFERENCIA_FORMAT)
    .setFontWeight('bold').setHorizontalAlignment('center');
}

/** Encabezado y anchos de la hoja CIERRES DETALLE */
function styleDetalleSheet(sheet) {
  const n = DETALLE_HEADERS.length;
  sheet.setTabColor('#6b7280');
  sheet.getRange(1, 1, 1, n).setValues([DETALLE_HEADERS])
    .setFontWeight('bold').setFontSize(11).setFontColor('#ffffff').setBackground(VERDE_OSCURO)
    .setHorizontalAlignment('center').setVerticalAlignment('middle');
  sheet.setRowHeight(1, 36);
  sheet.setFrozenRows(1);
  DETALLE_WIDTHS.forEach((w, i) => sheet.setColumnWidth(i + 1, w));
  sheet.hideColumns(n);
}

/** Formato de los movimientos de un cierre en CIERRES DETALLE */
function formatDetalleRows(sheet, startRow, tipos) {
  const numRows = tipos.length;
  if (numRows < 1) return;
  const n = DETALLE_HEADERS.length;
  sheet.getRange(startRow, 1, numRows, n).setFontSize(10).setVerticalAlignment('middle').setFontColor('#1f2933')
    .setBorder(null, null, true, null, null, true, '#e5e7eb', SpreadsheetApp.BorderStyle.SOLID);
  sheet.setRowHeights(startRow, numRows, 26);
  sheet.getRange(startRow, 1, numRows, 3).setHorizontalAlignment('center');
  sheet.getRange(startRow, 5, numRows, 1).setHorizontalAlignment('center');
  sheet.getRange(startRow, 6, numRows, 1).setNumberFormat(MONEY_SIGNED_FORMAT).setHorizontalAlignment('right');
  const colors = tipos.map((t) => {
    if (t === 'Gasto' || t === 'Retiro') return ['#b91c1c'];
    if (t === 'Apertura') return ['#6b7280'];
    return [COLOR_EFECTIVO];
  });
  sheet.getRange(startRow, 3, numRows, 1).setFontColors(colors).setFontWeight('bold');
}

/** Fila que encabeza cada cierre en CIERRES DETALLE */
function writeDetalleGroupRow(sheet, row, data, count) {
  const n = DETALLE_HEADERS.length;
  const title = 'Cierre del ' + (data.fecha || '') + ' · ' + (data.hora || '') +
    (data.operador ? ' · cerró ' + data.operador : '') + ' · ' + count + (count === 1 ? ' movimiento' : ' movimientos');
  const values = [title, '', '', '', 'Neto', typeof data.neto === 'number' ? data.neto : '', data.closingId || ''];
  sheet.getRange(row, 1).setNumberFormat('@');
  sheet.getRange(row, 1, 1, n).setValues([values])
    .setBackground('#dcebe0').setFontWeight('bold').setFontSize(11).setFontColor(VERDE_OSCURO)
    .setVerticalAlignment('middle')
    .setBorder(true, null, true, null, null, null, VERDE_OSCURO, SpreadsheetApp.BorderStyle.SOLID);
  sheet.getRange(row, 1, 1, 4).merge().setHorizontalAlignment('left');
  sheet.getRange(row, 5).setHorizontalAlignment('right');
  sheet.getRange(row, 6).setNumberFormat(MONEY_SIGNED_FORMAT).setHorizontalAlignment('right');
  sheet.setRowHeight(row, 32);
}

const SERVICIOS_WIDTHS = [95, 230, 90, 115, 125, 105, 120, 60];

/** Encabezado y anchos de la hoja POR SERVICIO */
function styleServiciosSheet(sheet) {
  const n = SERVICIOS_HEADERS.length;
  sheet.setTabColor('#c2410c');
  sheet.getRange(1, 1, 1, n).setValues([SERVICIOS_HEADERS])
    .setFontWeight('bold').setFontSize(11).setFontColor('#ffffff').setBackground(VERDE_OSCURO)
    .setHorizontalAlignment('center').setVerticalAlignment('middle');
  sheet.getRange(1, 4).setBackground(COLOR_EFECTIVO);
  sheet.getRange(1, 5).setBackground(COLOR_TRANSFERENCIA);
  sheet.getRange(1, 6).setBackground(COLOR_TARJETA);
  sheet.setRowHeight(1, 36);
  sheet.setFrozenRows(1);
  SERVICIOS_WIDTHS.forEach((w, i) => sheet.setColumnWidth(i + 1, w));
  sheet.hideColumns(n);
}

/** Un bloque por cierre: la fila del cierre con los totales y abajo cada servicio */
function writeServiciosBlock(sheet, data) {
  const servicios = Array.isArray(data.servicios) ? data.servicios : [];
  if (servicios.length === 0) return 0;
  const n = SERVICIOS_HEADERS.length;
  const sum = (k) => servicios.reduce((acc, x) => acc + (typeof x[k] === 'number' ? x[k] : 0), 0);

  const g = sheet.getLastRow() + 1;
  const title = 'Cierre del ' + (data.fecha || '') + ' · ' + (data.hora || '') + ' · ' +
    servicios.length + (servicios.length === 1 ? ' servicio' : ' servicios');
  sheet.getRange(g, 1).setNumberFormat('@');
  sheet.getRange(g, 1, 1, n)
    .setValues([[title, '', sum('cantidad'), sum('efectivo'), sum('transferencia'), sum('tarjeta'), sum('total'), data.closingId || '']])
    .setBackground('#dcebe0').setFontWeight('bold').setFontSize(11).setFontColor(VERDE_OSCURO)
    .setVerticalAlignment('middle')
    .setBorder(true, null, true, null, null, null, VERDE_OSCURO, SpreadsheetApp.BorderStyle.SOLID);
  sheet.getRange(g, 1, 1, 2).merge().setHorizontalAlignment('left');
  sheet.getRange(g, 3).setHorizontalAlignment('center');
  sheet.getRange(g, 4, 1, 4).setNumberFormat(MONEY_FORMAT).setHorizontalAlignment('right');
  sheet.setRowHeight(g, 32);

  const rows = servicios.map((x) => [
    data.fecha || '', x.servicio || '', x.cantidad || 0, x.efectivo || 0, x.transferencia || 0,
    x.tarjeta || 0, x.total || 0, data.closingId || ''
  ]);
  const d = g + 1;
  sheet.getRange(d, 1, rows.length, 1).setNumberFormat('@');
  sheet.getRange(d, 1, rows.length, n).setValues(rows)
    .setFontSize(11).setVerticalAlignment('middle').setFontColor('#1f2933')
    .setBorder(null, null, true, null, null, true, '#e5e7eb', SpreadsheetApp.BorderStyle.SOLID);
  sheet.setRowHeights(d, rows.length, 28);
  sheet.getRange(d, 1, rows.length, 1).setHorizontalAlignment('center').setFontColor('#6b7280').setFontSize(10);
  sheet.getRange(d, 2, rows.length, 1).setFontWeight('bold');
  sheet.getRange(d, 3, rows.length, 1).setHorizontalAlignment('center').setFontWeight('bold');
  sheet.getRange(d, 4, rows.length, 4).setNumberFormat('"$ "#,##0;"- $ "#,##0;"—"').setHorizontalAlignment('right');
  sheet.getRange(d, 4, rows.length, 1).setFontColor(COLOR_EFECTIVO);
  sheet.getRange(d, 5, rows.length, 1).setFontColor(COLOR_TRANSFERENCIA);
  sheet.getRange(d, 6, rows.length, 1).setFontColor(COLOR_TARJETA);
  sheet.getRange(d, 7, rows.length, 1).setFontWeight('bold');
  return rows.length;
}

/**
 * Correlo a mano desde el editor de Apps Script para darle el diseño nuevo
 * a los cierres que ya estaban anotados.
 */
function darFormatoCierres() {
  const ss = getClosingsSpreadsheet();
  const resumen = getOrCreateSheetWithHeaders(ss, CIERRES_SHEET, CIERRES_HEADERS);
  const detalle = getOrCreateSheetWithHeaders(ss, CIERRES_DETALLE_SHEET, DETALLE_HEADERS);
  styleResumenSheet(resumen);
  styleDetalleSheet(detalle);
  styleServiciosSheet(getOrCreateSheetWithHeaders(ss, SERVICIOS_SHEET, SERVICIOS_HEADERS));
  formatResumenRows(resumen, 2, resumen.getLastRow() - 1);
  const last = detalle.getLastRow();
  if (last >= 2) {
    const tipos = detalle.getRange(2, 3, last - 1, 1).getValues().map((r) => String(r[0]));
    formatDetalleRows(detalle, 2, tipos);
  }
  return 'Listo: ' + ss.getUrl();
}

function closingAlreadyWritten(sheet, idCol, closingId) {
  const last = sheet.getLastRow();
  if (last < 2 || !closingId) return false;
  const ids = sheet.getRange(2, idCol, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(closingId)) return true;
  }
  return false;
}

function writeClosing(ss, data) {
  // Primero el cuadro diario; si algo fallara ahí, igual se anota el detalle de abajo
  let errorDiario = '';
  try {
    anotarCierreDiario(ss, data);
  } catch (err) {
    errorDiario = String(err);
  }

  const resumen = getOrCreateSheetWithHeaders(ss, CIERRES_SHEET, CIERRES_HEADERS);
  const detalle = getOrCreateSheetWithHeaders(ss, CIERRES_DETALLE_SHEET, DETALLE_HEADERS);
  const idCol = CIERRES_HEADERS.length;

  // Si el mismo cierre llega dos veces (reintento), no se duplica
  if (closingAlreadyWritten(resumen, idCol, data.closingId)) {
    return { ok: true, action: 'cierre_caja', skipped: 'ya estaba anotado' };
  }

  const servicios = getOrCreateSheetWithHeaders(ss, SERVICIOS_SHEET, SERVICIOS_HEADERS);
  styleResumenSheet(resumen);
  styleServiciosSheet(servicios);
  styleDetalleSheet(detalle);

  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : '');
  const row = [
    data.fecha || '', data.hora || '', data.operador || '',
    num(data.alquileres), num(data.carritos), data.detalleAlquileres || '', num(data.ventas),
    num(data.efectivo), num(data.transferencia), num(data.tarjeta), num(data.totalIngresos),
    num(data.gastos), num(data.neto), num(data.contado), num(data.diferencia),
    data.notas || '', data.closingId || ''
  ];
  const r = resumen.getLastRow() + 1;
  resumen.getRange(r, 1).setNumberFormat('@');
  resumen.getRange(r, 1, 1, row.length).setValues([row]);
  formatResumenRows(resumen, r, 1);

  writeServiciosBlock(servicios, data);

  const movs = Array.isArray(data.movimientos) ? data.movimientos : [];
  if (movs.length > 0) {
    const g = detalle.getLastRow() + 1;
    writeDetalleGroupRow(detalle, g, data, movs.length);
    const rows = movs.map((m) => [
      data.fecha || '', m.hora || '', m.tipo || '', m.concepto || '', m.medio || '',
      typeof m.monto === 'number' ? m.monto : 0, data.closingId || ''
    ]);
    const d = g + 1;
    detalle.getRange(d, 1, rows.length, 1).setNumberFormat('@');
    detalle.getRange(d, 1, rows.length, rows[0].length).setValues(rows);
    formatDetalleRows(detalle, d, movs.map((m) => String(m.tipo || '')));
  }

  return { ok: !errorDiario, action: 'cierre_caja', row: r, movimientos: movs.length, error: errorDiario || undefined };
}

// ---------------------------------------------------------------------------
// CIERRE DIARIO: el cuadro del cuaderno. Una fila por día, una columna por
// actividad, y al final TOTAL, EF, MP y DIFERENCIA.
// TOTAL DEL MES: cuadro aparte con una fila por mes que suma todo lo anterior.
// ---------------------------------------------------------------------------
const DIARIO_SHEET = 'CIERRE DIARIO';
const MES_SHEET = 'TOTAL DEL MES';
const DIARIO_ACTIVIDADES = [
  'CARROS', 'KAYAK', 'SUP', 'KARTING', 'MONOPATÍN', 'BUNGY', 'MURO', 'OTROS',
  'AGUA Y FUNDAS', 'RAFTING', 'LANCHA', 'BASTIÓN', 'PARAPENTE',
  'BUCEO', 'KAYAK GUIADO'
];
const DIARIO_HEADERS = ['FECHA'].concat(DIARIO_ACTIVIDADES, ['TOTAL', 'EF', 'MP', 'DIFERENCIA', 'ID cierre']);
const COL_TOTAL = DIARIO_ACTIVIDADES.length + 2;
const COL_EF = COL_TOTAL + 1;
const COL_MP = COL_TOTAL + 2;
const COL_DIF = COL_TOTAL + 3;
const COL_IDS = COL_TOTAL + 4;

// Si la caja se cierra pasada la medianoche, cuenta para el día anterior
const HORA_CORTE_DIA = 6;

// Archivos viejos (uno por cierre) que se pasan al cuadro con armarCierreDiario
const CIERRES_ARCHIVOS_VIEJOS = [
  '1NO3qkqFnIbCHBqxpEhttvSlCay1DUiuvfVPbd7bq-qg', // 13/12
  '1U6n_OFVXV7eyby1Mua6M1EnlB4ZQTXaa7bAJbZadCOY', // 14/12
  '1KT102R4aGWKBJZFCTa1asX4MfHoW_JTLCbLB6k5yLcM', // 15/12
  '1ubfD0ElXdxfV-fgc-UephKfzbiZknncHjauGamDlFhI', // 16/12 (cerrado 17/12 a las 0:24)
  '1SFxo_ZiISf7d5keugjSZpjWKCLMRWfdCTq6W2bEo0mg'  // 18/12
];

/** Columna del cuadro que corresponde a un movimiento. Lo que no se reconoce va a OTROS. */
function actividadDeConcepto(concepto) {
  const text = normalizeSheetKey(concepto);
  const categoria = text.split(' · ')[0];
  const reglas = [
    ['CARRITO', 'CARROS'], ['KARTING', 'KARTING'], ['MONOPATIN', 'MONOPATÍN'],
    ['KAYAK GUIADO', 'KAYAK GUIADO'], ['KAYAK', 'KAYAK'], ['BUCEO', 'BUCEO'],
    ['SUP', 'SUP'], ['BUNG', 'BUNGY'], ['PALESTRA', 'MURO'], ['MURO', 'MURO'],
    ['AGUA', 'AGUA Y FUNDAS'], ['FUNDA', 'AGUA Y FUNDAS'], ['RAFTING', 'RAFTING'], ['LANCHA', 'LANCHA'],
    ['BASTION', 'BASTIÓN'], ['PARAPENTE', 'PARAPENTE']
  ];
  for (let i = 0; i < reglas.length; i++) {
    if (categoria.indexOf(reglas[i][0]) !== -1) return reglas[i][1];
  }
  // Reservas anticipadas y recargos por demora: se reconocen por el código de la unidad
  const m = text.match(/(?:ALQUILER|RESERVA|RECARGO DEMORA) (CS|CD|KS|KD|K|MP|SUP)[- ]?\d/);
  const porCodigo = {
    CS: 'CARROS', CD: 'CARROS', KS: 'KAYAK', KD: 'KAYAK', K: 'KARTING', MP: 'MONOPATÍN', SUP: 'SUP'
  };
  return m ? porCodigo[m[1]] : 'OTROS';
}

/** '20/12/2026' + '0:24' -> '2026-12-19' (antes de las 6 de la mañana cuenta para el día anterior) */
function diaDelCierre(fecha, hora) {
  const p = String(fecha).split('/').map(Number);
  if (p.length !== 3 || p.some((x) => !x)) throw new Error('Fecha de cierre inválida: ' + fecha);
  const d = new Date(Date.UTC(p[2], p[1] - 1, p[0]));
  if (hora && parseInt(hora, 10) < HORA_CORTE_DIA) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function columnaLetra(n) {
  return String.fromCharCode(64 + n);
}

function prepararHojaCuadro(ss, name, headers, posicion) {
  let sheet = ss.getSheetByName(name);
  if (sheet) return sheet;
  sheet = ss.insertSheet(name, posicion - 1);
  const n = headers.length;
  sheet.setTabColor(VERDE_OSCURO);
  sheet.getRange(1, 1, 1, n).setValues([headers])
    .setFontWeight('bold').setFontSize(11).setFontColor('#ffffff').setBackground(VERDE_OSCURO)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);
  sheet.getRange(1, COL_EF).setBackground(COLOR_EFECTIVO);
  sheet.getRange(1, COL_MP).setBackground(COLOR_TRANSFERENCIA);
  sheet.setRowHeight(1, 38);
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(1);
  sheet.setColumnWidth(1, 125);
  sheet.setColumnWidths(2, DIARIO_ACTIVIDADES.length, 100);
  sheet.setColumnWidths(COL_TOTAL, 4, 115);
  return sheet;
}

function formatoFilasCuadro(sheet, rows) {
  sheet.getRange(2, 1, rows, COL_DIF).setFontSize(11).setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#d1d5db', SpreadsheetApp.BorderStyle.SOLID);
  sheet.getRange(2, 1, rows, 1).setFontWeight('bold').setHorizontalAlignment('center');
  sheet.getRange(2, 2, rows, COL_MP - 1).setNumberFormat(MONEY_FORMAT).setHorizontalAlignment('right');
  sheet.getRange(2, COL_TOTAL, rows, 1).setFontWeight('bold').setBackground('#dcebe0');
  sheet.getRange(2, COL_EF, rows, 1).setFontColor(COLOR_EFECTIVO);
  sheet.getRange(2, COL_MP, rows, 1).setFontColor(COLOR_TRANSFERENCIA);
  sheet.getRange(2, COL_DIF, rows, 1).setNumberFormat(DIFERENCIA_FORMAT)
    .setFontWeight('bold').setHorizontalAlignment('right');
}

/**
 * Suma un cierre a la fila de su día. Si ese día ya tiene fila (dos cierres el mismo día)
 * se acumula; si el mismo cierre ya estaba anotado, no hace nada.
 */
function anotarCierreDiario(ss, data) {
  const sheet = prepararHojaCuadro(ss, DIARIO_SHEET, DIARIO_HEADERS, 1);
  sheet.hideColumns(COL_IDS);
  const id = String(data.closingId || '');
  const dia = diaDelCierre(data.fecha, data.hora);
  const last = sheet.getLastRow();

  let row = last + 1;
  let actual = null;
  if (last >= 2) {
    // Fechas como texto '2026-12-20' para comparar sin problemas de zona horaria
    const fechas = sheet.getRange(2, 1, last - 1, 1).getDisplayValues();
    const filas = sheet.getRange(2, 1, last - 1, COL_IDS).getValues();
    for (let i = 0; i < filas.length; i++) {
      if (id && String(filas[i][COL_IDS - 1]).split(' ').indexOf(id) !== -1) return false;
      const p = String(fechas[i][0]).split('/');
      if (p.length === 3 && p[2] + '-' + p[1] + '-' + p[0] === dia) {
        row = i + 2;
        actual = filas[i];
      }
    }
  }

  const suma = {};
  let ef = 0;
  let mp = 0;
  (Array.isArray(data.movimientos) ? data.movimientos : []).forEach((m) => {
    if (m.tipo !== 'Venta' && m.tipo !== 'Recargo') return; // gastos, retiros y apertura no son ventas
    const monto = Number(m.monto) || 0;
    const act = actividadDeConcepto(m.concepto);
    suma[act] = (suma[act] || 0) + monto;
    if (m.medio === 'Efectivo') ef += monto;
    else mp += monto; // MP incluye transferencia y tarjeta
  });

  const mas = (col, v) => (Number(actual && actual[col - 1]) || 0) + v;
  const vacioSiCero = (v) => (v === 0 ? '' : v);
  sheet.getRange(row, 1).setNumberFormat('dd/mm/yyyy').setValue(dia);
  sheet.getRange(row, 2, 1, DIARIO_ACTIVIDADES.length)
    .setValues([DIARIO_ACTIVIDADES.map((a, i) => vacioSiCero(mas(i + 2, suma[a] || 0)))]);
  const difAnterior = actual ? actual[COL_DIF - 1] : '';
  const dif = typeof data.diferencia === 'number' ? mas(COL_DIF, data.diferencia) : difAnterior;
  const ids = ((actual ? String(actual[COL_IDS - 1]) + ' ' : '') + id).trim();
  sheet.getRange(row, COL_EF, 1, 4).setValues([[mas(COL_EF, ef), mas(COL_MP, mp), dif, ids]]);

  const filas = sheet.getLastRow() - 1;
  sheet.getRange(2, 1, filas, COL_IDS).sort(1);
  const formulas = [];
  for (let r = 2; r < filas + 2; r++) {
    formulas.push(['=SUM(B' + r + ':' + columnaLetra(COL_TOTAL - 1) + r + ')']);
  }
  sheet.getRange(2, COL_TOTAL, filas, 1).setFormulas(formulas);
  formatoFilasCuadro(sheet, filas);

  asegurarMes(ss, dia);
  return true;
}

/** Fila del mes en TOTAL DEL MES: son fórmulas, así que se actualizan solas si corregís un día a mano */
function asegurarMes(ss, dia) {
  const headers = ['MES'].concat(DIARIO_HEADERS.slice(1, COL_DIF));
  const sheet = prepararHojaCuadro(ss, MES_SHEET, headers, 2);
  const clave = dia.slice(5, 7) + '/' + dia.slice(0, 4);
  const last = sheet.getLastRow();
  if (last >= 2) {
    const meses = sheet.getRange(2, 1, last - 1, 1).getDisplayValues();
    if (meses.some((m) => m[0] === clave)) return;
  }
  sheet.getRange(last + 1, 1).setNumberFormat('mm/yyyy').setValue(dia.slice(0, 7) + '-01');
  if (last >= 2) sheet.getRange(2, 1, last, COL_DIF).sort(1);

  const hoja = "'" + DIARIO_SHEET + "'!";
  const formulas = [];
  for (let r = 2; r <= last + 1; r++) {
    const fila = [];
    for (let c = 2; c <= COL_DIF; c++) {
      const col = columnaLetra(c);
      fila.push('=SUMIFS(' + hoja + col + '$2:' + col + ';' + hoja + '$A$2:$A;">="&$A' + r + ';' +
        hoja + '$A$2:$A;"<"&EDATE($A' + r + ';1))');
    }
    formulas.push(fila);
  }
  sheet.getRange(2, 2, last, COL_DIF - 1).setFormulas(formulas);
  formatoFilasCuadro(sheet, last);
}

/**
 * Correlo UNA VEZ a mano desde el editor de Apps Script: arma CIERRE DIARIO y TOTAL DEL MES
 * con los cierres que ya estaban anotados (este Excel y los 5 archivos viejos, que solo se leen).
 * Se puede repetir: los cierres ya anotados no se duplican.
 */
function armarCierreDiario() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = getClosingsSpreadsheet();
    let nuevos = 0;
    const errores = [];
    CIERRES_ARCHIVOS_VIEJOS.concat([CIERRES_FILE_ID]).forEach((fileId) => {
      try {
        leerCierresAnotados(SpreadsheetApp.openById(fileId)).forEach((c) => {
          if (anotarCierreDiario(ss, c)) nuevos++;
        });
      } catch (err) {
        errores.push(fileId + ': ' + err);
      }
    });
    const msg = 'Cierres agregados: ' + nuevos + '. ' + ss.getUrl() +
      (errores.length ? ' | No se pudieron leer: ' + errores.join(' | ') : '');
    Logger.log(msg);
    return msg;
  } finally {
    lock.releaseLock();
  }
}

/** Rearma los cierres desde las hojas CIERRES y CIERRES DETALLE de un archivo */
function leerCierresAnotados(ss) {
  const resumen = ss.getSheetByName(CIERRES_SHEET);
  const detalle = ss.getSheetByName(CIERRES_DETALLE_SHEET);
  if (!resumen || !detalle || resumen.getLastRow() < 2 || detalle.getLastRow() < 2) return [];

  const movs = {};
  detalle.getRange(2, 1, detalle.getLastRow() - 1, DETALLE_HEADERS.length).getValues().forEach((r) => {
    const id = String(r[6]);
    (movs[id] = movs[id] || []).push({ tipo: r[2], concepto: r[3], medio: r[4], monto: r[5] });
  });

  const rango = resumen.getRange(2, 1, resumen.getLastRow() - 1, CIERRES_HEADERS.length);
  const textos = rango.getDisplayValues();
  return rango.getValues().map((r, i) => ({
    closingId: r[16], fecha: textos[i][0], hora: textos[i][1], diferencia: r[14], movimientos: movs[String(r[16])] || []
  })).filter((c) => c.closingId);
}
