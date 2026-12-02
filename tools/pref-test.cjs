// 使い方: node tools/mock-test.cjs <出力先> を一度実行して test.html を作ったあと、node tools/pref-test.cjs <同じ出力先>
// 都道府県バトルロワイヤル（区画・県ごとの AI・審判 AI）: 命令・外交・戦闘・地図の操作を偽の AI で確かめる。
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');
const src = fs.readFileSync(path.join(__dirname, 'mock-test.cjs'), 'utf8');
const MOCK = src.slice(src.indexOf('const MOCK = `') + 14, src.indexOf('`;\n\n(async'));
const OUT = path.resolve(process.argv[2] || '.');

// 偽の AI: 県の AI は「相手の 1.6 倍以上の兵がいる隣の区画」を攻め、届いた申し入れはすべて受ける
const FAKE = () => {
  const orig = window.claude.use;
  window.claude.use = async (n) => {
    const f = await orig(n);
    if (n !== 'sample' || !f) return f;
    const j = f.json;
    const g = async (...a) => f(...a);
    const plan = (text) => {
      const orders = [];
      for (const line of text.split('\n')) {
        const m = line.match(/^- ([a-z]+\d+)（.*?）兵(\d+)／.*?隣: (.*)$/);
        if (!m) continue;
        const t = +m[2];
        for (const nb of m[3].matchAll(/([a-z]+\d+)\(([^・)]+)・兵(\d+)/g)) {
          if (nb[2] !== '自' && t > +nb[3] * 1.6 + 1) { orders.push({ type: 'attack', from: m[1], to: nb[1], n: t - 1 }); break; }
        }
        if (orders.length >= 2) break;
      }
      const diplomacy = [...text.matchAll(/id:([a-z0-9]+)/g)].map((x) => ({ type: 'respond', id: x[1], accept: true, text: 'よかろう' }));
      return { orders, diplomacy };
    };
    g.json = async (input, opts) => {
      window.__calls.push({ input });
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      if (input.startsWith('【勢力AI・まとめ】')) {
        await wait(150);
        const blocks = input.split('\n■').slice(1);
        return { factions: blocks.map((b) => ({ pref: b.slice(0, b.indexOf('（')), ...plan(b), statement: '', domestic: '港の整備を進めている' })) };
      }
      if (input.startsWith('【勢力AI】')) {
        await wait(120);
        const me = input.match(/、(.+?)の暫定政府/)[1];
        return { thought: '様子を見つつ隙を突く', ...plan(input), statement: me === '宮崎県' ? '宮崎は屈せんど' : '', message_to_player: me === '宮崎県' ? '延岡に手を出すなら、こっちも黙っとらんど。' : '', domestic: '若者を集めて自警団を作っている', reaction: me === '宮崎県' ? '大分の動きに怒っている' : '大分を警戒' };
      }
      if (input.startsWith('【内政の報告】')) { await wait(80); return { report: '延岡への攻撃の結果をご報告します。周りでも動きがありました。次は守りを固めるべきかと。' }; }
      if (input.startsWith('【内政】')) {
        await wait(150);
        const said = input.slice(input.lastIndexOf('知事補佐: ') + 6, input.indexOf('\n', input.lastIndexOf('知事補佐: ')));
        if (said.includes('使い')) return { reply: '秘書官「すぐに使いを出しますね」', orders: [], policy: '', envoys: [{ pref: '福岡県', message: '組もうや、と補佐が申しております' }, { pref: '佐賀県', message: '組もうや' }, { pref: '長崎県', message: '組もうや' }], advance: false, days: 1 };
        if (said.includes('兵力は')) return { reply: '現在の兵は合計44です。', orders: [], policy: '', advance: false, days: 1 };
        return { reply: '承知しました。県南から延岡へ兵を出します。', orders: [{ type: 'attack', from: 'oita2', to: 'miyazaki1', n: 6 }, { type: 'attack', from: 'oita0', to: 'hokkaido0', n: 3 }], policy: '漁船を集めて補給線を作る', advance: true, days: 3 };
      }
      if (input.startsWith('【知事】')) {
        await wait(120);
        const ally = /同盟|組/.test(input.slice(input.lastIndexOf('プレイヤー: ')));
        return { reply: ally ? 'よかたい、組もうや。ただし裏切ったら許さんばい。' : '何の用ね。', relation_delta: ally ? 8 : 0, agreement: ally ? 'alliance' : 'none', stance: ally ? '友好' : '警戒', memo: ally ? '大分と同盟を結んだ' : '' };
      }
      if (input.startsWith('【審判】')) {
        await wait(150);
        return { verdicts: [{ no: 1, ok: true, mod: 0.1, reason: '山越えの奇襲' }], player: { outcome: input.includes('漁船') ? 'partial' : 'none', reason: '漁船は集まったが半分ほど', troops: [{ district: 'oita0', delta: 3 }], relations: [] }, notes: '全体に慎重な一週間。' };
      }
      if (input.startsWith('【戦況記者】')) { await wait(80); return { headline: '九州で戦端開く', story: '大分県が宮崎県に攻め込んだ。宮崎県の代表は「宮崎は屈せんど」と述べた。' }; }
      return j(input, opts);
    };
    return g;
  };
};

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const ctx = await b.newContext(devices['iPhone 13']);
  await ctx.addInitScript(MOCK);
  await ctx.addInitScript(FAKE);
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await pg.goto('file://' + path.join(OUT, 'test.html'));
  await pg.waitForTimeout(600);
  const shot = (n) => pg.screenshot({ path: path.join(OUT, `pref_${n}.png`) });
  await pg.tap('[data-mode="pref"]'); await pg.waitForTimeout(200);
  await pg.selectOption('#f-pref', 'oita');
  await shot('1_setup');
  await pg.tap('#go'); await pg.waitForTimeout(500);
  await shot('2_intro');
  // 区画を押す（地図の座標 → 画面の座標）
  const tapD = async (id) => {
    const p = await pg.evaluate((id) => {
      const el = document.querySelector(`[data-d="${id}"]`);
      const svg = document.getElementById('wsvg');
      const bb = el.getBBox();
      for (let i = 0; i < 100; i++) {
        const x = bb.x + bb.width * (0.1 + 0.8 * (i % 10) / 10); const y = bb.y + bb.height * (0.1 + 0.8 * Math.floor(i / 10) / 10);
        const pt = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
        const hit = document.elementFromPoint(pt.x, pt.y);
        if (hit && hit.getAttribute('data-d') === id) return [pt.x, pt.y];
      }
      return null;
    }, id);
    if (!p) throw new Error('区画が画面に見えない: ' + id);
    await pg.touchscreen.tap(p[0], p[1]);
    await pg.waitForTimeout(200);
  };
  await tapD('oita2');
  const selTitle = await pg.textContent('.winfo b');
  await pg.tap('#wins'); await pg.waitForTimeout(100);
  const inserted = await pg.inputValue('#wcmd');
  await shot('3_select');
  // 質問だけ（時間は進まない）
  await pg.fill('#wcmd', 'いまの兵力は？'); await pg.tap('#wsend');
  await pg.waitForFunction(() => !document.querySelector('.wbusy2'), null, { timeout: 15000 }); await pg.waitForTimeout(200);
  const dateAfterQ = await pg.textContent('.wtitle span');
  // 指示（世界が動く）
  await pg.fill('#wcmd', '延岡に攻め込め。漁船を集めて補給線を作れ'); await pg.tap('#wsend');
  await pg.waitForTimeout(250);
  await shot('4_busy');
  await pg.waitForFunction(() => !document.querySelector('.wbusy2'), null, { timeout: 15000 }); await pg.waitForTimeout(300);
  await shot('5_report');
  const digest = await pg.$$eval('.wdig .wdr', (x) => x.length);
  await pg.evaluate(() => document.querySelector('.wdig').scrollIntoView()); await shot('5c_digest');
  const msgs = await pg.$$eval('.wm', (x) => x.map((e) => e.textContent.slice(0, 80)));
  const calls = await pg.evaluate(() => window.__calls.map((c) => c.input.slice(0, 8)));
  const chipsUnread = await pg.$$eval('.wwho .dot', (x) => x.length);
  // 幹部に使者を頼む（福岡）
  await pg.tap('[data-who="naisei"]'); await pg.waitForTimeout(100);
  await pg.fill('#wcmd', '福岡に使いを出して、組もうと伝えてくれ'); await pg.tap('#wsend');
  await pg.waitForFunction(() => !document.querySelector('.wbusy2'), null, { timeout: 15000 }); await pg.waitForTimeout(200);
  const envoy = await pg.$$eval('.wm.sys', (x) => x.slice(-3).map((e) => e.textContent.slice(0, 40)));
  await shot('5b_envoy');
  // 熊本県知事と同盟の交渉（「組もう」だけで通じるか）
  await tapD('kumamoto1');
  await pg.tap('#wtalk'); await pg.waitForTimeout(150);
  await pg.fill('#wcmd', '組もうや。宮崎に一緒に備えたい'); await pg.tap('#wsend');
  await pg.waitForFunction(() => !document.querySelector('.wbusy2'), null, { timeout: 15000 }); await pg.waitForTimeout(300);
  await shot('6_governor');
  const gov = await pg.$$eval('.wm', (x) => x.map((e) => e.textContent.slice(0, 60)));
  // 宮崎県知事からの連絡
  await pg.evaluate(() => { const b = [...document.querySelectorAll('[data-who]')].find((x) => x.textContent.includes('宮崎')); b && b.click(); });
  await pg.waitForTimeout(150);
  const miyazakiMsg = await pg.$$eval('.wm.them', (x) => x.map((e) => e.textContent));
  await pg.tap('#wlog'); await pg.waitForTimeout(150);
  await shot('7_log');
  await pg.tap('#wclose'); await pg.tap('#zbig'); await pg.tap('#zout'); await pg.waitForTimeout(150);
  await shot('8_mapbig');
  const st = await pg.evaluate(() => { const o = JSON.parse(localStorage.getItem('__fakedb')); const w = Object.values(o).find((v) => v.kind === 'world'); const P = w.pref; return { v: P.v, turn: w.turn, date: w.date, mine: Object.values(P.d).filter((d) => d.o === 'oita').length, miyazaki1: P.d.miyazaki1.o, alliances: P.alliances.map((a) => a.name + ':' + a.members.join(',')), chats: Object.keys(o).filter((k) => k.includes('/chats/')).map((k) => k.split('/').pop()) }; });
  const overflow = await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  console.log({ digest, envoy, selTitle, inserted, dateAfterQ, msgs, calls, chipsUnread, gov, miyazakiMsg, st, overflow, errs });

  // PC: ホイールで拡大、ドラッグで移動
  const ctx2 = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx2.addInitScript(MOCK); await ctx2.addInitScript(FAKE);
  const p2 = await ctx2.newPage();
  const errs2 = []; p2.on('pageerror', (e) => errs2.push(e.message));
  await p2.goto('file://' + path.join(OUT, 'test.html')); await p2.waitForTimeout(500);
  await p2.click('[data-mode="pref"]'); await p2.selectOption('#f-pref', 'tokyo'); await p2.click('#go'); await p2.waitForTimeout(400);
  const vb0 = await p2.getAttribute('#wsvg', 'viewBox');
  await p2.mouse.move(640, 400); await p2.mouse.wheel(0, -400); await p2.waitForTimeout(100);
  const vb1 = await p2.getAttribute('#wsvg', 'viewBox');
  await p2.mouse.move(640, 400); await p2.mouse.down(); await p2.mouse.move(500, 300, { steps: 5 }); await p2.mouse.up(); await p2.waitForTimeout(100);
  const vb2 = await p2.getAttribute('#wsvg', 'viewBox');
  const near = await p2.evaluate(() => document.getElementById('wsvg').classList.contains('znear'));
  await p2.screenshot({ path: path.join(OUT, 'pref_10_pc.png') });
  await p2.click('#wrank'); await p2.waitForTimeout(150);
  await p2.screenshot({ path: path.join(OUT, 'pref_11_pc_rank.png') });
  console.log({ vb0, vb1, vb2, near, errs2 });
  await b.close();
})();
