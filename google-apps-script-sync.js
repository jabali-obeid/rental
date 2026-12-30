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

    // Bungee: una fila por día al cerrar la caja (los tickets sueltos no se anotan).
    // Reposeras, sombrillas, remos, chalecos, fundas y agua → cuadros de OTROS
    const lista = listaDelPedido(data);
    if (data.action === 'create' && lista === 'resumen') {
      return jsonResponse(anotarDiaBungy(ss, data));
    }
    if (data.action === 'create' && lista === 'bungy') {
      return jsonResponse({ ok: true, action: 'create', skipped: 'los bungee se anotan juntos al cerrar la caja' });
    }
    if (data.action === 'create' && lista) {
      return jsonResponse(anotarEnLista(ss, lista, data));
    }
    if (data.rentalId && data.action !== 'create') {
      const enLista = buscarEnListas(ss, data.rentalId);
      if (enLista) return jsonResponse(cambiarEnLista(enLista, data));
    }

    // Palestra, Lancha y Rafting van cada uno a su cuadro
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
    if (s.getName().indexOf(RESPALDO) !== -1) continue;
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
 * CUADROS: palestra, lancha y rafting van cada uno a su pestaña
 * (MURO, LANCHA y RAFTING, encabezados en la fila 1). Bungee y lo de OTROS van a las listas de abajo.
 * Si el cuadro o la pestaña no existe, se crea con sus encabezados.
 * El id de la app queda como nota en la celda FECHA de la fila (así se puede borrar después).
 * Nunca se escribe en una columna que tiene fórmula en la fila de arriba.
 * ------------------------------------------------------------------ */

const ID_NOTE_PREFIX = 'id:';

const BOXES = [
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
  palestra: [6, 7],
  lancha: [6],
  rafting: [6],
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

/* ------------------------------------------------------------------
 * OTROS: un cuadro por cosa, uno al lado del otro (REPOSERAS, SOMBRILLAS, REMOS Y CHALECOS,
 * AGUA CALIENTE, FUNDAS, VARIOS), cada uno ordenado por fecha y hora, y a la derecha un
 * RESUMEN POR DÍA que el script rehace solo cada vez que anota.
 * La plata va en la columna de cómo se pagó. El id de la app queda como nota en la FECHA.
 * (BUNGY va aparte, una fila por día: ver más abajo.)
 * Si la hoja tiene el formato viejo, la primera vez se guarda una copia
 * ("BUNGY (respaldo)" / "OTROS (respaldo)") y se pasa todo al formato nuevo.
 * ------------------------------------------------------------------ */

const PLATA = ['EFECTIVO', 'TRANSFERENCIA', 'TARJETA'];
const SE_LLEVA = ['FECHA', 'HORA', 'NOMBRE', 'CANT.', 'DEVOLVIÓ'].concat(PLATA);
const SE_VENDE = ['FECHA', 'HORA', 'CANT.'].concat(PLATA);

/** BUNGY: un solo cuadro, encabezados en la fila 1 */
const BUNGY_CUADRO = {
  lista: 'bungy', id: 'BUNGEE', titulo: null, que: 'Bungee', col: 1, headerRow: 1,
  headers: ['FECHA', 'N° TICKET', 'HORA'].concat(PLATA),
};

/** OTROS: un cuadro por cosa, uno al lado del otro (título en la fila 1, encabezados en la 2) */
const OTROS_DEF = [
  { id: 'REPOSERA', titulo: 'REPOSERAS', que: 'Reposera', match: ['REPOSERA'], headers: SE_LLEVA },
  { id: 'SOMBRILLA', titulo: 'SOMBRILLAS', que: 'Sombrilla', match: ['SOMBRILLA'], headers: SE_LLEVA },
  {
    id: 'REMO', titulo: 'REMOS Y CHALECOS', que: 'Remo', match: ['REMO', 'CHALECO'],
    headers: ['FECHA', 'HORA', 'QUÉ', 'NOMBRE', 'CANT.', 'DEVOLVIÓ'].concat(PLATA),
  },
  { id: 'AGUA', titulo: 'AGUA CALIENTE', que: 'Agua caliente', match: ['AGUA'], headers: SE_VENDE },
  { id: 'FUNDA', titulo: 'FUNDAS', que: 'Funda', match: ['FUNDA', 'BOLSA'], headers: SE_VENDE },
  { id: 'VARIOS', titulo: 'VARIOS', que: 'Otro', match: [], headers: ['FECHA', 'HORA', 'QUÉ', 'NOMBRE', 'CANT.'].concat(PLATA) },
];

const OTROS_CUADROS = (function () {
  let col = 1;
  return OTROS_DEF.map(function (d) {
    const cu = {
      lista: 'otros', id: d.id, titulo: d.titulo, que: d.que, match: d.match, headers: d.headers, col: col, headerRow: 2,
    };
    col += d.headers.length + 1;
    return cu;
  });
})();

const ANCHOS = {
  'FECHA': 92, 'HORA': 58, 'N° TICKET': 90, 'QUÉ': 90, 'NOMBRE': 125, 'CANT.': 52, 'DEVOLVIÓ': 78,
  'EFECTIVO': 100, 'TRANSFERENCIA': 118, 'TARJETA': 92, 'TOTAL': 105, 'TICKETS': 70,
};

const RESUMEN_BUNGY = ['FECHA', 'TICKETS'].concat(PLATA, ['TOTAL']);
const RESUMEN_OTROS = ['FECHA'].concat(OTROS_CUADROS.map(function (cu) { return cu.titulo; }), PLATA, ['TOTAL']);

function cuadrosDe(lista) {
  return lista === 'bungy' ? [BUNGY_CUADRO] : OTROS_CUADROS;
}

function hojaDe(lista) {
  return lista === 'bungy' ? 'BUNGY' : 'OTROS';
}

/** Columna donde empieza el resumen por día (después del último cuadro, con una de separación) */
function columnaResumen(lista) {
  const cs = cuadrosDe(lista);
  const ultimo = cs[cs.length - 1];
  return ultimo.col + ultimo.headers.length + 1;
}

function cuadroDeQue(que) {
  const q = normalizeSheetKey(que);
  for (let i = 0; i < OTROS_CUADROS.length; i++) {
    if (OTROS_CUADROS[i].match.some(function (m) { return q.indexOf(m) === 0; })) return OTROS_CUADROS[i];
  }
  return OTROS_CUADROS[OTROS_CUADROS.length - 1];
}

const RESPALDO = ' (respaldo)';
const COLOR_REVISAR = '#fff2cc';
const COLOR_RESUMEN = '#e8efe9';
/** Las cosas que se devuelven (las demás son ventas: fundas, agua) */
const SE_DEVUELVEN = ['REPOSERA', 'SOMBRILLA', 'REMO', 'CHALECO'];
const QUE_NOMBRES = [
  ['REPOSERA', 'Reposera'], ['SOMBRILLA', 'Sombrilla'], ['REMO', 'Remo'], ['CHALECO', 'Chaleco'],
  ['FUNDA', 'Funda'], ['BOLSA', 'Funda'], ['AGUA', 'Agua caliente'], ['BUNG', 'Bungee'], ['PALESTRA', 'Palestra'],
];

/** Cada cosa de OTROS con su color (fondo, letra), para distinguirlas de un vistazo */
const QUE_COLORES = {
  REPOSERA: ['#ccfbf1', '#115e59'],
  SOMBRILLA: ['#fef3c7', '#92400e'],
  REMO: ['#e0f2fe', '#075985'],
  CHALECO: ['#ffedd5', '#9a3412'],
  FUNDA: ['#ede9fe', '#5b21b6'],
  AGUA: ['#fee2e2', '#991b1b'],
};

function colorDeQue(que) {
  const q = normalizeSheetKey(que);
  const k = Object.keys(QUE_COLORES).filter(function (x) { return q.indexOf(x) === 0; })[0];
  return k ? QUE_COLORES[k] : ['#f1f3f4', '#3c4043'];
}

/** Pinta la celda QUÉ con el color de esa cosa */
function pintarQue(rango, que) {
  const c = colorDeQue(que);
  rango.setBackground(c[0]).setFontColor(c[1]).setFontWeight('bold');
}

function zonaHoraria() {
  return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
}

/** A qué lista va un pedido de la app: 'bungy', 'otros', 'resumen' (cierre de bungee, se ignora) o null */
function listaDelPedido(data) {
  const t = normalizeSheetKey(data.tipo);
  if (t.indexOf('BUNGEE') === 0 || t.indexOf('BUNGY') === 0) return data.resumen ? 'resumen' : 'bungy';
  // Palestra, lancha y rafting siguen en sus cuadros
  if (t.indexOf('PALESTRA') === 0 || t.indexOf('MURO') === 0 || t.indexOf('LANCHA') !== -1 || t.indexOf('RAFTING') === 0) {
    return null;
  }
  if (['REPOSERA', 'SOMBRILLA', 'REMO', 'CHALECO', 'FUNDA', 'BOLSA', 'AGUA'].some(function (k) { return t.indexOf(k) === 0; })) {
    return 'otros';
  }
  return normalizeSheetKey(data.sheetName) === 'OTROS' ? 'otros' : null;
}

/** "Reposera (Día) x2" → "Reposera" */
function queDeTipo(tipo) {
  const t = normalizeSheetKey(tipo);
  for (let i = 0; i < QUE_NOMBRES.length; i++) {
    if (t.indexOf(QUE_NOMBRES[i][0]) === 0) return QUE_NOMBRES[i][1];
  }
  const limpio = String(tipo || '').replace(/\s*x\s*\d+\s*$/i, '').replace(/\s*\(d[ií]a\)\s*/i, '').trim();
  return limpio ? limpio.charAt(0).toUpperCase() + limpio.slice(1) : 'Otro';
}

function seDevuelve(que) {
  const q = normalizeSheetKey(que);
  return SE_DEVUELVEN.some(function (k) { return q.indexOf(k) === 0; });
}

/** 0 = efectivo, 1 = transferencia, 2 = tarjeta. Mixto va a efectivo con una nota. */
function columnaDePago(ef, mp) {
  const e = String(ef || '').trim().toLowerCase();
  const m = String(mp || '').trim().toLowerCase();
  if (m.indexOf('tar') === 0) return 2;
  if (e) return 0;
  if (m) return 1;
  return -1;
}

/** "20/12" o una fecha de la hoja → Date (sin hora). Si "20/12" cae muy adelante, es del año pasado. */
/** Sirve también para fechas que vienen de otra hoja o archivo (instanceof puede fallar) */
function esFecha(v) {
  return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime());
}

