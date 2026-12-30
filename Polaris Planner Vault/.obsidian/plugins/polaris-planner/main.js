'use strict';
const { Plugin: ObsidianPlugin, PluginSettingTab, Setting, Notice, Modal, Keymap, MarkdownRenderChild, moment, normalizePath, getLinkpath, getFrontMatterInfo, parseYaml, stringifyYaml } = require('obsidian');

const DEFAULTS = {
  sheetFolder: '01_計画', // 1年、四半期、月、週のノート。Periodic Notesのフォルダーと同じ
  myName: '私',
  taskFolder: '03_タスク',
  projectFolder: '02_プロジェクト',
  projectTemplate: '08_テンプレート/プロジェクト.md',
  memoFolder: '04_メモ',
  dailyFolder: '01_計画',
  dailyFormat: 'YYYY/[04_日]/YYYY-MM-DD', // 標準のデイリーノートとPeriodic Notesの書式と同じ
  autoMake: true, // 下の期間のノートを自動で作る
  autoCopy: true, // 上の短期目標を、下のターゲットに写す
  isoWeek: false, // 入れるとObsidian全体の週の数え方が変わるので、自分で選んでもらう
  heading: '今日の予定',
  dailyTemplate: '08_テンプレート/デイリーノート.md',
  homePath: 'ホーム.md',
  usualPath: 'いつもの1日.md',
  date: '', // 空なら本当の今日。デモの撮影だけで使う
  count: 3,
  style: 'question', // question：「私は、いつ、どこで、するか？」 plain：時刻と仕事
};

