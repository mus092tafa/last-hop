// Just enough PostgreSQL for the levels: small tables, and pg_dump of them.

interface Table { cols: { name: string; type: string }[]; rows: string[][]; index?: Set<string> }
export type Database = Map<string, Table>;
type Answer = { output: string; exitCode: number };

const values = (s: string) => [...s.matchAll(/'((?:[^']|'')*)'|([^,\s]+)/g)].map((m) => (m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2]));

const print = (cols: string[], rows: string[][]) => {
  const width = cols.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
  const numeric = cols.map((_, i) => rows.length > 0 && rows.every((r) => /^-?\d+$/.test(r[i])));
  const middle = (c: string, w: number) => ' '.repeat(Math.floor((w - c.length) / 2)) + c + ' '.repeat(Math.ceil((w - c.length) / 2));
  return `${cols.map((c, i) => ` ${middle(c, width[i])} `).join('|')}\n${width.map((w) => '-'.repeat(w + 2)).join('+')}\n` +
    rows.map((r) => `${r.map((v, i) => ` ${numeric[i] ? v.padStart(width[i]) : v.padEnd(width[i])} `).join('|').trimEnd()}\n`).join('') + `(${rows.length} row${rows.length === 1 ? '' : 's'})\n\n`;
};

/** Tables after a failed transaction are put back. */
const copy = (db: Database): Database => new Map([...db].map(([k, t]) => [k, { cols: [...t.cols], index: new Set(t.index), rows: t.rows.map((r) => [...r]) }]));
const restore = (db: Database, old: Database) => { db.clear(); for (const [k, t] of old) db.set(k, t); };
const prepared = new WeakMap<Database, Map<string, string>>();

/** `together`: psql -c sends everything as one piece, and that succeeds or fails as a whole. */
export function sql(db: Database, text: string, together = false): Answer {
  text = text.replace(/('(?:[^']|'')*')|--.*$/gm, (_, quoted: string) => quoted ?? '');
  let before = copy(db);
  let open = together;
  let output = '';
  let exitCode = 0;
  for (const raw of text.match(/(?:'[^']*'|[^;'])+/g) ?? []) {
    const q = raw.replace(/^\s*(--.*\n\s*)*/, '').trim();
    if (!q || /^SET\b/i.test(q)) continue;
    if (/^(begin|start transaction|commit|rollback)$/i.test(q)) {
      const word = q.split(' ')[0].toUpperCase();
      if (word === 'ROLLBACK') restore(db, before);
      before = copy(db);
      open = word === 'BEGIN' || word === 'START' || together;
      output += `${word === 'START' ? 'START TRANSACTION' : word}\n`;
      continue;
    }
    const a = one(db, q);
    output += a.output;
    exitCode = a.exitCode;
    if (a.exitCode && open) { restore(db, before); break; }
  }
  return { output, exitCode };
}

/** WHERE: comparisons with AND and OR (AND binds stronger). A text means: this column doesn't exist. */
function where(t: Table, text?: string): ((r: string[]) => boolean) | string {
  if (!text) return () => true;
  const w = text.match(/'(?:[^']|'')*'|<=|>=|<>|!=|[=<>]|[^\s=<>!']+/g) ?? [];
  const value = (x: string): ((r: string[]) => string) | string => {
    if (x?.startsWith("'")) return () => x.slice(1, -1).replace(/''/g, "'");
    if (/^-?\d+$/.test(x)) return () => x;
    const at = t.cols.findIndex((c) => c.name === x);
    return at < 0 ? `column "${x}" does not exist` : (r) => r[at];
  };
  const any: ((r: string[]) => boolean)[][] = [[]];
  for (let i = 0; i < w.length; i += 4) {
    const [a, b] = [value(w[i]), value(w[i + 2])];
    if (typeof a === 'string') return a;
    if (typeof b === 'string') return b;
    const op = w[i + 1];
    any[any.length - 1].push((r) => {
      const [x, y] = [a(r), b(r)];
      const d = Number(x) - Number(y);
      return op === '=' ? x === y : op === '<>' || op === '!=' ? x !== y : op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0;
    });
    if (/^or$/i.test(w[i + 3] ?? '')) any.push([]);
  }
  return (r) => any.some((all) => all.every((f) => f(r)));
}