function aFecha(v) {
  if (esFecha(v) && v.getFullYear() < 1900) return null;
  if (esFecha(v)) return new Date(v.getFullYear(), v.getMonth(), v.getDate());
  const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!m) return null;
  const hoy = new Date();
  let anio = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : hoy.getFullYear();
  let f = new Date(anio, Number(m[2]) - 1, Number(m[1]));
  if (!m[3] && f.getTime() - hoy.getTime() > 45 * 86400000) f = new Date(anio - 1, Number(m[2]) - 1, Number(m[1]));
  return f;
}

/** Hora como texto "HH:mm" (acepta Date, fracción de día o texto) */
function aHora(v) {
  if (esFecha(v)) return Utilities.formatDate(v, zonaHoraria(), 'HH:mm');
  if (typeof v === 'number' && v > 0 && v < 1) {
    const min = Math.round(v * 1440);
    return ('0' + Math.floor(min / 60) % 24).slice(-2) + ':' + ('0' + (min % 60)).slice(-2);
  }
  const m = String(v || '').match(/(\d{1,2}):(\d{2})/);
  return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : '';
}

function minutosDe(hora) {
  const m = String(hora || '').match(/^(\d\d):(\d\d)$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function esFormatoNuevo(sheet, lista) {
  const cu = cuadrosDe(lista)[0];
  const fila = sheet.getRange(cu.headerRow, cu.col, 1, cu.headers.length).getValues()[0];
  const ok = cu.headers.every(function (h, i) { return normalizeSheetKey(fila[i]) === normalizeSheetKey(h); });
  if (!ok || !cu.titulo) return ok;
  return normalizeSheetKey(sheet.getRange(1, cu.col).getValue()) === normalizeSheetKey(cu.titulo);
}

/** Deja la hoja lista para escribir: la crea si no existe y la pasa al formato nuevo si hace falta */
function prepararLista(ss, lista) {
  const sheet = findSheetByNameFlexible(ss, hojaDe(lista));
  if (sheet && esFormatoNuevo(sheet, lista)) return sheet;
  ordenarBungyYOtros(ss);
  return findSheetByNameFlexible(ss, hojaDe(lista));
}

/** Una fila (objeto) → valores de las columnas del cuadro */
function valoresDeFila(cu, f) {
  return cu.headers.map(function (h, i) {
    const p = PLATA.indexOf(h);
    if (p >= 0) return (f.col >= 0 ? f.col : 0) === p ? f.monto : '';
    switch (h) {
      case 'FECHA': return f.fecha || '';
      case 'HORA': return f.hora || '';
      case 'N° TICKET': return f.ticket === undefined ? '' : f.ticket;
      case 'QUÉ': return f.que || '';
      case 'NOMBRE': return f.nombre || '';
      case 'CANT.': return f.cant === undefined ? '' : f.cant;
      case 'DEVOLVIÓ': return f.devolvio || '';
      default: return '';
    }
  });
}

/** Lee las filas de un cuadro como objetos */
function leerCuadro(sheet, cu) {
  const first = cu.headerRow + 1;
  const n = sheet.getLastRow() - cu.headerRow;
  if (n < 1) return [];
  const w = cu.headers.length;
  const rango = sheet.getRange(first, cu.col, n, w);
  const values = rango.getValues();
  const notes = rango.getNotes();
  const fondos = rango.getBackgrounds();
  const filas = [];
  values.forEach(function (v, i) {
    if (v.every(function (x) { return String(x).trim() === ''; })) return;
    const get = function (h) { const k = cu.headers.indexOf(h); return k < 0 ? '' : v[k]; };
    const plata = PLATA.map(function (h) { return Number(get(h)) || 0; });
    const devolvio = get('DEVOLVIÓ');
    filas.push({
      fecha: aFecha(get('FECHA')),
      hora: aHora(get('HORA')),
      ticket: cu.headers.indexOf('N° TICKET') >= 0 ? get('N° TICKET') : undefined,
      que: cu.headers.indexOf('QUÉ') >= 0 ? String(get('QUÉ') || cu.que) : cu.que,
      nombre: String(get('NOMBRE') || ''),
      cant: get('CANT.'),
      devolvio: esFecha(devolvio) || typeof devolvio === 'number' ? aHora(devolvio) : String(devolvio || ''),
      monto: plata[0] + plata[1] + plata[2],
      col: plata[0] ? 0 : plata[1] ? 1 : plata[2] ? 2 : -1,
      nota: String(notes[i][0] || ''),
      revisar: fondos[i][0] === COLOR_REVISAR,
      devuelto: fondos[i][0] === PINK_COLOR,
    });
  });
  return filas;
}

function claveOrden(f) {
  const ticket = Number(f.ticket);
  return [f.fecha ? f.fecha.getTime() : 0, minutosDe(f.hora) === null ? -1 : minutosDe(f.hora), isNaN(ticket) ? 0 : ticket];
}

function compararFilas(a, b) {
  const x = claveOrden(a);
  const y = claveOrden(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** Formato de una fila: plata con $, fecha, rosa si se devolvió, amarillo si hay que revisar */
function formatoFila(sheet, cu, row, f) {
  const w = cu.headers.length;
  const fondo = f.revisar ? COLOR_REVISAR : f.devuelto ? PINK_COLOR : null;
  sheet.getRange(row, cu.col, 1, w).setBackground(fondo).setFontColor(null).setFontWeight(null);
  sheet.getRange(row, cu.col).setNumberFormat('dd/MM/yyyy').setNote(f.nota || '');
  const p = cu.headers.indexOf('EFECTIVO');
  sheet.getRange(row, cu.col + p, 1, 3).setNumberFormat(MONEY_FORMAT);
  const q = cu.headers.indexOf('QUÉ');
  if (q >= 0) pintarQue(sheet.getRange(row, cu.col + q), f.que);
}

/** Columnas que quedan como texto para que Sheets no las cambie (HORA, N° TICKET, DEVOLVIÓ) */
function columnasTexto(cu) {
  return ['HORA', 'N° TICKET', 'DEVOLVIÓ']
    .map(function (h) { return cu.headers.indexOf(h); })
    .filter(function (i) { return i >= 0; });
}

/** Título (en OTROS) y encabezados de un cuadro, con su color y anchos */
function encabezarCuadro(sheet, cu) {
  const w = cu.headers.length;
  if (cu.titulo) {
    const c = colorDeQue(cu.que);
    sheet.getRange(1, cu.col, 1, w).merge().setValue(cu.titulo)
      .setBackground(c[0]).setFontColor(c[1]).setFontWeight('bold').setFontSize(12).setHorizontalAlignment('center');
  }
  sheet.getRange(cu.headerRow, cu.col, 1, w).setValues([cu.headers])
    .setFontWeight('bold').setFontColor('#ffffff').setBackground(VERDE_OSCURO).setHorizontalAlignment('center');
  cu.headers.forEach(function (h, i) { sheet.setColumnWidth(cu.col + i, ANCHOS[h] || 90); });
  sheet.setColumnWidth(cu.col + w, 22);
}

/** Escribe un cuadro entero (filas ya ordenadas) */
function escribirCuadro(sheet, cu, filas) {
  encabezarCuadro(sheet, cu);
  if (!filas.length) return;
  const first = cu.headerRow + 1;
  columnasTexto(cu).forEach(function (i) { sheet.getRange(first, cu.col + i, filas.length, 1).setNumberFormat('@'); });
  sheet.getRange(first, cu.col, filas.length, cu.headers.length).setValues(filas.map(function (f) { return valoresDeFila(cu, f); }));
  filas.forEach(function (f, i) { formatoFila(sheet, cu, first + i, f); });
}

/** Rehace el RESUMEN POR DÍA a la derecha (de lo más viejo a lo más nuevo) */
function rehacerResumen(sheet, lista) {
  const cuadros = cuadrosDe(lista);
  const headers = lista === 'bungy' ? RESUMEN_BUNGY : RESUMEN_OTROS;
  const col = columnaResumen(lista);
  const w = headers.length;
  const headerRow = cuadros[0].headerRow;
  const viejas = Math.max(sheet.getLastRow(), headerRow + 1);
  sheet.getRange(headerRow + 1, col, viejas - headerRow, w)
    .clearContent().setBackground(null).setFontColor(null).setFontWeight(null);

  const dias = [];
  const porDia = {};
  cuadros.forEach(function (cu, ci) {
    leerCuadro(sheet, cu).forEach(function (f) {
      if (!f.fecha) return;
      let d = porDia[f.fecha.getTime()];
      if (!d) {
        d = porDia[f.fecha.getTime()] = { fecha: f.fecha, cant: 0, porCuadro: cuadros.map(function () { return 0; }), plata: [0, 0, 0] };
        dias.push(d);
      }
      d.cant += 1;
      d.porCuadro[ci] += f.monto;
      d.plata[f.col >= 0 ? f.col : 0] += f.monto;
    });
  });
  dias.sort(function (a, b) { return a.fecha - b.fecha; });

  const valores = dias.map(function (d) {
    const total = d.plata[0] + d.plata[1] + d.plata[2];
    const medio = lista === 'bungy' ? [d.cant] : d.porCuadro;
    return [d.fecha].concat(medio, d.plata, [total]);
  });

  if (lista === 'otros') {
    sheet.getRange(1, col, 1, w).merge().setValue('RESUMEN POR DÍA')
      .setBackground(COLOR_RESUMEN).setFontColor(VERDE_OSCURO).setFontWeight('bold').setFontSize(12).setHorizontalAlignment('center');
  }
  sheet.getRange(headerRow, col, 1, w).setValues([headers])
    .setFontWeight('bold').setFontColor('#ffffff').setBackground(VERDE_OSCURO).setHorizontalAlignment('center');
  headers.forEach(function (h, i) { sheet.setColumnWidth(col + i, ANCHOS[h] || 105); });
  if (!valores.length) return;
  const first = headerRow + 1;
  sheet.getRange(first, col, valores.length, w).setValues(valores).setBackground(COLOR_RESUMEN);
  sheet.getRange(first, col, valores.length, 1).setNumberFormat('dd/MM/yyyy');
  const desde = lista === 'bungy' ? 2 : 1;
  sheet.getRange(first, col + desde, valores.length, w - desde).setNumberFormat(MONEY_FORMAT);
  sheet.getRange(first, col + w - 1, valores.length, 1).setFontWeight('bold');
}

/** Pedido de la app → fila */
function filaDelPedido(lista, data) {
  const d = boxData(data);
  const que = lista === 'bungy' ? 'Bungee' : queDeTipo(data.tipo);
  const ticket = String(data.nombre || '').match(/(?:N°|#)\s*(\d+)/);
  const f = {
    fecha: aFecha(data.fecha) || aFecha(Utilities.formatDate(new Date(), zonaHoraria(), 'dd/MM/yyyy')),
    hora: aHora(data.desde),
    que: que,
    nombre: lista === 'otros' && !/^(funda|agua caliente)\s*#\d+$/i.test(d.nombre) ? d.nombre : '',
    cant: d.cantidad,
    ticket: ticket ? Number(ticket[1]) : '',
    devolvio: seDevuelve(que) ? '' : '—',
    monto: d.monto,
    col: columnaDePago(d.ef, d.mp),
    nota: data.rentalId ? ID_NOTE_PREFIX + data.rentalId : '',
  };
  if (d.ef && d.mp) f.nota += (f.nota ? '\n' : '') + 'Pagó una parte en efectivo y otra por ' + (d.mp === 'tar' ? 'tarjeta' : 'MP');
  return f;
}

/** Anota una venta nueva en su cuadro, en su lugar por fecha y hora, y rehace el resumen */
function anotarEnLista(ss, lista, data) {
  const sheet = prepararLista(ss, lista);
  const f = filaDelPedido(lista, data);
  const cu = lista === 'bungy' ? BUNGY_CUADRO : cuadroDeQue(f.que);
  const filas = leerCuadro(sheet, cu);
  // Si la app manda dos veces lo mismo, no se repite
  const id = f.nota.split('\n')[0];
  if (id && filas.some(function (x) { return x.nota.split('\n')[0] === id; })) {
    return { ok: true, action: 'create', sheet: sheet.getName(), skipped: 'ya estaba' };
  }
  let pos = filas.length;
  while (pos > 0 && compararFilas(filas[pos - 1], f) > 0) pos--;
  const row = cu.headerRow + 1 + pos;
  const w = cu.headers.length;
  if (pos < filas.length) sheet.getRange(row, cu.col, 1, w).insertCells(SpreadsheetApp.Dimension.ROWS);
  columnasTexto(cu).forEach(function (i) { sheet.getRange(row, cu.col + i).setNumberFormat('@'); });
  sheet.getRange(row, cu.col, 1, w).setValues([valoresDeFila(cu, f)]);
  formatoFila(sheet, cu, row, f);
  rehacerResumen(sheet, lista);
  return { ok: true, action: 'create', sheet: sheet.getName(), box: cu.titulo || cu.id, row: row };
}

/** Busca la fila de un id de la app en los cuadros de BUNGY y OTROS (solo con el formato nuevo) */
function buscarEnListas(ss, rentalId) {
  const target = ID_NOTE_PREFIX + String(rentalId).trim();
  const listas = ['otros'];
  for (let i = 0; i < listas.length; i++) {
    const sheet = findSheetByNameFlexible(ss, hojaDe(listas[i]));
    if (!sheet || !esFormatoNuevo(sheet, listas[i])) continue;
    const cuadros = cuadrosDe(listas[i]);
    for (let c = 0; c < cuadros.length; c++) {
      const cu = cuadros[c];
      const n = sheet.getLastRow() - cu.headerRow;
      if (n < 1) continue;
      const notes = sheet.getRange(cu.headerRow + 1, cu.col, n, 1).getNotes();
      for (let r = notes.length - 1; r >= 0; r--) {
        if (String(notes[r][0]).split('\n')[0].trim() === target) {
          return { lista: listas[i], cuadro: cu, sheet: sheet, row: cu.headerRow + 1 + r };
        }
      }
    }
  }
  return null;
}

/** Borrar, cambiar el pago o marcar devuelto una fila ya anotada */
function cambiarEnLista(found, data) {
  const cu = found.cuadro;
  const sheet = found.sheet;
  const w = cu.headers.length;
  if (data.action === 'delete' || data.action === 'cancel') {
    sheet.getRange(found.row, cu.col, 1, w).deleteCells(SpreadsheetApp.Dimension.ROWS);
    rehacerResumen(sheet, found.lista);
    return { ok: true, action: 'delete', sheet: sheet.getName(), row: found.row };
  }
  if (data.action === 'update_payment' || data.action === 'finish') {
    const p = cu.col + cu.headers.indexOf('EFECTIVO');
    const antes = sheet.getRange(found.row, p, 1, 3).getValues()[0]
      .reduce(function (t, x) { return t + (Number(x) || 0); }, 0);
    const monto = typeof data.monto === 'number' && data.monto > 0 ? data.monto : antes;
    const col = columnaDePago(data.ef, data.mp);
    const nueva = ['', '', ''];
    nueva[col >= 0 ? col : 0] = monto;
    sheet.getRange(found.row, p, 1, 3).setValues([nueva]).setNumberFormat(MONEY_FORMAT);
    const dev = cu.headers.indexOf('DEVOLVIÓ');
    if (data.action === 'finish' && dev >= 0) {
      const q = cu.headers.indexOf('QUÉ');
      const que = q >= 0 ? sheet.getRange(found.row, cu.col + q).getValue() : cu.que;
      sheet.getRange(found.row, cu.col + dev).setNumberFormat('@').setValue(aHora(data.hasta) || aHora(new Date()));
      sheet.getRange(found.row, cu.col, 1, w).setBackground(PINK_COLOR);
      if (q >= 0) pintarQue(sheet.getRange(found.row, cu.col + q), que);
    }
    rehacerResumen(sheet, found.lista);
    return { ok: true, action: data.action, sheet: sheet.getName(), row: found.row };
  }
  // Cambio de horario: en estos cuadros no aplica
  return { ok: true, action: data.action, sheet: sheet.getName(), skipped: true };
}

/* ----------------------------- Pasar al formato nuevo ----------------------------- */

const TIPO_DE_LA_APP = /^(bungee|palestra|agua caliente|funda|reposera|sombrilla|remo|chaleco)\b/i;

function textoMedio(v) {
  const t = String(v || '').trim().toLowerCase();
  if (!t) return -1;
  if (t.indexOf('tar') === 0) return 2;
  if (t.indexOf('mp') === 0 || t.indexOf('transf') === 0) return 1;
  if (t.indexOf('ef') === 0) return 0;
  return -1;
}

/** Filas de la hoja BUNGY vieja (sin los "Cierre del día", que ahora salen del resumen) */
function leerBungyViejo(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const rango = sheet.getRange(1, 1, lastRow, 9);
  const values = rango.getValues();
  const notes = rango.getNotes();
  const filas = [];
  let fecha = null;
  for (let r = 1; r < values.length; r++) {
    const v = values[r];
    if (aFecha(v[0])) fecha = aFecha(v[0]);
    const nombre = String(v[1] || '');
    if (/cierre del d/i.test(nombre) || /cancelado/i.test(nombre)) continue;
    const num = function (x) { return typeof x === 'number' && x >= 100 ? x : 0; };
    let monto = 0;
    let col = -1;
    if (num(v[6])) { monto = num(v[6]); col = 0; }
    else if (num(v[8])) { monto = num(v[8]); col = 1; }
    else if (num(v[5])) {
      monto = num(v[5]);
      col = textoMedio(v[6]) >= 0 ? textoMedio(v[6]) : textoMedio(v[7]) >= 0 ? textoMedio(v[7]) : -1;
      if (col === -1 && String(v[7]).trim()) col = 1;
    }
    if (!monto) continue;
    const ticket = nombre.match(/(?:N°|#)\s*(\d+)/);
    const f = {
      fecha: fecha,
      hora: '',
      que: 'Bungee',
      ticket: ticket ? Number(ticket[1]) : typeof v[2] === 'number' ? v[2] : '',
      monto: monto,
      col: col >= 0 ? col : 0,
      nota: String(notes[r][0] || ''),
    };
    if (col === -1) {
      f.revisar = true;
      f.nota = (f.nota ? f.nota + '\n' : '') + 'No decía cómo se pagó: lo puse en efectivo.';
    }
    if (!fecha) {
      f.revisar = true;
      f.nota = (f.nota ? f.nota + '\n' : '') + 'No tenía fecha.';
    }
    filas.push(f);
  }
  return filas;
}

/**
 * Filas de la hoja OTROS vieja: los cuadros de arriba (REPOSERAS, FUNDAS, SOMBRILLAS,
 * CHALECO Y REMOS, AGUA) y la lista suelta que dejaba la app abajo de REPOSERAS.
 * Devuelve { otros: [...], bungee: [...] } (los bungee de la lista suelta van a BUNGY).
 */
function leerOtrosViejo(sheet) {
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), ID_COL);
  const res = { otros: [], bungee: [], sueltas: [] };
  if (lastRow < 2) return res;
  const rango = sheet.getRange(1, 1, lastRow, lastCol);
  const values = rango.getValues();
  const notes = rango.getNotes();
  const fondos = rango.getBackgrounds();

  // Fila de encabezados: la primera que tiene FECHA en alguna columna
  let h = -1;
  for (let r = 0; r < Math.min(values.length, 8) && h === -1; r++) {
    if (values[r].some(function (x) { return normalizeSheetKey(x) === 'FECHA'; })) h = r;
  }
  if (h === -1) return res;

  // Cuadros: cada FECHA de esa fila empieza uno; el título está en la fila de arriba
  const cuadros = [];
  values[h].forEach(function (x, c) {
    if (normalizeSheetKey(x) !== 'FECHA') return;
    const titulo = h > 0 ? normalizeSheetKey(values[h - 1][c]) : '';
    const cols = {};
    for (let k = c; k < values[h].length; k++) {
      const name = normalizeSheetKey(values[h][k]);
      if (!name || (k > c && name === 'FECHA')) break;
      cols[name] = k;
    }
    let que = 'Reposera';
    if (titulo.indexOf('FUNDA') === 0) que = 'Funda';
    else if (titulo.indexOf('SOMBRILLA') === 0) que = 'Sombrilla';
    else if (titulo.indexOf('CHALECO') === 0 || titulo.indexOf('REMO') === 0) que = 'Chaleco o remo';
    else if (titulo.indexOf('AGUA') === 0) que = 'Agua caliente';
    cuadros.push({ col: c, que: que, cols: cols });
  });

  const get = function (row, cols, name) { return cols[name] === undefined ? '' : row[cols[name]]; };
  const plataDe = function (x) { return typeof x === 'number' ? x : Number(String(x).replace(/[^\d]/g, '')) || 0; };

  cuadros.forEach(function (cu) {
    let fecha = null;
    for (let r = h + 1; r < values.length; r++) {
      const row = values[r];
      // Lista suelta de la app (en las columnas de REPOSERAS): tipo conocido en C o id en Z
      if (cu.col === 0 && (TIPO_DE_LA_APP.test(String(row[2] || '').trim()) || String(row[ID_COL - 1] || '').trim())) {
        if (/cancelado/i.test(String(row[1]))) continue;
        const tipo = String(row[2] || '');
        const que = queDeTipo(tipo);
        const qty = tipo.match(/x\s*(\d+)\s*$/i);
        const f = {
          fecha: aFecha(row[0]),
          hora: aHora(row[3]),
          que: que,
          nombre: /^(funda|agua caliente|ticket bungee|ticket palestra)\b/i.test(String(row[1])) ? '' : String(row[1] || ''),
          cant: qty ? Number(qty[1]) : 1,
          devolvio: seDevuelve(que) ? (fondos[r][1] === PINK_COLOR ? aHora(row[4]) : '') : '—',
          devuelto: seDevuelve(que) && fondos[r][1] === PINK_COLOR,
          monto: plataDe(row[5]),
          col: columnaDePago(row[6], row[7]) >= 0 ? columnaDePago(row[6], row[7]) : 0,
          nota: String(row[ID_COL - 1] || '').trim() ? ID_NOTE_PREFIX + String(row[ID_COL - 1]).trim() : '',
          suelta: true,
        };
        const ticket = String(row[1]).match(/(?:N°|#)\s*(\d+)/);
        if (que === 'Bungee') {
          f.ticket = ticket ? Number(ticket[1]) : '';
          res.bungee.push(f);
        } else {
          res.sueltas.push(f);
        }
        continue;
      }

      const c = cu.cols;
      const vFecha = get(row, c, 'FECHA');
      if (aFecha(vFecha)) fecha = aFecha(vFecha);
      const nombre = String(get(row, c, 'NOMBRE') || '').trim();
      let monto = plataDe(get(row, c, '$')) || plataDe(get(row, c, 'TOTAL'));
      let col = textoMedio(get(row, c, 'PAGO'));
      // Cuadros con columnas EF / MP: la plata está en la columna del medio de pago
      ['EF', 'MP'].forEach(function (name, i) {
        const x = get(row, c, name);
        if (typeof x === 'number' && x >= 100) { monto = x; col = i; }
        else if (!monto || col === -1) { if (String(x).trim() && col === -1) col = i; }
      });
      const cantRaw = get(row, c, 'CANTIDAD');
      if (!monto && !nombre && !aFecha(vFecha)) continue;
      if (!monto && !cantRaw && !nombre) continue;
      const desde = aHora(get(row, c, 'DESDE'));
      const hasta = aHora(get(row, c, 'HASTA'));
      // La app viejo anotaba en "hasta" la hora en que vencía el día (8 horas después), no la devolución
      const vence = minutosDe(desde) !== null && minutosDe(hasta) !== null &&
        ((minutosDe(hasta) - minutosDe(desde) + 1440) % 1440) === 480;
      const f = {
        fecha: fecha,
        hora: desde,
        que: cu.que,
        nombre: nombre,
        cant: typeof cantRaw === 'number' ? cantRaw : String(cantRaw || '').trim() || 1,
        devolvio: seDevuelve(cu.que) || cu.que === 'Chaleco o remo' ? (vence ? '' : hasta) : '—',
        monto: monto,
        col: col >= 0 ? col : 0,
        nota: String(notes[r][cu.col] || ''),
      };
      if (col === -1 && monto) {
        f.revisar = true;
        f.nota = (f.nota ? f.nota + '\n' : '') + 'No decía cómo se pagó: lo puse en efectivo.';
      }
      if (!fecha) {
        f.revisar = true;
        f.nota = (f.nota ? f.nota + '\n' : '') + 'No tenía fecha.';
      }
      res.otros.push(f);
    }
  });
  return res;
}

/**
 * Junta la lista suelta con lo que ya estaba en los cuadros: si coincide día, cosa, plata
 * y medio de pago, es la misma venta (se completa con nombre, hora e id). Si no coincide,
 * se agrega marcada en amarillo para que la revises.
 */
function juntarSueltas(base, sueltas) {
  const usadas = {};
  sueltas.forEach(function (s) {
    const dia = s.fecha ? s.fecha.getTime() : 0;
    let igual = -1;
    for (let i = 0; i < base.length && igual === -1; i++) {
      const b = base[i];
      if (usadas[i] || b.suelta) continue;
      if ((b.fecha ? b.fecha.getTime() : 0) === dia && b.que === s.que && b.monto === s.monto && b.col === s.col) igual = i;
    }
    if (igual >= 0) {
      usadas[igual] = true;
      const b = base[igual];
      if (!b.nombre && s.nombre) b.nombre = s.nombre;
      if (!b.hora && s.hora) b.hora = s.hora;
      if (s.devolvio && s.devolvio !== '—' && !b.devolvio) b.devolvio = s.devolvio;
      if (s.devuelto) b.devuelto = true;
      if (s.ticket && !b.ticket) b.ticket = s.ticket;
      if (s.nota && b.nota.indexOf(ID_NOTE_PREFIX) === -1) b.nota = s.nota + (b.nota ? '\n' + b.nota : '');
      return;
    }
    // Solo se marca si ese día ya había algo de lo mismo anotado a mano (puede estar repetido)
    const parecidas = base.some(function (b) {
      return !b.suelta && (b.fecha ? b.fecha.getTime() : 0) === dia && b.que === s.que;
    });
    if (!parecidas) {
      base.push(s);
      return;
    }
    s.revisar = true;
    s.nota = (s.nota ? s.nota + '\n' : '') +
      'Estaba en la lista suelta que dejaba la app abajo de todo y no la encontré en los cuadros: fijate que no esté repetida.';
    base.push(s);
  });
  return base;
}

function guardarRespaldo(ss, sheet) {
  let nombre = sheet.getName() + RESPALDO;
  if (ss.getSheetByName(nombre)) nombre += ' ' + Utilities.formatDate(new Date(), zonaHoraria(), 'dd-MM HH.mm');
  sheet.copyTo(ss).setName(nombre);
  return nombre;
}

function vaciarHoja(sheet) {
  const rango = sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns());
  rango.breakApart();
  rango.clear();
  rango.clearNote();
  sheet.clearConditionalFormatRules();
}

/* ------------------------------------------------------------------
 * BUNGY: una fila por día, como la planilla de siempre. La escribe la app al cerrar la caja:
 * FECHA | BUNGY | NUMERO INICIO | ULTIMO NUMERO | CANT. BUNGY (=D-C) | EFECTIVO (cuántos) | $ ef | MP/TARJ (cuántos) | $ mp
 * El NUMERO INICIO se carga en la app con el primer ticket; el ULTIMO NUMERO es inicio + tickets cortados.
 * ------------------------------------------------------------------ */
const BUNGY_HEADERS = ['FECHA', 'BUNGY', 'NUMERO INICIO', 'ULTIMO NUMERO', 'CANT. BUNGY', 'EFECTIVO', '$ ef', 'MP/TARJ', '$ mp'];
const BUNGY_ANCHOS = [92, 170, 110, 115, 100, 85, 105, 85, 105];
const ES_TICKET = /^\s*(\[cancelado\]\s*)?ticket\b/i;

function esNumero(x) {
  return typeof x === 'number' && !isNaN(x);
}

/** La hoja todavía tiene tickets sueltos (una fila por ticket): hay que pasarla a una fila por día */
function bungyTieneTickets(sheet) {
  const n = sheet.getLastRow() - 1;
  if (n < 1) return false;
  return sheet.getRange(2, 2, n, 1).getValues().some(function (v) { return ES_TICKET.test(String(v[0])); });
}

function bungyEsPorDia(sheet) {
  const fila = sheet.getRange(1, 1, 1, BUNGY_HEADERS.length).getValues()[0];
  const ok = BUNGY_HEADERS.every(function (h, i) { return normalizeSheetKey(fila[i]) === normalizeSheetKey(h); });
  return ok && !bungyTieneTickets(sheet);
}

function nombreDia(cant, anulados) {
  return cant + ' bungee' + (cant === 1 ? '' : 's') + (anulados ? ', ' + anulados + ' anulado' + (anulados === 1 ? '' : 's') : '');
}

/**
 * Lee BUNGY (en cualquiera de sus formatos) y la junta por día.
 * Filas de día: las de "Cierre del día", las que tienen NUMERO INICIO y ULTIMO NUMERO.
 * Filas de ticket: las que escribía la app una por una ("Ticket Bungee N°63") o cargadas a mano.
 * sueltas: tickets de bungee que habían quedado en la lista suelta de OTROS.
 */
function leerDiasBungy(sheet, sueltas) {
  const lastRow = sheet.getLastRow();
  const dias = {};
  const dia = function (fecha) {
    const k = fecha ? fecha.getTime() : 0;
    if (!dias[k]) dias[k] = { fecha: fecha, tickets: [], notas: [] };
    return dias[k];
  };
  let tickets = [];
  if (lastRow >= 2) {
    const rango = sheet.getRange(2, 1, lastRow - 1, 9);
    const values = rango.getValues();
    const notes = rango.getNotes();
    let fecha = null;
    values.forEach(function (v, i) {
      if (aFecha(v[0])) fecha = aFecha(v[0]);
      const b = String(v[1] || '');
      const nota = String(notes[i][0] || '');
      if (/cancelado/i.test(b)) return;
      const esDia = /cierre del d/i.test(b) || (esNumero(v[2]) && esNumero(v[3])) || /cierre/.test(nota) ||
        (!ES_TICKET.test(b) && /bungee/i.test(b) && (esNumero(v[6]) || esNumero(v[8])));
      if (esDia) {
        const d = dia(fecha);
        if (esNumero(v[2])) d.ini = v[2];
        if (esNumero(v[3])) d.fin = v[3];
        if (d.ini && d.fin) d.cant = d.fin - d.ini;
        else if (esNumero(v[4]) && v[4] > 0) d.cant = v[4];
        const anul = b.match(/(\d+)\s*anulad/);
        if (anul) d.anulados = Number(anul[1]);
        // La cantidad vendida que dice la columna BUNGY manda (último - inicio cuenta también los anulados)
        const vendidos = b.match(/(\d+)\s*bungee/i);
        if (vendidos) d.cant = Number(vendidos[1]);
        if (nota) d.notas.push(nota);
        if (esNumero(v[6]) || esNumero(v[8])) {
          // Ya escrita con este formato: cantidades en F / H y plata en G / I
          d.plata = { efCant: Number(v[5]) || 0, efMonto: Number(v[6]) || 0, mpCant: Number(v[7]) || 0, mpMonto: Number(v[8]) || 0 };
        } else if (esNumero(v[5]) && v[5] >= 100) {
          // Cargada a mano con la plata en EFECTIVO y sin decir cómo se pagó
          d.plata = { efCant: d.cant || 0, efMonto: v[5], mpCant: 0, mpMonto: 0 };
          d.revisar = true;
          d.notas.push('La plata estaba en EFECTIVO sin decir cómo se pagó: la dejé en $ ef.');
        }
        return;
      }
      // Ticket suelto
      const num = function (x) { return esNumero(x) && x >= 100 ? x : 0; };
      let monto = 0;
      let col = -1;
      if (num(v[6])) { monto = num(v[6]); col = 0; }
      else if (num(v[8])) { monto = num(v[8]); col = 1; }
      else if (num(v[5])) {
        monto = num(v[5]);
        col = textoMedio(v[6]) >= 0 ? textoMedio(v[6]) : textoMedio(v[7]) >= 0 ? textoMedio(v[7]) : -1;
      }
      if (!monto) return;
      const t = b.match(/N°\s*(\d+)/);
      const f = { fecha: fecha, que: 'Bungee', ticket: t ? Number(t[1]) : '', monto: monto, col: col >= 0 ? col : 0, nota: nota };
      if (col === -1) {
        f.revisar = true;
        f.nota = (nota ? nota + '\n' : '') + 'Un ticket no decía cómo se pagó: lo conté en efectivo.';
      }
      if (esNumero(v[2]) && !t) f.ticket = v[2];
      tickets.push(f);
    });
  }
  if (sueltas && sueltas.length) tickets = juntarSueltas(tickets, sueltas);
  tickets.forEach(function (t) { dia(t.fecha).tickets.push(t); });

  return Object.keys(dias).map(function (k) {
    const d = dias[k];
    const ts = d.tickets;
    if (!d.plata) {
      const ef = ts.filter(function (t) { return t.col === 0; });
      const mp = ts.filter(function (t) { return t.col !== 0; });
      const suma = function (l) { return l.reduce(function (s, t) { return s + t.monto; }, 0); };
      d.plata = { efCant: ef.length, efMonto: suma(ef), mpCant: mp.length, mpMonto: suma(mp) };
    }
    if (!d.ini && !d.fin) {
      // Sin cierre: inicio y último salen de los N° de los tickets, si todos lo tienen
      const nums = ts.map(function (t) { return Number(t.ticket); }).filter(function (n) { return n > 0; });
      if (nums.length && nums.length === ts.length && ts.some(function (t) { return /N°|^\d/.test(String(t.ticket)); })) {
        const conN = ts.every(function (t) { return t.ticket > 20; });
        if (conN) {
          d.ini = Math.min.apply(null, nums);
          d.fin = Math.max.apply(null, nums) + 1;
        }
      }
    }
    if (!d.cant) d.cant = d.ini && d.fin ? d.fin - d.ini : Math.max(ts.length, d.plata.efCant + d.plata.mpCant);
    ts.forEach(function (t) {
      if (t.revisar) {
        d.revisar = true;
        d.notas.push(t.nota.split('\n').filter(function (l) { return l.indexOf(ID_NOTE_PREFIX) !== 0; }).join(' '));
      }
    });
    if (!d.fecha) {
      d.revisar = true;
      d.notas.push('No tenía fecha.');
    }
    return d;
  }).sort(function (a, b) { return (a.fecha ? a.fecha.getTime() : 0) - (b.fecha ? b.fecha.getTime() : 0); });
}

function valoresDia(d) {
  return [
    d.fecha || '', nombreDia(d.cant || 0, d.anulados || 0), d.ini || '', d.fin || '', d.ini && d.fin ? '' : d.cant || 0,
    d.plata.efCant, d.plata.efMonto, d.plata.mpCant, d.plata.mpMonto,
  ];
}

function formatoDia(sheet, row, d) {
  if (d.ini && d.fin) sheet.getRange(row, 5).setFormula('=D' + row + '-C' + row);
  sheet.getRange(row, 1).setNumberFormat('dd/MM/yyyy');
  sheet.getRange(row, 7).setNumberFormat(MONEY_FORMAT);
  sheet.getRange(row, 9).setNumberFormat(MONEY_FORMAT);
  sheet.getRange(row, 1, 1, 9).setBackground(d.revisar ? COLOR_REVISAR : null);
  const notas = d.notas.filter(function (n) { return n; });
  sheet.getRange(row, 1).setNote(notas.join('\n'));
}

function encabezarBungy(sheet) {
  sheet.getRange(1, 1, 1, 9).setValues([BUNGY_HEADERS])
    .setFontWeight('bold').setFontColor('#ffffff').setBackground(VERDE_OSCURO).setHorizontalAlignment('center');
  sheet.setFrozenRows(1);
  BUNGY_ANCHOS.forEach(function (px, i) { sheet.setColumnWidth(i + 1, px); });
}

function escribirBungy(sheet, dias) {
  vaciarHoja(sheet);
  encabezarBungy(sheet);
  if (!dias.length) return;
  sheet.getRange(2, 1, dias.length, 9).setValues(dias.map(valoresDia));
  dias.forEach(function (d, i) { formatoDia(sheet, i + 2, d); });
}

/** Cierre de caja: la fila del día con inicio, último, cantidad y plata */
function anotarDiaBungy(ss, data) {
  let sheet = findSheetByNameFlexible(ss, 'BUNGY');
  if (!sheet) {
    sheet = ss.insertSheet('BUNGY');
    encabezarBungy(sheet);
  } else if (!bungyEsPorDia(sheet)) {
    ordenarBungyYOtros(ss);
    sheet = findSheetByNameFlexible(ss, 'BUNGY');
  }
  const id = data.rentalId ? ID_NOTE_PREFIX + data.rentalId : '';
  const last = sheet.getLastRow();
  const filas = last >= 2 ? sheet.getRange(2, 1, last - 1, 1) : null;
  const fechas = filas ? filas.getValues().map(function (v) { return aFecha(v[0]); }) : [];
  const notas = filas ? filas.getNotes().map(function (v) { return String(v[0] || ''); }) : [];
  if (id && notas.some(function (n) { return n.split('\n')[0] === id; })) {
    return { ok: true, action: 'create', sheet: 'BUNGY', skipped: 'ya estaba' };
  }
  const anul = String(data.nombre || '').match(/(\d+)\s*anulad/);
  const num = function (x) { return x === '' || x === undefined || x === null ? 0 : Number(x) || 0; };
  const d = {
    fecha: aFecha(data.fecha) || aFecha(Utilities.formatDate(new Date(), zonaHoraria(), 'dd/MM/yyyy')),
    ini: num(data.numInicio),
    fin: num(data.numFin),
    cant: num(data.cant),
    anulados: anul ? Number(anul[1]) : 0,
    plata: { efCant: num(data.efCant), efMonto: num(data.efMonto), mpCant: num(data.mpCant), mpMonto: num(data.mpMonto) },
    notas: [id],
  };
  // En su lugar por fecha (normalmente abajo de todo)
  let pos = fechas.length;
  while (pos > 0 && fechas[pos - 1] && fechas[pos - 1].getTime() > d.fecha.getTime()) pos--;
  const row = pos + 2;
  if (pos < fechas.length) sheet.getRange(row, 1, 1, 9).insertCells(SpreadsheetApp.Dimension.ROWS);
  sheet.getRange(row, 1, 1, 9).setValues([valoresDia(d)]);
  formatoDia(sheet, row, d);
  return { ok: true, action: 'create', sheet: 'BUNGY', row: row };
}

/** OTROS con el formato de una sola lista (versión anterior de este script) */
function leerListaUnica(sheet) {
  const headers = ['FECHA', 'HORA', 'QUÉ', 'NOMBRE', 'CANT.', 'DEVOLVIÓ'].concat(PLATA);
  return leerCuadro(sheet, { headers: headers, col: 1, headerRow: 1, que: 'Otro' });
}

function esListaUnica(sheet) {
  const fila = sheet.getRange(1, 1, 1, 3).getValues()[0];
  return normalizeSheetKey(fila[0]) === 'FECHA' && normalizeSheetKey(fila[1]) === 'HORA' && normalizeSheetKey(fila[2]) === 'QUE';
}

/**
 * EJECUTAR UNA VEZ después de pegar el script (elegí esta función y tocá "Ejecutar").
 * Guarda una copia de BUNGY y OTROS como están ("(respaldo)") y las rehace con el formato
 * nuevo: BUNGY con una fila por día (inicio, último, cantidad y plata); OTROS con un cuadro por cosa (REPOSERAS, SOMBRILLAS,
 * REMOS Y CHALECOS, AGUA CALIENTE, FUNDAS, VARIOS). Todo ordenado por fecha y hora,
 * con el resumen por día a la derecha de OTROS. Si ya estaban así, solo reordena y rehace los resúmenes.
 * Lo que no se pudo entender queda en amarillo con una nota.
 */
function ordenarBungyYOtros(ssArg) {
  const ss = ssArg && ssArg.getSheets ? ssArg : SpreadsheetApp.getActiveSpreadsheet();
  const hechos = [];
  let bungySueltas = [];

  // OTROS: un cuadro por cosa
  let otros = findSheetByNameFlexible(ss, 'OTROS');
  let filasOtros = [];
  if (!otros) {
    otros = ss.insertSheet('OTROS');
  } else if (esFormatoNuevo(otros, 'otros')) {
    OTROS_CUADROS.forEach(function (cu) { filasOtros = filasOtros.concat(leerCuadro(otros, cu)); });
  } else {
    hechos.push('Copia guardada en "' + guardarRespaldo(ss, otros) + '"');
    if (esListaUnica(otros)) {
      filasOtros = leerListaUnica(otros);
    } else {
      const viejo = leerOtrosViejo(otros);
      filasOtros = juntarSueltas(viejo.otros, viejo.sueltas);
      bungySueltas = viejo.bungee;
    }
  }

  // BUNGY: una fila por día
  let bungy = findSheetByNameFlexible(ss, 'BUNGY');
  if (!bungy) bungy = ss.insertSheet('BUNGY');
  else if (!bungyEsPorDia(bungy)) hechos.push('Copia guardada en "' + guardarRespaldo(ss, bungy) + '"');
  const dias = leerDiasBungy(bungy, bungySueltas);
  escribirBungy(bungy, dias);
  const diasRevisar = dias.filter(function (d) { return d.revisar; }).length;
  hechos.push('BUNGY: ' + dias.length + ' días' + (diasRevisar ? ' (' + diasRevisar + ' en amarillo)' : ''));

  vaciarHoja(otros);
  otros.setFrozenRows(OTROS_CUADROS[0].headerRow);
  const partes = [];
  OTROS_CUADROS.forEach(function (cu) {
    const mias = filasOtros.filter(function (f) { return cuadroDeQue(f.que) === cu; }).sort(compararFilas);
    escribirCuadro(otros, cu, mias);
    const revisar = mias.filter(function (f) { return f.revisar; }).length;
    partes.push(cu.titulo + ' ' + mias.length + (revisar ? ' (' + revisar + ' en amarillo)' : ''));
  });
  rehacerResumen(otros, 'otros');
  hechos.push('OTROS: ' + partes.join(', '));

  const msg = hechos.join('\n');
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
  const m = text.match(/(?:ALQUILER|RESERVA|RECARGO DEMORA) (CS|CD|KS|KD|KT|K|MP|SUP)[- ]?\d/);
  const porCodigo = {
    CS: 'CARROS', CD: 'CARROS', KS: 'KAYAK', KD: 'KAYAK', KT: 'KAYAK', K: 'KARTING', MP: 'MONOPATÍN', SUP: 'SUP'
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
