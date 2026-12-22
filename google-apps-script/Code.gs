/**
 * Hoora - DA Team Dashboard
 * Google Apps Script Backend for Custom Public Request Form + Google Sheets Storage
 *
 * SETUP:
 * 1. Create or open your target Google Spreadsheet.
 * 2. Go to Extensions -> Apps Script.
 * 3. Replace all code in Code.gs with this file and Save.
 * 4. Open Project Settings -> Script Properties and add:
 *      - WEBHOOK_SECRET = <strong random secret matching GOOGLE_SHEETS_WEBHOOK_SECRET on the server>
 *      - WORKSHEET_NAME = Sheet1   (defaults to "Sheet1" for Forms_Responses)
 *      - SPREADSHEET_ID = <your Forms_Responses spreadsheet ID if using standalone script> (optional when bound to the sheet)
 * 5. Click Deploy -> New deployment -> Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone
 * 6. Copy the deployed Web App URL (https://script.google.com/macros/s/.../exec)
 *    and set GOOGLE_SHEETS_WEBAPP_URL and GOOGLE_SHEETS_WEBHOOK_SECRET in your server
 *    environment variables / Netlify Environment Variables.
 */

var DEFAULT_WORKSHEET_NAME = 'Sheet1';
var CONFIG_SHEET_NAME = '_FormConfig';
var METADATA_SHEET_NAME = '_RequestMeta';

var CORE_HEADERS = [
  'Name',
  'Email',
  'Request Title',
  'Requesting Team',
  'Request Category',
  'What is the primary use case?',
  'Related Link (If Applicable)',
  'Requirement Description',
  'Request ID',
  'Submission Date & Time',
  'Source',
  'Status',
  'Assigned To',
  'Assignment Date',
  'Last Updated',
  'Priority',
];

var CORE_FIELD_MAP = [
  { id: 'fld_name', header: 'Name' },
  { id: 'fld_email', header: 'Email' },
  { id: 'fld_title', header: 'Request Title' },
  { id: 'fld_team', header: 'Requesting Team' },
  { id: 'fld_category', header: 'Request Category' },
  { id: 'fld_use_case', header: 'What is the primary use case?' },
  { id: 'fld_link', header: 'Related Link (If Applicable)' },
  { id: 'fld_description', header: 'Requirement Description' },
];

function getProp_(key, fallback) {
  var val = PropertiesService.getScriptProperties().getProperty(key);
  return val && val.trim() ? val.trim() : fallback;
}

function getSpreadsheet_() {
  var id = getProp_('SPREADSHEET_ID', '');
  if (id) return SpreadsheetApp.openById(id);
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getWorksheetName_() {
  return getProp_('WORKSHEET_NAME', DEFAULT_WORKSHEET_NAME);
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function timingSafeEquals_(a, b) {
  var strA = String(a || '');
  var strB = String(b || '');
  if (!strA || strA.length !== strB.length) return false;
  var diff = 0;
  for (var i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function ensureRequestsSheet_() {
  var ss = getSpreadsheet_();
  var name = getWorksheetName_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, CORE_HEADERS.length).setValues([CORE_HEADERS]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, CORE_HEADERS.length).setFontWeight('bold');
  }
  return sheet;
}

function ensureMetaSheet_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(METADATA_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(METADATA_SHEET_NAME);
    sheet.getRange(1, 1, 1, 4).setValues([['Request ID', 'Idempotency Key', 'Metadata JSON', 'Last Updated Ms']]);
    sheet.hideSheet();
  }
  return sheet;
}

function ensureConfigSheet_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(CONFIG_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG_SHEET_NAME);
    sheet.getRange(1, 1, 1, 2).setValues([['Key', 'Value']]);
    sheet.hideSheet();
  }
  return sheet;
}

function getHeaderMap_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), CORE_HEADERS.length);
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });
  var map = {};
  for (var i = 0; i < headers.length; i++) {
    if (headers[i]) map[headers[i]] = i + 1;
  }
  return { headers: headers, map: map };
}

function ensureColumn_(sheet, headerInfo, headerName) {
  if (headerInfo.map[headerName]) return headerInfo.map[headerName];
  var nextCol = headerInfo.headers.length + 1;
  sheet.getRange(1, nextCol).setValue(headerName).setFontWeight('bold');
  headerInfo.headers.push(headerName);
  headerInfo.map[headerName] = nextCol;
  return nextCol;
}