/* ---- 計算。Obsidianに触らないので、Nodeで試せる ---- */
const list = v => [v].flat().filter(x => x !== null && x !== undefined && x !== '');
const day = v => String(v ?? '').slice(0, 10);
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const blank = v => v === null || v === undefined || String(v).trim() === '';
const isDone = t => t.状態 === '完了';
// TaskNotesで保管した仕事は今日に出さない。終えてから保管したものは、量と件数に残す
const visible = t => !blank(t.状態) && (isDone(t) || !list(t.tags).includes('archived'));
const doneOn = (t, date) => list(t.complete_instances).map(day).includes(date);
const CLOSED = ['待ち', '休み', '完了'];
const tidy = n => Math.round(n * 100) / 100;
// 「5問」のように単位まで書いてあっても、頭の数字を読む
const amount = v => { const m = String(v ?? '').replace(/[,，]/g, '').trim().match(/^-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
const realDate = v => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const RANK = { 急ぎ: 0, 高: 0, 通常: 1, 低: 2 };

function periodKeys(date) {
  const month = Number(date.slice(5, 7));
  return { month: `${month}月`, quarter: `Q${Math.ceil(month / 3)}` };
}

// 「今日」に選んだ仕事を先に出す。選んでいない日は、期限と優先度の順に、1つのプロジェクトから1つずつ
function pickToday(tasks, projects, date, count) {
  // TaskNotesの繰り返しは、その日の分だけ終えると complete_instances に日付が入る
  const open = tasks.filter(t => !isDone(t) && !doneOn(t, date));
  const chosen = open.filter(t => day(t.今日) === date);
  const doneToday = tasks.some(t => (isDone(t) || doneOn(t, date)) && day(t.今日) === date);
  if (chosen.length || doneToday) return chosen.sort((a, b) => clock(a, projects) - clock(b, projects));
  const finished = tasks.filter(t => isDone(t) && day(t.完了日) === date);
  const ready = open.filter(t => day(t.予定日) && day(t.予定日) <= date && !CLOSED.includes(projects[t.project]?.状態));
  // 今日の時刻まで決めてある仕事は、件数や同じプロジェクトかに関係なく全部出す。残りの枠に、ほかの仕事を入れる
  const fixed = ready.filter(t => day(t.予定日) === date && clockText(t.時刻));
  const used = new Set([...finished, ...fixed].map(t => t.project).filter(Boolean));
  const others = ready.filter(t => !fixed.includes(t))
    .sort((a, b) =>
      (day(a.期限) || '9999').localeCompare(day(b.期限) || '9999') ||
      (RANK[a.優先度] ?? 1) - (RANK[b.優先度] ?? 1) ||
      a.name.localeCompare(b.name, 'ja'))
    .filter(t => {
      if (!t.project) return true;
      if (used.has(t.project)) return false;
      used.add(t.project);
      return true;
    })
    .slice(0, Math.max(0, count - finished.length - fixed.length));
  return [...fixed, ...others].sort((a, b) => clock(a, projects) - clock(b, projects));
}

// タスクに書いてあればそれを、なければプロジェクトの「いつもの設定」を使う
const usual = (task, projects, key) => task[key] || projects[task.project]?.[key] || '';

// 「9:00」の形だけを時刻として読む。Obsidianは時刻を分の数（540）で返すことがある
function clockText(v) {
  if (typeof v === 'number' && v < 24) return `${v}:00`;
  if (typeof v === 'number') return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
  return String(v || '').replace('：', ':').trim();
}
function clock(task, projects) {
  const m = clockText(usual(task, projects, '時刻')).match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 9999;
}

// 同じ仕事を日ごとに作ると、ファイル名の後ろに（1月18日）が付く。画面には出さない
const title = task => task.name.replace(/（\d{1,2}月\d{1,2}日）$/, '');

function question(task, projects, name = '私') {
  const text = clockText(usual(task, projects, '時刻'));
  const time = text.replace(/^0?(\d{1,2}):(\d{2})$/, (_, h, m) => (m === '00' ? `${h}時` : `${h}時${Number(m)}分`));
  const place = usual(task, projects, '場所');
  const minutes = num(task.timeEstimate);
  const when = [time && `${time}に`, place && `${place}で`, minutes && `${minutes}分`].filter(Boolean).join('');
  return `${name}は、${when ? when + '、' : '今日'}${title(task)}${/[うくぐすつぬぶむる]$/.test(title(task)) ? '' : 'をする'}か？`;
}

// 「20:00 – 20:45」。時刻がなければ空、見積もりがなければ始まりだけ
function span(task, projects) {
  const start = clock(task, projects), minutes = num(task.timeEstimate);
  if (start === 9999) return '';
  const text = n => `${Math.floor(n / 60) % 24}:${String(n % 60).padStart(2, '0')}`;
  return minutes > 0 ? `${text(start)} – ${text(start + minutes)}` : text(start);
}

// 期間の書き方。年 2027、四半期 2027-Q1、月 2027-01、週 2027-W02（月曜から始まる週。1月4日の入る週がW01）
function periods(date) {
  const th = new Date(weekStart(date) + 'T00:00:00Z'); th.setUTCDate(th.getUTCDate() + 3); // その週の木曜の年が、週の年になる
  const week = Math.ceil(((th - Date.UTC(th.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
  return { 年: date.slice(0, 4), 四半期: `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`, 月: date.slice(0, 7), 週: `${th.getUTCFullYear()}-W${String(week).padStart(2, '0')}` };
}

const plus = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// 2027-W02 の月曜の日付
function monday(week) {
  const [y, w] = week.split('-W').map(Number), first = weekStart(`${y}-01-04`);
  return plus(first, (w - 1) * 7);
}
// ノートの名前から、上の期間（近い順）と下の期間を出す。月をまたぐ週は、木曜のある月に入れる
function around(name) {
  const [y, part = ''] = name.split('-');
  const up = d => { const p = periods(d); return [p.月, p.四半期, p.年]; };
  if (!part) return { up: [], down: [1, 2, 3, 4].map(q => `${y}-Q${q}`) };
  if (part[0] === 'Q') return { up: [y], down: [2, 1, 0].map(n => `${y}-${String(part[1] * 3 - n).padStart(2, '0')}`) };
  if (part[0] === 'W') { const d = monday(name); return { up: up(plus(d, 3)), down: [0, 1, 2, 3, 4, 5, 6].map(n => plus(d, n)) }; }
  const down = []; for (let d = weekStart(`${name}-01`); plus(d, 3).slice(0, 7) <= name; d = plus(d, 7)) if (plus(d, 3).slice(0, 7) === name) down.push(periods(d).週);
  return { up: up(`${name}-01`).slice(1), down };
}
const md1 = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
const span7 = week => { const d = monday(week); return `${md1(d)}〜${md1(plus(d, 6))}`; };
// 上と下の一覧に出す短い呼び方
function nick(name) {
  if (realDate(name)) return `${md1(name)}（${'日月火水木金土'[new Date(name + 'T00:00:00Z').getUTCDay()]}）`;
  const [y, part = ''] = name.split('-');
  return !part ? `${y}年` : part[0] === 'Q' ? `${part}（${part[1] * 3 - 2}〜${part[1] * 3}月）` : part[0] === 'W' ? `${part}（${span7(name)}）` : `${Number(part)}月`;
}

// 基本設定シートの1枚を、見出しごとに読む。見出しの名前はシートの項目と同じ
const PARTS = ['ターゲット', '重要度チェック', '具象イメージング', 'リバースプランニング', 'デイリータスク'];
// 「## 1. ターゲット」「## **ターゲット**」「##ターゲット：」も同じ項目として読む
const partName = v => v.normalize('NFKC').replace(/[*_`=]/g, '').replace(/^\s*\d+\s*[.)、]\s*/, '').replace(/[\s:]+$/, '').replace('具像', '具象');
// ターゲットの中の見出しは、飾り、頭の番号、終わりのコロンだけを外す
const headName = v => v.replace(/\*\*|__|==|`/g, '').replace(/^\s*[\d０-９]+\s*[.)、．）](?!\d)\s*/, '').replace(/[\s:：]+$/, '').trim();
// 「仕事：登録5人」の頭の言葉が、シートの見出しと同じなら分ける。「1月15日：構成を書く」は分けない
function splitGoal(text, names) {
  const m = text.match(/^([^：:]+)[：:]\s*(.*)$/), group = m && names.find(n => label(n) === label(headName(m[1])));
  return group ? { group, text: m[2].trim() } : { group: '', text };
}
const LABEL_ONLY = /^([^：:]+)[：:]$/; // 「仕事：」だけで、まだ中身がない
const label = v => String(v ?? '').normalize('NFKC').trim(); // 見出しとカテゴリーを比べるとき、全角と半角の違いを見ない
const depth = line => [...line.match(/^\s*/)[0]].reduce((n, c) => n + (c === '\t' ? 4 : c === '　' ? 2 : 1), 0); // 字下げの深さ
// 引用と囲み（> [!NOTE] 題）の記号を外し、題と中身だけにする。字下げは残す
const unquote = line => line.replace(/^(\s*)(?:> ?)+(?:\[![^\]]+\][+-]?\s*)?/, '$1');
function parseSheet(text) {
  const body = String(text).replace(/^---\n[\s\S]*?\n---(\n|$)/, '').split('\n'), raw = {};
  const groups = []; // ターゲットの中の見出し（仕事、勉強など）ごとに分ける
  let key = '', deep = 0, fence = false, base = null, flat = false;
  for (const raw1 of body) {
    if (/^\s*(```|~~~)/.test(raw1)) { fence = !fence; continue; }
    if (fence) continue;
    const h = raw1.match(/^(#{1,6})(\s*)(.+?)\s*$/), line = unquote(raw1);
    if (h) {
      const name = partName(h[3]);
      if (PARTS.includes(name)) { key = name; deep = h[1].length; raw[key] ||= []; continue; }
      // 項目の中の小見出しでは、項目を終わらせない。空白のない # はタグなので、文として読む
      if (h[2]) {
        if (h[1].length <= deep) { if (key === 'ターゲット' && !groups.some(g => g.items.length)) flat = true; key = ''; }
        else if (key === 'ターゲット') { groups.push({ name: headName(h[3]), items: [] }); base = null; }
        else if (key === 'リバースプランニング') raw[key].push(`\u0001${h[3]}`); // 見出しで書いたリンクも読む
        continue;
      }
    }
    if (!key) continue;
    raw[key].push(line);
    if (key !== 'ターゲット') continue;
    const text = line.replace(/^\s*(?:[-*+]|\d+[.)])(?:\s+(?:\[(?:[ xX]\]|.\](?=\s*\S))\s*)?|$)/, '').replace(/!\[\[[^\]]*\]\]/g, '').trim();
    if (!text || /^(-{3,}|\*{3,})$/.test(text)) continue;
    base ??= depth(line);
    if (depth(line) >= base + 2) continue; // 1行目より字下げした行は、細かい中身
    if (!groups.length) groups.push({ name: '', items: [] });
    groups[groups.length - 1].items.push({ text, done: /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]/.test(line) });
  }
  const item = line => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, '').trim(), EMBED = /!\[\[([^\]|]+)[^\]]*\]\]/;
  const out = {};
  for (const k of PARTS) {
    const lines = (raw[k] || []).map(item).filter(x => x && !/^([-*+]|-{3,}|\*{3,})$/.test(x)), image = lines.map(x => x.match(EMBED)?.[1]).find(Boolean) || '';
    const words = lines.map(x => x.replace(new RegExp(EMBED, 'g'), '').trim()).filter(Boolean);
    out[k] = { text: words.join(' '), image, lines: words };
  }
  out.groups = groups.filter(g => g.items.length); out.names = groups.map(g => g.name).filter(Boolean); out.flat = flat;
  // 「[[2027-Q1]]」の行と、その下に字下げした短期目標。リンクの先が、次の期間のシート
  out.steps = [];
  let from = 0, inner = null, holder = '', deeper = null;
  for (const line of raw.リバースプランニング || []) {
    const head = line[0] === '\u0001', text = item(head ? line.slice(1) : line).replace(/^\*\*(.+?)\*\*/, '$1'), last = out.steps[out.steps.length - 1], d = head ? -1 : depth(line);
    const m = text.match(/^\[\[([^\]|]+)[^\]]*\]\]\s*[：:]?\s*(.*)$/);
    if (!text || /^([-*+]|-{3,}|\*{3,})$/.test(text)) continue;
    const rest = m ? m[2].replace(/^（[^）]*）\s*[：:]?\s*/, '') : ''; // 「[[2027-W02]]（1/11〜1/17）」の日付は、短期目標ではない
    if (last?.link && d > from && !(m && from === -1)) {
      inner ??= d;
      if (d < inner + 2) { holder = text.match(LABEL_ONLY)?.[1] || ''; deeper = null; if (!holder) last.items.push(text); }
      else if (holder && d < (deeper ??= d) + 2) last.items.push(`${holder}：${text}`); // 「仕事：」の下に字下げして書いた短期目標
    } // もう1段下は、細かい中身
    else { from = d; inner = null; holder = ''; out.steps.push(m ? { link: m[1].split('/').pop(), items: rest ? [rest] : [] } : { link: '', items: [text] }); }
  }
  out.missing = PARTS.slice(0, 4).filter(k => !raw[k]);
  out.block = /^\s*(?:`{3,}|~{3,})\s*polaris-planner\s*\n\s*シート\s*$/m.test(String(text));
  return out;
}

// 今いる1年、四半期、月、週のシートを1枚ずつ選ぶ。年間のシートがなければ null
function plan(sheets, date) {
  const now = periods(date), find = key => sheets.find(x => String(x.期間) === key) || null;
  const year = key => { const x = find(key); return x && x.data.missing.length < 4 ? x : null; }; // シートの見出しがない昔のノートは、年間計画として数えない
  const all = { 年: year(now.年), 四半期: find(now.四半期), 月: find(now.月), 週: find(now.週) };
  // 12月に来年の計画を立てた人には、始まる前から来年のシートを出す
  if (!all.年 && date.slice(5, 7) === '12') {
    const next = periods(`${Number(now.年) + 1}-01-04`);
    all.年 = year(next.年);
    if (all.年) for (const key of ['四半期', '月', '週']) all[key] ||= find(next[key]);
  }
  // 1月1〜3日は、週の数え方では前の年の最後の週に入る。その週のシートがなければ、第1週を出す
  if (!all.週 && now.週.slice(0, 4) < now.年) all.週 = find(`${now.年}-W01`);
  return all.年 ? all : null;
}
const same = (a, b) => String(a).replace(/[\s。、]/g, '') === String(b).replace(/[\s。、]/g, '');
// 上のシートのリバースプランニングにあるのに、このシートのターゲットにないもの。下で細かく足すのは自由
function above(sheet, sheets) {
  for (const up of sheets) {
    const step = up.data.steps.find(x => x.link === sheet.name);
    if (!step) continue;
    const goals = step.items.filter(x => !sheet.data.ターゲット.lines.some(y => same(x, y))).map(x => splitGoal(x, up.data.names)).filter(x => !sheet.data.ターゲット.lines.some(y => same(x.text, y)));
    return { sheet: up, empty: !step.items.length, goals, lacks: goals.map(x => x.text) };
  }
  return null;
}
/* 期間のノートを作り、上と下をつなぐ。どれも、書いてある文は変えない */
// このプラグインの計画のノートか。自動で作る・書くのは、その年のノートがこれのときだけ。名前が 2027 なだけの、ほかの人のノートには触らない
const isPlan = data => data.block && !data.missing.includes('ターゲット') && !data.missing.includes('リバースプランニング');
// 改行の書き方（CRLF）を変えずに、行ごとに直す
function editLines(text, change) {
  const crlf = text.includes('\r\n'), before = text.replace(/\r\n/g, '\n'), lines = before.split('\n'), out = (change(lines) || lines).join('\n');
  if (out === before) return text; // 直すところがなければ、改行の混ざりもそのまま残す
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}
// シートの項目1つの、見出しの次の行から、次の見出しの前まで
function section(lines, name) {
  let fence = false, start = -1, deep = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) { fence = !fence; continue; }
    const h = !fence && lines[i].match(/^(#{1,6})\s*(.+?)\s*$/);
    if (!h) continue;
    if (start < 0) { if (partName(h[2]) === name) { start = i + 1; deep = h[1].length; } } else if (h[1].length <= deep) return { start, end: i, deep };
  }
  return start < 0 ? null : { start, end: lines.length, deep };
}
const BARE = /^\s*(?:(?:[-*+]|\d+[.)])\s*(?:\[ \]\s*)?)?$/, HEAD = /^#{1,6}\s+(.+?)\s*$/; // 空の行と、記号だけの行。「- [仮]」や「- [x]」は、人が入れたものなので空と見なさない
const jp = d => `${Number(d.slice(5, 7))}月${Number(d.slice(8))}日（${'日月火水木金土'[new Date(d + 'T00:00:00Z').getUTCDay()]}）`;
const trim = rows => { const out = [...rows]; while (out.length && !out[out.length - 1].trim()) out.pop(); return out; };
// 次の見出しの前と、ノートの終わりに、空の行を1つ残して入れ替える
const put = (lines, at, body) => [...lines.slice(0, at.start), '', ...trim(body.slice(Math.max(0, body.findIndex(x => x.trim())))), '', ...lines.slice(at.end)];
// リバースプランニングに、下の期間へのリンクを遠いほうから入れる。何か書いてあれば、そのままにする
function fillSteps(text, name) {
  return editLines(text, lines => {
    const at = section(lines, 'リバースプランニング');
    if (!at) return null;
    const names = parseSheet(text).names, body = lines.slice(at.start, at.end).filter(x => !BARE.test(x)), down = [...around(name).down].reverse();
    if (body.length) return null; // 日付だけの行も、人が書いたもの
    return put(lines, at, down.flatMap(x => (realDate(x) ? [`- [[${x}|${jp(x)}]]：`] : [`- [[${x}]]${x.includes('W') ? `（${span7(x)}）` : ''}`, ...(names.length ? names.map(n => `\t- ${n}：`) : ['\t- '])])));
  });
}
// ターゲットがまだ1つも書かれていないか。見出しと空の行だけなら、そう
function noTargets(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n'), at = section(lines, 'ターゲット');
  return !!at && lines.slice(at.start, at.end).every(x => BARE.test(x) || HEAD.test(x));
}
// 新しく作るノートのひな形の見出しを、上のシートに合わせる。もうあるノートには使わない
function inherit(text, names) {
  if (!names.length || !noTargets(text) || String(parseSheet(text).names) === String(names)) return text;
  return editLines(text, lines => { const at = section(lines, 'ターゲット'); return put(lines, at, names.flatMap(n => [`${'#'.repeat(at.deep + 1)} ${n}`, '', '- [ ] ', ''])); });
}
// 上のシートにあって、このノートにない見出しだけを足す
function addHeads(text, names) {
  const own = parseSheet(text).names, lacks = names.filter(n => !own.some(x => label(x) === label(n)));
  return lacks.length ? editLines(text, lines => { const at = section(lines, 'ターゲット'); return at && put(lines, at, [...trim(lines.slice(at.start, at.end)), ...lacks.flatMap(n => ['', `${'#'.repeat(at.deep + 1)} ${n}`, '', '- [ ] '])]); }) : text;
}
// ターゲットに足りない短期目標を足す。同じ見出しの、空の行か、いちばん下に入れる
function addGoals(text, goals) {
  return editLines(text, lines => {
    for (const goal of goals) {
      const at = section(lines, 'ターゲット');
      if (!at) return null;
      const heads = []; for (let i = at.start; i < at.end; i++) if (HEAD.test(lines[i])) heads.push(i);
      const head = goal.group ? heads.find(i => label(headName(lines[i].match(HEAD)[1])) === label(goal.group)) : at.start - 1, row = `- [ ] ${goal.text}`;
      if (head === undefined) { lines = put(lines, at, [...trim(lines.slice(at.start, at.end)), '', `${'#'.repeat(at.deep + 1)} ${goal.group}`, '', row]); continue; }
      const end = heads.find(i => i > head) ?? at.end, empty = lines.slice(head + 1, end).findIndex(x => x.trim() && BARE.test(x));
      if (empty >= 0) { lines[head + 1 + empty] = row; continue; }
      const own = trim(lines.slice(head + 1, end));
      lines = [...lines.slice(0, head + 1), ...(own.length ? own : ['']), row, '', ...lines.slice(end)];
    }
    return lines;
  });
}
// あるはずの期間の名前を、上から順に出す。今日のいる1本の道だけを、日まで下りる。年のノートがない年には作らない
function toMake(date, has, opened = '') {
  const out = [], down = (...names) => { for (const n of names) out.push(...around(n).down); }, now = periods(date), next = String(Number(now.年) + 1);
  if (has(now.年)) down(now.年, now.四半期, now.月);
  // 1月1〜3日の週は前の年に、12月の終わりの週は次の年に入ることがある。その年のノートがなければ、画面と同じように第1週を使う
  const week = [now.週, `${now.年}-W01`].find(w => has(around(w).up[2]) && (w === now.週 || now.週.slice(0, 4) < now.年));
  if (week) { out.push(...around(week).up.slice(0, 2).reverse(), week); down(week); }
  if (date.slice(5, 7) === '12' && has(next)) down(next, `${next}-Q1`, `${next}-01`); // 来年の分は、週まで。日は、その週に入ってから
  if (/^\d{4}(-W\d{2})?$/.test(opened) && !past(opened, date) && has(around(opened).up[2] || opened)) down(opened); // 開いた年は四半期まで、開いた週は日まで
  return [...new Set(out)];
}
// 消したノートの控えから、作り直したものと、その下の期間を外す
const above1 = name => (realDate(name) ? [periods(name).週, ...around(periods(name).週).up] : around(name).up);
const forget = (gone, name) => gone.filter(x => x !== name && !above1(x).includes(name));
// 週のシートで決めた、その日の1行。リンクの行と、「1月15日（金）：」の行を読む
function dayLine(sheet, date) {
  const own = sheet?.data.steps.flatMap(x => { const m = !x.link && x.items[0]?.match(/^(\d{1,2})月(\d{1,2})日(?:（.）)?\s*[：:]\s*(.+)$/); return x.link === date ? x.items : m && +m[1] === +date.slice(5, 7) && +m[2] === +date.slice(8) ? [m[3]] : []; });
  return (own || []).join('、').replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1');
}
// 書きまちがいで画面に出ないシートを、直し方と一緒に返す
const PERIOD = /^\d{4}(-Q[1-4]|-(0[1-9]|1[0-2])|-W(0[1-9]|[1-4]\d|5[0-3]))?$/;
function problems(sheets, date) {
  const out = [], told = new Set(), wrong = x => !PERIOD.test(x.期間) && x.data.block && x.data.missing.length < 3, // 前からある、似た見出しのノートには何も言わない
    now = periods(date), isYear = x => /^\d{4}$/.test(x.期間);
  for (const x of sheets) {
    const say = text => out.push({ sheet: x, text });
    if (x.unread) continue; // Obsidianがまだ読み終えていない
    if (x.error) { if (PERIOD.test(x.期間)) say('読めませんでした。開いて確かめてください'); continue; }
    if (wrong(x)) say('ノートの名前を、2027、2027-Q1、2027-01、2027-W02 のどれかと同じ形にしてください');
    if (!PERIOD.test(x.期間) || x.data.missing.length === 4) continue; // 期間のノートではないメモと、シートを使っていない昔のノート
    if (!told.has(x.期間) && sheets.some(y => y !== x && !y.error && y.期間 === x.期間)) {
      told.add(x.期間);
      say('同じ名前のノートが、別のフォルダーにもあります。どちらかを直してください');
    } else if (!told.has('年') && !isYear(x) && !sheets.some(y => wrong(y) && y.期間.startsWith(now.年)) && [now.四半期, now.月, now.週].includes(x.期間) && x.期間.startsWith(now.年) && !sheets.some(y => y.期間 === now.年)) {
      told.add('年');
      say(`1年のノート「${now.年}」がありません`);
    }
    if (x.data.flat) say('ターゲットを分ける見出しは、「### 仕事」のように、「ターゲット」より # を1つ多くしてください');
    if (x.data.missing.length) say(`見出し${x.data.missing.map(k => `「${k}」`).join('')}が見つかりません`);
  }
  return out;
}
// もう終わった期間のノートか。昔のノートの書き方まで、ホームで直してもらわない
function past(name, date) {
  const now = periods(date), part = name.split('-')[1] || '';
  if (!PERIOD.test(name)) return name.slice(0, 4) < now.年;
  return name < now[!part ? '年' : part[0] === 'Q' ? '四半期' : part[0] === 'W' ? '週' : '月'];
}
// ノートの期間の呼び方。今いる期間なら「今月」「今週 W02」、まだ先なら「2027年1月」
function when(sheet, date) {
  const now = periods(date), text = sheet.期間, key = Object.keys(now).find(k => now[k] === text), [y, part = ''] = text.split('-');
  if (key) return { 年: '今年', 四半期: '今期', 月: '今月', 週: `今週 ${part}` }[key];
  const q = Number(part.slice(1));
  return part[0] === 'Q' ? `${y}年${q * 3 - 2}〜${q * 3}月` : part[0] === 'W' ? `${y}年 ${part}` : part ? `${y}年${Number(part)}月` : `${y}年`;
}
// 今日の仕事から、同じ見出しの週、月、四半期、年のターゲットへたどる
const chain = (all, group) => (all && group ? ['週', '月', '四半期', '年'].map(k => ({ sheet: all[k], text: all[k]?.data.groups.filter(g => label(g.name) === label(group)).flatMap(g => g.items.map(x => x.text)).join('、') })).filter(x => x.text) : []);

function progress(project, tasks, date) {
  const total = num(project.全体の量);
  if (!total || total < 0) return null;
  const monthly = project.量の期間 === '月';
  const mine = tasks.filter(t => t.project === project.id && isDone(t) &&
    (!monthly || day(t.完了日).slice(0, 7) === date.slice(0, 7)));
  // TaskNotesの画面で終えたタスクには「進んだ量」が入らない。空なら目安の量で数える
  const done = tidy((monthly ? 0 : num(project.始めた時の量) || 0) + mine.reduce((n, t) =>
    n + ((blank(t.進んだ量) ? amount(t.目安の量) : amount(t.進んだ量)) || 0), 0));
  return { done, total, percent: Math.max(0, Math.min(100, (done / total) * 100)) };
}

// 自動で入れた量と控えだけを消す。あとから手で直した量は残す
function clean(fm) {
  if (!blank(fm.自動で入れた量) && num(fm.進んだ量) === num(fm.自動で入れた量)) delete fm.進んだ量;
  delete fm.自動で入れた量;
  delete fm.前の状態;
}
// ノートのプロパティ（fm）を、その場で書き換える
function complete(fm, date) {
  if (isDone(fm) || fm.recurrence) return;
  clean(fm); // ここで完了し、TaskNotesで戻したときに残る控えを先に片づける
  if (!blank(fm.状態) && fm.状態 !== 'これから') fm.前の状態 = fm.状態;
  fm.状態 = '完了';
  fm.完了日 = date;
  if (blank(fm.進んだ量) && num(fm.目安の量) !== null) fm.進んだ量 = fm.自動で入れた量 = num(fm.目安の量);
}
function reopen(fm) {
  if (!isDone(fm)) return;
  fm.状態 = fm.前の状態 || 'これから';
  delete fm.完了日;
  clean(fm);
}

function weekStart(date) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
const doneThisWeek = (tasks, date) =>
  tasks.filter(t => isDone(t) && day(t.完了日) >= weekStart(date) && day(t.完了日) <= date);
// 今週の月曜から日曜まで。done は「完了 今週N件」と同じ数え方、left はその日に予定していて、まだ終わっていない仕事
function week(tasks, projects, date) {
  const done = doneThisWeek(tasks, date).filter(t => !t.plain), open = tasks.filter(t => !t.plain && !isDone(t) && !CLOSED.includes(projects[t.project]?.状態));
  const on = t => (day(t.今日) === date ? date : day(t.予定日)); // 今日のノートで選んだ仕事は、予定日がほかの日でも今日に数える
  return [0, 1, 2, 3, 4, 5, 6].map(n => plus(weekStart(date), n)).map(d => ({ date: d, done: done.filter(t => day(t.完了日) === d).length, left: open.filter(t => on(t) === d && !doneOn(t, d)).length }));
}

// プロジェクトとメモの本文から、画面に出すところだけを読む。%% の中の案内とコードブロックは読まない
function parseNote(text) {
  const out = { steps: [], logs: [], first: '' };
  let key = '', deep = 0, fence = false;
  const words = v => v.replace(/!\[\[[^\]]*\]\]/g, '').replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, (_, name) => name.split('/').pop()).replace(/\*\*|~~|==/g, '').trim();
  for (const line of String(text).replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---(\n|$)/, '').replace(/%%[\s\S]*?%%/g, '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const h = line.match(/^(#{1,6})\s+(.+?)\s*$/);
    if (h) { const name = label(h[2]); if (h[1].length <= deep || !key || name === '進め方' || name === '作業の記録') { key = name; deep = h[1].length; } continue; } // 上に「# 題」があっても、2つの項目は読む
    const step = key === '進め方' && line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(\S.*)$/), log = key === '作業の記録' && line.match(/^\s*[-*+]\s+(?:\*\*|__)?(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)(?:\*\*|__)?\s*(\S.*)$/), date = log && [log[1], log[2].padStart(2, '0'), log[3].padStart(2, '0')].join('-');
    if (step) out.steps.push({ done: step[1] !== ' ', text: words(step[2]) });
    if (log && realDate(date)) out.logs.push({ date, text: words(log[4]) });
    if (!out.first && !/^\s*\|/.test(line)) out.first = words(line.replace(/^\s*(?:[-*+]|\d+[.)]|>)\s+(?:\[.\]\s*)?/, '')).replace(/^[-*_\s]+$/, '');
  }
  return out;
}
// 作業の記録のうち、いちばん新しい日の1行。同じ日なら上にあるほう。今日より先の日付は、書きまちがいとして外す
const lastLog = (note, date) => note.logs.reduce((a, b) => (b.date > date || a?.date >= b.date ? a : b), null);
// 1つのプロジェクトの、進み具合、次の仕事、終えた仕事、期限まで
function outline(project, tasks, date, note = parseNote('')) {
  const mine = tasks.filter(t => t.project === project.id), p = progress(project, tasks, date), steps = note.steps, at = t => (day(t.今日) === date ? date : day(t.予定日) || '9999');
  const done = mine.filter(isDone).sort((a, b) => day(b.完了日).localeCompare(day(a.完了日)) || a.name.localeCompare(b.name, 'ja')), timed = done.filter(t => num(t.かかった時間) > 0);
  const next = mine.filter(t => !isDone(t) && !doneOn(t, date)).sort((a, b) => at(a).localeCompare(at(b)) || clock(a, { [project.id]: project }) - clock(b, { [project.id]: project }) || a.name.localeCompare(b.name, 'ja'));
  // 全体の量がないプロジェクトは、本文の「進め方」のチェックで数える
  const ticked = steps.filter(x => x.done).length;
  const bar = p ? { name: project.量の名前 || '', unit: project.単位 || '', ...p } : steps.length ? { name: '進め方', unit: '', done: ticked, total: steps.length, percent: (ticked / steps.length) * 100 } : null;
  const end = day(project.期限), days = realDate(end) && project.状態 !== '完了' ? (Date.parse(end) - Date.parse(date)) / 864e5 : null;
  return { bar, next, done, timed: timed.length, minutes: timed.reduce((n, t) => n + num(t.かかった時間), 0), limit: days === null ? '' : days > 0 ? `期限まであと${days}日` : days ? `期限を${-days}日過ぎています` : '今日が期限' };
}
// 仕事をする日の短い言い方。「今日 20:00」「1/18（月）」
function due(task, projects, date) {
  const d = day(task.今日) === date ? date : day(task.予定日), at = clock(task, projects);
  if (!realDate(d)) return '';
  return [d === date ? '今日' : d === plus(date, 1) ? '明日' : nick(d), at === 9999 ? '' : `${Math.floor(at / 60)}:${String(at % 60).padStart(2, '0')}`].filter(Boolean).join(' ');
}
// 繰り返しの仕事の終え方。今回の分を終えると予定日が先に進む。今日のノートで選んでいると行が残るので、次の分を今日終えてしまわないように、次の日を言う
function repeatHint(task, date, card) {
  const next = day(task.予定日);
  if (realDate(next) && next > date) return `繰り返しの仕事です。次は${jp(next)}です。今日の分が終わっていれば、することはありません`;
  return card ? '繰り返しの仕事です。開いて、名前の左の丸を押すと完了になります' : '繰り返しの仕事です。左の帯の「タスクビューを開く」で、名前の左の丸を押すと完了になります';
}
const inHours = n => [n >= 60 && `${Math.floor(n / 60)}時間`, n % 60 && `${Math.round(n % 60)}分`].filter(Boolean).join('');
// 新しいプロジェクトの名前に、直すところがあれば返す。ノートの名前とリンクに使えない字は断る
function nameError(name, taken) {
  const n = String(name).trim(), same = v => v.normalize('NFC').toLowerCase();
  if (!n) return '名前を入れてください';
  if (/[\\/:*?"<>|#^[\]]|^\.|\.$/.test(n)) return '名前に \\ / : * ? " < > | # ^ [ ] と、最初と最後の . は使えません';
  if ([...n].length > 80 || new TextEncoder().encode(n).length > 240) return '名前が長すぎます。80字までにしてください'; // ファイル名は255バイトまで
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) return `「${n}」は、Windowsでファイルの名前に使えません`;
  return taken.some(x => same(x) === same(n)) ? `「${n}」は、もうあります` : '';
}
// ひな形の {{title}}、{{date}}、{{date:YYYY}}、{{time}}、{{thursday:YYYY-MM}} を入れる。曜日は、その週の月曜から日曜まで
const WEEK = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const fill = (text, words, format) => text.replace(/\{\{\s*(date|title|time|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\s*(?::\s*(.+?)\s*)?\}\}/g, (all, word, f) => (WEEK.includes(word) ? (f ? format(f, WEEK.indexOf(word)) : all) : f && word === 'date' ? format(f) : words[word]));

// 「277 × 1% ÷ 3 × 15」のような式を計算する。数字と + - × ÷ % ( ) だけを読み、ほかの文字があれば null
function calc(text) {
  if (/[⁰¹²³⁴-⁹]/.test(String(text ?? ''))) return null; // 10² を102と読まない
  const src = String(text ?? '').normalize('NFKC').replace(/×/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/,/g, '');
  const tokens = src.match(/\d+(?:\.\d+)?|[-+*/%()]/g) || [];
  if (!tokens.length || tokens.join('') !== src.replace(/\s+/g, '')) return null;
  let i = 0;
  const fail = () => { throw new Error('式'); };
  const atom = () => {
    let v;
    if (tokens[i] === '-') { i++; return -atom(); }
    if (tokens[i] === '(') { i++; v = sum(); if (tokens[i++] !== ')') fail(); }
    else { v = Number(tokens[i++]); if (!Number.isFinite(v)) fail(); }
    while (tokens[i] === '%') { i++; v /= 100; }
    return v;
  };
  const product = () => { let v = atom(); while (tokens[i] === '*' || tokens[i] === '/') v = tokens[i++] === '*' ? v * atom() : v / atom(); return v; };
  const sum = () => { let v = product(); while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + product() : v - product(); return v; };
  try { const v = sum(); return i === tokens.length && Number.isFinite(v) ? v : null; } catch { return null; }
}
const PLANS = [1, 2, 3, 4]; // 4は、選ぶときに混ぜた案
const EPS = 1e-9;
// 見直しのノートから、目標、ボーダーライン、このまま、立て直しの案を同じ物差しで並べる
function outlook(review) {
  const target = num(review.目標の数字), border = num(review.ボーダーの数字);
  const less = review.向き === '小さいほどよい';
  // 境目まであといくつか。0以下なら届いている
  const gap = (value, goal) => (value === null || goal === null ? null : less ? value - goal : goal - value);
  const met = (value, goal) => { const g = gap(value, goal); return g !== null && g <= EPS; };
  const plans = PLANS.filter(n => !blank(review[`案${n} 名前`])).map(n => {
    const at = key => review[`案${n} ${key}`];
    const value = calc(at('式'));
    return { n, name: String(at('名前')), value, gap: gap(value, target), reaches: met(value, target), formula: at('式'), note: at('説明'), first: at('最初の一歩'), drop: at('手放すこと'), need: at('うまくいく条件'), wild: at('ワイルドカード') === true };
  });
  const now = calc(review['このまま 式']);
  const all = [target, border, now, ...plans.map(p => p.value)].filter(v => v !== null);
  return { target, border, less, now, danger: now !== null && border !== null && !met(now, border), plans, max: Math.max(...all, 0) || 1, drawable: all.length > 0 && all.every(v => v >= 0) };
}
// 見やすく丸める。目標やボーダーの、反対側やちょうどに見えるときだけ細かく出す
function near(value, unit = '', edges = []) {
  if (value === null) return '計算できません';
  const side = (a, b) => (Math.abs(a - b) <= EPS ? 0 : Math.sign(a - b));
  const whole = /^(人|件|本|社|問|回|点|冊|名|個)$/.test(unit);
  for (const step of [whole ? 1 : 0.5, 0.1, 0.01, 0.001]) {
    const v = Number((Math.round(value / step) * step).toFixed(3));
    if (edges.every(e => e === null || side(v, e) === side(value, e))) return `${Math.abs(v - value) <= EPS ? '' : '約'}${v}${unit}`;
  }
  return `${Number(value.toPrecision(12))}${unit}`;
}
// 先月の見直しが済んでいなければ、その月を返す
function missedReview(map, date) {
  const last = String(map.最後に見直した月 || '').slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(last)) return '';
  const d = new Date(date.slice(0, 7) + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1);
  const before = d.toISOString().slice(0, 7);
  return last < before ? `${Number(before.slice(5))}月` : '';
}

// 前の締めから8日以上たったら知らせる。月の見直しをした日も締めと同じに数える
function missedWeek(map, date) {
  const last = day(map.最後に週を締めた日);
  return realDate(last) && (Date.parse(date) - Date.parse(last)) / 864e5 > 7;
}

// デイリーノートの「今日の予定」から、時刻の付いた行を読む。例：- [ ] 20:00 - 20:45 [[動画の構成を書く]]
function readSchedule(text, heading) {
  const rows = [];
  let inside = false, level = 0, fence = false;
  text.split('\n').forEach((raw, line) => {
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; return; }
    if (fence) return;
    const h = raw.match(/^(#+)\s+(.*?)\s*$/);
    if (h) {
      if (h[2] === heading) { inside = true; level = h[1].length; }
      else if (inside && h[1].length <= level) inside = false;
      return;
    }
    if (!inside) return;
    const m = raw.replace('\r', '').match(/^\s*[-*+] (?:\[(.)\] )?(\d{1,2})[:：](\d{2})(?:\s*[-–〜~]\s*(\d{1,2})[:：](\d{2}))?\s+(.*)$/);
    if (!m || +m[2] > 24 || +m[3] > 59) return;
    const start = +m[2] * 60 + +m[3], end = m[4] === undefined ? null : +m[4] * 60 + +m[5];
    const link = m[6].match(/\[\[([^\]|#]+)[^\]]*\]\]/); // 書きかけの [[ は読まない
    rows.push({ line, done: m[1] === 'x' || m[1] === 'X', box: m[1] === ' ' || m[1] === 'x' || m[1] === 'X', // [-] などの印には触らない
      start, minutes: end === null ? null : (end - start + 1440) % 1440, text: m[6].trim(), link: link ? link[1].trim() : '' });
  });
  return rows;
}
// 選んだ行のチェックだけを書き換える。書く直前の文を読み直して行を探すので、上に行が足されても外さない
// 実践設定シートを、デイリーノートの見出しから読む。見出しの深さと「の」のあるなしは問わない
const PRACTICE = ['デイリータスクの選択', '障害コントラスト', '障害フィックス', '質問型アクション', '現実イメージング', '固定式ビジュアルリマインダー'];
function practiceKey(name) {
  const n = label(name).replace(/[*_`=]/g, '').replace(/^\d+\s*[.)、]\s*/, '').replace(/[\s:]+$/, '');
  return PRACTICE.find(k => k === n) || (n === 'デイリータスク選択' ? PRACTICE[0] : n === '固定型ビジュアルリマインダー' ? PRACTICE[5] : '');
}
function readPractice(text) {
  const out = Object.fromEntries(PRACTICE.map(k => [k, []])), rows = [], at = {};
  let key = '', deep = 0, fence = false, indent = null, top = null;
  text.split('\n').forEach((raw, line) => {
    const t = raw.replace('\r', '');
    if (/^\s*(```|~~~)/.test(t)) { fence = !fence; if (key) at[key].end = line; return; }
    if (fence) return;
    const h = t.match(/^(#+)\s+(.*?)\s*$/);
    if (h) {
      const found = practiceKey(h[2]);
      if (found) { key = found; indent = top = null; deep = h[1].length; at[key] ||= { start: line, end: line }; }
      else if (h[1].length <= deep) key = '';
      return;
    }
    if (!key || !t.trim() || /^\s*-{3,}\s*$/.test(t)) return;
    const m = t.match(/^\s*(?:[-*+]|\d+[.)])(?:\s+(?:\[(.)\](?!\()\s*)?(.*))?$/), body = (m ? m[2] || '' : t).trim();
    at[key].end = line;
    if (!body || /^Q[.．]/.test(body)) return; // 空の行と、ひな形の問い
    if (key !== PRACTICE[0]) return void out[key].push(body.replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1'));
    if (!m || (m[1] !== undefined && !/[ xX]/.test(m[1]))) return; // やめた印（[-]）の行は選んでいない
    const depth = t.match(/^\s*/)[0].length;
    if (depth > (indent ??= depth)) { // 字下げした行は、上の仕事のメモ。上が「- 仕事」のような分類で、チェックがあれば仕事として読む
      if (!top?.bare || m[1] === undefined) return;
      top.group = true;
    }
    const link = body.match(/\[\[([^\]|#]+)[^\]]*\]\]/);
    const row = { line, done: m[1] === 'x' || m[1] === 'X', box: m[1] === ' ' || m[1] === 'x' || m[1] === 'X', bare: m[1] === undefined, start: null, minutes: null, text: body, link: link ? link[1].trim() : '' };
    if (depth <= indent) top = row;
    rows.push(row);
  });
  return { parts: out, rows: rows.filter(row => !row.group), at };
}
// 質問の文が、今日選んだどの仕事のものかを決める。文に入っている名前のうち、いちばん長いものを採る。選んでいない仕事の名前なら当てない
// 名前のない文は、時刻で当てる。どちらでも分からない文は rest に残す
function matchQuestions(items, lines, others = []) {
  const map = new Map(), rest = [], free = [], left = () => items.filter(i => !map.has(i.id));
  for (const x of lines) {
    const n = label(x), long = names => names.filter(k => k && n.includes(k)).reduce((a, b) => (b.length > a.length ? b : a), '');
    const mine = long(items.map(i => label(i.name))), other = long(others.map(label));
    if (!mine && !other) { free.push(x); continue; }
    const item = mine.length >= other.length && left().find(i => label(i.name) === mine);
    if (item) map.set(item.id, x); else if (mine.length < other.length) rest.push(x);
  }
  for (const x of free) {
    const hit = left().filter(i => {
      const m = String(i.time ?? '').match(/^(\d{1,2}):(\d{2})$/);
      return m && new RegExp(`(^|\\D)0?${+m[1]}(:${m[2]}|時${+m[2] ? `0?${+m[2]}分` : '(?!\\d|間)'})`).test(label(x));
    });
    if (hit.length === 1) map.set(hit[0].id, x); else rest.push(x);
  }
  return { map, rest };
}
// 質問型アクションの下に、下書きの行を足す。書いてある行は変えない
function addQuestions(text, questions) {
  const at = readPractice(text).at.質問型アクション;
  if (!at || !questions.length) return text;
  const lines = text.split('\n'), head = lines.slice(0, at.end + 1), rest = lines.slice(at.end + 1);
  while (head.length > at.start + 1 && /^\s*[-*+]?\s*$/.test(head[head.length - 1])) head.pop();
  if (/^#|^\s*(```|~~~)/.test(head[head.length - 1])) head.push(lines[at.start].endsWith('\r') ? '\r' : '');
  const end = lines[at.start].endsWith('\r') ? '\r' : '';
  return [...head, ...questions.map(q => `- ${q}${end}`), ...rest].join('\n');
}
// 同じ仕事の行のうち、終わりの付き方がちがうまとまり（選択、予定）だけをそろえる。予定を2行に分けた途中の [x] は残す
function tick(text, heading, wanted, done) {
  const lines = text.split('\n');
  for (const rows of [readSchedule(text, heading), readPractice(text).rows]) {
    if (done) for (const row of rows) if (row.bare && wanted(row)) lines[row.line] = lines[row.line].replace(/^(\s*(?:[-*+]|\d+[.)])\s+)/, '$1[x] '); // チェックのない行には付ける
    const mine = rows.filter(row => row.box && wanted(row));
    if (mine.length && mine.every(row => row.done) !== done) for (const row of mine) if (row.done !== done) lines[row.line] = lines[row.line].replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[.\]/, `$1[${done ? 'x' : ' '}]`);
  }
  return lines.join('\n');
}
// 選択と予定のチェックが食い違えば、前にそろっていた状態から変わったほうを採る
function lineDone(rows, base) {
  const parts = [rows.filter(r => r.box && r.start !== null), rows.filter(r => r.box && r.start === null)].filter(x => x.length).map(x => x.every(r => r.done));
  return parts.every(x => x === parts[0]) ? parts[0] : typeof base === 'boolean' ? !base : true;
}
// あとから足した側（選択か予定）の空のチェックでは、完了を取り消さない
const sidesOf = rows => (rows.some(r => r.start === null) ? '選' : '') + (rows.some(r => r.start !== null) ? '予' : '');
function settled(rows, sides) {
  if (!sides) return rows;
  const old = r => sides.includes(r.start === null ? '選' : '予'), added = rows.filter(r => !old(r));
  return rows.some(old) && added.length && !added.every(r => r.done) ? rows.filter(old) : rows;
}
function winner(line, task, base) {
  if (line === task) return 'same';
  if (typeof base === 'boolean') return line !== base ? 'line' : 'task';
  return line ? 'line' : 'task'; // はじめて見る組み合わせ
}
// 予定の行にあるタスクは「今日」のものとして扱い、時刻も行のほうに合わせる
function applySchedule(tasks, rows, date) {
  // 同じタスクが2行あれば、まだ終わっていない最初の行の時刻を使う。「デイリータスクの選択」の行は、選んだことだけを表す
  const byId = new Map(), picked = new Set(rows.map(row => row.task).filter(Boolean));
  for (const row of rows) if (row.task && row.start !== null && (!byId.has(row.task) || (byId.get(row.task).done && !row.done))) byId.set(row.task, row);
  return tasks.map(t => {
    const row = byId.get(t.id);
    if (!row) return picked.has(t.id) ? { ...t, 今日: date } : t;
    return { ...t, 今日: date, 時刻: `${Math.floor(row.start / 60)}:${String(row.start % 60).padStart(2, '0')}`, timeEstimate: row.minutes ?? t.timeEstimate };
  });
}

const DAYS = ['日', '月', '火', '水', '木', '金', '土'];
const nextDay = (date, n = 1) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);
const weekday = date => new Date(Date.parse(date)).getUTCDay();
// 「納期: 29日」のように書くと、プロパティは文字でなく組で読まれる。元の文に戻す
const plain = v => (v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}：${plain(x)}`).join('、') : String(v ?? ''));
// 時間は「24」「1.5時間」「1.5h」だけを読む。「90分」「1:30」を別の数字として読まない
const hours = v => { const m = plain(v).normalize('NFKC').trim().match(/^(\d+(?:\.\d+)?)\s*(?:時間|h)?$/i); return m ? Number(m[1]) : null; };
const perDayHours = v => { const n = hours(v); return n !== null && n <= 24 ? n : null; };
// 曜日は「月」「月曜」「月・水・金」「平日」を読む。読めないものは bad に残す
function readDays(v) {
  const on = [], bad = [];
  for (const raw of list(v).flatMap(x => plain(x).split(/[、,，・/\s]+/)).filter(Boolean)) {
    if (raw === '毎日') on.push(...DAYS); else if (raw === '平日') on.push(...DAYS.slice(1, 6));
    else { const d = raw.replace(/曜日?$/, ''); if (DAYS.includes(d)) on.push(d); else bad.push(raw); }
  }
  return { on, bad };
}
// 始まりの日から終わりの日までの、使える時間の合計。祝日は休日として数える
function hoursBetween(from, to, usual, busy = []) {
  const week = perDayHours(usual.平日の時間), rest = perDayHours(usual.休日の時間), off = list(usual.祝日).map(day);
  if (!realDate(from) || !realDate(to) || from > to || nextDay(from, 366) < to || week === null || rest === null) return null;
  let sum = 0;
  for (let d = from; d <= to; d = nextDay(d)) {
    const taken = busy.filter(b => b.date === d).reduce((n, b) => n + b.hours, 0);
    sum += Math.max(0, (weekday(d) % 6 === 0 || off.includes(d) ? rest : week) - taken);
  }
  return tidy(sum);
}
const workDays = (from, to, on) => { let n = 0; for (let d = from; d < to; d = nextDay(d)) if (!on.length || on.includes(DAYS[weekday(d)])) n++; return n; };
// 残りの量が終わる日。再開の日だけ少なくできる。取り組む曜日がなければ毎日
function finishDate(left, perDay, on, from, first) {
  if (!(perDay > 0) || !realDate(from) || !(left > 0)) return '';
  let d = from, started = false;
  for (let i = 0; i < 3660; i++, d = nextDay(d)) {
    if (on.length && !on.includes(DAYS[weekday(d)])) continue;
    left -= !started && first > 0 ? first : perDay;
    started = true;
    if (left <= EPS) return d;
  }
  return '';
}
const cells = row => plain(row).split(/[|｜]/).map(x => x.trim());
// 「集客｜15｜動画2本と記事1本」の形の行を読む。同じ名前は1つにまとめる
function readParts(rows, key, errors) {
  const parts = [];
  for (const row of list(rows)) {
    const [name, time, note] = cells(row), n = hours(time);
    if (!name || n === null) { errors.push(`「${key}」の「${plain(row)}」を、「名前｜15｜ひとこと」のように直してください。時間は数字で書きます`); continue; }
    const same = parts.find(p => p.name === name);
    if (same) { same.hours = tidy(same.hours + n); same.note = [same.note, note].filter(Boolean).join('。'); } else parts.push({ name, hours: n, note: note || '' });
  }
  return parts;
}
// 組み直しの画面に出す数字と、直してほしいところ
function replan(plan, usual, projects, tasks, today, usualName = 'いつもの1日') {
  const errors = [], from = day(plan.始まり), to = day(plan.納期);
  if (!realDate(from)) errors.push('「始まり」を 2027-01-15 の形で書いてください');
  if (!realDate(to)) errors.push('「納期」を 2027-01-29 の形で書いてください');
  if (realDate(from) && realDate(to) && (from > to || nextDay(from, 366) < to)) errors.push('「納期」は「始まり」から1年のあいだにしてください');
  if (!usual) errors.push(`「${usualName}」が見つかりません。プラグインの設定の「いつもの1日」を確かめてください`);
  else for (const key of ['平日の時間', '休日の時間']) if (perDayHours(usual[key]) === null) errors.push(`「${usualName}」の「${key}」を、1.5 のような0から24までの数字にしてください`);
  usual = usual || {};
  for (const x of list(usual.祝日)) if (!realDate(plain(x).trim())) errors.push(`「${usualName}」の祝日「${plain(x)}」を 2027-01-11 の形で書いてください`);
  // 「2027-01-17｜3｜家族と出かける」の形で書いた、仕事を入れられない時間
  const busy = list(plan.使えない時間).map(row => { const [date, time, why] = cells(row); return { date, hours: hours(time), why: why || '', row: plain(row) }; });
  for (const b of busy) {
    if (!realDate(b.date) || b.hours === null) errors.push(`「使えない時間」の「${b.row}」を、「2027-01-17｜3｜家族と出かける」のように直してください`);
    else if (realDate(from) && realDate(to) && (b.date < from || b.date > to)) errors.push(`「使えない時間」の「${b.row}」が、始まりから納期までの外にあります`);
  }
  for (const b of busy) { const all = realDate(b.date) ? hoursBetween(b.date, b.date, usual) : null; b.taken = all === null ? b.hours : Math.min(all, b.hours); }
  const free = hoursBetween(from, to, usual, busy.filter(b => b.hours !== null)), before = { parts: readParts(plan.今のまま, '今のまま', errors) }, after = { parts: readParts(plan.組み直し, '組み直し', errors) };
  if (!list(plan.今のまま).length) errors.push('「今のまま」に、入った仕事と、もともとの予定の時間を書いてください');
  // 直すところが残っているあいだは、合計と判定を出さない
  for (const x of [before, after]) {
    x.sum = errors.length || !x.parts.length ? null : tidy(x.parts.reduce((n, p) => n + p.hours, 0));
    x.spare = x.sum === null || free === null ? null : tidy(free - x.sum);
  }
  const pauses = list(plan.休むもの).map(row => pause(row, { projects, tasks, today, before, after, from, to }));
  const changes = [...after.parts.map(p => ({ ...p, was: before.parts.find(x => x.name === p.name)?.hours ?? null })),
    ...before.parts.filter(x => !after.parts.some(y => y.name === x.name)).map(x => ({ name: x.name, was: x.hours, hours: null, note: '', pause: pauses.find(p => p.name === x.name) }))];
  return { errors, free, busy, before, after, changes, pauses: pauses.filter(p => !changes.some(c => c.pause === p)) };
}
// 休むものが、再開していつ終わるか。画面を開いた日の残りから数える
function pause(row, { projects, tasks, today, before, after, from, to }) {
  const [name, again, first] = cells(row), out = { name, again: '', warn: [] }, warn = x => { out.warn.push(x); return out; };
  if (!before.parts.some(p => p.name === name)) warn('休まなければかかった時間を、「今のまま」にも書いてください');
  if (!realDate(again || '')) return warn(`再開の日${again ? `「${again}」` : ''}を 2027-02-01 の形で書いてください`);
  out.again = again;
  if (realDate(to) && again <= to && !after.parts.some(p => p.name === name)) warn('再開の日が納期より前です。納期までに使う時間は、「組み直し」にも書いてください');
  const project = projects.find(x => x.name === name);
  if (!project) return warn('同じ名前のプロジェクトが見つからないので、終わる見込みは出せません');
  const state = progress(project, tasks, today);
  if (!state && !blank(project.全体の量)) return warn(`プロジェクト「${name}」の「全体の量」を、320 のような数字だけにしてください`);
  if (!state || project.量の期間 === '月') return out; // 全体の量がない仕事と、月ごとの仕事は、終わる日を出さない
  const left = state.total - state.done, per = amount(project['1日の量']), days = readDays(project.取り組む曜日), limit = day(project.期限);
  if (left <= EPS) { out.finished = true; return out; }
  if (!(per > 0)) return warn(`プロジェクト「${name}」に「1日の量」を書くと、終わる見込みが出ます`);
  if (days.bad.length) return warn(`プロジェクト「${name}」の「取り組む曜日」の「${days.bad.join('、')}」を、「月」「火」のように1つずつ書いてください`);
  if (!blank(project.期限) && !realDate(limit)) warn(`プロジェクト「${name}」の「期限」を 2027-03-28 の形で書いてください`);
  if (!blank(first) && amount(first) === null) warn(`最初の日の量「${first}」を、4 のような数字にしてください`);
  // 今日の分を終えていたら、明日から数える
  const next = tasks.some(t => t.project === project.id && isDone(t) && day(t.完了日) === today) ? nextDay(today) : today;
  const later = (a, b) => (a > b ? a : b), back = again >= next;
  if (back) { out.first = amount(first); out.unit = project.単位 || ''; out.was = finishDate(left, per, days.on, next); }
  // 休み始める日の前までは、いつもどおり進める
  const rest = left - (next < from ? workDays(next, from, days.on) * per : 0);
  out.now = rest <= EPS ? out.was : finishDate(rest, per, days.on, later(again, next), back ? out.first : null);
  out.early = rest <= EPS;
  if (out.now && realDate(limit)) { out.limit = limit; out.inTime = out.now <= limit; }
  return out;
}

/* 前からデイリーノートに書いてある予定を読む。タスクのノートへのリンクがなくてもよい。上の計算とは別で、ここの行は this.rows に混ぜない（選択と予定をそろえる仕組みに書き換えられるため） */
// 時刻の形は Day Planner と同じ：9:00、9.30、9:00 am、930pm。Day Planner が読まない「〜」「から」の終わりと、9am も読む
const HM = '(?:(\\d{1,2})(?:[:：.]?([0-5]\\d))?\\s?([ap])m(?!\\w)|([0-2]?\\d)[:：.]([0-5]\\d)(?![\\d:：]|\\.\\d))';
const SLOT = new RegExp(`${HM}(?:\\s*(?:[-–—〜～~]|から)\\s*${HM}(?:まで)?)?`, 'i');
const SOFT = /^\s*(?:まで|より|から|以降|以内|ごろ|頃|過ぎ|前に|に(?!ん)|の(?!り)|は(?!が|み)|を|へ)/; // 「12/30 の」「16:59 までに」。時刻や日付が文の一部で、予定の始まりではない
const ALL = '*'; // 見出しの設定がこれなら、ノート全体から読む
// 「先の予定」「明日」「明日に回したもの」「12/29（火）」のように、名前全体が今日より先を指すときだけ。「来年の目標づくり」「明日の準備」は今日の仕事
const LATER = /^(?:(?:この)?先の(?:予定|こと)|今後(?:の(?:予定|こと))?|(?:明日|あした|翌日|明後日|あさって|来週|再来週|来月|来年|後日|いつか)(?:以降)?(?:の(?:予定|こと|タスク|用事|仕事)|[にへ](?:回|まわ|送|延ば|移)(?:した|す|った|る)(?:もの|こと|予定|タスク|仕事)?|(?:やる|する)(?:こと|もの)?)?|tomorrow(?:'s (?:plan|tasks|schedule))?|upcoming|later|someday|next (?:week|month))$/i;
const later = (text, date) => { const name = label(text).replace(/[*_`=~#]/g, '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s*\([^()]*\)(?=\s*:?\s*$)/, '').replace(/[\s:]+$/, ''); return LATER.test(name) || otherDay(name.replace(/\s*の予定$/, ''), date); };
const wall = (h, m, ap, h24, m24) => (ap ? (+h % 12) * 60 + (+m || 0) + (/p/i.test(ap) ? 720 : 0) : +h24 * 60 + +m24);
const wallText = (n, ap) => (ap ? `${Math.floor(n / 60) % 12 || 12}:${String(n % 60).padStart(2, '0')} ${n % 1440 < 720 ? 'am' : 'pm'}` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`);
const LEAD = /^(?:#[^\s#]+\s+|\*\*|__|==|[\p{Extended_Pictographic}\uFE0F]+\s*)*/u; // 時刻の前に置く、タグ、飾り、絵文字
// 行の文から時刻を読む。頭になければ、文の中の「10:00 - 11:00」も読む（Day Planner と同じ）
function readSlot(text) {
  const lead = text.match(LEAD)[0], m = text.slice(lead.length).match(new RegExp(`^${SLOT.source}`, 'i'));
  const slot = (x, over) => { const start = wall(...x.slice(1, 6)), end = x[6] || x[9] ? wall(...x.slice(6, 11)) : null; return start < 1800 ? { start, minutes: end === null ? null : (end - start + 2880) % 1440, clock: [wallText(start, x[3]), end === null ? '' : wallText(end, x[8])].filter(Boolean).join(' – '), ...over } : null; };
  if (m) { // head は、時刻で始まる行の印
    const rest = text.slice(lead.length + m[0].length), soft = SOFT.test(rest);
    if (/^[\s|｜:：、,*_=）)–—-]|^$/.test(rest) || soft || /[^\x00-\x7f]/.test(rest[0])) return slot(m, { rest: soft ? text : `${lead.replace(/\*\*|__|==/g, '')}${rest.replace(/^(?:\*\*|__|==)?[\s|｜:：、,–—-]*/, '')}`, soft, head: true });
  }
  const seen = text.replace(/\]\([^)]*\)|\[\[[^\]]*\]\]|`[^`]*`|https?:\S+/g, x => ' '.repeat(x.length)); // リンクの中の数字は見ない
  for (const x of seen.matchAll(new RegExp(`(?<![\\d:：.\\w/-])${SLOT.source}`, 'gi'))) {
    const range = x[6] || x[9], after = seen.slice(x.index + x[0].length);
    if (SOFT.test(after) || (!range && !x[3] && !/[:：]/.test(x[0])) || /\d[/月-]\d{1,2}日?(?:\s*[（(][^）)]*[）)])?\s*$/.test(seen.slice(0, x.index))) continue; // 「16:59 までに」「12/30 10:00」は、今日のその時刻ではない
    return slot(x, { rest: text, soft: !range, head: /^(?:午前|午後|[\s(（[*_])*$/.test(seen.slice(0, x.index)) });
  }
  return null;
}
// 行の頭に、今日より先の日付があるか。「12/30 レンタカーで行く」は先の日、「12/30 のレンタカーを予約する」は今日すること
function otherDay(text, date) {
  const planned = text.match(/(?:[⏳⌛🛫]\uFE0F?\s*|[[(](?:scheduled|start)\s*::\s*)(\d{4}-\d{2}-\d{2})/u);
  if (planned) return planned[1] > date;
  const t = text.slice(text.match(LEAD)[0].length);
  if (/^(?:明日|明後日|あさって|来週|来月|tomorrow)(?=[\s：:、]|\d)/i.test(t)) return true;
  const m = t.match(/^(?:(\d{4})[-/年](?=\d))?(\d{1,2})([-/月])(\d{1,2})日?(\s*[（(][日月火水木金土][^）)]*[）)])?(?=[\s：:〜～]|$|\d{1,2}[:：]\d)/);
  if (!m || (m[3] === '-' && !m[1]) || (!m[5] && SOFT.test(t.slice(m[0].length)))) return false; // 「2-3 ページ」は日付ではない
  const on = y => `${y}-${m[2].padStart(2, '0')}-${m[4].padStart(2, '0')}`, near = on(date.slice(0, 4)), at = m[1] ? on(m[1]) : realDate(near) && (Date.parse(date) - Date.parse(near)) / 864e5 > 180 ? on(+date.slice(0, 4) + 1) : near;
  if (!realDate(at) || at <= date) return false;
  // 「1/2 ページ目」「3/4 終わらせる」は割合。年、月、曜日、時刻がなく、日が10までなら、2週間のうちの日付だけを読む
  const sure = m[1] || m[3] === '月' || m[5] || +m[4] > 10 || /^(?:$|\s*(?:[〜～]|\d{1,2}[:：]\d))/.test(t.slice(m[0].length));
  return !!sure || ((Date.parse(at) - Date.parse(date)) / 864e5 <= 14 && !/^\s*(?:ページ|章|問|回|冊|本|枚|個|件|人|杯|時|分|割|終|進|済|くらい|ぐらい|ほど|だけ|of\b|pages?\b|done\b)/i.test(t.slice(m[0].length)));
}
const MARK = /^([\s>]*(?:[-*+]|\d+[.)])\s+)\[(.)\]/, unmark = raw => raw.replace(/\r$/, '').replace(MARK, '$1[ ]');
// 1行ずつ、今いる見出しと一緒に渡す。コードブロックとプロパティ、%% の中は渡さない
function eachLine(text, visit) {
  let fence = '', note = false, top = /^\uFEFF?---\s*$/.test(text.split('\n', 1)[0].replace('\r', ''));
  text.split('\n').forEach((line, i) => {
    const raw = line.replace(/\r$/, '');
    if (top) { if (i && /^---\s*$/.test(raw)) top = false; return; }
    const f = raw.match(/^[\s>]*(`{3,}|~{3,})/);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = ''; return; }
    if (f) { fence = f[1]; return; }
    const marks = (raw.match(/%%/g) || []).length;
    if (note || (marks && /^\s*%%/.test(raw))) { if (marks % 2) note = !note; return; }
    visit(raw, i, raw.match(/^(#{1,6})\s+(.*?)\s*$/));
  });
}
// その行の上にある、いちばん近い見出しか、まとまりの名前
const headAbove = (lines, i) => { while (--i >= 0) if (/^\S/.test(lines[i]) && !/^(?:[-*+>]|\d+[.)])\s/.test(lines[i])) return lines[i].trim(); return ''; };
// 見出しの下の予定。チェックのある行と、時刻で始まる行を読む。later は、今日より先の行
// どちらでもない行は、タスクのノートへのリンクがあるときだけ、時間なしの予定（bare）として読む。リンク先は linked が調べる
function readAgenda(text, heading, date, linked = () => null) {
  const out = [], count = new Map(), above = [], all = heading === ALL;
  const lines = text.split('\n');
  let inside = all, level = 0, far = 0, group = false, blankLine = true;
  for (const raw of text.split('\n')) { const k = unmark(raw); count.set(k, (count.get(k) || 0) + 1); }
  const nth = new Map(), at = text.split('\n').map(raw => { const k = unmark(raw), n = nth.get(k) || 0; nth.set(k, n + 1); return n; });
  eachLine(text, (raw, line, h) => {
    if (h) {
      const deep = h[1].length;
      above.length = 0; group = false; blankLine = true;
      if (!all && h[2] === heading) { inside = true; level = deep; far = 0; return; }
      if (!all && inside && deep <= level) inside = false;
      if (far && deep <= far) far = 0;
      if (inside && !far && later(h[2], date)) far = deep;
      return;
    }
    if (!inside) return;
    if (!raw.trim()) { blankLine = true; return; }
    const m = raw.match(/^([\s>]*)(?:[-*+]|\d+[.)])\s+(?:\[(.)\](?!\()\s*)?(.*)$/);
    if (!m) { // 「先の予定」のような1行は、下の行のまとまりの名前。区切りの線でも、まとまりが終わる
      if (/^\S/.test(raw) && !/^[|>]/.test(raw) && (blankLine || later(raw, date) || /^-{3,}$/.test(raw))) { group = later(raw, date); above.length = 0; }
      return void (blankLine = false);
    }
    blankLine = false;
    const mark = m[2], body = m[3].trim(), d = depth(m[1].replace(/>\s?/g, ''));
    while (above.length && above[above.length - 1].depth >= d) above.pop();
    const up = above[above.length - 1], read = readSlot(body), slot = mark === undefined && !read?.head ? null : read; // チェックのない行の、文の途中の時刻は読まない
    const row = { line, raw, n: at[line], of: count.get(unmark(raw)), head: headAbove(lines, line), depth: d, box: mark === ' ' || mark === 'x' || mark === 'X', done: mark === 'x' || mark === 'X', start: slot ? slot.start : null, minutes: slot ? slot.minutes : null, clock: slot ? slot.clock : '', text: slot ? slot.rest : body, later: !!far || group || !!up?.row.later || otherDay(body, date), kids: [], again: /🔁|[[(]repeat\s*::/u.test(body) };
    const to = mark === undefined && !slot && !up && body ? linked(body) : null;
    if (to) { row.bare = to.path; row.done = to.done; }
    const kept = body && !/^[-><]$/.test(mark || '') && (mark !== undefined || to || (slot && !(up && slot.soft)));
    above.push({ depth: d, row: kept && !to ? row : up?.row || { later: row.later } });
    if (!kept || !shorten(row.text)) return;
    const link = body.match(/\[\[([^\]|#]+)[^\]]*\]\]/);
    row.link = link ? link[1].trim() : '';
    // 時刻のない子の行は、上の行の中に出す。上がもう終わっていれば、残った仕事として別に出す
    if (slot === null && up?.row.kids && (!up.row.done || row.done)) up.row.kids.push(row); else out.push(row);
  });
  return out;
}
// 設定の見出しがノートにあれば、その文字のまま返す。「Today（リモート）」「📌 Today」も同じ見出しとして読む
const headKey = v => label(v).replace(/[*_`=~]/g, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/[\s:]+$/, '').toLowerCase();
function findHeading(text, wanted) {
  if (wanted === ALL) return ALL;
  const heads = []; eachLine(text, (raw, i, h) => { if (h) heads.push(h[2]); });
  return heads.find(x => x === wanted) ?? heads.find(x => headKey(x) && headKey(x) === headKey(wanted)) ?? '';
}
// 候補の見出しのうち、予定が書いてある最初のもの。なければ、タスクへのリンクの行がある最初のもの。どれも空なら、ノートにある最初のもの
function pickHeading(text, wanted, date, linked) {
  const have = [...new Set(wanted.map(x => findHeading(text, x)).filter(Boolean))];
  return have.find(x => readAgenda(text, x, date).length) || (linked && have.find(x => readAgenda(text, x, date, linked).length)) || have[0] || '';
}
// 予定らしい行がある見出し。時刻のある行が多い順
function offers(text, date) {
  const heads = new Map(); let now = '', skip = 0;
  eachLine(text, (raw, i, h) => {
    if (h) { const d = h[1].length; if (skip && d <= skip) skip = 0; if (!skip && (practiceKey(h[2]) || later(h[2], date))) skip = d; now = h[2]; }
    if (!skip && !heads.has(now)) heads.set(now, 0);
  });
  return [...heads.keys()].map(name => { const rows = readAgenda(name ? text : text.replace(/^#{1,6}\s[\s\S]*/m, ''), name || ALL, date).filter(x => !x.later); return { name: name || ALL, timed: rows.filter(x => x.start !== null).length, count: rows.length, boxes: rows.filter(x => x.box).length, key: rows.map(x => x.line).join() }; })
    .filter((x, i, all) => x.count && !all.slice(i + 1).some(y => y.key === x.key)) // 上の見出しと下の見出しで同じ行なら、下だけを出す
    .sort((a, b) => b.timed - a.timed || (a.timed ? a.count - b.count : b.count - a.count));
}
// 1行のチェックだけを変える。書く直前の文で「同じ文の何番目か」を数え、数が変わっていれば触らない（null）
function tickRow(text, row, done) {
  const lines = text.split('\n'), same = lines.flatMap((x, i) => (unmark(x) === unmark(row.raw) ? [i] : [])), i = same[row.n];
  if (same.length !== row.of || i === undefined || (row.of > 1 && headAbove(lines, i) !== row.head)) return null;
  const mark = lines[i].match(MARK)?.[2];
  if (!/^[ xX]$/.test(mark || '')) return null;
  if ((mark !== ' ') !== done) lines[i] = lines[i].replace(MARK, `$1[${done ? 'x' : ' '}]`);
  return lines.join('\n');
}
// 画面に出す文。リンクは名前だけ、タグと、Tasks が行の終わりに付ける印は外す
function words(text) {
  const link = '(?:!?\\[\\[[^\\]]*\\]\\]|\\[[^\\]]*\\]\\([^)]*\\))';
  return text.replace(/\[\s*(?:→|⇒)[^\]]*\]\([^)]*\)/g, '').replace(new RegExp(`\\s*(?:→|⇒)\\s*${link}(?:\\s*[、,]?\\s*${link})*\\s*$`, 'u'), '')
    .replace(/!\[\[[^\]]*\]\]/g, '').replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, (_, name) => name.split('/').pop()).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[⏳⌛📅🛫➕✅❌]\uFE0F?\s*\d{4}-\d{2}-\d{2}|[🔺⏫🔼🔽⏬]\uFE0F?|🔁[^⏳📅🛫➕✅❌🔺⏫🔼🔽⏬🏁🆔⛔#]*|🏁\s*\w+|(?:🆔|⛔)\s*[\w,-]+/gu, '').replace(/[[(][a-zA-Z]\w*\s*::[^\])]*[\])]/g, '')
    .replace(/(^|[\s（(）)])#[\p{L}\p{N}_/-]+/gu, '$1').replace(/\s\^[\w-]+$/, '').replace(/\*\*|__|~~|==|`/g, '').replace(/（\s*）|\(\s*\)/g, '').replace(/\s+([（）、。：])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}
const wide = s => [...s].reduce((n, c) => n + (/[\x00-\xff]/.test(c) ? 0.5 : 1), 0);
// 長い行を、かっこの補足、2つめの文、コロンの後ろの順に外して短くする。語の途中では切らない
function shorten(text) {
  const full = words(text);
  if (wide(full) <= 24) return full;
  const OPEN = '（(「『[【', SHUT = '）)」』]】';
  let deep = 0, kept = '', cut = false, note = 0;
  for (const c of full) {
    if (OPEN.includes(c)) { deep++; if ('（('.includes(c) && !note) note = deep; }
    if (!deep && /[。！？]/.test(c)) { if (c !== '。') kept += c; cut = true; break; }
    if (!note) kept += c;
    if (SHUT.includes(c) && deep) { if (note === deep) note = 0; deep--; }
  }
  kept = (kept.trim() && !note ? kept : full).replace(/\s+([、。])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  const head = kept.match(/^(.{4,}?)[：:]\s*\S/);
  return wide(kept) > 40 && head ? head[1].trim() : kept;
}
// 予定の名前。タスクへのリンクだけで出す行は「名前：くわしい中身」の書き方が多いので、名前だけにする。「（」より後ろの「：」と、時刻の「:」では切らない
function brief(row) {
  const m = row.bare && words(row.text).match(/^((?:[^：:（(「『【[]|:(?!\s)){4,}?)(?:：|:\s)\s*\S/);
  return m ? m[1].trim() : shorten(row.text);
}
// いちばん上の予定の、残りか、始まるまでの時間
const remain = (x, kind, minute) => (!x || x.start === null ? '' : kind === 'いま' && x.minutes ? `あと${inHours(x.start + x.minutes - minute)}` : kind === 'つぎ' ? `${inHours(x.start - minute)}後` : '');
const tagsOf = text => [...text.replace(/\]\([^)]*\)|\[\[[^\]]*\]\]/g, '').matchAll(/(?:^|[\s（(）)])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)].map(x => x[1]).filter(x => x !== 'task');
// 今の時刻で、いちばん上に出すもの、このあと、時刻の過ぎたものに分ける。終わりのない行は、次の行が始まるまで
function arrange(items, minute) {
  const timed = items.filter(x => x.start !== null).sort((a, b) => a.start - b.start), open = items.filter(x => !x.done);
  const end = x => (x.minutes ? x.start + x.minutes : timed.find(y => y.start > x.start)?.start ?? 1440);
  const live = timed.filter(x => !x.done), now = live.filter(x => x.start <= minute && minute < end(x)).at(-1);
  const next = live.filter(x => x.start > minute), over = live.filter(x => x !== now && x.start <= minute && end(x) <= minute), during = live.filter(x => x !== now && x.start <= minute && minute < end(x));
  const free = open.filter(x => x.start === null), left = x => x.box || x.kids.some(k => !k.done), missed = over.filter(left), gone = over.filter(x => !left(x));
  const top = now || next[0] || missed.at(-1) || free[0] || null, kind = !top ? '' : top === now ? 'いま' : top === next[0] ? 'つぎ' : top.start === null ? '時間なし' : '時間が過ぎた予定';
  const rest = list => list.filter(x => x !== top);
  return { top, kind, next: rest([...during, ...next]), free: rest(free), missed: rest(missed), gone: [...items.filter(x => x.done), ...gone].sort((a, b) => (a.start ?? 9999) - (b.start ?? 9999)) };
}

// ひな形のファイルをまだ置いていない人のための、templates フォルダーと同じ中身。ファイルがあれば、そちらを使う
const TEMPLATES = {
  '08_テンプレート/年間.md': "```polaris-planner\nシート\n```\n\n## ターゲット\n\n### 仕事\n\n- [ ] \n\n### 勉強\n\n- [ ] \n\n### プライベート\n\n- [ ] \n\n## 重要度チェック\n\n\n## 具象イメージング\n\n\n## リバースプランニング\n\n- [[{{date:YYYY}}-Q4]]\n\t- 仕事：\n\t- 勉強：\n\t- プライベート：\n- [[{{date:YYYY}}-Q3]]\n\t- 仕事：\n\t- 勉強：\n\t- プライベート：\n- [[{{date:YYYY}}-Q2]]\n\t- 仕事：\n\t- 勉強：\n\t- プライベート：\n- [[{{date:YYYY}}-Q1]]\n\t- 仕事：\n\t- 勉強：\n\t- プライベート：\n",
  '08_テンプレート/四半期.md': "[[{{date:YYYY}}]]\n\n```polaris-planner\nシート\n```\n\n## ターゲット\n\n### 仕事\n\n- [ ] \n\n### 勉強\n\n- [ ] \n\n### プライベート\n\n- [ ] \n\n## 重要度チェック\n\n\n## 具象イメージング\n\n\n## リバースプランニング\n\n- \n",
  '08_テンプレート/月間.md': "[[{{date:YYYY-[Q]Q}}]] [[{{date:YYYY}}]]\n\n```polaris-planner\nシート\n```\n\n## ターゲット\n\n### 仕事\n\n- [ ] \n\n### 勉強\n\n- [ ] \n\n### プライベート\n\n- [ ] \n\n## 重要度チェック\n\n\n## 具象イメージング\n\n\n## リバースプランニング\n\n- \n",
  '08_テンプレート/週間.md': "[[{{thursday:YYYY-MM}}]] [[{{thursday:YYYY-[Q]Q}}]] [[{{thursday:YYYY}}]]\n\n```polaris-planner\nシート\n```\n\n## ターゲット\n\n### 仕事\n\n- [ ] \n\n### 勉強\n\n- [ ] \n\n### プライベート\n\n- [ ] \n\n## 重要度チェック\n\n\n## 具象イメージング\n\n\n## リバースプランニング\n\n- [[{{sunday:YYYY-MM-DD}}|{{sunday:M月D日}}（日）]]：\n- [[{{saturday:YYYY-MM-DD}}|{{saturday:M月D日}}（土）]]：\n- [[{{friday:YYYY-MM-DD}}|{{friday:M月D日}}（金）]]：\n- [[{{thursday:YYYY-MM-DD}}|{{thursday:M月D日}}（木）]]：\n- [[{{wednesday:YYYY-MM-DD}}|{{wednesday:M月D日}}（水）]]：\n- [[{{tuesday:YYYY-MM-DD}}|{{tuesday:M月D日}}（火）]]：\n- [[{{monday:YYYY-MM-DD}}|{{monday:M月D日}}（月）]]：\n\n## デイリータスク\n\n- \n",
  '08_テンプレート/デイリーノート.md': "[[{{date:GGGG-[W]WW}}]]\n\n```polaris-planner\n今日\n```\n\n## 頭の中を書き出す\n\n- \n\n## 実践設定シート\n\n### デイリータスクの選択\n\n- [ ] \n\n### 障害コントラスト\n\n- \n\n### 障害フィックス\n\n- \n\n### 質問型アクション\n\n```polaris-planner\n実践設定\n```\n\n- \n\n### 現実イメージング\n\n- \n\n### 固定式ビジュアルリマインダー\n\n- \n\n## 今日の予定\n\n- [ ] \n\n## 今日の記録\n\n- \n\n## 夜のひとこと\n\n- \n",
  '08_テンプレート/プロジェクト.md': "---\nカテゴリー:\n状態: 進行中\n並び:\nひとこと:\n期限:\n全体の量:\n単位:\n量の名前:\n時刻:\n場所:\n---\n\n```polaris-planner\nプロジェクト\n```\n\n## 何のため\n\n%% なぜやるのか。1年のシートのどの目標につながるか %%\n\n## 終わったと言える状態\n\n%% 何がどうなったら終わりか。1行に1つ %%\n\n- [ ] \n\n## 進め方\n\n%% 大きな区切りを4〜7個、日付の順に。例：1月9日　1本目の動画を公開する %%\n\n- [ ] \n\n## 決めたこと\n\n%% 日付　決めたこと。理由 %%\n\n- \n\n## 資料とメモ\n\n%% ノートへのリンクと、何が書いてあるか %%\n\n- \n\n## 作業の記録\n\n%% 新しいものを上に。例：2027-01-09　本人の話　したこと。次にすること %%\n\n- \n\n## つまずいたこと\n\n%% 何で止まったか。次はどうするか %%\n\n- \n",
};
const core = { DEFAULTS, TEMPLATES, readSlot, otherDay, readAgenda, findHeading, pickHeading, offers, tickRow, words, shorten, brief, tagsOf, arrange, remain,  repeatHint, isPlan, addHeads, forget, splitGoal, fillSteps, noTargets, inherit, addGoals, toMake, dayLine, week, parseNote, lastLog, outline, due, nameError, fill, hours, readDays, hoursBetween, finishDate, replan, readSchedule, tick, winner, lineDone, settled, sidesOf, readPractice, matchQuestions, addQuestions, applySchedule, pickToday, question, span, chain, progress, complete, reopen, periods, parseSheet, plan, above, problems, when, past, around, nick, monday, doneThisWeek, visible, realDate, calc, outlook, near, missedReview, missedWeek, periodKeys, weekStart, clockText };

/* ---- Obsidianの画面 ---- */
class Home extends MarkdownRenderChild {
  constructor(el, plugin) { super(el); this.plugin = plugin; this.app = plugin.app; }

  onload() {
    this.containerEl.addClass('plrs');
    const later = () => { window.clearTimeout(this.timer); this.timer = window.setTimeout(() => this.draw(), 80); };
    // 押しているあいだに描き直すと、押したことにならない。離すまで待つ
    this.registerDomEvent(this.containerEl, 'pointerdown', () => {
      const win = this.containerEl.win, ends = ['pointerup', 'pointercancel']; // タブを別の窓へ移すと変わるので、押すたびに見る
      const up = () => { for (const type of ends) win.removeEventListener(type, up); this.held = false; if (this.waiting) { this.waiting = false; later(); } };
      this.held = true;
      for (const type of ends) win.addEventListener(type, up);
    });
    const mine = file => { if (this.plugin.cares(file.path)) later(); };
    this.registerEvent(this.app.metadataCache.on('changed', mine));
    // 日のノートは、できたときと消えたときだけ見る（「今週」の押せる日が変わる）
    const listed = path => this.plugin.cares(path) || (path.startsWith(this.plugin.folder('dailyFolder')) && realDate(path.split('/').pop().replace(/\.md$/, ''))) || path === this.plugin.dailyPath();
    for (const name of ['create', 'delete']) this.registerEvent(this.app.vault.on(name, file => { if (listed(file.path)) later(); }));
    this.registerEvent(this.app.vault.on('rename', (file, old) => { if (listed(old) || listed(file.path)) later(); }));
    this.registerEvent(this.app.workspace.on('polaris-planner:refresh', later));
    // 日付が変わったときと、いちばん上に出す予定が変わったときに出し直す
    this.registerInterval(window.setInterval(() => { if (this.date !== this.plugin.today() || (this.shown && this.shown !== this.slots().sign)) this.draw(); else if (this.shown) this.tell?.(); }, 20000));
    this.draw();
  }
  onunload() { this.gone = true; window.clearTimeout(this.timer); }

  // Cmdを押しながらと、マウスの真ん中のボタンは新しいタブ。文字をなぞって選んだときは開かない
  open(e, file) {
    e.preventDefault();
    const picked = this.containerEl.doc.getSelection();
    if (e.detail && !picked.isCollapsed && this.containerEl.contains(picked.anchorNode)) return;
    this.plugin.openIn(this.app.workspace.getLeaf(Keymap.isModEvent(e)), file);
  }
  link(parent, text, file, cls = '') {
    const a = parent.createEl('a', { text, cls: `plrs-link ${cls}`, href: '#' });
    a.onclick = e => this.open(e, file);
    a.onauxclick = e => { if (e.button === 1) this.open(e, file); };
    return a;
  }
  // カードや行の全体を押せるようにする。中のリンクとボタンは、それぞれの働きのまま。キーボードでは中のリンクを使う
  press(el, file) {
    el.addClass('plrs-press');
    const go = e => { if (!e.target.closest('a, button')) this.open(e, file); };
    el.onclick = go;
    el.onauxclick = e => { if (e.button === 1) go(e); };
    return el;
  }

  // シートの本文を読んでから描く。読むあいだに次の描き直しが来たら、古いほうは捨てる
  async draw() {
    const turn = (this.turn = (this.turn || 0) + 1);
    await this.plugin.loadSheets();
    if (this.held) this.waiting = true;
    else if (turn === this.turn && !this.gone) this.render();
  }

  render() {
    const { plan, late, projects, tasks } = this.plugin.read();
    const date = (this.date = this.plugin.today()), root = this.containerEl;
    root.empty();
    this.go(root, '今日のノート', () => this.plugin.openDaily(), `${date.slice(0, 4)}年${Number(date.slice(5, 7))}月${Number(date.slice(8))}日（${DAYS[weekday(date)]}）`);
    if (this.plugin.converts()) root.createEl('p', { text: '仕事や目標の行の右に出る小さな印（タスクノートに変換）は、押さないでください。押すと、行が書き換わり、ノートが別の場所にできることがあります。TaskNotesの設定の「外観と操作」で「チェックボックスの横に変換ボタンを表示」をオフにすると、印とこの知らせが消えます。', cls: 'plrs-note plrs-danger' });
    this.problems(root, problems(this.plugin.sheetList(), date).filter(x => !past(x.sheet.期間, date)));
    this.late(root, late, date);
    // デイリーノートに書いてある予定があれば、次にすることをいちばん上に出す。目標はその下
    const slots = this.slots(projects, tasks), first = slots.own || (!plan && !slots.items.length && this.plugin.offer.length);
    this.shown = slots.own ? slots.sign : '';
    const daily = () => (slots.own ? this.schedule(root, slots, projects, plan) : this.today(root, projects, tasks, date));
    if (first) daily();
    if (plan) { this.year(root, plan.年, date); this.relay(root, plan, date); if (plan.年.期間 === date.slice(0, 4)) this.nextYear(root, date); } else this.none(root, date);
    if (!first) daily();
    if (slots.own) this.practice(root); // 予定が上に出る日も、シートは年の計画の下に残す。ほかの日は today が出す
    this.week(root, projects, tasks, date);
    this.finished(root, projects, tasks, date);
    this.projects(root, projects, tasks, date);
    this.memos(root);
    if (this.plugin.fixedDate()) root.createEl('p', { text: `${date}の画面を表示しています（設定で日付を固定中）`, cls: 'plrs-empty plrs-fixed' });
  }

  home(root, left) {
    const home = this.app.vault.getFileByPath(normalizePath(this.plugin.settings.homePath));
    if (home) this.go(root, 'ホーム', () => this.app.workspace.getLeaf(false).openFile(home), left);
    else if (left) root.createDiv({ text: left, cls: 'plrs-label' });
  }

  problems(root, list) {
    for (const { sheet, text } of list) {
      const p = root.createDiv('plrs-danger');
      this.link(p, sheet.name, sheet.file);
      p.createSpan({ text: `：${text}` });
    }
  }

  // 年の目標がまだない人への案内。12月は、来年を先に出す
  none(root, date) {
    const year = date.slice(0, 4), names = date.slice(5, 7) === '12' ? [String(Number(year) + 1), year] : [year], own = names.filter((name, i) => !i || !this.plugin.usedYear(name)); // 今年のノートを別のことに使っている人に、12月から今年の目標は勧めない
    this.goal(root, own);
  }
  // 12月には、来年のノートを作るボタンを出す
  nextYear(root, date) {
    const next = String(Number(date.slice(0, 4)) + 1);
    if (date.slice(5, 7) === '12' && !this.plugin.hasYear(next)) this.goal(root, [next]);
  }
  goal(root, names) {
    root.createEl('h3', { text: '目標' });
    const card = root.createDiv('plrs-card plrs-ask'), [first] = names, used = this.plugin.usedYear(first);
    card.createDiv({ text: used === 'away' ? `「${first}」という名前のノートが、もう別のフォルダーにあります。このプラグインの設定の「期間のノートのフォルダー」をそのフォルダーにすると、${first}年の目標を書けます。` : `${first}年の目標を書くと、四半期、月、週の目標と今日の予定が、この画面に並びます。` });
    if (used === 'away') return;
    const row = card.createDiv('plrs-ask-row');
    names.forEach((name, i) => {
      const had = this.plugin.usedYear(name), button = row.createEl('button', { text: had ? `${name}年のノートに目標の欄を足す` : `${name}年の目標を作る`, cls: i ? '' : 'mod-cta' });
      button.onclick = async () => { button.disabled = true; if (!await (had ? this.plugin.addPlan(name) : this.plugin.makeSheet(name))) button.disabled = false; };
    });
  }
  makeButton(root, name) {
    const button = root.createEl('button', { text: `「${name}」を作る` });
    button.onclick = async () => { button.disabled = true; if (!await this.plugin.makeSheet(name)) button.disabled = false; };
  }

  missing(root, key, date) {
    const name = periods(date)[key];
    root.createDiv({ text: `「${name}」のノートがまだありません`, cls: 'plrs-empty' });
    this.makeButton(root, name);
  }

  go(root, text, action, left = '') {
    const row = root.createDiv('plrs-go');
    row.createSpan({ text: left, cls: 'plrs-label' });
    row.createEl('button', { text }).onclick = action;
  }

  picture(parent, sheet, part) {
    const name = sheet.data[part].image, image = name && this.app.metadataCache.getFirstLinkpathDest(getLinkpath(name), sheet.file.path);
    if (image) parent.createEl('img', { attr: { src: this.app.vault.getResourcePath(image), alt: part } });
  }

  // ターゲットを、見出し（仕事、勉強など）ごとに並べる
  targets(parent, sheet) {
    if (!sheet.data.groups.length) return void parent.createDiv({ text: 'ターゲットをまだ書いていません', cls: 'plrs-empty' });
    for (const group of sheet.data.groups) {
      const row = parent.createDiv(`plrs-target${group.name ? '' : ' is-plain'}`);
      if (group.name) row.createDiv({ text: group.name, cls: 'plrs-label' });
      const list = row.createDiv();
      for (const x of group.items) list.createDiv({ text: x.text, cls: `plrs-question${x.done ? ' is-done' : ''}` });
    }
  }

  // 1年のシート
  year(root, sheet, date) {
    const head = root.createDiv('plrs-head');
    head.createDiv({ text: `${String(sheet.期間)}年の計画`, cls: 'plrs-goal-title' });
    this.link(head, 'ノートを開く', sheet.file, 'plrs-open');
    const box = this.press(root.createDiv('plrs-goal'), sheet.file);
    this.picture(box, sheet, '具象イメージング');
    const text = box.createDiv('plrs-goal-text');
    this.targets(text, sheet);
    for (const part of ['重要度チェック', '具象イメージング']) {
      const row = text.createDiv('plrs-row'), value = sheet.data[part].text;
      row.createSpan({ text: part, cls: 'plrs-label' });
      row.createSpan({ text: value || 'まだ書いていません', cls: value ? '' : 'plrs-empty' });
    }
  }

  // 四半期、月、週のシート。上のリバースプランニングが、下のターゲットになる
  relay(root, plan, date) {
    const row = root.createDiv('plrs-relay'), q = Math.ceil(Number(date.slice(5, 7)) / 3);
    for (const [key, label] of [['四半期', `${q * 3 - 2}〜${q * 3}月`], ['月', `${Number(date.slice(5, 7))}月`], ['週', `今週 ${periods(date).週.slice(5)}`]]) {
      const sheet = plan[key], card = row.createDiv('plrs-card'), head = card.createDiv('plrs-head');
      head.createDiv({ text: sheet && String(sheet.期間) !== periods(date)[key] ? when(sheet, date) : label, cls: 'plrs-question' });
      if (key === '週') card.createDiv({ text: span7(sheet ? sheet.期間 : periods(date).週), cls: 'plrs-label' });
      if (!sheet) { this.missing(card, key, date); continue; }
      this.press(card, sheet.file);
      this.link(head, 'ノートを開く', sheet.file, 'plrs-open');
      this.picture(card, sheet, '具象イメージング');
      this.targets(card, sheet);
      for (const part of ['重要度チェック', '具象イメージング']) {
        const value = sheet.data[part].text;
        card.createDiv({ text: part, cls: 'plrs-label plrs-gap' });
        card.createDiv({ text: value || 'まだ書いていません', cls: value ? '' : 'plrs-empty' });
      }
      this.differs(card, sheet);
    }
  }
  differs(root, sheet) {
    const up = above(sheet, this.plugin.sheetList());
    if (up?.empty && sheet.data.groups.length) root.createDiv({ text: `「${up.sheet.name}」のリバースプランニングで、「${sheet.name}」の下に、短期目標を字下げして書いてください`, cls: 'plrs-danger plrs-gap' });
    if (!up?.lacks.length) return;
    const row = root.createDiv('plrs-gap');
    row.createDiv(sheet.data.groups.length ? { text: `「${up.sheet.name}」のリバースプランニングにある${up.lacks.map(x => `「${x}」`).join('')}が、ターゲットにありません`, cls: 'plrs-danger' } : { text: `「${up.sheet.name}」で決めた短期目標：${up.lacks.join('、')}`, cls: 'plrs-sub' });
    const button = row.createEl('button', { text: '写す' });
    button.onclick = async () => { button.disabled = true; await this.plugin.copyGoals(sheet.file, up.goals); };
  }

  late(root, map, date) {
    const late = missedReview(map, date);
    if (late) root.createEl('p', { text: `${late}の見直しがまだです。AIに「先月を見直したい」と話してください。`, cls: 'plrs-note' });
    else if (missedWeek(map, date)) root.createEl('p', { text: '週の締めがまだです。AIに「今週を締めたい」と話してください。', cls: 'plrs-note' });
  }

  today(root, projects, tasks, date) {
    const items = pickToday(tasks, projects, date, this.plugin.settings.count), { plan } = this.plugin.read();
    root.createEl('h3', { text: items.length ? `今日のデイリータスク\u3000${items.length}件` : '今日のデイリータスク' });
    if (!items.length) {
      const any = tasks.some(t => isDone(t) && day(t.完了日) === date);
      if (any || !this.offer(root)) root.createEl('p', { text: any ? '今日のタスクはすべて完了しました。' : '今日のタスクはまだ決まっていません。', cls: 'plrs-empty' });
    }
    for (const path of this.plugin.lostTasks(tasks)) root.createDiv({ text: `「${path.split('/').pop().replace(/\.md$/, '')}」は、タスクのノートに「状態」がないか、しまってあるので出せません`, cls: 'plrs-danger' });
    for (const task of items) {
      const row = this.press(root.createDiv('plrs-task'), task.file), asked = this.plugin.settings.style === 'question';
      if (!asked) row.createDiv({ text: span(task, projects) || '時刻は未定', cls: 'plrs-time' });
      const body = row.createDiv('plrs-task-body');
      this.link(body.createDiv(), asked ? this.ask(task, projects) : title(task), task.file, 'plrs-question');
      if (task.recurrence) body.createDiv({ text: repeatHint(task, date, this.plugin.hasCard()), cls: 'plrs-sub' });
      this.leads(body, chain(plan, projects[task.project]?.カテゴリー));
      this.doneButton(row, task);
    }
    this.practice(root);
  }

  // 予定の見出しが見つからないときに、予定らしい行のある見出しを選んでもらう
  offer(root) {
    const list = this.plugin.offer.slice(0, 3), name = x => (x.name === ALL ? '今日のノート全体' : `「${x.name}」`);
    if (!list.length) return false;
    const card = root.createDiv('plrs-card plrs-ask');
    card.createDiv({ text: list.length > 1 ? '今日のノートに、予定らしい行があります。どこに書いた予定をここに出しますか？' : `今日のノートの${list[0].name === ALL ? '中' : name(list[0])}に、予定らしい行が${list[0].count}件あります。この予定をここに出しますか？` });
    const row = card.createDiv('plrs-ask-row');
    list.forEach((x, i) => { row.createEl('button', { text: list.length > 1 ? `${name(x)}の${x.count}件` : 'ここに出す', cls: i ? '' : 'mod-cta' }).onclick = () => this.plugin.useHeading(x.name); });
    return true;
  }

  // 今日の仕事（タスクのノート）と、デイリーノートに書いてあるだけの予定を、時刻の順に並べる。own は、書いてあるだけの予定があるか
  slots(projects, tasks) {
    if (!projects) ({ projects, tasks } = this.plugin.read());
    const date = this.plugin.today(), known = new Set(tasks.map(t => t.id)), agenda = this.plugin.agendaOf === this.plugin.dailyPath() ? this.plugin.agenda : [], rows = agenda.filter(row => !row.bare);
    // タスクのノートか「デイリータスクの選択」のほうで出す行。同じ仕事が2行あれば、まだ終わっていない最初の行を仕事として出し、残りは書いてある行として出す
    const main = new Map(), kids = new Map();
    for (const row of rows) if (row.key && row.synced && !row.later && known.has(row.key) && (!main.has(row.key) || (main.get(row.key).done && !row.done))) main.set(row.key, row);
    const mine = new Set(main.values()), again = row => row.synced && !row.later && main.has(row.key), plain = rows.filter(row => !mine.has(row) && !again(row)), twice = rows.filter(row => !mine.has(row) && again(row));
    for (const row of mine) kids.set(row.key, row.kids);
    const alone = new Set(plain.filter(row => row.key && !main.has(row.key) && (row.whole || (row.later && row.synced))).map(row => row.key));
    let moved = false; // 2:00 pm のように、前からの読み方と時刻がちがう行
    const jobs = pickToday(tasks, projects, date, this.plugin.settings.count).filter(t => !alone.has(t.id)).map(t => {
      const row = main.get(t.id), own = row && row.start !== null, start = clock(t, projects), here = own && row.start !== start;
      if (here) { moved = true; t = { ...t, 時刻: `${Math.floor(row.start / 60)}:${String(row.start % 60).padStart(2, '0')}`, timeEstimate: row.minutes ?? t.timeEstimate }; }
      return { task: t, start: own ? row.start : start === 9999 ? null : start, minutes: num(t.timeEstimate), clock: own && /m$/.test(row.clock) ? row.clock : span(t, projects), box: true, done: false, kids: kids.get(t.id) || [] };
    });
    // タスクへのリンクだけで出す行。もう仕事か「完了」の欄に出ているタスクと、ほかの行でふれているタスクは、2件にしない
    const shown = new Set([...jobs.map(x => x.task), ...tasks.filter(t => (isDone(t) && day(t.完了日) === date) || doneOn(t, date))].map(t => t.id)), said = new Set(), where = (path, row) => `${row.later}：${path}`;
    for (const row of rows) for (const x of [row, ...row.kids]) if (x.about) said.add(where(x.about, row));
    const bare = agenda.filter(row => { const at = where(row.bare, row), ok = row.bare && !row.synced && !shown.has(row.bare) && !said.has(at); if (ok) said.add(at); return ok; });
    const items = [...jobs, ...plain.filter(row => !row.later), ...twice, ...bare.filter(row => !row.later)], order = arrange(items, this.plugin.minute());
    return { items, own: plain.length > 0 || bare.length > 0 || moved || twice.some(row => /m$/.test(row.clock)), later: [...plain, ...bare].filter(row => row.later).sort((a, b) => a.line - b.line), sign: `${order.kind}${order.top?.line ?? order.top?.task?.id ?? ''}${order.missed.length}/${order.gone.length}`, ...order };
  }
  schedule(root, x, projects, plan) {
    const say = (text, list) => { if (list.length) { root.createEl('h3', { text }); for (const item of list) this.slot(root, item, projects, plan); } };
    if (x.top) this.topSlot(root, x, projects, plan); else root.createEl('p', { text: x.items.length ? '今日の予定はすべて終わりました。' : '今日の予定はまだ書いていません。', cls: 'plrs-top-none' });
    const free = x.free.slice(0, 5), more = x.free.slice(5);
    say(`このあとの予定\u3000${x.next.length + x.free.length}件`, [...x.next, ...free]);
    this.fold(root, 'free', `ほか${more.length}件`, more, projects, plan);
    say(`時間が過ぎた予定\u3000${x.missed.length}件`, x.missed);
    this.fold(root, 'later', `先の予定\u3000${x.later.length}件`, x.later, projects, plan);
    this.fold(root, 'gone', `終わった予定\u3000${x.gone.length}件`, x.gone, projects, plan);
  }
  fold(root, key, text, list, projects, plan) {
    if (!list.length) return;
    const more = root.createEl('details', { cls: 'plrs-rest' }), state = (this.opened ||= {});
    more.open = !!state[`予定：${key}`];
    more.ontoggle = () => { state[`予定：${key}`] = more.open; };
    more.createEl('summary', { text, cls: 'plrs-label' });
    for (const item of list) this.slot(more, item, projects, plan);
  }
  // いま（なければ次）の予定を、大きく1つ
  topSlot(root, { top, kind }, projects, plan) {
    const card = this.pressSlot(root.createDiv('plrs-top'), top), body = card.createDiv('plrs-top-body'), when = body.createDiv('plrs-top-when');
    when.createSpan({ text: kind, cls: 'plrs-top-kind' });
    if (top.clock) when.createSpan({ text: top.clock });
    const left = when.createSpan({ cls: 'plrs-top-left' }), tell = () => { left.setText(remain(top, kind, this.plugin.minute())); };
    tell(); this.tell = tell;
    this.slotTitle(body, top, projects, 'plrs-top-title');
    if (!top.task) { const full = words(top.text), short = brief(top), more = full.startsWith(short) ? full.slice(short.length).replace(/^[。：:\s]+/, '') : full; if (full !== short && more) body.createDiv({ text: more, cls: 'plrs-top-full' }); }
    this.slotKids(body, top);
    if (top.task) this.leads(body, chain(plan, projects[top.task.project]?.カテゴリー));
    if (top.task) this.doneButton(card, top.task);
    else if (top.box && !top.again) { const button = card.createEl('button', { text: '完了', attr: { 'aria-label': `${shorten(top.text)}を完了にする` } }); button.onclick = () => { button.disabled = true; this.plugin.finishRow(top, true); }; }
    else if (top.again) card.createEl('button', { text: '開く' }).onclick = () => this.plugin.openRow(this.app.workspace.getLeaf(false), top);
  }
  slot(root, item, projects, plan) {
    const row = this.pressSlot(root.createDiv(`plrs-slot${item.done ? ' is-over' : ''}${item.clock ? '' : ' is-free'}`), item);
    this.check(row, item, projects);
    row.createDiv({ text: item.later ? '' : item.clock || '時間なし', cls: 'plrs-slot-time' });
    const body = row.createDiv('plrs-slot-body');
    this.slotTitle(body, item, projects);
    if (item.task?.recurrence) body.createDiv({ text: repeatHint(item.task, this.date, this.plugin.hasCard()), cls: 'plrs-sub' });
    this.slotKids(body, item);
    if (item.task) this.leads(body, chain(plan, projects[item.task.project]?.カテゴリー));
    row.createDiv({ text: item.task ? '' : tagsOf(item.raw).map(x => `#${x}`).join(' '), cls: 'plrs-slot-tags' });
  }
  slotTitle(parent, item, projects, cls = '') {
    const text = item.task ? (this.plugin.settings.style === 'question' ? this.ask(item.task, projects) : title(item.task)) : brief(item);
    const a = parent.createDiv(cls).createEl('a', { text, cls: `plrs-link${item.done ? ' is-done' : ''}`, href: '#', attr: item.task ? {} : { title: words(item.text) } });
    a.onclick = e => this.openSlot(e, item);
    a.onauxclick = e => { if (e.button === 1) this.openSlot(e, item); };
  }
  slotKids(parent, item) {
    if (!item.kids.length) return;
    const box = parent.createDiv('plrs-kids');
    for (const kid of item.kids) { const row = box.createDiv('plrs-kid'); this.check(row, kid); row.createDiv({ text: shorten(kid.text), cls: kid.done ? 'is-done' : '', attr: { title: words(kid.text) } }); }
  }
  // 四角。チェックのない行（- 9:00 会議）には、書き方を変えないよう四角を出さない
  check(row, item) {
    if (!item.task && (!item.box || item.again)) return void row.createDiv('plrs-dot');
    const name = item.task ? title(item.task) : shorten(item.text), box = row.createEl('input', { cls: 'plrs-check', type: 'checkbox', attr: { 'aria-label': item.done ? `${name}を元に戻す` : `${name}を完了にする` } });
    box.checked = item.done;
    box.disabled = !!item.task?.recurrence;
    box.onclick = e => { e.stopPropagation(); box.disabled = true; if (item.task) this.plugin.finish(item.task, box.checked); else this.plugin.finishRow(item, box.checked); };
  }
  openSlot(e, item) {
    if (item.task) return this.open(e, item.task.file);
    e.preventDefault();
    this.plugin.openRow(this.app.workspace.getLeaf(Keymap.isModEvent(e)), item);
  }
  pressSlot(el, item) {
    el.addClass('plrs-press');
    const go = e => { const picked = this.containerEl.doc.getSelection(); if (!e.target.closest('a, button, input') && (picked.isCollapsed || !this.containerEl.contains(picked.anchorNode))) this.openSlot(e, item); };
    el.onclick = go;
    el.onauxclick = e => { if (e.button === 1) go(e); };
    return el;
  }

  // 週、月、四半期、年のターゲットを、1つずつその期間のノートへのリンクにする
  leads(parent, to) {
    if (!to.length) return;
    const row = parent.createDiv('plrs-leads'); row.createSpan({ text: 'つながる先：' });
    to.forEach((x, i) => { if (i) row.appendText(' → '); this.link(row, x.text, x.sheet.file, 'plrs-open'); });
  }
  doneButton(row, task) {
    const button = row.createEl('button', { text: task.recurrence ? '開く' : '完了', attr: { 'aria-label': task.recurrence ? `${title(task)}を開く` : `${title(task)}を完了にする` } });
    button.onclick = () => {
      if (task.recurrence) return this.plugin.openIn(this.app.workspace.getLeaf(false), task.file);
      button.disabled = true;
      this.plugin.finish(task, true);
    };
  }
  undoButton(row, task) {
    const undo = row.createEl('button', { text: '元に戻す' });
    undo.onclick = () => { undo.disabled = true; this.plugin.finish(task, false); };
  }

  // デイリーノートの「質問型アクション」に、その仕事の文があればそれを出す。なければ時刻と場所から作る
  ask(task, projects) {
    return this.written(projects, task).map.get(task.id) || question(task, projects, this.plugin.settings.myName);
  }
  // 今日選んだ仕事と、書いてある質問の文の組。終わった仕事の文も、ほかの仕事に当てない
  written(projects, task, lines = this.plugin.practice.質問型アクション) {
    const { tasks } = this.plugin.read(), date = this.plugin.today(), mine = t => day(t.今日) === date || t.id === task?.id;
    const chosen = tasks.filter(mine).sort((a, b) => clock(a, projects) - clock(b, projects));
    return { chosen, ...matchQuestions(chosen.map(t => ({ id: t.id, name: title(t), time: clockText(usual(t, projects, '時刻')) })), lines, tasks.filter(t => !mine(t)).map(title)) };
  }

  // デイリーノートに書いた、その日の実践設定シート
  practice(root) {
    const file = this.app.vault.getFileByPath(this.plugin.dailyPath());
    const parts = ['障害コントラスト', '障害フィックス', '現実イメージング'].filter(part => this.plugin.practice[part].length);
    if (!file || !parts.length) return; // 書くまで場所を取らせない
    const head = root.createDiv('plrs-head plrs-gap');
    head.createDiv({ text: '今日の実践設定シート', cls: 'plrs-label' });
    this.link(head, 'ノートに書く', file, 'plrs-open');
    const box = this.press(root.createDiv('plrs-practice'), file);
    for (const part of parts) {
      const cell = (box.createSpan({ text: part, cls: 'plrs-label' }), box.createDiv());
      for (const x of this.plugin.practice[part]) cell.createDiv({ text: x, cls: 'plrs-sub' });
    }
  }

  // 今週の7日。ノートがある日だけ押せる
  week(root, projects, tasks, date) {
    const days = week(tasks, projects, date);
    if (!days.some(x => x.done || x.left)) return;
    root.createEl('h3', { text: '今週' });
    const row = root.createDiv('plrs-week');
    for (const x of days) {
      const file = this.app.vault.getFileByPath(this.plugin.dailyPath(x.date)), cell = row.createDiv(`plrs-day${x.date === date ? ' is-today' : ''}${file ? '' : ' is-none'}`), name = `${DAYS[weekday(x.date)]} ${md1(x.date)}`;
      if (file) this.link(this.press(cell, file), name, file); else cell.createDiv({ text: name });
      if (x.date === date) cell.createDiv({ text: '今日', cls: 'plrs-label' });
      if (x.done) cell.createDiv({ text: `完了 ${x.done}`, cls: 'plrs-sub' });
      if (x.left) cell.createDiv({ text: `予定 ${x.left}`, cls: 'plrs-sub' });
    }
  }

  finished(root, projects, tasks, date) {
    const now = doneThisWeek(tasks, date).filter(t => day(t.完了日) === date), week = doneThisWeek(tasks, date).filter(t => !t.plain);
    if (!now.length && !week.length) return;
    const box = root.createDiv('plrs-done');
    box.createEl('h3', { text: `完了\u3000今週${week.length}件` });
    for (const task of now) {
      const row = this.press(box.createDiv('plrs-done-row'), task.file), project = projects[task.project];
      this.link(row, title(task), task.file);
      const p = project && progress(project, tasks, date);
      if (p) this.link(row, `${project.name} ${p.done}/${p.total}${project.単位 || ''}`, project.file, 'plrs-open');
      this.undoButton(row, task);
    }
    const plan = this.plugin.read().plan, sheet = now.length && (plan?.週 || plan?.年), scene = sheet && sheet.data.具象イメージング.text;
    if (scene) { const row = this.press(box.createDiv('plrs-leads'), sheet.file); row.createSpan({ text: '具象イメージング：' }); this.link(row, scene, sheet.file, 'plrs-open'); }
  }

  bar(parent, b) {
    if (!b) return;
    parent.createDiv('plrs-bar').createDiv().setCssProps({ '--plrs-done': `${b.percent}%` });
    parent.createDiv({ text: `${b.name ? b.name + ' ' : ''}${b.done}/${b.total}${b.unit}`, cls: 'plrs-sub' });
  }
  // カードの中の1行。値がなければ出さない
  fact(parent, name, value) {
    if (!value) return null;
    parent.createDiv({ text: name, cls: 'plrs-label' });
    return parent.createDiv({ text: value === true ? '' : value });
  }

  projects(root, projects, tasks, date) {
    const active = Object.values(projects).filter(p => p.状態 !== '完了' && p.状態 !== '休み')
      .sort((a, b) => (num(a.並び) ?? 99) - (num(b.並び) ?? 99) || a.name.localeCompare(b.name, 'ja'));
    const none = !Object.keys(projects).length, head = root.createDiv(none ? 'plrs-ask-row plrs-ask-line' : 'plrs-head');
    if (none) head.createSpan({ text: 'プロジェクトを作ると、ここに出ます', cls: 'plrs-label' }); else head.createEl('h3', { text: 'プロジェクト' });
    head.createEl('button', { text: 'プロジェクトを作る' }).onclick = () => new NewProject(this.plugin).open();
    if (none) return;
    if (!active.length) root.createEl('p', { text: '進めているプロジェクトはまだありません。', cls: 'plrs-empty' });
    const grid = root.createDiv('plrs-projects');
    for (const project of active) {
      const card = this.press(grid.createDiv('plrs-card'), project.file), note = this.plugin.note(project.file), o = outline(project, tasks, date, note), next = o.next[0], log = lastLog(note, date);
      const top = card.createDiv('plrs-head');
      top.createSpan({ text: [project.カテゴリー, project.状態 === '待ち' && '待ち'].filter(Boolean).join('・'), cls: 'plrs-label' });
      top.createSpan({ text: o.limit, cls: 'plrs-label' });
      this.link(card, project.name, project.file, 'plrs-name');
      if (project.ひとこと) card.createDiv({ text: plain(project.ひとこと), cls: 'plrs-sub' });
      this.bar(card, o.bar);
      const facts = card.createDiv('plrs-facts');
      if (project.状態 === '待ち') this.fact(facts, '待っていること', plain(project.待っていること) || '返事');
      const cell = this.fact(facts, '次の仕事', !!next);
      if (cell) { this.link(cell, title(next), next.file, 'plrs-open'); cell.createSpan({ text: ` ${due(next, projects, date)}`, cls: 'plrs-label' }); }
      this.fact(facts, '最後の記録', log && `${md1(log.date)}\u3000${log.text}`)?.addClass('plrs-one');
      if (project.lost) card.createDiv({ text: `「${project.カテゴリー}」の見出しが、1年のシートのターゲットにありません`, cls: 'plrs-danger' });
    }
    this.closed(root, Object.values(projects));
  }
  // 残りは折りたたむ。描き直しても、開いたままにする
  rest(root, tasks, row) {
    if (!tasks.length) return;
    const key = row.name, more = root.createEl('details', { cls: 'plrs-rest' });
    more.open = !!(this.opened ||= {})[key];
    more.ontoggle = () => { this.opened[key] = more.open; };
    more.createEl('summary', { text: `ほか${tasks.length}件`, cls: 'plrs-label' });
    for (const task of tasks) row(more, task);
  }
  // 休んでいるものと完了したものも、ここから開けるようにする。完了は新しい3件まで出し、残りは折りたたむ
  closed(root, projects) {
    const row = (to, project, text) => {
      const line = this.press(to.createDiv('plrs-memo'), project.file);
      line.createSpan({ text: project.状態, cls: 'plrs-label plrs-date' });
      this.link(line, project.name, project.file);
      if (text) line.createSpan({ text, cls: 'plrs-sub' });
    };
    for (const p of projects.filter(p => p.状態 === '休み')) row(root, p, realDate(day(p.再開する日)) ? `${nick(day(p.再開する日))}に再開` : '');
    const done = projects.filter(p => p.状態 === '完了').map(p => ({ p, log: lastLog(this.plugin.note(p.file), this.date) })).sort((a, b) => String(b.log?.date || '').localeCompare(String(a.log?.date || '')));
    const old = (to, { p, log }) => row(to, p, log && `${md1(log.date)}\u3000${log.text}`);
    for (const x of done.slice(0, 3)) old(root, x);
    this.rest(root, done.slice(3), old);
  }

  // 最近書いたメモ
  memos(root) {
    const files = this.plugin.memos();
    if (!files.length) return;
    root.createEl('h3', { text: '最近のメモ' });
    for (const file of files) {
      const row = this.press(root.createDiv('plrs-memo'), file);
      row.createSpan({ text: md1(this.plugin.madeOn(file)), cls: 'plrs-label plrs-date' });
      this.link(row, file.basename, file);
      row.createSpan({ text: this.plugin.note(file).first, cls: 'plrs-sub' });
    }
  }
}

// プロジェクトのノートの頭に置く
class Project extends Home {
  constructor(el, plugin, path) { super(el, plugin); this.file = this.app.vault.getFileByPath(path); }
  render() {
    const { plan, projects, tasks } = this.plugin.read(), root = this.containerEl, date = (this.date = this.plugin.today()), project = projects[this.file?.path];
    root.empty();
    if (!project) return void root.createEl('p', { text: `「${this.plugin.settings.projectFolder}」フォルダーの中のノートで、プロパティの「状態」に「進行中」と書くと、ここに進み具合と次の仕事が出ます。`, cls: 'plrs-empty' });
    const o = outline(project, tasks, date, this.plugin.note(project.file)), end = day(project.期限), closed = project.状態 === '完了';
    this.home(root, [project.カテゴリー, project.状態, o.limit, o.limit && nick(end)].filter(Boolean).join('・'));
    root.createDiv({ text: project.name, cls: 'plrs-goal-title' });
    if (project.ひとこと) root.createDiv({ text: plain(project.ひとこと) });
    if (project.lost) root.createDiv({ text: `「${project.カテゴリー}」の見出しが、1年のシートのターゲットにありません`, cls: 'plrs-danger' });
    this.bar(root, o.bar);
    const facts = root.createDiv('plrs-facts');
    if (project.状態 === '待ち') this.fact(facts, '待っていること', plain(project.待っていること) || '返事');
    if (project.状態 === '休み' && realDate(day(project.再開する日))) this.fact(facts, '再開する日', nick(day(project.再開する日)));

    if (!closed || o.next.length) {
      const head = root.createDiv('plrs-head'), notes = this.app.plugins?.plugins?.tasknotes;
      head.createEl('h3', { text: '次の仕事' });
      // TaskNotesの「タスクを作成」を、このプロジェクトを入れた状態で開く
      if (notes?.openTaskCreationModal) head.createEl('button', { text: '仕事を足す' }).onclick = () => notes.openTaskCreationModal({ projects: [`[[${this.app.metadataCache.fileToLinktext(project.file, this.plugin.folder('taskFolder'))}]]`] }); // 同じ名前のノートがほかにあれば、場所まで入る
      if (!o.next.length) root.createDiv({ text: 'まだ決まっていません。AIに「次の仕事を決めたい」と話すと、下の「進め方」から仕事を選んで、日にちを決めます。', cls: 'plrs-empty' });
      const row = (parent, task) => {
        const el = this.press(parent.createDiv('plrs-task'), task.file), body = el.createDiv('plrs-task-body');
        this.link(body, title(task), task.file, 'plrs-question');
        body.createDiv({ text: [due(task, projects, date), num(task.timeEstimate) > 0 && inHours(num(task.timeEstimate))].filter(Boolean).join('　'), cls: 'plrs-sub' });
        this.doneButton(el, task);
      };
      for (const task of o.next.slice(0, 3)) row(root, task);
      this.rest(root, o.next.slice(3), row);
    }

    const to = chain(plan, project.カテゴリー);
    if (to.length) {
      root.createEl('h3', { text: 'つながる先' });
      const way = root.createDiv('plrs-to');
      for (const x of to) { const step = this.press(way.createDiv(), x.sheet.file); this.link(step.createDiv(), when(x.sheet, date), x.sheet.file, 'plrs-open'); step.createDiv({ text: x.text }); }
    }

    if (!o.done.length) return;
    root.createEl('h3', { text: [`終えた仕事\u3000${o.done.length}件`, o.minutes && `かかった時間 ${inHours(o.minutes)}${o.timed < o.done.length ? `（時間を書いた${o.timed}件の合計）` : ''}`].filter(Boolean).join('　') });
    const old = (parent, task) => {
      const el = this.press(parent.createDiv('plrs-done-row'), task.file);
      el.createSpan({ text: realDate(day(task.完了日)) ? nick(day(task.完了日)) : '', cls: 'plrs-label plrs-date' });
      this.link(el, title(task), task.file);
      if (num(task.かかった時間) > 0) el.createSpan({ text: inHours(num(task.かかった時間)), cls: 'plrs-label' });
      if (day(task.完了日) === date) this.undoButton(el, task);
    };
    for (const task of o.done.slice(0, 5)) old(root, task);
    this.rest(root, o.done.slice(5), old);
  }
}

// 名前を入れると、ひな形からプロジェクトのノートを作る
class NewProject extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; }
  onOpen() {
    const { plan } = this.plugin.read(), groups = plan ? [...new Set(plan.年.data.names)] : [];
    let name = '', group = groups[0] || '';
    this.titleEl.setText('プロジェクトを作る');
    const wrong = createDiv('plrs-wrong');
    const make = async () => {
      if (this.busy) return;
      this.busy = true;
      wrong.setText((await this.plugin.createProject(name, group)) || '');
      this.busy = false;
      if (!wrong.getText()) this.close();
    };
    new Setting(this.contentEl).setName('名前').addText(t => {
      t.setPlaceholder('例：英会話').onChange(v => { name = v; wrong.setText(''); });
      t.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) make(); }); // 変換を決めるEnterでは作らない
      window.setTimeout(() => t.inputEl.focus());
    });
    this.contentEl.append(wrong);
    if (groups.length) new Setting(this.contentEl).setName('カテゴリー').setDesc('1年のシートのターゲットにある見出し')
      .addDropdown(d => d.addOptions({ ...Object.fromEntries(groups.map(g => [g, g])), '': '決めない' }).setValue(group).onChange(v => { group = v; }));
    new Setting(this.contentEl).addButton(b => b.setButtonText('作る').setCta().onClick(make));
  }
  onClose() { this.contentEl.empty(); }
}

// デイリーノートの頭に置く、目に見える場所の案内（固定式ビジュアルリマインダー）。目標、年から週までの道、次の質問を出す
class Compass extends Home {
  constructor(el, plugin, path) { super(el, plugin); const own = path.split('/').pop().replace(/\.md$/, ''); this.own = realDate(own) ? own : ''; }
  render() {
    const { late, projects, tasks } = this.plugin.read(), root = this.containerEl, today = (this.date = this.plugin.today()), date = this.own || today;
    const plan = this.plugin.read(date).plan;
    root.empty();
    this.home(root, nick(date));
    if (date === today) this.late(root, late, date);
    if (!plan) this.none(root, date);
    const week = this.plugin.sheetList().find(x => x.期間 === periods(date).週), line = dayLine(week, date);
    if (line) { const row = this.press(root.createDiv('plrs-next'), week.file); row.createSpan({ text: 'この日の短期目標', cls: 'plrs-label' }); this.link(row, line, week.file); }
    const keys = ['年', '四半期', '月', '週'], names = plan ? [...new Set(keys.flatMap(k => plan[k]?.data.groups.map(g => g.name) || []))] : [];
    for (const name of names) {
      const line = root.createDiv('plrs-way');
      line.createDiv({ text: name, cls: 'plrs-label' });
      for (const key of keys) {
        const step = line.createDiv(), sheet = plan[key];
        if (!sheet) continue;
        this.link(this.press(step, sheet.file).createDiv(), when(sheet, date), sheet.file, 'plrs-open');
        for (const x of sheet.data.groups.filter(g => g.name === name).flatMap(g => g.items)) step.createDiv({ text: x.text, cls: x.done ? 'is-done' : '' });
      }
    }
    if (date !== today) return; // 前の日のノートに、今日の仕事を出さない
    const next = pickToday(tasks, projects, date, this.plugin.settings.count)[0];
    if (next) {
      const row = this.press(root.createDiv('plrs-next'), next.file);
      row.createSpan({ text: '次', cls: 'plrs-label' });
      this.link(row, this.plugin.settings.style === 'question' ? this.ask(next, projects) : `${span(next, projects)} ${title(next)}`, next.file, 'plrs-question');
    } else if (tasks.some(t => isDone(t) && day(t.完了日) === date)) root.createDiv({ text: '今日のタスクはすべて完了しました。', cls: 'plrs-note' });
  }
}

// デイリーノートの「質問型アクション」の下に置く。選んだ仕事のうち、まだ質問の文がないものの下書きを入れる
class Draft extends Compass {
  render() {
    const { projects } = this.plugin.read(), root = this.containerEl, date = (this.date = this.plugin.today());
    root.empty();
    if (this.own && this.own !== date) return;
    const { chosen, map, rest } = this.written(projects);
    if (!chosen.length) return void root.createEl('p', { text: '上の「デイリータスクの選択」に仕事を書くと、ここに質問の下書きを入れられます。', cls: 'plrs-empty' });
    if (chosen.every(t => map.has(t.id))) return;
    for (const x of rest) root.createDiv({ text: `「${x}」は、今日選んだどの仕事の質問か分かりません。仕事の名前か時刻を入れると、ホームに出ます`, cls: 'plrs-sub' });
    if (!this.plugin.asks) return void root.createDiv({ text: '「質問型アクション」の見出しを足すと、質問の下書きを入れられます', cls: 'plrs-sub' });
    const button = root.createEl('button', { text: `質問の下書きを入れる（${chosen.filter(t => !map.has(t.id)).length}件）` });
    button.onclick = async () => {
      button.disabled = true;
      const file = this.app.vault.getFileByPath(this.plugin.dailyPath());
      // 押した時点のノートを読み直して、足りない分だけ入れる
      if (file) await this.plugin.edit(file, text => {
        const now = this.written(projects, null, readPractice(text).parts.質問型アクション);
        return addQuestions(text, now.chosen.filter(t => !now.map.has(t.id)).map(t => question(t, projects, this.plugin.settings.myName)));
      });
    };
  }
}

// シートの頭に置く案内。上と下のシートへ移れる
class Sheet extends Home {
  constructor(el, plugin, path) { super(el, plugin); this.file = this.app.vault.getFileByPath(path); }
  // 本文に上の期間へのリンクがもうあれば、同じものを出さない
  linked(up) { const links = (this.app.metadataCache.getFileCache(this.file)?.links || []).map(l => getLinkpath(l.link).split('/').pop()); return up.every(x => links.includes(x)); }
  render() {
    const root = this.containerEl, sheets = this.plugin.sheetList(), own = this.file && sheets.find(x => x.file === this.file);
    this.date = this.plugin.today();
    root.empty();
    if (!own || !PERIOD.test(own.期間)) return void root.createEl('p', { text: `「${this.plugin.settings.sheetFolder}」フォルダーの中で、ノートの名前を 2027、2027-Q1、2027-01、2027-W02 のどれかと同じ形にすると、ここに上と下の期間が出ます。`, cls: 'plrs-danger' });
    for (const x of problems([own, ...sheets.filter(x => x !== own)], this.date)) if (x.sheet.file === own.file) root.createDiv({ text: x.text, cls: 'plrs-danger' });
    const { up, down } = around(own.期間);
    root.createDiv({ text: nick(own.期間), cls: 'plrs-question' });
    for (const [label, names] of [['上の期間', this.linked(up) ? [] : up], ['下の期間', down]]) {
      if (!names.length) continue;
      const row = root.createDiv('plrs-path'); row.createSpan({ text: label, cls: 'plrs-label plrs-name' });
      for (const name of names) {
        const file = sheets.find(x => x.期間 === name)?.file || (realDate(name) && this.app.vault.getFileByPath(this.plugin.dailyPath(name))), step = row.createSpan('plrs-near');
        if (file) this.link(step, nick(name), file, 'plrs-open');
        else if (label === '下の期間' && this.plugin.inPlan(own)) step.createEl('a', { text: `${nick(name)}を作る`, cls: 'plrs-link plrs-open', href: '#' }).onclick = e => { e.preventDefault(); this.plugin.makeSheet(name); };
        else step.createSpan({ text: nick(name), cls: 'plrs-label' });
      }
    }
    this.differs(root, own);
  }
}

// 月の見直しで、着地の見込みと立て直しの3案を並べる
class Review extends MarkdownRenderChild {
  constructor(el, plugin, path) { super(el); this.plugin = plugin; this.app = plugin.app; this.file = plugin.app.vault.getFileByPath(path); }
  onload() {
    this.containerEl.addClass('plrs');
    this.registerEvent(this.app.metadataCache.on('changed', f => { if (f === this.file) this.draw(); }));
    this.draw();
  }
  draw() {
    const root = this.containerEl, file = this.file; // 名前が変わっても、開いたときのノートに書く
    const r = (file && this.app.metadataCache.getFileCache(file)?.frontmatter) || {};
    const o = outlook(r), unit = r.単位 || '', picked = num(r.選んだ案);
    root.empty();
    root.createDiv({ text: r.見込みの題 || '着地の見込み', cls: 'plrs-goal-title' });
    const edges = [o.target, o.border], show = value => near(value, unit, edges);
    const chart = root.createDiv('plrs-chart');
    const bar = (label, value, cls = '', text = show(value)) => {
      const row = chart.createDiv('plrs-chart-row');
      row.createSpan({ text: label, cls: 'plrs-label' });
      const lane = row.createDiv('plrs-lane');
      if (value !== null && o.drawable) lane.createDiv(`plrs-fill ${cls}`).setCssProps({ '--plrs-done': `${(value / o.max) * 100}%` });
      if (o.border !== null && o.drawable) lane.createDiv('plrs-border').setCssProps({ '--plrs-at': `${(o.border / o.max) * 100}%` });
      row.createSpan({ text, cls: 'plrs-value' });
    };
    bar('目標', o.target, 'is-target', o.target === null ? '数字を直してください' : `${o.target}${unit}`);
    bar('このまま', o.now, 'is-now');
    for (const p of o.plans) bar(p.n === 4 ? '混ぜた案' : `案${p.n}`, p.value, picked === p.n ? 'is-picked' : '');
    if (o.border !== null) chart.createDiv({ text: `点線はボーダーライン ${o.border}${unit}。${o.less ? '上回ったら' : '下回ったら'}計画を作り直す`, cls: 'plrs-sub' });
    if (o.danger) chart.createDiv({ text: `このままだと、ボーダーラインを${o.less ? '上回ります' : '下回ります'}`, cls: 'plrs-danger' });
    const how = (parent, formula, note) => parent.createDiv({ text: [note, formula].filter(Boolean).join('　'), cls: 'plrs-sub' });
    how(root, r['このまま 式'] && `式：${r['このまま 式']}`, r['このまま 説明'] && `このまま：${r['このまま 説明']}`);
    if (!o.plans.length) return;
    root.createEl('h3', { text: `立て直しの${o.plans.filter(p => p.n < 4).length}つの案` });
    const grid = root.createDiv('plrs-plans');
    for (const p of o.plans) {
      const card = grid.createDiv('plrs-card plrs-plan' + (picked === p.n ? ' is-picked' : ''));
      const tags = [p.wild && 'ワイルドカード', num(r.勧める案) === p.n && 'AIのおすすめ'].filter(Boolean).join('・');
      card.createDiv({ text: tags || '\u00a0', cls: 'plrs-chain' });
      card.createDiv({ text: `${p.n}. ${p.name}`, cls: 'plrs-question' });
      card.createDiv({ text: show(p.value), cls: 'plrs-number' });
      card.createDiv({ text: p.value === null ? '式を直してください' : o.target === null ? '目標の数字を直してください' : p.reaches ? '目標に届く' : `目標まであと${near(p.gap, unit, [0])}`, cls: 'plrs-sub' });
      for (const [k, v] of [['最初の一歩', p.first], ['手放すこと', p.drop], ['うまくいく条件', p.need]]) {
        if (!v) continue;
        card.createDiv({ text: k, cls: 'plrs-label plrs-gap' });
        card.createDiv({ text: String(v) });
      }
      const more = card.createEl('details'); more.createEl('summary', { text: '見込みの式', cls: 'plrs-label' }); how(more, p.formula, p.note);
      const b = card.createEl('button', { text: picked === p.n ? '選んだ案' : 'この案にする', cls: picked === p.n ? 'mod-cta' : '' });
      b.onclick = async () => { b.disabled = true; if (!await this.plugin.write({ file }, fm => { if (picked === p.n) delete fm.選んだ案; else fm.選んだ案 = p.n; })) b.disabled = false; };
    }
    if (r.勧める理由 && num(r.勧める案)) root.createEl('p', { text: `AIのおすすめは案${r.勧める案}。${r.勧める理由}`, cls: 'plrs-sub' });
    if (picked) root.createEl('p', { text: `案${picked}を選びました。AIに「この案で計画を直して」と話すと、四半期から今週までが変わります。`, cls: 'plrs-chain' });
  }
}

// 予定があふれたとき、使える時間と必要な時間を並べ、組み直しの案を見せる
class Replan extends Home {
  constructor(el, plugin, path) { super(el, plugin); this.file = this.app.vault.getFileByPath(path); }
  onload() {
    super.onload();
    this.registerEvent(this.app.metadataCache.on('changed', f => { if (f === this.file) this.draw(); }));
  }
  render() {
    const root = this.containerEl, file = this.file, date = (this.date = this.plugin.today());
    const cache = f => (f && this.app.metadataCache.getFileCache(f)?.frontmatter) || {}, usualFile = this.app.vault.getFileByPath(normalizePath(this.plugin.settings.usualPath));
    const p = cache(file), { projects, tasks } = this.plugin.read(), o = replan(p, usualFile && cache(usualFile), Object.values(projects), tasks, date, usualFile?.basename || this.plugin.settings.usualPath);
    const year = day(p.始まり).slice(0, 4), md = d => `${d.slice(0, 4) === year ? '' : `${d.slice(0, 4)}年`}${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;
    root.empty();
    root.createDiv({ text: p.題 || '予定の組み直し', cls: 'plrs-goal-title' });
    if (o.free !== null) root.createDiv({ text: `${md(day(p.始まり))}から納期の${md(day(p.納期))}まで`, cls: 'plrs-sub' });
    for (const text of o.errors) root.createDiv({ text, cls: 'plrs-danger plrs-gap' });
    if (o.free === null) return;
    const max = Math.max(o.free, ...[o.before, o.after].map(x => x.parts.reduce((n, y) => n + y.hours, 0))) || 1, chart = root.createDiv('plrs-chart');
    const names = [...new Set([...o.before.parts, ...o.after.parts].map(x => x.name))];
    const bar = (label, total, parts) => {
      const row = chart.createDiv('plrs-chart-row'), lane = (row.createSpan({ text: label, cls: 'plrs-label' }), row.createDiv('plrs-lane plrs-stack'));
      if (!parts) lane.createDiv('plrs-part').setCssProps({ '--plrs-done': `${(o.free / max) * 100}%` });
      for (const part of (parts || []).filter(x => x.hours > 0)) {
        const el = lane.createDiv({ cls: `plrs-part is-${Math.min(names.indexOf(part.name), 3)}`, attr: { 'aria-label': `${part.name} ${part.hours}時間` } });
        // 幅が足りないときは、時間、名前の順に2行目へ落ちて隠れる
        el.createSpan({ text: part.name }); el.appendText(' '); el.createSpan({ text: String(part.hours) });
        el.setCssProps({ '--plrs-done': `${(part.hours / max) * 100}%` });
      }
      if (parts) lane.createDiv('plrs-border').setCssProps({ '--plrs-at': `${(o.free / max) * 100}%` });
      row.createSpan({ text: total === null ? '―' : `${total}時間`, cls: 'plrs-value' });
    };
    const side = (label, x) => {
      if (!x.parts.length) return;
      bar(label, x.sum, x.parts);
      if (x.spare !== null) chart.createDiv('plrs-chart-row plrs-verdict').createDiv({ text: x.spare < 0 ? `${tidy(-x.spare)}時間足りない` : x.spare === 0 ? 'ちょうど収まるが、予備がない' : `収まる。予備は${x.spare}時間`, cls: x.spare < 0 ? 'plrs-danger' : 'plrs-chain' });
    };
    bar('使える時間', o.free);
    if (!o.errors.length) for (const b of o.busy) chart.createDiv('plrs-chart-row plrs-verdict').createDiv({ text: `${md(b.date)}の${b.taken}時間は使えない${b.why ? `（${b.why}）` : ''}`, cls: 'plrs-sub' });
    side('今のまま', o.before); side('組み直し', o.after);
    if (!o.after.parts.length) return;
    root.createEl('h3', { text: '変わること' });
    for (const c of o.changes) {
      const row = root.createDiv('plrs-change');
      row.createSpan({ text: c.name, cls: 'plrs-question' });
      row.createSpan({ text: c.hours === null ? `${c.was}時間 → ${c.pause ? '休む' : '止める'}` : c.was === null ? `${c.hours}時間を足す` : c.was === c.hours ? `${c.hours}時間のまま` : `${c.was}時間 → ${c.hours}時間`, cls: 'plrs-time' });
      if (c.note) row.createSpan({ text: c.note, cls: 'plrs-sub' });
      if (c.pause) this.pause(row, c.pause, md);
    }
    for (const x of o.pauses) { const row = root.createDiv('plrs-change'); row.createSpan({ text: x.name, cls: 'plrs-question' }); this.pause(row, x, md); }
    for (const x of list(p.影響)) root.createDiv({ text: plain(x), cls: 'plrs-sub plrs-gap' });
    if (o.errors.length) return; // 直すところが残っているあいだは決めない
    const go = root.createDiv('plrs-decide'), chosen = !blank(p.決めた日), b = go.createEl('button', { text: chosen ? '取り消す' : 'この組み直しにする', cls: chosen ? '' : 'mod-cta' });
    if (chosen) go.createSpan({ text: `${realDate(day(p.決めた日)) ? md(day(p.決めた日)) + 'に' : ''}この組み直しに決めました。AIに「この組み直しで書き換えて」と話すと、タスクと今日の予定が変わります。`, cls: 'plrs-chain' });
    b.onclick = async () => {
      b.disabled = true;
      if (!await this.plugin.write({ file }, fm => { if (chosen) delete fm.決めた日; else if (blank(fm.決めた日)) fm.決めた日 = date; })) b.disabled = false;
    };
  }
  pause(row, x, md) {
    const text = x.early ? `休む前に、${md(x.now)}に終わる見込み` : [x.finished ? 'もう終わっています' : x.again && `${md(x.again)}に${x.first ? `${x.first}${x.unit}から` : ''}再開`, x.now && `終わる見込みは${x.was ? md(x.was) + ' → ' : ''}${md(x.now)}`].filter(Boolean).join('。');
    const body = row.createDiv('plrs-pause');
    if (text) body.createDiv({ text, cls: 'plrs-sub' });
    if (x.limit) body.createDiv({ text: `期限の${md(x.limit)}${x.inTime ? 'に間に合う' : 'を過ぎる'}`, cls: x.inTime ? 'plrs-chain' : 'plrs-danger' });
    for (const w of x.warn) body.createDiv({ text: w, cls: 'plrs-danger' });
  }
}

class Settings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    this.containerEl.empty();
    const text = (key, name, desc) => new Setting(this.containerEl).setName(name).setDesc(desc)
      .addText(t => t.setPlaceholder(String(DEFAULTS[key])).setValue(String(this.plugin.settings[key]))
        .onChange(async v => { this.plugin.settings[key] = v.trim() || DEFAULTS[key]; await this.plugin.saveSettings(); }));
    text('myName', '名前', '質問の形の「私は、」のところに出します');
    text('sheetFolder', '期間のノートのフォルダー', '1年、四半期、月、週のノートを入れる場所。Periodic Notesの設定と同じにします');
    text('taskFolder', 'タスクのフォルダー', 'TaskNotesのタスクと同じ場所にします');
    text('projectFolder', 'プロジェクトのフォルダー', 'ホームの「プロジェクトを作る」も、ここに作ります');
    text('projectTemplate', 'プロジェクトのひな形', 'ホームの「プロジェクトを作る」で使います');
    text('memoFolder', 'メモのフォルダー', 'ホームの「最近のメモ」に、新しいものから4件まで出します');
    const toggle = (key, name, desc) => new Setting(this.containerEl).setName(name).setDesc(desc)
      .addToggle(t => t.setValue(this.plugin.settings[key]).onChange(async v => { this.plugin.settings[key] = v; await this.plugin.saveSettings(); }));
    toggle('autoMake', '下の期間のノートを自動で作る', '1年のノートがあれば、ホーム、今日のノート、シートを開いたときに、四半期から今日までの足りないノートを作り、リバースプランニングに下の期間へのリンクを入れます。もうあるノートは上書きしません。2台で使うときは、同期が終わってから開いてください');
    toggle('autoCopy', '上の短期目標を写す', 'シートを開いたときにターゲットが空なら、上のシートで決めた短期目標を入れます');
    new Setting(this.containerEl).setName('タスクの見出し').setDesc('質問の形は「私は、20時に自分の机で45分、動画の構成を書くか？」と表示します')
      .addDropdown(d => d.addOptions({ question: '質問の形', plain: '時刻と仕事' }).setValue(this.plugin.settings.style)
        .onChange(async v => { this.plugin.settings.style = v; await this.plugin.saveSettings(); }));
    text('dailyFolder', 'デイリーノートのフォルダー', '標準の「デイリーノート」と同じ場所にします。初めの値のままでも、標準の「デイリーノート」の設定の場所にあるノートを読みます');
    text('dailyFormat', 'デイリーノートの書式', '標準の「デイリーノート」と同じ書式にします。YYYY-MM-DD で終わる書式だけ使えます');
    text('dailyTemplate', 'デイリーノートのテンプレート', '今日のノートがないときに使います');
    text('homePath', 'ホームのノート', 'デイリーノートの「ホーム」で開きます');
    text('usualPath', 'いつもの1日', '平日と休日に使える時間を書いたノート');
    new Setting(this.containerEl).setName('週番号をISOにそろえる').setDesc('カレンダーに出る週番号を、週のノートの名前（2027-W02）と合わせます。Obsidian全体で、週が月曜始まりになります。Periodic Notesの週の書式が GGGG-[W]WW のときだけ入れてください。gggg-[W]ww のままだと、ノートの名前が変わることがあります')
      .addToggle(t => t.setValue(this.plugin.settings.isoWeek).onChange(async v => { this.plugin.settings.isoWeek = v; await this.plugin.saveSettings(); this.plugin.weekNumbers(); }));
    text('heading', '予定の見出し', 'デイリーノートの中で、予定を書く場所。ノートになければ、Day Plannerの設定の見出しを使います。「*」と書くと、ノート全体から読みます');
    text('date', '表示する日付', '空なら今日。例：2027-01-15。見本を見せるための設定です。過ぎた日を入れているあいだは、ノートを自動で作らず、タスクの完了も変えません。先の日を入れると、完了日もその日になります');
  }
}

class PolarisPlanner extends ObsidianPlugin {
  async onload() {
    this.settings = { ...DEFAULTS, ...(await this.savedSettings()) };
    this.sheets = new Map(); this.notes = new Map();
    this.addSettingTab(new Settings(this.app, this));
    this.rows = []; this.practice = readPractice('').parts;
    this.agenda = []; this.offer = []; this.heading = this.settings.heading;
    this.addRibbonIcon('house', 'ホームを開く', () => this.openHome());
    this.addCommand({ id: 'open-home', name: 'ホームを開く', callback: () => this.openHome() });
    this.weekNumbers();
    this.app.workspace.onLayoutReady(() => {
      this.weekNumbers(); this.redrawCalendar();
      this.registerEvent(this.app.workspace.on('layout-change', () => this.weekNumbers())); // Calendarを開き直すと戻るので、もう一度そろえる
      this.queue(this.dailyPath(), 0);
      this.registerEvent(this.app.metadataCache.on('changed', file => {
        if (file.path === this.dailyPath() || (file.path.startsWith(this.folder('dailyFolder')) && realDate(file.basename))) this.queue(file.path);
        else if (this.rows.some(row => row.task === file.path) || this.follows(file)) this.queue();
      }));
      this.registerEvent(this.app.vault.on('rename', () => this.queue()));
      this.registerEvent(this.app.vault.on('delete', file => { if (file.path === this.dailyPath() || this.follows(file)) this.queue(); }));
      this.registerInterval(window.setInterval(() => { if (this.shown !== this.dailyPath()) { this.shown = this.dailyPath(); this.queue(); } }, 60000));
    });
    this.modes = new WeakMap(); // タブごとに、前に開いていたノートと表示
    this.app.workspace.onLayoutReady(() => { for (const name of ['file-open', 'active-leaf-change', 'layout-change']) this.registerEvent(this.app.workspace.on(name, () => this.homeView())); this.homeView(); });
    this.blocks = new Set(); // 出している表示。プラグインを切るときに止める
    this.app.workspace.onLayoutReady(() => {
      const { vault, workspace } = this.app, home = vault.getFileByPath(normalizePath(this.settings.homePath));
      this.registerEvent(workspace.on('file-open', file => {
        // 作るのは、人が開いたときだけ。起動して前の画面が戻っただけでは作らない（同期が終わっていないことがある）
        if (!file || navigator.userActivation?.hasBeenActive === false) return;
        if (file.path === normalizePath(this.settings.homePath) || file.path === this.dailyPath()) this.grow();
        else if (file.path.startsWith(this.folder('sheetFolder')) && PERIOD.test(file.basename)) this.grow(file.basename);
      }));
      this.keepGone(); this.watchLinks();
      if (home && workspace.getLeavesOfType('empty').length && !workspace.getActiveFile()) workspace.getLeaf(false).openFile(home); // 何も開いていなければホームから
    });
    this.registerMarkdownCodeBlockProcessor('polaris-planner', (text, el, ctx) => {
      const block = text.trim() === '見直し' ? new Review(el, this, ctx.sourcePath) : text.trim() === '組み直し' ? new Replan(el, this, ctx.sourcePath) : text.trim() === '今日' ? new Compass(el, this, ctx.sourcePath) : text.trim() === '実践設定' ? new Draft(el, this, ctx.sourcePath) : text.trim() === 'シート' ? new Sheet(el, this, ctx.sourcePath) : text.trim() === 'プロジェクト' ? new Project(el, this, ctx.sourcePath) : new Home(el, this);
      this.blocks.add(block);
      block.register(() => this.blocks.delete(block));
      ctx.addChild(block);
    });
  }
  // ホームは閲覧の表示で開く。表示の種類はタブに残るので、ホームから出たら、入る前の表示に戻す。ホームを開いているあいだに自分で変えた表示は、そのままにする
  homeView() {
    const home = normalizePath(this.settings.homePath), usual = this.app.vault.getConfig?.('defaultViewMode') === 'preview' ? 'preview' : 'source';
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
      if (!view.file) continue; // まだ読み込んでいないタブ
      const path = view.file.path, mode = view.getMode(), was = this.modes.get(view.leaf);
      if (was?.path === path) { if (!was.moving) was.mode = mode; continue; }
      const to = path === home ? 'preview' : was?.path === home && mode === 'preview' ? was.back : mode, now = { path, mode: to, back: was ? was.mode : usual };
      this.modes.set(view.leaf, now);
      if (to === mode) continue;
      now.moving = true; // 切り替わる途中の古い表示を、控えに書かない
      view.setState({ ...view.getState(), mode: to }, { history: false }).finally(() => { now.moving = false; });
    }
  }
  // ホームから移る先を、初めから元の表示で開く。閲覧で開いてから切り替えると、TaskNotesがタスクのノートの上に枠（完了の丸）を出さない
  openIn(leaf, file) {
    const was = this.modes.get(leaf), home = was?.path === normalizePath(this.settings.homePath) && was.mode === 'preview' && file.path !== was.path;
    return leaf.openFile(file, home ? { state: { mode: was.back } } : undefined);
  }
  // ノートの名前（GGGG-[W]WW）はISOの週で数える。日本語の表示では年によって週番号が1つずれるので、カレンダーの番号も同じ数え方にそろえる
  weekNumbers() {
    const locale = moment.localeData(), now = { dow: locale.firstDayOfWeek(), doy: locale.firstDayOfYear() };
    if (!this.settings.isoWeek) return this.weekBack();
    if (now.dow === 1 && now.doy === 4) return;
    this.weekWas ||= now;
    moment.updateLocale(moment.locale(), { week: { dow: 1, doy: 4 } });
    this.redrawCalendar();
  }
  // 設定を切ったときと、プラグインを止めたときは、元の数え方に戻す
  weekBack() {
    if (!this.weekWas) return;
    moment.updateLocale(moment.locale(), { week: this.weekWas }); this.weekWas = null;
    this.redrawCalendar();
  }
  // Calendarは描いた週番号を使い回すので、月を渡し直して描き直してもらう
  redrawCalendar() {
    this.app.workspace.trigger('periodic-notes:settings-updated');
    for (const leaf of this.app.workspace.getLeavesOfType('calendar')) leaf.view?.calendar?.$set?.({ displayedMonth: moment() });
  }
  // 設定のファイルの先頭にBOM（見えない印）が付くと、Obsidianは読めずに空を返す。そのまま保存すると設定が消えるので、印を外して読み直す
  async savedSettings() {
    const data = await this.loadData(), { adapter } = this.app.vault, path = `${this.manifest.dir}/data.json`;
    if (data) return data;
    try { return (await adapter.exists(path)) ? JSON.parse((await adapter.read(path)).replace(/^\uFEFF/, '')) : {}; }
    catch { this.unread = path; new Notice(`Polaris Plannerの設定のファイル（${path}）を読めなかったので、初めの設定で動いています。次に設定を変えるとき、元のファイルを「data-読めなかった設定-日時.json」という名前で自動で残します`, 20000); return {}; }
  }
  async saveSettings() {
    if (this.unread) {
      const { adapter } = this.app.vault, keep = `${this.manifest.dir}/data-読めなかった設定-${moment().format('YYYYMMDD-HHmmss')}.json`;
      try { await adapter.copy(this.unread, keep); } catch (e) { this.tell(`元の設定を残せなかったので、保存しません：${e.message}`); return; }
      this.unread = '';
    }
    await this.saveData(this.settings); this.queue(this.dailyPath(), 0);
  }

  today() {
    return this.fixedDate() || moment().format('YYYY-MM-DD');
  }
  fixedDate() { return realDate(this.settings.date) ? this.settings.date : ''; }
  // 「表示する日付」に過ぎた日を入れているか。そのあいだは見るだけにして、今のタスクを変えない
  lookingBack() { const d = this.fixedDate(); return !!d && d < moment().format('YYYY-MM-DD'); }
  folder(key) { const p = normalizePath(this.settings[key]); return p === '/' ? '' : p + '/'; } // 「/」はVaultのいちばん上
  cares(path) {
    return (path.startsWith(this.folder('sheetFolder')) && !realDate(path.split('/').pop().replace(/\.md$/, ''))) || path === normalizePath(this.settings.usualPath) || path.startsWith(this.folder('taskFolder')) || path.startsWith(this.folder('projectFolder')) || path.startsWith(this.folder('memoFolder'));
  }
  dailyFormat() { const f = String(this.settings.dailyFormat); return /YYYY-MM-DD$/.test(f) ? f : DEFAULTS.dailyFormat; } // 名前から日付を読むので、終わりの形は決まっている
  // 日のノートの場所。そこになければ、Obsidianのデイリーノート（か Periodic Notes）の設定の場所にあるノートを使う
  dailyPath(date = this.today()) {
    const path = this.ownDaily(date), { vault } = this.app, theirs = vault.getFileByPath(path) ? '' : this.theirDaily(date);
    return theirs && vault.getFileByPath(theirs) ? theirs : path;
  }
  ownDaily(date) { return normalizePath(`${this.settings.dailyFolder}/${moment(date).format(this.dailyFormat())}.md`); }
  // この1か月に、Obsidianの設定の場所へ日のノートを書いている人か
  usesTheirs(today) { for (let n = 0; n < 31; n++) { const path = this.theirDaily(plus(today, -n)); if (!path) return false; if (path !== this.ownDaily(plus(today, -n)) && this.app.vault.getFileByPath(path)) return true; } return false; }
  // このプラグインの場所の設定が初めの値のままの人だけ。自分で場所を決めた人のノートは、ほかの場所から読まない
  theirDaily(date) {
    const { dailyFolder: folder, dailyFormat: format } = this.settings, own = folder === DEFAULTS.dailyFolder && format === DEFAULTS.dailyFormat && this.dailyOwner()[1];
    return own ? normalizePath(`${own.folder || ''}/${moment(date).format(own.format || 'YYYY-MM-DD')}.md`).replace(/^\//, '') : '';
  }

  // ホームを開く。もう開いているタブがあれば、そこへ移る。ノートがまだなければ作る
  async openHome() {
    const { vault, workspace } = this.app, path = normalizePath(this.settings.homePath), open = workspace.getLeavesOfType('markdown').find(l => (l.view.file?.path || l.getViewState().state?.file) === path);
    if (open) { await workspace.revealLeaf(open); return void workspace.setActiveLeaf(open, { focus: true }); }
    try {
      let file = vault.getFileByPath(path);
      if (!file) { await this.folders(path); file = await vault.create(path, '```polaris-planner\n```\n'); }
      else if (!/^\s*(?:`{3,}|~{3,})\s*polaris-planner\s*$/m.test(await vault.cachedRead(file))) new Notice(`「${file.basename}」という名前のノートがもうあります。このノートに、README にある polaris-planner の2行を足すか、プラグインの設定の「ホームのノート」を別の名前にすると、ホームの画面が出ます`, 15000);
      await workspace.getLeaf(false).openFile(file);
    } catch (e) { new Notice(`ホームを開けませんでした：${e.message}`); }
  }

  // 今日のノートを開く。なければテンプレートから作る。前からあるノートは書き換えない
  async openDaily() {
    if (this.opening) return;
    this.opening = true;
    const { vault, workspace } = this.app, path = this.dailyPath();
    try {
      await this.grow();
      const own = vault.getFileByPath(path) || this.named(this.today()), theirs = !own && this.theirDaily(this.today()), id = this.dailyOwner()[0] === 'Periodic Notes' ? 'periodic-notes:open-daily-note' : 'daily-notes';
      if (theirs && theirs !== path && this.app.commands?.commands?.[id]) return void this.app.commands.executeCommandById(id); // 前からの場所には、Obsidianの「今日のデイリーノート」で作ってもらう
      const file = own || await this.makeNote(this.today());
      await workspace.getLeaf(false).openFile(file);
    } catch (e) { new Notice(`今日のノートを開けませんでした：${e.message}`); }
    finally { this.opening = false; }
  }

  // ひな形から1枚作る。もうあるノートは書き換えない（同じ場所にあれば vault.create が止まる）
  async fromTemplate(setting, path, name, { date = this.today(), change = x => x } = {}) {
    const text = change(await this.filled(setting, name, date));
    await this.folders(path);
    return this.app.vault.create(path, text);
  }
  // ひな形を読み、日付と名前を入れた文にする
  async filled(setting, name, date) {
    const { vault } = this.app, from = normalizePath(setting), template = vault.getFileByPath(from) || vault.getFileByPath(`${from}.md`);
    const text = template ? await vault.read(template) : TEMPLATES[`${from.replace(/\.md$/, '')}.md`];
    if (text === undefined) throw new Error(`テンプレート「${from}」が見つかりません。設定を確かめてください`);
    const format = (f, n) => moment(n === undefined ? date : plus(weekStart(date), n)).format(f);
    return fill(text, { date: PERIOD.test(name) ? name : date, title: name, time: moment().format('HH:mm') }, format);
  }
  async folders(path) {
    const { vault } = this.app, parts = path.split('/').slice(0, -1);
    for (let i = 1; i <= parts.length; i++) { const folder = parts.slice(0, i).join('/'); if (!vault.getFolderByPath(folder)) await vault.createFolder(folder); }
  }
  // 年の名前のノートを、もう別のことに使っているか。here は期間のフォルダーの中、away は外
  usedYear(name) { const x = this.sheetList().find(y => y.期間 === name); return x ? (isPlan(x.data) ? '' : 'here') : this.named(name) ? 'away' : ''; }
  // 前からある年のノートの終わりに、目標の欄を足して開く。書いてある文は変えない
  async addPlan(name) {
    try {
      const file = this.inside('sheetFolder').find(f => f.basename === name), { template, date } = this.place(name), body = (await this.filled(template, name, date)).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
      let ok = true;
      await this.edit(file, text => { const now = `${text.replace(/\s+$/, '')}\n\n${body}\n`; ok = isPlan(parseSheet(now)); return ok ? now : text; });
      if (!ok) throw new Error('ノートの中に、閉じていないコードブロック（```）がないか確かめてください');
      await this.app.workspace.getLeaf(false).openFile(file);
      return true;
    } catch (e) { new Notice(`目標の欄を足せませんでした：${e.message}`, 10000); return false; }
  }

  // 期間のノートの場所とひな形。Periodic Notesの設定と同じにする。ちがうと、カレンダーから作ったときに同じ名前が2枚になる
  place(name) {
    if (realDate(name)) { this.sameDaily(name); return { path: this.dailyPath(name), template: this.dailyTemplate(), date: name }; }
    const part = name.split('-')[1] || '', [key, format, template, date] = !part ? ['yearly', 'YYYY/YYYY', '年間', `${name}-01-01`]
      : part[0] === 'Q' ? ['quarterly', 'YYYY/[01_四半期]/YYYY-[Q]Q', '四半期', `${around(name).down[0]}-01`]
      : part[0] === 'W' ? ['weekly', 'GGGG/[03_週]/GGGG-[W]WW', '週間', monday(name)] : ['monthly', 'YYYY/[02_月]/YYYY-MM', '月間', `${name}-01`];
    const own = this.app.plugins?.plugins?.['periodic-notes']?.settings?.[key], path = normalizePath(`${own?.folder || this.settings.sheetFolder}/${moment(date).format(own?.format || format)}.md`);
    if (path.split('/').pop() !== `${name}.md` || !path.startsWith(this.folder('sheetFolder'))) throw new Error(`Periodic Notesの設定では、「${name}」が ${path} になります。フォルダーと書式を、READMEのとおりにしてください`);
    return { path, template: own?.template || `08_テンプレート/${template}`, date };
  }
  // 日のノートを作る、もう1つの設定。Periodic Notesの日が有効ならそれ、なければ標準のデイリーノート
  dailyOwner() {
    const pn = this.app.plugins?.plugins?.['periodic-notes']?.settings?.daily;
    return pn?.enabled ? ['Periodic Notes', pn] : ['標準の「デイリーノート」', this.app.internalPlugins?.getEnabledPluginById?.('daily-notes')?.options];
  }
  // 日のひな形は、そこで決めてあるものを先に使う。前からの自分のひな形を、このプラグインのものに変えない
  dailyTemplate() { return this.dailyOwner()[1]?.template || this.settings.dailyTemplate; }
  // Periodic Notesと標準のデイリーノートが、日のノートを別の場所に作る設定なら、同じ日のノートが2枚になるので止める
  sameDaily(name) {
    const [who, own] = this.dailyOwner();
    if (own) {
      const path = normalizePath(`${own.folder || ''}/${moment(name).format(own.format || 'YYYY-MM-DD')}.md`).replace(/^\//, '');
      if (path !== this.dailyPath(name)) throw new Error(`${who}の設定では、日のノートが ${path} になります。このプラグインの設定の「デイリーノートのフォルダー」と「デイリーノートの書式」を、同じにしてください`);
    }
  }
  // 同じ名前のノートは、Vault全体で探す。どこかにあれば作らない
  named(name) { return this.app.vault.getMarkdownFiles().find(f => f.basename === name); }
  async makeNote(name) {
    const same = this.named(name);
    if (same) throw new Error(`同じ名前のノート ${same.path} がもうあります`);
    const { path, template, date } = this.place(name), up = realDate(name) ? null : around(name).up.map(n => this.sheetList().find(x => x.期間 === n)).find(x => x?.data.names.length);
    return this.fromTemplate(template, path, name, { date, change: text => (realDate(name) || !this.settings.autoMake ? text : fillSteps(inherit(text, up?.data.names || []), name)) });
  }
  // 作る仕事は、1つずつ順に動かす
  inLine(job) { const run = (this.growing || Promise.resolve()).then(job); this.growing = run.catch(() => {}); return run; }
  // ホームとシートのボタンから、期間のノートを1枚作って開く。開くと、下の期間も続けてできる
  async makeSheet(name) {
    try {
      const file = await this.inLine(async () => { await this.loadSheets(); return [...this.inside('sheetFolder'), ...this.inside('dailyFolder')].find(f => f.basename === name) || this.makeNote(name); });
      await this.app.workspace.getLeaf(false).openFile(file);
      return true;
    } catch (e) { new Notice(`「${name}」を作れませんでした：${e.message}`, 10000); return false; }
  }
  // 計画のノートの中の、まだない期間へのリンクを押したら、Obsidianが空のノートを作る前に、ひな形から正しい場所に作る。押したノートが計画のノートだと分かるときだけ
  watchLinks() {
    const { workspace } = this.app, isNew = (link, source) => this.isNewPeriod(link, source), before = (link, source) => this.beforeLink(link, source), had = Object.hasOwn(workspace, 'openLinkText'), own = workspace.openLinkText;
    const mine = function (link, source, ...rest) { const go = () => own.call(this, link, source, ...rest); return isNew(link, source) ? before(link, source).catch(() => true).then(ok => (ok ? go() : undefined)) : go(); };
    workspace.openLinkText = mine;
    this.register(() => { if (workspace.openLinkText !== mine) return; if (had) workspace.openLinkText = own; else delete workspace.openLinkText; });
  }
  isNewPeriod(link, source) { const name = getLinkpath(String(link)); return this._loaded && this.settings.autoMake && (PERIOD.test(name) || realDate(name)) && !this.app.metadataCache.getFirstLinkpathDest(name, source || ''); }
  async beforeLink(link, source) {
    const name = getLinkpath(link);
    await this.loadSheets();
    const from = this.sheetList().find(x => x.file.path === source);
    if (!from && PERIOD.test(name) && await this.ownDay(source)) { // 日のノートの頭にある、週のノートへのリンク
      const year = around(name).up.at(-1) || name;
      if (!this.hasYear(year)) { new Notice(`1年のノート「${year}」がないので、「${name}」は作りませんでした。今日の仕事は、このノートにそのまま書けます`, 10000); return false; }
    } else if (!from || !this.inPlan(from)) return true;
    try { await this.inLine(() => this.named(name) || this.makeNote(name)); return true; } catch (e) { new Notice(`「${name}」を作れませんでした：${e.message}`, 10000); return false; } // 作れないときは、空のノートも作らせない
  }
  // このプラグインの日のノートか。前からある、ほかの人の日記のリンクには手を出さない
  async ownDay(path) {
    const name = String(path || '').split('/').pop().replace(/\.md$/, ''), file = realDate(name) && path === this.dailyPath(name) && this.app.vault.getFileByPath(path);
    if (!file) return false;
    try { return /^```polaris-planner[ \t]*\r?\n[ \t]*今日[ \t]*\r?\n```/m.test(await this.app.vault.cachedRead(file)); }
    catch { return true; } // 読めないときは、空のノートを作らせないほうへ倒す
  }
  // 消したノートの名前を、この端末に控える。自動では作り直さない。名前を変えたときも同じ
  gone() { return this.app.loadLocalStorage('polaris-planner-gone') || []; }
  keepGone() {
    const { vault } = this.app, save = list => this.app.saveLocalStorage('polaris-planner-gone', list.slice(-300)), own = path => { const name = path.split('/').pop().replace(/\.md$/, ''); return path.endsWith('.md') && (PERIOD.test(name) || realDate(name)) && (path.startsWith(this.folder('sheetFolder')) || path.startsWith(this.folder('dailyFolder'))) ? name : ''; };
    const lost = path => { const name = own(path); if (name) save([...this.gone().filter(x => x !== name), name]); }, back = path => { const name = own(path); if (name) save(forget(this.gone(), name)); };
    this.registerEvent(vault.on('delete', file => lost(file.path)));
    this.registerEvent(vault.on('create', file => back(file.path)));
    this.registerEvent(vault.on('rename', (file, old) => { if (own(old) !== own(file.path)) lost(old); back(file.path); }));
  }
  // その年に計画のノートがあり、このシートも計画のノートか
  hasYear(y) { return this.sheetList().some(x => x.期間 === y && isPlan(x.data)); }
  inPlan(sheet) { return PERIOD.test(sheet.期間) && isPlan(sheet.data) && this.hasYear(around(sheet.期間).up.at(-1) || sheet.期間); }

  // 足りないノートを作り、上と下をつなぐ。人がホーム、今日のノート、シートを開いたときだけ呼ぶ。続けて開いても、1つずつ順に動かす
  grow(opened = '') {
    if ((!this.settings.autoMake && !this.settings.autoCopy) || this.lookingBack()) return Promise.resolve(); // 過ぎた日を見ているあいだは、作らず、書かない
    return this.inLine(() => this.growNow(opened)).catch(e => { console.error('polaris-planner', e); this.tell(`ノートを用意できませんでした：${e.message}`); });
  }
  tell(text) { const told = (this.told ||= new Set()); if (!told.has(text)) { told.add(text); new Notice(text, 10000); } } // 同じ知らせは1回だけ
  async growNow(opened) {
    const { vault, workspace } = this.app, names = new Set([opened]), today = this.today();
    await this.loadSheets();
    if (!this.sheetList().some(x => /^\d{4}$/.test(x.期間) && isPlan(x.data))) return; // 計画のノートがないVaultでは、何もしない
    for (const { view } of workspace.getLeavesOfType('markdown')) if (this.sheetList().some(x => x.file.path === view.file?.path && isPlan(x.data))) await view.save?.(); // 上のシートに、いま書いた文も読む
    await this.loadSheets();
    if (this.settings.autoMake) {
      const ours = path => path.startsWith(this.folder('sheetFolder')) || path.startsWith(this.folder('dailyFolder')), have = new Map(vault.getMarkdownFiles().map(f => [f.basename, f.path]).sort((a, b) => ours(a[1]) - ours(b[1]))), gone = this.gone(), made = [], other = [], failed = new Map();
      for (const name of toMake(today, y => this.hasYear(y), opened)) {
        if (realDate(name) && this.usesTheirs(today)) continue; // 日のノートは、前からの場所にObsidianが作る
        if (!realDate(name)) names.add(name);
        const path = have.get(name);
        if (path && !ours(path)) other.push(path);
        if (path || gone.includes(name)) continue;
        try { await this.makeNote(name); made.push(name); } catch (e) { const kind = realDate(name) ? '日' : name.replace(/\d+/g, ''); if (!failed.has(kind)) { failed.set(kind, 1); this.tell(`「${name}」を作れませんでした：${e.message}`); } } // 同じ理由の知らせを、枚数分は出さない
      }
      if (other.length) this.tell(`同じ名前のノートがほかの場所にあるので、作らなかったノートがあります：${other.slice(0, 3).join('、')}${other.length > 3 ? ` ほか${other.length - 3}枚` : ''}`);
      const kinds = [['四半期', /Q/], ['月', /^\d{4}-\d{2}$/], ['週', /W/], ['日', /^\d{4}-\d{2}-\d{2}$/]].map(([k, re]) => [k, made.filter(x => re.test(x)).length]).filter(x => x[1]);
      if (made.length) { new Notice(`ノートを${made.length}枚作りました（${kinds.map(([k, n]) => `${k} ${n}`).join('、')}）`); await this.loadSheets(); }
      for (const y of [today.slice(0, 4), String(Number(today.slice(0, 4)) + 1)]) names.add(y);
    }
    for (const sheet of this.sheetList().filter(x => names.has(x.期間) && !x.error && this.inPlan(x) && !past(x.期間, today))) { // 過ぎた期間のノートには書き込まない
      const up = sheet.期間 === opened && this.settings.autoCopy ? above(sheet, this.sheetList().filter(x => this.inPlan(x))) : null;
      const change = text => {
        // 書いている途中の文を写さないよう、開いたときだけ写す。どの見出しに入れるか分からない行は写さず、画面の知らせに残す
        if (up && noTargets(text)) text = addGoals(addHeads(text, up.sheet.data.names), up.goals.filter(g => g.group || !up.sheet.data.names.length));
        return this.settings.autoMake ? fillSteps(text, sheet.期間) : text;
      };
      const now = await vault.read(sheet.file);
      if (change(now) !== now) await this.edit(sheet.file, change);
    }
  }
  // 画面の「写す」。押した時点のノートを読み直して、足りない行だけを足す
  async copyGoals(file, goals) {
    await this.edit(file, text => { const lines = parseSheet(text).ターゲット.lines; return addGoals(text, goals.filter(g => !lines.some(y => same(g.text, y)))); });
  }
  inside(key) { return this.app.vault.getMarkdownFiles().filter(f => f.path.startsWith(this.folder(key))); }
  // プロジェクトのノートを作って開く。作れなければ、理由を返す
  async createProject(input, group) {
    const files = this.inside('projectFolder'), name = String(input).trim(), wrong = nameError(name, files.map(f => f.basename));
    if (wrong) return wrong;
    try {
      const last = Math.max(0, ...Object.values(this.read().projects).map(p => num(p.並び) || 0)), file = await this.fromTemplate(this.settings.projectTemplate, normalizePath(`${this.settings.projectFolder}/${name}.md`), name);
      await this.app.fileManager.processFrontMatter(file, fm => { if (group) fm.カテゴリー = group; if (blank(fm.状態)) fm.状態 = '進行中'; if (blank(fm.並び)) fm.並び = last + 1; });
      await this.app.workspace.getLeaf(false).openFile(file);
      return '';
    } catch (e) { return `作れませんでした：${e.message}`; }
  }

  // シートと、プロジェクトとメモの本文を読む。変わったものだけ読み直す
  async loadSheets() {
    await Promise.all([
      this.loadInto(this.sheets, this.inside('sheetFolder').filter(f => !realDate(f.basename)), parseSheet),
      this.loadInto(this.notes, [...this.inside('projectFolder'), ...this.memos()], parseNote),
    ]);
  }
  async loadInto(kept, files, parse) {
    const paths = new Set(files.map(f => f.path));
    for (const path of [...kept.keys()]) if (!paths.has(path)) kept.delete(path);
    await Promise.all(files.map(async file => {
      const mtime = file.stat.mtime;
      if (kept.get(file.path)?.mtime === mtime) return;
      // 1枚読めなくても、ほかは出す。読めなかったものは、次に描くときにもう一度読む
      try { kept.set(file.path, { file, mtime, data: parse(await this.app.vault.cachedRead(file)) }); }
      catch (e) { console.error('polaris-planner', file.path, e); kept.set(file.path, { file, mtime: null, error: true, data: parse('') }); }
    }));
  }
  note(file) { return this.notes.get(file.path)?.data || parseNote(''); }
  // メモを書いた日。プロパティの「作った日」がなければ、ファイルを最後に変えた日
  madeOn(file) { const d = day(this.app.metadataCache.getFileCache(file)?.frontmatter?.作った日); return realDate(d) ? d : moment(file.stat.mtime).format('YYYY-MM-DD'); }
  // ホームに出す4件。本文は、この4件だけ読む
  memos() { return this.inside('memoFolder').sort((a, b) => this.madeOn(b).localeCompare(this.madeOn(a)) || b.stat.mtime - a.stat.mtime || a.basename.localeCompare(b.basename, 'ja')).slice(0, 4); }
  sheetList() {
    return [...this.sheets.values()].map(x => ({ ...(this.app.metadataCache.getFileCache(x.file)?.frontmatter || {}), file: x.file, name: x.file.basename, 期間: x.file.basename, data: x.data, error: x.error, unread: !this.app.metadataCache.getFileCache(x.file) }))
      .sort((a, b) => a.file.path.localeCompare(b.file.path, 'ja')); // 同じ期間が2枚あっても、毎回同じほうを出す
  }

  read(date = this.today()) {
    const { vault, metadataCache } = this.app;
    const props = f => metadataCache.getFileCache(f)?.frontmatter || {};
    // 名前が同じノートが2つあっても混ざらないよう、場所で見分ける
    const sheets = this.sheetList(), projects = {}, all = plan(sheets, date);
    for (const file of this.inside('projectFolder')) {
      const p = props(file);
      // 休んだ仕事は、再開する日が来たら進行中として扱う
      const back = p.状態 === '休み' && realDate(day(p.再開する日)) && day(p.再開する日) <= this.today();
      if (p.状態) projects[file.path] = { ...p, 状態: back ? '進行中' : p.状態, id: file.path, name: file.basename, file, lost: !!all && !blank(p.カテゴリー) && all.年.data.names.length > 0 && !all.年.data.names.some(n => label(n) === label(p.カテゴリー)) };
    }
    const tasks = this.inside('taskFolder').map(file => {
      const p = props(file);
      const first = metadataCache.getFileCache(file)?.frontmatterLinks?.find(l => l.key.split('.')[0] === '案件');
      const dest = first && metadataCache.getFirstLinkpathDest(getLinkpath(first.link), file.path);
      return { ...p, id: file.path, name: file.basename, file, project: dest && projects[dest.path] ? dest.path : '' };
    }).filter(t => visible(t));
    const usualFile = vault.getFileByPath(normalizePath(this.settings.usualPath)); // 最後に締めた日と、見直した月もここに書く
    return { plan: all, projects, tasks: [...applySchedule(tasks, this.rows, this.today()), ...this.plainTasks()], late: usualFile ? props(usualFile) : {} };
  }

  // タスクのノートにつながっていない、文字だけの仕事。「デイリータスクの選択」に書いたものだけを扱う
  plainTasks() {
    const date = this.today(), file = this.app.vault.getFileByPath(this.dailyPath()), out = [];
    if (!file || this.rowsOf !== file.path) return out;
    for (const key of new Set(this.rows.filter(row => row.start === null && !row.task).map(row => row.key))) {
      const own = this.rows.filter(row => row.key === key), at = own.find(row => row.start !== null), picks = own.filter(row => row.start === null), done = picks.every(row => row.done);
      out.push({ id: key, name: own[0].text.replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1'), file, project: '', plain: key, 今日: date, 状態: done ? '完了' : 'これから', ...(done && { 完了日: date }), ...(at && { 時刻: `${Math.floor(at.start / 60)}:${String(at.start % 60).padStart(2, '0')}`, timeEstimate: at.minutes }) });
    }
    return out;
  }
  // 選んだのに、タスクとして読めないノート
  lostTasks(tasks) {
    const ids = new Set(tasks.map(t => t.id));
    return this.rowsOf === this.dailyPath() ? [...new Set(this.rows.filter(row => row.start === null && row.task && !ids.has(row.task)).map(row => row.task))] : [];
  }
  // ホームの「完了」と「元に戻す」。文字だけの仕事は、デイリーノートのチェックを変える
  async finish(task, done) {
    if (this.lookingBack()) { this.app.workspace.trigger('polaris-planner:refresh'); return void new Notice('タスクの完了は変えていません。Polaris Plannerの設定の「表示する日付」に、過ぎた日が入っています。空にすると、今日の表示に戻ります'); }
    if (!task.plain) return this.write(task, fm => (done ? complete(fm, this.today()) : reopen(fm)));
    await this.edit(task.file, now => tick(now, this.heading || this.settings.heading, row => this.keyOf(row, task.file.path) === task.plain, done));
  }

  minute() { const now = moment(); return now.hours() * 60 + now.minutes(); }
  openRow(leaf, row) {
    const file = this.app.vault.getFileByPath(this.dailyPath()), was = this.modes.get(leaf), home = was?.path === normalizePath(this.settings.homePath) && was.mode === 'preview';
    if (file) return leaf.openFile(file, { eState: { line: row.line }, ...(home && { state: { mode: was.back } }) });
  }
  // デイリーノートに書いてあるだけの予定の完了。その1行のチェックだけを変える。押すまでにノートが変わり、どの行か決められないときは変えない
  async finishRow(row, done) {
    const { vault, workspace } = this.app, path = this.agendaOf, file = path === this.dailyPath() && vault.getFileByPath(path), again = () => workspace.trigger('polaris-planner:refresh');
    if (this.lookingBack()) { again(); return void new Notice('予定の完了は変えていません。Polaris Plannerの設定の「表示する日付」に、過ぎた日が入っています。空にすると、今日の表示に戻ります'); }
    if (!file) return again();
    let missed = false;
    try {
      for (const { view } of workspace.getLeavesOfType('markdown')) if (view.file?.path === path) await view.save?.(); // 書きかけの文を先に保存する
      await this.edit(file, text => { const now = tickRow(text, row, done); missed = now === null; return missed ? text : now; });
      // sync がそろえない書き方の、リンクだけの行。文の中でふれているだけのタスクは、完了にしない
      const target = !missed && row.key && row.whole && !row.synced && vault.getFileByPath(row.key), props = target && await this.fresh(target);
      if (props && visible(props) && !props.recurrence) await this.write({ file: target }, fm => (done ? complete(fm, this.today()) : reopen(fm)));
    } catch (e) { new Notice(`書き込めませんでした：${e.message}`); }
    if (missed) new Notice('ノートの行が変わっていたので、チェックは変えていません。もう一度押してください');
    this.queue(path, 0);
  }
  // 予定の見出しを選んだとき。次からもこの見出しを読む
  async useHeading(name) { this.settings.heading = name; await this.saveSettings(); }
  // 予定を読む見出し。設定の見出し、Day Plannerの設定の見出し、初めの見出しの順に、予定が書いてあるものを使う
  async lookFor(text, date, linked) {
    const day1 = this.app.plugins?.plugins?.['obsidian-day-planner'], theirs = day1 ? { plannerHeading: 'Day planner', ...(await day1.loadData?.()) }.plannerHeading : null;
    const wanted = [this.settings.heading, ...(theirs === null ? [] : [theirs || ALL]), DEFAULTS.heading], found = pickHeading(text, wanted, date, linked);
    return { found, offer: readAgenda(text, found, date).length ? [] : offers(text, date).filter(x => x.timed > 1 || (x.boxes && (x.timed || !found))) };
  }

  // TaskNotesが、タスクのノートの上に、完了の丸が付いた枠を出す設定か
  hasCard() { const s = this.app.plugins?.plugins?.tasknotes?.settings; return !!s && s.showTaskCardInNote !== false; }
  // TaskNotesが行の右に出す「タスクノートに変換」の印を、押すと行がこわれる設定のままか
  converts() {
    const s = this.app.plugins?.plugins?.tasknotes?.settings;
    if (!s?.enableInstantTaskConvert) return false;
    const to = `${normalizePath(String(s.inlineTaskConvertFolder || '').trim() || String(s.tasksFolder || ''))}/`;
    return !(s.preserveCheckboxOnConvert && to.startsWith(this.folder('taskFolder')));
  }

  // 前にそろっていた状態。端末ごとに持ち、同期しない
  memory() { return this.app.loadLocalStorage('polaris-planner') || {}; }
  remember(date, task, done, sides) {
    const all = this.memory();
    Object.assign((all[date] ||= {}), { [task]: done, [`側：${task}`]: sides }); // 選択と予定の、どちらに行があったかも覚える
    const far = d => Math.abs(Date.parse(d) - Date.parse(date));
    for (const old of Object.keys(all).sort((a, b) => far(a) - far(b)).slice(3)) delete all[old];
    this.app.saveLocalStorage('polaris-planner', all);
  }
  // 1分に何度も書き返したら止める。別の端末と互いに直し合うのを防ぐ
  tooMany(task, path, quiet = false) {
    if (quiet) return false;
    const now = Date.now(), log = (this.log ||= new Map()), recent = (log.get(task) || []).filter(t => now - t < 60000);
    log.set(task, recent);
    if (recent.length < 6) { recent.push(now); return false; }
    if (!this.paused) {
      this.paused = true;
      new Notice('同じタスクの完了が何度も変わっています。別の端末との同期が終わるまで、自動でそろえるのを1分止めます。');
      this.again = window.setTimeout(() => { this.paused = false; this.queue(path, 0); }, 60500);
    }
    return true;
  }
  rowsIn(text, path, heading = this.heading || this.settings.heading) {
    return [...readSchedule(text, heading), ...readPractice(text).rows].map(row => ({ ...row, task: this.taskOf(row, path), key: this.keyOf(row, path) }));
  }
  keyOf(row, path) { return this.taskOf(row, path) || `文字：${label(row.text)}`; }
  taskOf(row, path) {
    const dest = row.link && this.app.metadataCache.getFirstLinkpathDest(getLinkpath(row.link), path);
    return dest && dest.path.startsWith(this.folder('taskFolder')) ? dest.path : '';
  }

  // 行の中のリンクから、タスクのノートを探す。タスクのフォルダーの外でも、「状態」か「status」に値があればタスクとして読む。プロジェクトのノートは外す
  linkedTask(body, path, seen = new Set()) {
    const { vault, metadataCache } = this.app;
    for (const m of body.matchAll(/(!?)(?:\[\[([^\]|#]+)[^\]]*\]\]|\[[^\]]*\]\(\s*(?:<([^>]*)>|([^)\s]*))[^)]*\))/g)) {
      let to = m[2] ?? m[3] ?? m[4];
      if (m[1] || !to || (m[2] === undefined && /^[a-z][a-z\d+.-]*:/i.test(to))) continue; // 埋め込みと、外のページ
      if (m[2] === undefined) { to = to.replace(/#.*$/, ''); try { to = decodeURIComponent(to); } catch { continue; } }
      const at = /^\.{0,2}\//.test(to) && (to[0] === '/' ? to.split('/') : [...path.split('/').slice(0, -1), ...to.split('/')]).reduce((out, x) => (x === '..' ? out.slice(0, -1) : !x || x === '.' ? out : [...out, x]), []).join('/');
      const dest = at ? vault.getFileByPath(normalizePath(/\.md$/i.test(at) ? at : `${at}.md`)) : metadataCache.getFirstLinkpathDest(getLinkpath(to), path);
      seen.add(dest ? dest.path : `名前：${(at || to).split('/').pop().replace(/\.md$/i, '')}`);
      if (!dest || dest.path.startsWith(this.folder('projectFolder'))) continue;
      const fm = metadataCache.getFileCache(dest)?.frontmatter || {}, status = String(list(blank(fm.状態) ? fm.status : fm.状態)[0] ?? '').trim(), done = /^(?:done|完了)$/i.test(status) || doneOn(fm, this.today()); // 繰り返しのタスクは、今日の分を終えていれば終わり
      if (status && (done || !list(fm.tags).includes('archived'))) return { path: dest.path, done };
    }
    return null;
  }
  // 今日の予定の行からリンクしているノートか。まだないノートは、名前で待つ
  follows(file) { return !!this.links && (this.links.has(file.path) || this.links.has(`名前：${file.basename}`)); }

  // 控え（キャッシュ）は遅れることがあるので、ファイルの中身から読む
  async fresh(file) {
    const info = getFrontMatterInfo(await this.app.vault.read(file));
    try { return info.exists ? parseYaml(info.frontmatter) || {} : null; } catch { return null; }
  }

  // デイリーノートの予定の行と、タスクの完了をそろえる
  async sync(path) {
    const { vault, workspace } = this.app, isToday = path === this.dailyPath(), file = vault.getFileByPath(path);
    const text = file ? await vault.read(file) : '', name = path.split('/').pop().slice(0, 10), { found, offer } = await this.lookFor(text, isToday ? this.today() : name, body => this.linkedTask(body, path)), heading = found || this.settings.heading, rows = this.rowsIn(text, path, heading);
    const keep = now => { this.links = new Set(); this.agenda = readAgenda(now, heading, this.today(), body => this.linkedTask(body, path, this.links)).map(row => ({ ...row, about: row.bare ? '' : this.linkedTask(row.raw, path)?.path || '', kids: row.kids.map(kid => ({ ...kid, about: this.linkedTask(kid.raw, path)?.path || '' })), key: row.bare ? '' : this.taskOf(row, path) || this.rows.find(x => x.line === row.line && this.rows.some(y => y.key === x.key && y.start === null))?.key || '', synced: this.rows.some(x => x.line === row.line), whole: /^\[\[[^\]]+\]\]$/.test(row.text.replace(/(^|\s)#[\p{L}\p{N}_/-]+/gu, '').trim()) })); // synced は、sync がタスクとそろえる行。whole は、リンクだけの行
      // key は、タスクのノートか「デイリータスクの選択」のほうでも扱う行だけに付く
      this.agendaOf = path; };
    if (isToday) { this.heading = heading; this.offer = offer; this.rows = rows; this.rowsOf = path; keep(text); { const now = readPractice(text); this.practice = now.parts; this.asks = !!now.at.質問型アクション; } }
    const date = isToday ? this.today() : path.split('/').pop().slice(0, 10), base = this.memory()[date] || {};
    if (!realDate(date)) return;
    if (this.lookingBack()) return void (isToday && workspace.trigger('polaris-planner:refresh')); // 過ぎた日を見ているあいだは、チェックもタスクも書き換えない
    const even = async (key, done) => { // 選択と予定の行を、同じ状態にそろえる
      const change = now => tick(now, heading, row => this.keyOf(row, path) === key, done), was = await vault.read(file);
      if (change(was) === was) return; // 変わらないなら書かない
      const now = await this.edit(file, change);
      if (isToday) { this.rows = this.rowsIn(now.replace(/^\uFEFF/, ''), path); keep(now.replace(/^\uFEFF/, '')); }
    };
    const boxes = key => rows.filter(row => row.key === key && row.box), both = key => boxes(key).some(r => r.start === null) && boxes(key).some(r => r.start !== null);
    for (const key of new Set(rows.filter(row => row.box).map(row => row.key))) {
      const task = rows.find(row => row.key === key).task, line = lineDone(settled(boxes(key), base[`側：${key}`]), base[key]), sides = sidesOf(boxes(key));
      if (!task) { // 文字だけの仕事は、選択と予定の両方にあるときだけそろえる
        if (!isToday) continue;
        // はじめて両方にそろったときに食い違っていれば、書いている途中かもしれないので触らない
        if (!both(key)) { if (key in base) this.remember(date, key); }
        else if (boxes(key).every(r => r.done === line)) this.remember(date, key, line, sides);
        else if (typeof base[key] === 'boolean' && !this.tooMany(key, path)) { await even(key, line); this.remember(date, key, line, sides); }
        continue;
      }
      const target = vault.getFileByPath(task), props = target && await this.fresh(target);
      if (!props || !visible(props) || props.recurrence) continue; // 読めないものと、タスクではないノート（「状態」がない）には触らない。繰り返しはTaskNotesに任せる
      const done = isDone(props), side = winner(line, done, base[key]);
      if (!isToday && !(side === 'line' && line && base[key] === false && !(this.rowsOf === this.dailyPath() && this.rows.some(row => row.task === task)))) continue; // 前の日のノートは、あとから付けた完了だけを写す
      if (side !== 'same' && this.tooMany(key, path)) continue;
      if (side === 'line' && !(await this.write({ file: target }, fm => (line ? complete(fm, date) : reopen(fm))))) continue; // 書けなければ、そろったことにしない
      const result = side === 'line' ? line : done;
      if (side === 'task' || both(key)) await even(key, result);
      this.remember(date, key, result, sides);
    }
    if (isToday) workspace.trigger('polaris-planner:refresh');
  }
  // 続けて変わるあいだは待ち、落ち着いてから1つずつそろえる
  queue(path = this.dailyPath(), wait = 500) {
    const timers = (this.timers ||= new Map());
    window.clearTimeout(timers.get(path));
    timers.set(path, window.setTimeout(() => {
      timers.delete(path);
      this.busy = (this.busy || Promise.resolve()).then(() => this.sync(path)).catch(e => console.error('polaris-planner', e));
    }, wait));
  }
  onunload() {
    for (const block of this.blocks) block.unload(); // 開いているノートに残った表示の、監視と1分ごとの確認を止める
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) { // 閲覧にしたホームを、元の表示に戻す
      const was = this.modes.get(view.leaf);
      if (was?.path === view.file?.path && was?.path === normalizePath(this.settings.homePath) && view.getMode() === 'preview' && was.back !== 'preview') view.setState({ ...view.getState(), mode: was.back }, { history: false });
    }
    this.weekBack(); window.clearTimeout(this.again); for (const timer of this.timers?.values() || []) window.clearTimeout(timer);
  }

  // ノートを書き換える。先頭にBOM（見えない印）があると1行目を読みまちがえるので、外して直し、元のとおりに付けて戻す
  edit(file, change) { return this.app.vault.process(file, text => (text.startsWith('\uFEFF') ? '\uFEFF' + change(text.slice(1)) : change(text))); }
  // プロパティを書き換える。BOMがあるノートでは、Obsidianの書き方だと、プロパティの枠が先頭にもう1つできる
  async props(file, change) {
    const head = new Uint8Array(await this.app.vault.readBinary(file)).slice(0, 3).join();
    if (head !== '239,187,191') return this.app.fileManager.processFrontMatter(file, change);
    await this.edit(file, text => {
      const info = getFrontMatterInfo(text), fm = (info.exists && parseYaml(info.frontmatter)) || {};
      change(fm);
      return (Object.keys(fm).length ? `---\n${stringifyYaml(fm)}---\n` : '') + (info.exists ? text.slice(info.contentStart) : text);
    });
  }

  // 書く直前のノートを見て決める。2回押しても、手で直した量を上書きしない
  async write(task, change) {
    try { await this.props(task.file, change); return true; }
    catch (e) { new Notice(`書き込めませんでした：${e.message}`); this.app.workspace.trigger('polaris-planner:refresh'); return false; }
  }
}
module.exports = PolarisPlanner;
module.exports.core = core;
module.exports.Home = Home; // 試験で、画面に出す順番を確かめる