function one(db: Database, q: string): Answer {
  const ok = (output: string): Answer => ({ output, exitCode: 0 });
  const bad = (msg: string): Answer => ({ output: `ERROR:  ${msg}\n`, exitCode: 1 });
  const missing = (t: string) => bad(`relation "${t}" does not exist`);
  let m = q.match(/^create\s+table\s+(?:public\.)?(\w+)\s*\(([\s\S]+)\)$/i);
  if (m) {
    if (db.has(m[1])) return bad(`relation "${m[1]}" already exists`);
    db.set(m[1], { cols: m[2].split(',').map((c) => { const [name, ...type] = c.trim().split(/\s+/); return { name, type: type.join(' ') }; }), rows: [] });
    return ok('CREATE TABLE\n');
  }
  // CREATE TABLE phone AS SELECT n AS id, 'name' || n AS name FROM generate_series(1, 20000) n
  m = q.match(/^create\s+table\s+(\w+)\s+as\s+select\s+n\s+as\s+(\w+)\s*,\s*'([^']*)'\s*\|\|\s*n\s+as\s+(\w+)\s+from\s+generate_series\(1,\s*(\d+)\)\s+n$/i);
  if (m) {
    if (db.has(m[1])) return bad(`relation "${m[1]}" already exists`);
    const n = Math.min(Number(m[5]), 50000);
    db.set(m[1], { cols: [{ name: m[2], type: 'integer' }, { name: m[4], type: 'text' }], rows: Array.from({ length: n }, (_, i) => [String(i + 1), `${m![3]}${i + 1}`]) });
    return ok(`SELECT ${n}\n`);
  }
  m = q.match(/^create\s+index\s+on\s+(\w+)\s*\((\w+)\)$/i);
  if (m) {
    const t = db.get(m[1]);
    if (!t) return missing(m[1]);
    (t.index ??= new Set()).add(m[2]);
    return ok('CREATE INDEX\n');
  }
  if (/^analyze\b/i.test(q)) return ok('ANALYZE\n');
  if (/^show\s+max_connections$/i.test(q)) return ok(print(['max_connections'], [['100']]));
  m = q.match(/^explain\s+select\s+[\s\S]+?\s+from\s+(\w+)(?:\s+where\s+(\w+)\s*=\s*('[^']*'|\d+))?$/i);
  if (m) {
    const t = db.get(m[1]);
    if (!t) return missing(m[1]);
    const type = t.cols.find((c) => c.name === m![2])?.type === 'text' ? '::text' : '';
    const plan = m[2] && t.index?.has(m[2]) ? [`Index Scan using ${m[1]}_${m[2]}_idx on ${m[1]}  (cost=0.29..8.30 rows=1 width=13)`, `  Index Cond: (${m[2]} = ${m[3]}${type})`] : [`Seq Scan on ${m[1]}  (cost=0.00..${(t.rows.length * 0.0179).toFixed(2)} rows=${m[2] ? 1 : t.rows.length} width=13)`, ...(m[2] ? [`  Filter: (${m[2]} = ${m[3]}${type})`] : [])];
    return ok(print(['QUERY PLAN'], plan.map((l) => [l])));
  }
  m = q.match(/^alter\s+table\s+(\w+)\s+(?:add\s+column\s+(\w+)\s+(\w+)(?:\s+default\s+('[^']*'|\S+))?|rename\s+column\s+(\w+)\s+to\s+(\w+)|drop\s+column\s+(\w+))$/i);
  if (m) {
    const t = db.get(m[1]);
    if (!t) return missing(m[1]);
    const old = m[5] ?? m[7];
    const at = t.cols.findIndex((c) => c.name === old);
    if (old && at < 0) return bad(`column "${old}" ${m[7] ? `of relation "${m[1]}" ` : ''}does not exist`);
    if (m[2]) {
      if (t.cols.some((c) => c.name === m![2])) return bad(`column "${m[2]}" of relation "${m[1]}" already exists`);
      t.cols.push({ name: m[2], type: m[3] });
      for (const r of t.rows) r.push((m[4] ?? '').replace(/^'|'$/g, ''));
    } else if (m[5]) t.cols[at] = { ...t.cols[at], name: m[6] };
    else { t.cols.splice(at, 1); for (const r of t.rows) r.splice(at, 1); }
    return ok('ALTER TABLE\n');
  }
  m = q.match(/^insert\s+into\s+(?:public\.)?(\w+)\s+values\s*([\s\S]+)$/i);
  if (m) {
    const t = db.get(m[1]);
    if (!t) return missing(m[1]);
    const rows = [...m[2].matchAll(/\(((?:'[^']*'|[^)'])*)\)/g)].map((r) => values(r[1]));
    if (rows.some((r) => r.length !== t.cols.length)) return bad('INSERT has a different number of values than the table has columns');
    // UNIQUE: no value twice.
    for (const [i, c] of t.cols.entries()) {
      if (!/\bunique\b/i.test(c.type)) continue;
      const twice = rows.find((r, k) => t.rows.some((x) => x[i] === r[i]) || rows.findIndex((x) => x[i] === r[i]) < k);
      if (twice) return bad(`duplicate key value violates unique constraint "${m[1]}_${c.name}_key"\nDETAIL:  Key (${c.name})=(${twice[i]}) already exists.`);
    }
    t.rows.push(...rows);
    return ok(`INSERT 0 ${rows.length}\n`);
  }
  m = q.match(/^drop\s+table\s+(?:public\.)?(\w+)$/i);
  if (m) return db.delete(m[1]) ? ok('DROP TABLE\n') : bad(`table "${m[1]}" does not exist`);
  m = q.match(/^prepare\s+(\w+)(?:\s*\([^)]*\))?\s+as\s+([\s\S]+)$/i);
  if (m) {
    if (!prepared.has(db)) prepared.set(db, new Map());
    prepared.get(db)!.set(m[1], m[2]);
    return ok('PREPARE\n');
  }
  m = q.match(/^execute\s+(\w+)\s*\(([\s\S]*)\)$/i);
  if (m) {
    const plan = prepared.get(db)?.get(m[1]);
    if (!plan) return bad(`prepared statement "${m[1]}" does not exist`);
    const v = values(m[2]);
    return one(db, plan.replace(/\$(\d+)/g, (_, n: string) => `'${(v[Number(n) - 1] ?? '').replace(/'/g, "''")}'`));
  }
  m = q.match(/^update\s+(?:public\.)?(\w+)\s+set\s+(\w+)\s*=\s*([\s\S]+?)(?:\s+where\s+([\s\S]+))?$/i);
  if (m) {
    const t = db.get(m[1]);
    if (!t) return missing(m[1]);
    const at = t.cols.findIndex((c) => c.name === m![2]);
    if (at < 0) return bad(`column "${m[2]}" of relation "${m[1]}" does not exist`);
    const test = where(t, m[4]);
    if (typeof test === 'string') return bad(test);
    const hit = t.rows.filter(test);
    const other = t.cols.findIndex((c) => c.name === m![3].trim());
    if (other >= 0) { for (const r of hit) r[at] = r[other]; return ok(`UPDATE ${hit.length}\n`); }
    const sum = m[3].match(/^(\w+)\s*([-+])\s*(\d+)$/);
    const from = sum ? t.cols.findIndex((c) => c.name === sum[1]) : -1;
    for (const r of hit) r[at] = sum && from >= 0 ? String(Number(r[from]) + (sum[2] === '-' ? -1 : 1) * Number(sum[3])) : values(m[3])[0];
    return ok(`UPDATE ${hit.length}\n`);
  }
  m = q.match(/^(select\s+([\s\S]+?)|delete)\s+from\s+(?:public\.)?(\w+)(?:\s+where\s+([\s\S]+?))?(?:\s+order\s+by\s+(\w+)(\s+desc)?)?(?:\s+limit\s+(\d+))?(?:\s+offset\s+(\d+))?$/i);
  if (m) {
    const t = db.get(m[3]);
    if (!t) return missing(m[3]);
    const test = where(t, m[4]);
    if (typeof test === 'string') return bad(test);
    const hit = t.rows.filter(test);
    const by = t.cols.findIndex((c) => c.name === m![5]);
    if (by >= 0) hit.sort((a, b) => (Number(a[by]) - Number(b[by]) || a[by].localeCompare(b[by])) * (m![6] ? -1 : 1));
    if (/^delete/i.test(q)) {
      t.rows = t.rows.filter((r) => !hit.includes(r));
      return ok(`DELETE ${hit.length}\n`);
    }
    if (/^count\(\*\)$/i.test(m[2])) return ok(print(['count'], [[String(hit.length)]]));
    const total = m[2].match(/^sum\((\w+)\)$/i);
    if (total) return ok(print(['sum'], [[String(hit.reduce((n, r) => n + Number(r[t.cols.findIndex((c) => c.name === total[1])]), 0))]]));
    const cols = m[2].trim() === '*' ? t.cols.map((c) => c.name) : m[2].split(',').map((c) => c.trim());
    const index = cols.map((c) => t.cols.findIndex((x) => x.name === c));
    if (index.includes(-1)) return bad(`column "${cols[index.indexOf(-1)]}" does not exist`);
    return ok(print(cols, hit.slice(Number(m[8] ?? 0), m[7] ? Number(m[8] ?? 0) + Number(m[7]) : undefined).map((r) => index.map((i) => r[i]))));
  }
  m = q.match(/^select\s+(-?\d+)$/i);
  if (m) return ok(print(['?column?'], [[m[1]]]));
  return bad('the simulator only knows simple CREATE TABLE, INSERT INTO … VALUES, SELECT … FROM … WHERE x = y, UPDATE … SET, BEGIN and COMMIT, DELETE FROM and DROP TABLE');
}

/** What pg_dump writes (the real one uses COPY; `--inserts` gives lines like these). */
export const dump = (db: Database) =>
  `--\n-- PostgreSQL database dump\n--\n\nSET client_encoding = 'UTF8';\n\n` +
  [...db].map(([name, t]) => `CREATE TABLE public.${name} (\n${t.cols.map((c) => `    ${c.name} ${c.type}`).join(',\n')}\n);\n\n${t.rows.map((r) => `INSERT INTO public.${name} VALUES (${r.map((v) => (/^-?\d+$/.test(v) ? v : `'${v.replace(/'/g, "''")}'`)).join(', ')});\n`).join('')}\n`).join('') +
  '--\n-- PostgreSQL database dump complete\n--\n';