function getFieldColumnMapping_() {
  var raw = getProp_('FIELD_COLUMN_MAP_JSON', '');
  var map = {};
  CORE_FIELD_MAP.forEach(function (entry) {
    map[entry.id] = entry.header;
  });
  if (raw) {
    try {
      var parsed = JSON.parse(raw);
      Object.keys(parsed).forEach(function (id) {
        if (!map[id] && parsed[id]) {
          map[id] = String(parsed[id]);
        }
      });
    } catch (e) {}
  }
  return map;
}

function saveFieldColumnMapping_(map) {
  PropertiesService.getScriptProperties().setProperty(
    'FIELD_COLUMN_MAP_JSON',
    JSON.stringify(map)
  );
}

function sanitizeCell_(val) {
  var s = String(val == null ? '' : val);
  // Mitigate spreadsheet formula injection while preserving plain text
  if (/^[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function unsanitizeCell_(val) {
  if (val instanceof Date) {
    return val.toISOString();
  }
  return String(val == null ? '' : val);
}

function readMetaIndex_(metaSheet) {
  var lastRow = metaSheet.getLastRow();
  var byRequestId = {};
  var byIdempotencyKey = {};
  if (lastRow < 2) {
    return { byRequestId: byRequestId, byIdempotencyKey: byIdempotencyKey };
  }
  var rows = metaSheet.getRange(2, 1, lastRow - 1, 4).getValues();
  for (var i = 0; i < rows.length; i++) {
    var reqId = String(rows[i][0] || '').trim();
    var idemKey = String(rows[i][1] || '').trim();
    var jsonStr = String(rows[i][2] || '{}');
    var updatedMs = Number(rows[i][3] || 0);
    var parsed = {};
    try {
      parsed = JSON.parse(jsonStr);
    } catch (e) {}
    if (reqId) {
      byRequestId[reqId] = { rowIndex: i + 2, idempotencyKey: idemKey, meta: parsed, updatedMs: updatedMs };
    }
    if (idemKey) {
      byIdempotencyKey[idemKey] = reqId;
    }
  }
  return { byRequestId: byRequestId, byIdempotencyKey: byIdempotencyKey };
}

function handlePing_() {
  var ss = getSpreadsheet_();
  var sheet = ensureRequestsSheet_();
  var headerInfo = getHeaderMap_(sheet);
  CORE_HEADERS.forEach(function (h) {
    ensureColumn_(sheet, headerInfo, h);
  });
  return {
    ok: true,
    spreadsheetId: ss.getId(),
    worksheetName: getWorksheetName_(),
    serverTimeMs: Date.now(),
  };
}

function handleGetFormConfig_() {
  var sheet = ensureConfigSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return { ok: true, config: null };
  }
  var rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() === 'public_form_config') {
      try {
        return { ok: true, config: JSON.parse(String(rows[i][1] || '')) };
      } catch (e) {
        return { ok: true, config: null };
      }
    }
  }
  return { ok: true, config: null };
}

function handleSaveFormConfig_(payload) {
  var config = payload.config;
  if (!config || !Array.isArray(config.fields)) {
    return { ok: false, error: 'Invalid form configuration.' };
  }
  var sheet = ensureConfigSheet_();
  var lastRow = sheet.getLastRow();
  var rowToWrite = -1;
  if (lastRow >= 2) {
    var keys = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0] || '').trim() === 'public_form_config') {
        rowToWrite = i + 2;
        break;
      }
    }
  }
  var serialized = JSON.stringify(config);
  if (rowToWrite > 0) {
    sheet.getRange(rowToWrite, 2).setValue(serialized);
  } else {
    sheet.appendRow(['public_form_config', serialized]);
  }

  // Register stable column headers for any newly added custom fields
  var reqSheet = ensureRequestsSheet_();
  var headerInfo = getHeaderMap_(reqSheet);
  var colMap = getFieldColumnMapping_();
  config.fields.forEach(function (f) {
    if (!colMap[f.id]) {
      var candidate = f.sheetColumnHeader || (f.label + ' [' + f.id + ']');
      colMap[f.id] = candidate;
      ensureColumn_(reqSheet, headerInfo, candidate);
    }
  });
  saveFieldColumnMapping_(colMap);
  return { ok: true, config: config };
}

