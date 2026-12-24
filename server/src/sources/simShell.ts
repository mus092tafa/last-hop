// Text tools for the simulator: enough of a shell for reading logs and small config files.

import { createHash } from 'node:crypto';
import { dropCache } from './simNginx.ts';
/** Splits a command line at `sep` characters that aren't quoted. */
export function splitOutside(line: string, sep: string): string[] {
  const out = [''];
  let quote = '';
  for (const c of line) {
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    if (c === sep && !quote) out.push('');
    else out[out.length - 1] += c;
  }
  return out;
}

export const words = (line: string) =>
  [...line.matchAll(/(?:"([^"]*)"|'([^']*)'|([^\s"']+))+/g)].map((m) => m[0].replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b));

export interface Pipeline {
  stages: string[];
  /** Output goes to this file instead of the screen. */
  file?: string;
  append?: boolean;
}

export function parsePipeline(line: string): Pipeline {
  const stages = splitOutside(line, '|').map((s) => s.trim().replace(/^sudo\s+/, ''));
  // `2>/dev/null` and `2>&1` change nothing here.
  const last = stages.length - 1;
  stages[last] = stages[last].replace(/\s*2>\s*(&1|\/dev\/null)/g, '');
  const parts = splitOutside(stages[last], '>');
  if (parts.length === 1) return { stages };
  stages[last] = parts[0].trim();
  return { stages, file: parts[parts.length - 1].trim(), append: parts.length > 2 };
}

export const TEXT_TOOLS = new Set(['cat', 'tail', 'head', 'grep', 'wc', 'sort', 'uniq', 'cut', 'awk', 'sed', 'tee', 'base64', 'echo', 'cp', 'ls', 'less', 'printf', 'sha256sum', 'rm', 'mv', 'mkdir', 'diff', 'tr', 'od']);

/** sed's older pattern language: ( ) { } + ? | and a $ in the middle are ordinary characters. */
const basic = (p: string, flags = '') => new RegExp(p.replace(/\\?[(){}+?|]|\$(?!$)|(?<=[^[(|\\])\^/g, (c) => (c.length > 1 ? c[1] : `\\${c}`)), flags);

type Out = { output: string; exitCode: number };

/** Runs one text tool. `input` is what came through the pipe (null: nothing). */
export function textTool(line: string, input: string | null, files: Map<string, string>): Out {
  const [cmd, ...args] = words(line);
  const ok = (output: string): Out => ({ output, exitCode: 0 });
  const bad = (msg: string, exitCode = 1): Out => ({ output: `${cmd}: ${msg}\n`, exitCode });
  const flags = args.filter((a) => /^-./.test(a));
  const has = (c: string) => flags.some((f) => !f.startsWith('--') && f.includes(c));
  const rest = args.filter((a) => !/^-./.test(a));
  const lines = (s: string) => (s ? s.replace(/\n$/, '').split('\n') : []);
  const text = (l: string[]) => l.map((x) => `${x}\n`).join('');
  const read = (names: string[]): string | Out => {
    if (!names.length) return input ?? bad('the simulator needs a file name here');
    let s = '';
    for (const n of names) {
      if (!files.has(n)) return bad(`${n}: No such file or directory`);
      s += files.get(n);
    }
    return s;
  };

  switch (cmd) {
    case 'echo': return ok(`${args.filter((a) => a !== '-n').join(' ')}${args[0] === '-n' ? '' : '\n'}`);
    case 'od': {
      const s = read(rest.filter((r) => r !== 'n'));
      return typeof s !== 'string' ? s : ok(`${[...Buffer.from(s)].map((b) => ` ${b.toString(16).padStart(2, '0')}`).join('')}\n`);
    }
    case 'printf': return ok((args[0] ?? '').replace(/\\([\\nrt"])/g, (_, c: string) => ({ n: '\n', r: '\r', t: '\t' })[c] ?? c).replace(/%(0?\d*)([xds])/g, ((i) => (_: string, w: string, k: string) => { const v = args[++i] ?? ''; return (k === 'x' ? Number(v).toString(16) : k === 'd' ? String(Number(v)) : v).padStart(Number(w) || 0, w.startsWith('0') ? '0' : ' '); })(0)));
    case 'ls': {
      const dir = (rest[0] ?? '/home/dev').replace(/\/$/, '');
      if (files.has(dir)) return ok(`${dir}\n`);
      const names = [...new Set([...files.keys()].filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1).split('/')[0]))];
      return names.length || dir === '/home/dev' ? ok(text(names.sort())) : bad(`cannot access '${dir}': No such file or directory`, 2);
    }
    case 'cp': {
      const s = read(rest.slice(0, 1));
      if (typeof s !== 'string') return s;
      if (!rest[1]) return bad('missing destination file');
      files.set(rest[1], s);
      return ok('');
    }
    case 'rm':
      if (rest.some((f) => f.startsWith('/var/lib/nginx'))) dropCache(files);
      for (const f of rest) files.delete(f);
      return ok('');
    case 'diff': {
      const [a, b] = rest.map((f) => files.get(f));
      if (a === undefined || b === undefined) return bad(`${a === undefined ? rest[0] : rest[1]}: No such file or directory`, 2);
      const [x, y] = [lines(a), lines(b)];
      // Longest common part, then the pieces between, like the real diff.
      const len = Array.from({ length: x.length + 1 }, () => Array<number>(y.length + 1).fill(0));
      for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) len[i][j] = x[i] === y[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
      const out: string[] = [];
      const range = (from: number, to: number) => (to - from > 1 ? `${from + 1},${to}` : `${to}`);
      for (let i = 0, j = 0; i < x.length || j < y.length;) {
        if (i < x.length && x[i] === y[j]) { i++; j++; continue; }
        const [i0, j0] = [i, j];
        while ((i < x.length || j < y.length) && !(i < x.length && j < y.length && x[i] === y[j])) {
          if (j >= y.length || (i < x.length && len[i + 1][j] >= len[i][j + 1])) i++;
          else j++;
        }
        out.push(`${range(i0, i)}${i === i0 ? 'a' : j === j0 ? 'd' : 'c'}${range(j0, j)}`, ...x.slice(i0, i).map((l) => `< ${l}`), ...(i > i0 && j > j0 ? ['---'] : []), ...y.slice(j0, j).map((l) => `> ${l}`));
      }
      return { output: text(out), exitCode: out.length ? 1 : 0 };
    }
    case 'mkdir': return ok('');
    case 'tr': {
      const s = read([]);
      if (typeof s !== 'string') return s;
      const plain = (x = '') => x.replace(/\\n/g, '\n').replace(/([a-z])-([a-z])/gi, (_, a: string, b: string) => Array.from({ length: b.charCodeAt(0) - a.charCodeAt(0) + 1 }, (_x, i) => String.fromCharCode(a.charCodeAt(0) + i)).join(''));
      const [from, to] = [plain(rest[0]), plain(rest[1])];
      return ok([...s].map((c) => { const i = from.indexOf(c); return i < 0 ? c : has('d') ? '' : to[Math.min(i, to.length - 1)] ?? c; }).join(''));
    }
    case 'mv': {
      const s = read(rest.slice(0, 1));
      if (typeof s !== 'string') return s;
      files.delete(rest[0]);
      files.set(rest[1], s);
      return ok('');
    }
    case 'sha256sum': {
      if (!rest.length) return ok(`${createHash('sha256').update(input ?? '').digest('hex')}  -\n`);
      const sums = rest.map((f) => [f, files.get(f)] as const);
      const gone = sums.find(([, s]) => s === undefined);
      if (gone) return bad(`${gone[0]}: No such file or directory`);
      return ok(sums.map(([f, s]) => `${createHash('sha256').update(s!).digest('hex')}  ${f}\n`).join(''));
    }
    case 'tee': {
      for (const f of rest) files.set(f, (has('a') ? files.get(f) ?? '' : '') + (input ?? ''));
      return ok(input ?? '');
    }
    case 'cat': case 'less': case 'wc': case 'uniq': case 'sort': {
      const s = read(rest.filter((r) => cmd !== 'sort' || args[args.indexOf(r) - 1] !== '-k'));
      if (typeof s !== 'string') return s;
      const l = lines(s);
      const key = Number(args.map((a, i) => (a === '-k' ? args[i + 1] : a.match(/^-k(\d+)/)?.[1])).find(Boolean) ?? 0);
      if (cmd === 'wc') return ok(`${has('l') || !flags.length ? l.length : has('w') ? s.split(/\s+/).filter(Boolean).length : has('m') ? [...s].length : Buffer.byteLength(s)}${rest[0] ? ` ${rest[0]}` : ''}\n`);
      if (cmd === 'sort') {
        const num = (x: string) => parseFloat(key ? x.trim().split(/\s+/)[key - 1] : x) || 0;
        l.sort((a, b) => (has('V') && a.localeCompare(b, 'en', { numeric: true })) || (has('n') && num(a) - num(b)) || (a < b ? -1 : a > b ? 1 : 0));
        if (has('r')) l.reverse();
        return ok(text(has('u') ? [...new Set(l)] : l));
      }
      if (cmd === 'uniq') {
        const runs: [string, number][] = [];
        for (const x of l) {
          const r = runs[runs.length - 1];
          if (r?.[0] === x) r[1]++;
          else runs.push([x, 1]);
        }
        return ok(text(runs.map(([x, n]) => (has('c') ? `${String(n).padStart(7)} ${x}` : x))));
      }
      return ok(s);
    }
    case 'head': case 'tail': {
      const i = args.findIndex((a) => a === '-n');
      const n = Number(i >= 0 ? args[i + 1] : flags.map((f) => f.match(/^-n?(\d+)$/)?.[1]).find(Boolean) ?? 10);
      const s = read(rest.filter((r) => i < 0 || r !== args[i + 1]));
      if (typeof s !== 'string') return s;
      return ok(text(cmd === 'head' ? lines(s).slice(0, n) : lines(s).slice(-n)));
    }
    case 'grep': {
      // Several patterns: grep -e one -e two file
      const more = args.flatMap((a, i) => (a === '-e' ? [args[i + 1] ?? ''] : []));
      if (more.length > 1) return textTool([cmd, ...args.filter((a, i) => a !== '-e' && args[i - 1] !== '-e' && /^-./.test(a)), `'${more.join('|')}'`, ...args.filter((a, i) => args[i - 1] !== '-e' && !/^-./.test(a))].join(' '), input, files);
      if (has('l')) {
        const found = rest.slice(1).filter((f) => { const s = read([f]); return typeof s === 'string' && lines(s).some((l) => l.includes(rest[0]) || (() => { try { return new RegExp(rest[0]).test(l); } catch { return false; } })()); });
        return { output: text(found), exitCode: found.length ? 0 : 1 };
      }
      const s = read(rest.slice(1));
      if (typeof s !== 'string') return s;
      let re: RegExp;
      try {
        re = new RegExp(has('F') ? rest[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : rest[0], has('i') ? 'i' : '');
      } catch {
        return bad('Invalid regular expression', 2);
      }
      const hit = lines(s).map((l, i) => [l, i + 1] as const).filter(([l]) => re.test(l) !== has('v')).map(([l, n]) => (has('n') && !has('o') ? `${n}:${l}` : l));
      return { output: has('q') ? '' : has('c') ? `${hit.length}\n` : has('o') ? text(hit.flatMap((l) => l.match(new RegExp(re.source, `g${re.flags}`)) ?? [])) : text(hit), exitCode: hit.length ? 0 : 1 };
    }
    case 'cut': {
      const chars = line.match(/\s-c\s*(\d*)-(\d*)(?:\s|$)/);
      if (chars) {
        const s = read(rest.filter((r) => !/^\d*-?\d*$/.test(r)));
        return typeof s !== 'string' ? s : ok(text(lines(s).map((l) => l.slice(Number(chars[1] || 1) - 1, chars[2] ? Number(chars[2]) : undefined))));
      }
      const opt = (c: string) => {
        const k = args.findIndex((a) => a.startsWith(`-${c}`));
        return k < 0 ? undefined : args[k].slice(2) || args[k + 1];
      };
      const used = ['d', 'f'].map((c) => args[args.indexOf(`-${c}`) + 1]);
      const s = read(rest.filter((r) => !used.includes(r)));
      if (typeof s !== 'string') return s;
      return ok(text(lines(s).map((l) => (opt('f') ?? '1').split(',').flatMap((f) => {
        const all = l.split(opt('d') ?? '\t');
        const [from, to] = f.split('-');
        return f.includes('-') ? all.slice(Number(from || 1) - 1, to ? Number(to) : undefined) : [all[Number(f) - 1] ?? ''];
      }).join(opt('d') ?? '\t'))));
    }
    case 'awk': {
      const s = read(rest.slice(1));
      if (typeof s !== 'string') return s;
      // Sums: `{s += $5} END {print s}`, and per name `{s[$4] += $5} END {for (k in s) print s[k], k}`.
      const all = rest[0]?.match(/^\s*\{\s*(\w+)\s*\+=\s*\$(\d+)\s*;?\s*\}\s*END\s*\{\s*print\s+\1\s*\}\s*$/);
      if (all) return ok(`${lines(s).reduce((n, l) => n + (Number(l.trim().split(/\s+/)[Number(all[2]) - 1]) || 0), 0)}\n`);
      const per = rest[0]?.match(/^\s*\{\s*(\w+)\[\$(\d+)\]\s*\+=\s*\$(\d+)\s*;?\s*\}\s*END\s*\{\s*for\s*\((\w+) in \1\)\s*print\s+\1\[\4\],\s*\4\s*;?\s*\}\s*$/);
      if (per) {
        const sums = new Map<string, number>();
        for (const l of lines(s)) { const w = l.trim().split(/\s+/); const k = w[Number(per[2]) - 1]; sums.set(k, (sums.get(k) ?? 0) + (Number(w[Number(per[3]) - 1]) || 0)); }
        return ok([...sums].map(([k, n]) => `${n} ${k}\n`).join(''));
      }
      // Only `[$N == value] {print $A, $B}`.
      const only = /^\s*\$\d+\s*(==|!=|<=|<|>=|>|~)[^{]*$/.test(rest[0] ?? '') ? `${rest[0]} {print}` : rest[0];
      const m = only?.match(/^\s*(?:\$(\d+)\s*(==|!=|<=|<|>=|>|~)\s*"?([^"{]*?)"?\s*)?\{\s*print\s*([^}]*)\}\s*$/);
      if (!m) return bad("the simulator only knows awk '{print $1}' and awk '$9 == 500 {print $1}'", 2);
      const cols = (l: string) => [l, ...l.trim().split(/\s+/)];
      const test = (c: string[]) => {
        if (!m[1]) return true;
        const v = c[Number(m[1])] ?? '';
        return m[2] === '==' ? v === m[3].trim() : m[2] === '!=' ? v !== m[3].trim() : m[2] === '<' ? Number(v) < Number(m[3]) : m[2] === '<=' ? Number(v) <= Number(m[3]) : m[2] === '~' ? new RegExp(m[3].replace(/\//g, '')).test(v) : m[2] === '>=' ? Number(v) >= Number(m[3]) : Number(v) > Number(m[3]);
      };
      return ok(text(lines(s).map(cols).filter(test).map((c) => (m[4].trim() ? m[4].split(',').map((f) => c[Number(f.trim().replace('$', ''))] ?? '').join(' ') : c[0]))));
    }
    case 'sed': {
      // One script, or several with -e.
      const scripts = args.filter((_, i) => args[i - 1] === '-e');
      const paths = scripts.length ? rest.filter((r) => !scripts.includes(r)) : rest.slice(1);
      const s = read(paths);
      if (typeof s !== 'string') return s;
      let out = lines(s);
      for (const script of (scripts.length ? scripts : rest.slice(0, 1)).flatMap((x) => x.split(/;\s*(?=s[\/#|])/))) {
        const del = script.match(/^\/(.+)\/d$/);
        // `0,/text/s##new#`: only the first line with that text.
        const first = script.match(/^0,\/(.+?)\/s(.)\2(.*?)\2$/);
        if (first) {
          const at = out.findIndex((l) => basic(first[1]).test(l));
          if (at >= 0) out[at] = out[at].replace(basic(first[1]), first[3].replace(/\$/g, '$$$$').replace(/&/g, '$$&'));
          continue;
        }
        // `/text/s#old#new#`: only in lines with that text.
        const [, only, rest2] = script.match(/^\/((?:[^/\\]|\\.)+)\/(s.+)$/) ?? [];
        const rep = (rest2 ?? script).match(/^s(.)(.*?)\1(.*?)\1(g?)$/);
        if (!del && !rep) return bad("the simulator only knows sed 's/old/new/' and sed '/text/d'", 1);
        out = del
          ? out.filter((l) => !basic(del[1]).test(l))
          : out.map((l) => only && !basic(only).test(l) ? l : l.replace(basic(rep![2], rep![4]), (hit) => rep![3].replace(/\\([\s\S])|&/g, (c, x) => (c === '&' ? hit : x === 'n' ? '\n' : x))));
      }
      if (!has('i')) return ok(text(out));
      files.set(paths[0], text(out));
      return ok('');
    }
    case 'base64': {
      const s = read(rest);
      if (typeof s !== 'string') return s;
      return ok(has('d') || flags.includes('--decode') ? Buffer.from(s, 'base64').toString() : `${Buffer.from(s).toString('base64')}${flags.includes('-w0') ? '' : '\n'}`);
    }
    default: return bad('not simulated', 127);
  }
}
