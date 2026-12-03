export function decodeCsv(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

function delimiterFor(text) {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const character = text[i];
    if (character === '"') {
      if (quoted && text[i + 1] === '"') i += 1;
      else quoted = !quoted;
    } else if (!quoted && (character === '\r' || character === '\n')) break;
    else if (!quoted && Object.hasOwn(counts, character)) counts[character] += 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

export function parseCsv(input) {
  const text = String(input).replace(/^\uFEFF/, '');
  const delimiter = delimiterFor(text);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const pushRow = () => {
    row.push(field);
    if (row.some((cell) => cell.trim())) rows.push(row);
    row = [];
    field = '';
    closed = false;
  };
  for (let i = 0; i < text.length; i += 1) {
    const character = text[i];
    if (quoted) {
      if (character === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (character === '"') { quoted = false; closed = true; }
      else field += character;
    } else if (character === delimiter) {
      row.push(field);
      field = '';
      closed = false;
    } else if (character === '\r' || character === '\n') {
      if (character === '\r' && text[i + 1] === '\n') i += 1;
      pushRow();
    } else if (character === '"' && !field && !closed) {
      quoted = true;
    } else if (closed && !/\s/.test(character)) {
      throw new Error('Hay caracteres después de una celda entre comillas.');
    } else if (!closed) {
      if (character === '"') throw new Error('Hay comillas inválidas en el CSV.');
      field += character;
    }
  }
  if (quoted) throw new Error('Hay una celda entre comillas sin cerrar.');
  if (field || row.length || closed) pushRow();
  return { rows, delimiter };
}

function spreadsheetSafe(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /^[\t\r\n ]*[=+\-@]/.test(text) || text.startsWith("'") ? `'${text}` : text;
}

export function toCsv(rows, delimiter = ',') {
  if (![',', ';'].includes(delimiter)) throw new Error('Separador CSV inválido.');
  return rows.map((row) => row.map((value) => {
    const text = spreadsheetSafe(value);
    return /["\r\n]/.test(text) || text.includes(delimiter) || /^\s|\s$/.test(text)
      ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(delimiter)).join('\r\n') + '\r\n';
}