function handleSubmitRequest_(payload) {
  var reqId = String(payload.requestId || '').trim();
  var idempotencyKey = String(payload.idempotencyKey || '').trim();
  if (!reqId) {
    return { ok: false, error: 'Missing requestId.' };
  }

  var reqSheet = ensureRequestsSheet_();
  var metaSheet = ensureMetaSheet_();
  var metaIndex = readMetaIndex_(metaSheet);

  if (idempotencyKey && metaIndex.byIdempotencyKey[idempotencyKey]) {
    return {
      ok: true,
      deduplicated: true,
      requestId: metaIndex.byIdempotencyKey[idempotencyKey],
    };
  }
  if (metaIndex.byRequestId[reqId]) {
    return {
      ok: true,
      deduplicated: true,
      requestId: reqId,
    };
  }

  var headerInfo = getHeaderMap_(reqSheet);
  var colMap = getFieldColumnMapping_();
  var values = payload.values || {};
  var fieldLabels = payload.fieldLabels || {};
  var submittedAtMs = Number(payload.submittedAtMs || Date.now());
  var submittedIso = new Date(submittedAtMs).toISOString();

  // Ensure standard columns exist
  CORE_HEADERS.forEach(function (h) {
    ensureColumn_(reqSheet, headerInfo, h);
  });

  // Ensure dynamic columns exist for any custom fields submitted
  var mapChanged = false;
  Object.keys(values).forEach(function (fieldId) {
    if (!colMap[fieldId]) {
      var label = String(fieldLabels[fieldId] || fieldId).trim();
      colMap[fieldId] = label + ' [' + fieldId + ']';
      mapChanged = true;
    }
    ensureColumn_(reqSheet, headerInfo, colMap[fieldId]);
  });
  if (mapChanged) {
    saveFieldColumnMapping_(colMap);
  }

  var row = new Array(headerInfo.headers.length).fill('');
  function setCell(headerName, value) {
    var col = headerInfo.map[headerName];
    if (col) row[col - 1] = sanitizeCell_(value);
  }

  setCell('Request ID', reqId);
  setCell('Submission Date & Time', submittedIso);
  setCell('Name', values.fld_name || payload.name || '');
  setCell('Email', values.fld_email || payload.email || '');
  setCell('Request Title', values.fld_title || payload.title || '');
  setCell('Requesting Team', values.fld_team || payload.requestingTeam || '');
  setCell('Request Category', values.fld_category || payload.requestCategory || '');
  setCell('What is the primary use case?', values.fld_use_case || payload.primaryUseCase || '');
  setCell('Related Link (If Applicable)', values.fld_link || payload.relatedLink || '');
  setCell('Requirement Description', values.fld_description || payload.description || '');
  setCell('Source', 'Public Request Form');
  setCell('Status', 'New / Unassigned');
  setCell('Assigned To', '');
  setCell('Assignment Date', '');
  setCell('Last Updated', submittedIso);

  Object.keys(values).forEach(function (fieldId) {
    var headerName = colMap[fieldId];
    if (headerName) {
      setCell(headerName, values[fieldId]);
    }
  });

  reqSheet.appendRow(row);

  var metaObj = {
    submittedAtMs: submittedAtMs,
    values: values,
    fieldLabels: fieldLabels,
    status: 'new_unassigned',
    priority: 'medium',
    assignedToId: '',
    assignedToName: '',
    assignmentDateMs: 0,
    lastUpdatedMs: submittedAtMs,
    internalInstructions: '',
    internalComments: [],
    updateNote: '',
    delayReason: '',
    improvementNote: '',
    completedAtMs: 0,
    tatLabel: '1 Day',
    tatDeadlineMs: submittedAtMs + 24 * 3600000,
  };
  metaSheet.appendRow([reqId, idempotencyKey, JSON.stringify(metaObj), submittedAtMs]);

  return { ok: true, deduplicated: false, requestId: reqId, submittedAtMs: submittedAtMs };
}

function statusToSheetLabel_(status) {
  var map = {
    new_unassigned: 'New / Unassigned',
    allotted: 'Approved / Allotted',
    approved: 'Approved / Assigned',
    in_progress: 'In Progress',
    pending: 'Pending',
    completed: 'Completed',
    cancelled: 'Cancelled',
    rejected: 'Rejected',
    pending_approval: 'Pending Approval',
  };
  return map[status] || status || 'New / Unassigned';
}

function handleListRequests_() {
  var reqSheet = ensureRequestsSheet_();
  var metaSheet = ensureMetaSheet_();
  var lastRow = reqSheet.getLastRow();
  if (lastRow < 2) {
    return {
      ok: true,
      spreadsheetId: getSpreadsheet_().getId(),
      worksheetName: getWorksheetName_(),
      requests: [],
    };
  }

  var headerInfo = getHeaderMap_(reqSheet);
  var colMap = getFieldColumnMapping_();
  var reverseColMap = {};
  Object.keys(colMap).forEach(function (fieldId) {
    reverseColMap[colMap[fieldId]] = fieldId;
  });

  var metaIndex = readMetaIndex_(metaSheet);
  var rows = reqSheet.getRange(2, 1, lastRow - 1, headerInfo.headers.length).getValues();
  var requests = [];

  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    function getCell(headerName) {
      var col = headerInfo.map[headerName];
      return col ? unsanitizeCell_(row[col - 1]).trim() : '';
    }
    var reqId = getCell('Request ID');
    if (!reqId) continue;

    var metaEntry = metaIndex.byRequestId[reqId];
    var meta = metaEntry ? metaEntry.meta : {};
    var submittedRaw = getCell('Submission Date & Time');
    var parsedSub = Date.parse(submittedRaw);
    var submittedAtMs = Number(meta.submittedAtMs || (!isNaN(parsedSub) ? parsedSub : Date.now()));

    var values = {};
    if (meta.values && typeof meta.values === 'object') {
      Object.keys(meta.values).forEach(function (k) {
        values[k] = String(meta.values[k] == null ? '' : meta.values[k]);
      });
    }
    headerInfo.headers.forEach(function (h, idx) {
      var fid = reverseColMap[h];
      if (fid && values[fid] === undefined) {
        values[fid] = unsanitizeCell_(row[idx]).trim();
      }
    });

    var updatedRaw = getCell('Last Updated');
    var parsedUpd = Date.parse(updatedRaw);
    var lastUpdatedMs = Number(meta.lastUpdatedMs || (!isNaN(parsedUpd) ? parsedUpd : submittedAtMs));

    requests.push({
      requestId: reqId,
      submittedAtMs: submittedAtMs,
      values: values,
      fieldLabels: meta.fieldLabels || {},
      name: getCell('Name') || values.fld_name || '',
      email: getCell('Email') || values.fld_email || '',
      title: getCell('Request Title') || values.fld_title || '',
      requestingTeam: getCell('Requesting Team') || values.fld_team || '',
      requestCategory: getCell('Request Category') || values.fld_category || '',
      primaryUseCase: getCell('What is the primary use case?') || values.fld_use_case || '',
      relatedLink: getCell('Related Link (If Applicable)') || values.fld_link || '',
      description: getCell('Requirement Description') || values.fld_description || '',
      source: 'Public Request Form',
      status: meta.status || (getCell('Assigned To') ? 'allotted' : 'new_unassigned'),
      priority: (getCell('Priority') || meta.priority || 'medium').toLowerCase(),
      assignedToId: meta.assignedToId || '',
      assignedToName: getCell('Assigned To') || meta.assignedToName || '',
      assignmentDateMs: Number(meta.assignmentDateMs || 0),
      lastUpdatedMs: lastUpdatedMs,
      internalInstructions: meta.internalInstructions || '',
      internalComments: Array.isArray(meta.internalComments) ? meta.internalComments : [],
      updateNote: meta.updateNote || '',
      delayReason: meta.delayReason || '',
      improvementNote: meta.improvementNote || '',
      completedAtMs: Number(meta.completedAtMs || 0),
      tatLabel: meta.tatLabel || (meta.priority === 'high' ? '4 Hours' : '1 Day'),
      tatDeadlineMs: Number(meta.tatDeadlineMs || submittedAtMs + 24 * 3600000),
    });
  }

  requests.sort(function (a, b) {
    return b.submittedAtMs - a.submittedAtMs;
  });

  return {
    ok: true,
    spreadsheetId: getSpreadsheet_().getId(),
    worksheetName: getWorksheetName_(),
    requests: requests,
  };
}

function handleUpdateRequest_(payload) {
  var reqId = String(payload.requestId || '').trim();
  if (!reqId) return { ok: false, error: 'Missing requestId.' };

  var reqSheet = ensureRequestsSheet_();
  var metaSheet = ensureMetaSheet_();
  var lastRow = reqSheet.getLastRow();
  if (lastRow < 2) return { ok: false, error: 'Request not found in Google Sheet.' };

  var headerInfo = getHeaderMap_(reqSheet);
  var reqIdCol = headerInfo.map['Request ID'];
  if (!reqIdCol) return { ok: false, error: 'Missing Request ID column.' };

  var ids = reqSheet.getRange(2, reqIdCol, lastRow - 1, 1).getValues();
  var targetRow = -1;
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim() === reqId) {
      targetRow = i + 2;
      break;
    }
  }
  if (targetRow === -1) return { ok: false, error: 'Request ID not found in Google Sheet.' };

  var metaIndex = readMetaIndex_(metaSheet);
  var metaEntry = metaIndex.byRequestId[reqId];
  var meta = metaEntry ? metaEntry.meta : {};
  var expectedUpdatedMs = Number(payload.expectedLastUpdatedMs || 0);
  var currentUpdatedMs = Number(meta.lastUpdatedMs || 0);

  if (expectedUpdatedMs > 0 && currentUpdatedMs > expectedUpdatedMs) {
    return {
      ok: false,
      conflict: true,
      error: 'A newer update already exists in Google Sheets. Please refresh and try again.',
    };
  }

  var patch = payload.patch || {};
  var nowMs = Date.now();
  var nowIso = new Date(nowMs).toISOString();

  if (patch.status !== undefined) meta.status = String(patch.status);
  if (patch.priority !== undefined) meta.priority = String(patch.priority);
  if (patch.assignedToId !== undefined) meta.assignedToId = String(patch.assignedToId);
  if (patch.assignedToName !== undefined) meta.assignedToName = String(patch.assignedToName);
  if (patch.assignmentDateMs !== undefined) meta.assignmentDateMs = Number(patch.assignmentDateMs || 0);
  if (patch.internalInstructions !== undefined) meta.internalInstructions = String(patch.internalInstructions);
  if (patch.updateNote !== undefined) meta.updateNote = String(patch.updateNote);
  if (patch.delayReason !== undefined) meta.delayReason = String(patch.delayReason);
  if (patch.improvementNote !== undefined) meta.improvementNote = String(patch.improvementNote);
  if (patch.completedAtMs !== undefined) meta.completedAtMs = Number(patch.completedAtMs || 0);
  if (patch.tatLabel !== undefined) meta.tatLabel = String(patch.tatLabel);
  if (patch.tatDeadlineMs !== undefined) meta.tatDeadlineMs = Number(patch.tatDeadlineMs || 0);
  if (patch.newComment && typeof patch.newComment === 'object') {
    if (!Array.isArray(meta.internalComments)) meta.internalComments = [];
    meta.internalComments.push(patch.newComment);
  }
  meta.lastUpdatedMs = nowMs;

  // Two-way sync back to visible sheet columns
  var statusCol = ensureColumn_(reqSheet, headerInfo, 'Status');
  var assignedCol = ensureColumn_(reqSheet, headerInfo, 'Assigned To');
  var assignDateCol = ensureColumn_(reqSheet, headerInfo, 'Assignment Date');
  var lastUpdatedCol = ensureColumn_(reqSheet, headerInfo, 'Last Updated');
  var priorityCol = ensureColumn_(reqSheet, headerInfo, 'Priority');

  reqSheet.getRange(targetRow, statusCol).setValue(sanitizeCell_(statusToSheetLabel_(meta.status)));
  reqSheet.getRange(targetRow, assignedCol).setValue(sanitizeCell_(meta.assignedToName || ''));
  reqSheet
    .getRange(targetRow, assignDateCol)
    .setValue(meta.assignmentDateMs ? new Date(meta.assignmentDateMs).toISOString() : '');
  reqSheet.getRange(targetRow, lastUpdatedCol).setValue(nowIso);
  reqSheet.getRange(targetRow, priorityCol).setValue(sanitizeCell_(meta.priority || 'medium'));

  if (metaEntry) {
    metaSheet.getRange(metaEntry.rowIndex, 3).setValue(JSON.stringify(meta));
    metaSheet.getRange(metaEntry.rowIndex, 4).setValue(nowMs);
  } else {
    metaSheet.appendRow([reqId, '', JSON.stringify(meta), nowMs]);
  }

  return { ok: true, requestId: reqId, lastUpdatedMs: nowMs };
}

function doPost(e) {
  var expectedSecret = getProp_('WEBHOOK_SECRET', '');
  if (!expectedSecret) {
    return jsonOut_({ ok: false, error: 'Apps Script WEBHOOK_SECRET property is not set.' });
  }

  var body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonOut_({ ok: false, error: 'Invalid JSON body.' });
  }

  if (!timingSafeEquals_(body.secret, expectedSecret)) {
    return jsonOut_({ ok: false, error: 'Unauthorized request.' });
  }

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    var action = String(body.action || '');
    if (action === 'ping') return jsonOut_(handlePing_());
    if (action === 'getFormConfig') return jsonOut_(handleGetFormConfig_());
    if (action === 'saveFormConfig') return jsonOut_(handleSaveFormConfig_(body));
    if (action === 'submitRequest') return jsonOut_(handleSubmitRequest_(body));
    if (action === 'listRequests') return jsonOut_(handleListRequests_());
    if (action === 'updateRequest') return jsonOut_(handleUpdateRequest_(body));
    return jsonOut_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (e2) {}
  }
}

function doGet() {
  return jsonOut_({
    ok: true,
    service: 'Hoora DA Team Public Request Form - Google Sheets Bridge',
  });
}
