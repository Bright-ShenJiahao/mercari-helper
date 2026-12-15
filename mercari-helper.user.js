// ==UserScript==
// @name         メルカリ助手
// @namespace    shen.mercari.helper
// @homepageURL  https://github.com/Bright-ShenJiahao/mercari-helper
// @updateURL    https://raw.githubusercontent.com/Bright-ShenJiahao/mercari-helper/main/mercari-helper.user.js
// @downloadURL  https://raw.githubusercontent.com/Bright-ShenJiahao/mercari-helper/main/mercari-helper.user.js
// @version      5.98
// @description  メルカリ商品を Yahoo!フリマ・ヤフオクへ複製出品／一括再出品・一括削除。抓取全部商品、批量再出品、批量删除；一键复制到三个平台
// @match        https://jp.mercari.com/*
// @match        https://paypayfleamarket-sec.yahoo.co.jp/*
// @match        https://auctions.yahoo.co.jp/sell/*
// @match        https://auctions.yahoo.co.jp/*
// @match        https://auctions.yahoo.co.jp/openuser/*
// @match        https://paypayfleamarket.yahoo.co.jp/*
// @match        https://auctions.yahoo.co.jp/jp/auction/*
// @match        https://page.auctions.yahoo.co.jp/jp/auction/*
// @match        https://page.auctions.yahoo.co.jp/jp/show/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// @grant        GM_xmlhttpRequest
// @connect      static.mercdn.net
// @connect      auctions.c.yimg.jp
// @connect      yimg.jp
// @connect      auc-pctr.c.yimg.jp
// @connect      paypayfleamarket.yahoo.co.jp
// @connect      auctions.yahoo.co.jp
// @connect      page.auctions.yahoo.co.jp
// @grant        window.close
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ============ 通用 ============
  const GAP_MIN = 3, GAP_MAX = 8;          // 批量操作每件之间随机秒数
  const BATCH_GAP_MIN = 20, BATCH_GAP_MAX = 60; // 连续出品每件之间
  const TITLE_MAX = 40;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
  const path = () => location.pathname;
  const idFromPath = () => path().split('/').filter(Boolean).pop();
  const norm = s => (s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const baseTitle = s => norm(s).replace(/\s*[A-Za-z]{1,2}\d+$/, '').trim();
  const makeTitle = (base, prefix, n) => prefix ? `${base} ${prefix}${n}` : base;

  function toast(msg, color = '#333') {
    let el = document.getElementById('mbr-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mbr-toast';
      el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:10px 14px;border-radius:8px;color:#fff;font-size:14px;max-width:360px;box-shadow:0 2px 8px rgba(0,0,0,.3)';
      document.body.appendChild(el);
    }
    el.style.background = color;
    el.textContent = msg;
  }

  async function waitFor(fn, timeoutMs = 30000, step = 500) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }
  const btnByText = (re, root = document) =>
    [...root.querySelectorAll('button')].find(b => re.test(b.textContent.trim()) && !b.disabled);

  // 点按钮后若弹出确认框，点确认框里的同类按钮
  // 煤炉的确认框不是标准 dialog，所以在整个页面找：文字匹配、可见、且不是原按钮
  async function clickWithConfirm(btn, confirmRe) {
    const before = new Set(document.querySelectorAll('button'));
    btn.click();
    const dlgBtn = await waitFor(() => [...document.querySelectorAll('button')].find(b =>
      b !== btn && !b.disabled && b.offsetParent !== null &&
      confirmRe.test(b.textContent.trim()) &&
      (!before.has(b) || b.textContent.trim() !== btn.textContent.trim())), 6000);
    if (dlgBtn) { await sleep(rand(500, 1200)); dlgBtn.click(); }
    return !!dlgBtn;
  }

  // ============ 后台任务（管理面板派发，单件执行） ============
  // JOB = { op:'relist'|'del-stopped'|'del-sold', id, phase, token, msg }
  const JOB = 'mbr_job';
  const getJob = () => GM_getValue(JOB, null);
  const setJob = j => GM_setValue(JOB, j);
  const finishJob = (ok, msg) => { const j = getJob(); if (j) setJob({ ...j, phase: ok ? 'done' : 'error', msg, trace: [...(j.trace || []), `${ok ? '✓' : '✗'} ${msg} @${path()}`] }); };
  // 步骤记录：每一步写下当时的网址，出问题时在面板日志里能看到全过程
  const trace = s => { const j = getJob(); if (j) setJob({ ...j, trace: [...(j.trace || []), `${new Date().toLocaleTimeString()} ${s} @${path()}`] }); };

  // ---- 编辑页：停止 / 删除停止中 ----
  async function editPageWorker() {
    const j = getJob();
    const id = idFromPath();
    if (!j || j.id !== id) return;

    if (j.op === 'relist' && j.phase === 'stop') {
      toast('停止旧商品…');
      trace('到达旧商品编辑页');
      const stopBtn = await waitFor(() => btnByText(/一時停止|出品を停止/));
      trace(stopBtn ? `找到停止按钮「${stopBtn.textContent.trim()}」` : '没找到停止按钮');
      if (!stopBtn) {
        if (btnByText(/出品を再開/)) { finishJob(true, '旧商品本来就是停止状态'); return closeSoon(); }
        finishJob(false, '编辑页找不到「一時停止」按钮'); return;
      }
      const hadConfirm = await clickWithConfirm(stopBtn, /^(一時停止する|停止する|出品を一時停止する)$/);
      trace(hadConfirm ? '点了停止 + 确认框' : '点了停止（没有出现确认框）');
      setTimeout(() => trace('点停止 3 秒后'), 3000);
      // 停止后煤炉可能直接跳到别的页面，所以「出现再開按钮」或「离开编辑页」都算成功
      const ok = await waitFor(() => btnByText(/出品を再開/) || !/\/sell\/edit\//.test(path()), 15000);
      finishJob(!!ok, ok ? '已再出品，旧的已停止' : '点了停止但没确认成功，请检查');
      if (ok) closeSoon();
      return;
    }

    if (j.op === 'stop-del' && j.phase === 'run') {
      // 煤炉出品中的商品可以直接删除（有些商品编辑页上根本没有「一時停止」按钮），所以不先停止
      toast('删除图少的那件…');
      const del = await waitFor(() => document.querySelector('[data-testid="delete-button"]') || btnByText(/この商品を削除する/), 25000);
      if (!del) { finishJob(false, '找不到删除按钮'); return; }
      await clickWithConfirm(del, /^削除する$/);
      const gone = await waitFor(() => !/\/sell\/edit\//.test(path()) || !document.querySelector('[data-testid="delete-button"]'), 15000);
      finishJob(!!gone, gone ? '已删除' : '点了删除但页面没变化，请检查');
      if (gone) closeSoon();
      return;
    }

    // ---- 批量操作页派来的：下架 / 改价 ----
    if (j.op === 'b-stop' && j.phase === 'run') {
      toast('下架中…');
      await waitFor(() => btnByText(/出品を再開|一時停止|出品を停止/), 25000);
      if (btnByText(/出品を再開/)) { finishJob(true, '本来就是停止状态'); return closeSoon(); }
      const stopBtn = btnByText(/一時停止|出品を停止/);
      if (!stopBtn) { finishJob(false, '找不到停止按钮'); return; }
      await clickWithConfirm(stopBtn, /^(一時停止する|停止する|出品を一時停止する)$/);
      const ok = await waitFor(() => btnByText(/出品を再開/) || !/\/sell\/edit\//.test(path()), 15000);
      finishJob(!!ok, ok ? '已下架' : '点了停止但没确认成功');
      if (ok) closeSoon();
      return;
    }
    if (j.op === 'b-price' && j.phase === 'run') {
      toast(`改价 → ¥${j.price}…`);
      const pe = await waitFor(() => document.querySelector('[data-testid="price-text-input"]'), 25000);
      if (!pe) { finishJob(false, '找不到价格栏'); return; }
      await sleep(rand(800, 1500));
      await touchSet(pe, j.price);
      await sleep(800);
      if (String(pe.value).replace(/\D/g, '') !== String(j.price)) { finishJob(false, '价格没填进去'); return; }
      const up = await waitFor(() => btnByText(/^変更する$/), 8000);
      if (!up) { finishJob(false, '找不到「変更する」'); return; }
      up.click();
      const ok = await waitFor(() => !/\/sell\/edit\//.test(path()), 20000);
      finishJob(!!ok, ok ? `已改成 ¥${j.price}` : '点了変更する但页面没跳转，请检查');
      if (ok) closeSoon();
      return;
    }

    if (j.op === 'del-stopped' && j.phase === 'run') {
      toast('删除中…');
      await waitFor(() => btnByText(/出品を再開|一時停止/), 20000);
      if (!btnByText(/出品を再開/)) { finishJob(false, '不是停止中的商品，跳过'); return closeSoon(); }
      const del = await waitFor(() => document.querySelector('[data-testid="delete-button"]') || btnByText(/この商品を削除する/));
      if (!del) { finishJob(false, '找不到删除按钮'); return; }
      await clickWithConfirm(del, /^削除する$/);
      const gone = await waitFor(() => !/\/sell\/edit\//.test(path()) || !document.querySelector('[data-testid="delete-button"]'), 15000);
      finishJob(!!gone, gone ? '已删除' : '点了删除但页面没变化，请检查');
      if (gone) closeSoon();
    }
  }

  // ---- 交易页：删除已售出 ----
  async function transactionPageWorker() {
    const j = getJob();
    if (!j || j.id !== idFromPath() || j.op !== 'del-sold' || j.phase !== 'run') return;
    toast('删除已售出…');
    const clickable = re => [...document.querySelectorAll('button, a, [role="button"]')]
      .find(b => re.test(b.textContent.trim()) && !b.disabled && b.offsetParent !== null);
    await waitFor(() => clickable(/非表示にする|この商品を削除する/), 20000);
    // 删除按钮可能比「非表示」晚出现，再专门等最多 8 秒
    const del = await waitFor(() => clickable(/^この商品を削除する$/), 8000);
    if (!del) { finishJob(false, '还不能删除（未满14天），跳过'); return closeSoon(); }
    await clickWithConfirm(del, /^削除する$/);
    const gone = await waitFor(() => !/\/transaction\//.test(path()) || !clickable(/^この商品を削除する$/), 15000);
    finishJob(!!gone, gone ? '已删除' : '点了删除但页面没变化，请检查');
    if (gone) closeSoon();
  }

  function closeSoon() { setTimeout(() => window.close(), 1500); }

  // ============ 商品页 ============
  function itemPage() {
    const itemId = idFromPath();

    // --- 管理面板派来的再出品任务 ---
    const j = getJob();
    if (j && j.op === 'relist' && j.id === itemId && j.phase === 'clone') {
      (async () => {
        toast('再出品：读取商品信息…');
        const ok = await waitFor(() => document.querySelector('[data-testid="description"]') && document.querySelector('h1'), 30000);
        if (!ok) return finishJob(false, '商品页没加载出来');
        await sleep(1500);
        // 缩略图比说明晚出来：等缩略图出现（最多 10 秒），不然只数到 1 张
        await waitFor(() => document.querySelector('[data-testid^="imageThumbnail-"]'), 10000);
        await sleep(800);
        const src = readSrc();
        if (j.override) { if (j.override.title) src.raw = j.override.title; if (j.override.price) src.price = j.override.price; }
        if (j.imgOverride) src.images = j.imgOverride;   // 只换图片
        setJob({ ...getJob(), phase: 'filling', ts: Date.now(), src });
        trace('商品页：读好商品，打开出品页');
        GM_openInTab(location.origin + '/sell/create', { active: true, insert: true });
      })();
      GM_addValueChangeListener(JOB, (_k, _o, nj) => {
        if (nj && nj.id === itemId && nj.op === 'relist' && nj.phase === 'stop' && !window.__mbrGoEdit) {
          window.__mbrGoEdit = true;
          trace('商品页：收到出品成功，跳去编辑页');
          location.href = '/sell/edit/' + itemId;
        }
      });
    }

    // --- 多平台出品（商品页按钮） ---
    multiPlatformUI(itemId);
  }

  // ============ 多平台出品 ============
  // 状态 mbr_multi = { tasks:[{plat:'m'|'f'|'a', title, price}], i, phase, itemUrl, dry, cat, memKey, msg }
  // phase: 'run'（等待目标页面处理）| 'wait'（这件完成，商品页倒计时后做下一件）| 'done' | 'error' | 'stopped'
  const MKEY = 'mbr_multi';
  const getM = () => GM_getValue(MKEY, null);
  const setM = m => GM_setValue(MKEY, m);
  const PLAT = {
    m: { name: 'メルカリ', span: 'frima-assist-clone-mercari-0', color: '#e33' },
    f: { name: 'Yahoo!フリマ', span: 'frima-assist-clone-yahoofleamarket-0', color: '#f60' },
    a: { name: 'ヤフオク', span: 'frima-assist-clone-yahooauction-0', color: '#c90' },
  };
  const TITLE_LIMIT = { m: 40, f: 65, a: 65 };

  // 煤炉类别 → Yahoo!フリマ 卓球子类别 / ヤフオク 配送方法
  // Yahoo!フリマ 卓球 子类别
  const FLEA_CATS = ['ラバー', 'ラケット', 'ボール', 'ウエア', 'シューズ', 'バッグ、ケース', '設備、備品', 'その他卓球用品'];
  // ヤフオク 类别：显示名 → 在类别页里要匹配的路径结尾
  const AUC_CATS = {
    'ラバー': '卓球 > ラバー',
    'ラケット（シェーク）': '卓球 > ラケット > シェークハンド',
    'ラケット（ペン）': '卓球 > ラケット > ペンホルダー',
    'ボール': '卓球 > ボール',
    'バッグ、ケース': '卓球 > バッグ、ケース',
    'その他': '卓球 > その他',
  };
  const AUC_CAT_IDS = {
    'ラバー': '2084063073', 'ラケット（シェーク）': '2084286190', 'ラケット（ペン）': '2084286191',
    'ボール': '2084063072', 'バッグ、ケース': '2084286192', 'その他': '2084063076',
  };
  const AUC_SHIPS = {
    ship_delivery_n: 'ネコポス（210）',
    ship_delivery_yupacket_post_mini: 'ゆうパケットポストmini（160）',
    ship_delivery_yupacket: 'ゆうパケット（215）',
    ship_delivery_yupacket_plus: 'ゆうパケットプラス（410）',
    ship_delivery_s: '宅急便コンパクト（490）',
    ship_delivery_l: '宅急便 60〜160サイズ（750〜）',
    ship_delivery_xl: '宅急便 180〜200サイズ（2100〜）',
    ship_delivery_yupack: 'ゆうパック（750〜）',
  };
  const FLEA_SHIPS = { JAPAN_POST: 'おてがる配送（日本郵便）', YAMATO: 'おてがる配送（ヤマト運輸）' };
  // 学过的类别对应：{ 来源类别: { f: {path:[...]}, a: {id, name} } }。非乒乓球的商品，第一次你手动选，之后自动用
  const CATMAP = 'mbr_catmap';
  const catKeyOf = (src, crumbs) => src?.catKey || (crumbs && crumbs.length ? 'M:' + crumbs.join(' > ') : '');
  // 对话框下拉框里：学过的所有类别都能选（这件的来源类别学过的排最前）
  function learnedOpts(pl, cat) {
    const mp = GM_getValue(CATMAP, {}), seen = new Set(), out = [];
    const add = (v, label) => { if (!seen.has(v)) { seen.add(v); out.push([v, label]); } };
    if (pl === 'f' && cat.fPath) add('LP:' + cat.fPath.join('>'), '★这个类别学过：' + cat.fPath.join(' > '));
    if (pl === 'a' && cat.aLearn) add('LA:' + cat.aLearn.id + '|' + (cat.aLearn.name || ''), '★这个类别学过：' + (cat.aLearn.name || cat.aLearn.id));
    Object.values(mp).forEach(v => {
      if (pl === 'f' && v.f) add('LP:' + v.f.path.join('>'), '学过：' + v.f.path.join(' > '));
      if (pl === 'a' && v.a) add('LA:' + v.a.id + '|' + (v.a.name || ''), '学过：' + (v.a.name || v.a.id));
    });
    return out;
  }
  function mapCategory(crumbs, title, src) {
    const leaf = crumbs[crumbs.length - 1] || '';
    const inTT = crumbs.includes('卓球');
    let flea = 'その他卓球用品';
    if (!inTT && !(src?.fleaPath || []).includes('卓球') && !/卓球/.test(src?.aucPath || '')) {
      // 不是乒乓球：用学过的；来源本身就是 フリマ / オク 的，同平台直接用原类别
      const key = catKeyOf(src, crumbs), L = (key && GM_getValue(CATMAP, {})[key]) || {};
      const fPath = src?.from === 'f' && src.fleaPath?.length ? src.fleaPath : L.f?.path || null;
      const aLearn = src?.from === 'a' && src.aucCatId ? { id: src.aucCatId, name: src.aucPath } : L.a || null;
      const lastName = (key.split(' > ').pop() || '');
      return { leaf, inTT, key, fPath, aLearn, vague: /その他/.test(lastName),
        flea: fPath ? 'LP:' + fPath.join('>') : '', ship: 'ship_delivery_yupacket', auc: aLearn ? 'LA:' + aLearn.id + '|' + (aLearn.name || '') : '' };
    }
    if (/ラバー/.test(leaf)) flea = 'ラバー';
    else if (/ラケット/.test(leaf)) flea = 'ラケット';
    else if (/ボール/.test(leaf)) flea = 'ボール';
    else if (/ウェア|ウエア/.test(leaf)) flea = 'ウエア';
    else if (/シューズ/.test(leaf)) flea = 'シューズ';
    else if (/バッグ|ケース/.test(leaf) || /ケース|バッグ/.test(title)) flea = 'バッグ、ケース';
    const ship = 'ship_delivery_yupacket';   // ヤフオク 一律默认ゆうパケット，需要的话在对话框里改
    const auc = flea === 'ラバー' ? 'ラバー'
      : flea === 'ラケット' ? (/ペン/.test(title) ? 'ラケット（ペン）' : 'ラケット（シェーク）')
      : flea === 'ボール' ? 'ボール' : flea === 'バッグ、ケース' ? 'バッグ、ケース' : 'その他';
    return { leaf, inTT, flea, ship, auc };
  }

  // 模拟人工修改：先改成别的值再改回来，让页面重新检查必填项
  const nativeSet = (el, v) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  async function touchSet(el, v) {
    if (!el) return;
    el.focus();
    el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    nativeSet(el, String(v) + '9');
    await sleep(200);
    nativeSet(el, String(v));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    el.blur();
    await sleep(200);
  }
  // 更像真人：点进去 → 清空 → 一个字一个字敲 → 点到别处
  async function typeLikeHuman(el, v) {
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    el.focus();
    el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    nativeSet(el, '');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    let cur = '';
    for (const ch of String(v)) {
      const k = { key: ch, code: /\d/.test(ch) ? 'Digit' + ch : '', bubbles: true };
      el.dispatchEvent(new KeyboardEvent('keydown', k));
      el.dispatchEvent(new KeyboardEvent('keypress', k));
      cur += ch;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, cur);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
      el.dispatchEvent(new KeyboardEvent('keyup', k));
      await sleep(rand(60, 140));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    el.blur();
    // 点一下页面空白处
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(400);
  }
  // 找出没填的必填项：真正显示着「選択してください」的栏位（自制下拉框不会误判）
  function emptyRequired() {
    const shown = e => {
      if (!e || e.getBoundingClientRect().height <= 0) return false;
      for (let x = e; x && x !== document.body; x = x.parentElement) {
        const cs = getComputedStyle(x);
        if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') return false;
      }
      return true;
    };
    const out = [];
    document.querySelectorAll('p,span,div,option').forEach(e => {
      if (e.childElementCount !== 0 || !/^選択してください/.test(e.textContent.trim()) || !shown(e)) return;
      if (e.tagName === 'OPTION' && !e.selected) return;
      // 往上找这一栏的标题（带「必須」的那行）
      let box = e.parentElement, label = '';
      for (let up = 0; up < 6 && box && !label; up++, box = box.parentElement) {
        const lab = [...box.querySelectorAll('span,p,label')].find(x => x.childElementCount === 0 && x.textContent.trim().length > 1 && x.textContent.trim().length < 12 && !/選択|必須/.test(x.textContent));
        if (lab) label = lab.textContent.trim();
      }
      out.push(label || '某个下拉项');
    });
    return [...new Set(out)];
  }

  // 等页面被插件填好：签名连续 3 秒不变且条件满足
  async function waitFilled(sigFn, okFn, maxSec = 90) {
    let last = '', stable = 0;
    for (let t = 0; t < maxSec; t++) {
      await sleep(1000);
      const s = sigFn();
      if (okFn() && s === last) stable++; else stable = 0;
      last = s;
      toast(`等待插件填入内容… (${t}s)`);
      if (stable >= 3) return true;
    }
    return false;
  }

  // ============ 读原商品（商品页） ============
  function readSrc() {
    const id = idFromPath();
    const raw = (document.querySelector('h1') || {}).textContent?.trim() || '';
    const crumbs = [];                       // [スポーツ, 卓球, ラバー]
    // 只读页面顶部的面包屑（ホーム > スポーツ > 卓球 > ラバー），不要把说明里、推荐里带类别的链接（比如「粒高」）也算进来
    // 只读「商品の情報」里的カテゴリー（或顶部面包屑），页面下方「他の人はこちらも検索」也带类别链接，不能算
    let catLinks = [...document.querySelectorAll('[data-testid="item-detail-category"] a[href*="category_id"]')];
    if (!catLinks.length) catLinks = [...document.querySelectorAll('[data-testid="full-bread-crumb"] a[href*="category_id"]')];
    for (const a of catLinks) {
      const t = a.textContent.trim();
      if (!t || t.length > 30) continue;
      if (crumbs.includes(t)) break;
      crumbs.push(t);
    }
    const pe = document.querySelector('[data-testid="price"]');
    const price = parseInt(((pe?.textContent || '').match(/[\d,]+/) || ['0'])[0].replace(/,/g, ''), 10);
    const desc = (document.querySelector('[data-testid="description"]')?.innerText || '').replace(/\r/g, '').trim();
    const nImg = Math.max(1, document.querySelectorAll('[data-testid^="imageThumbnail-"]').length);
    const images = [...Array(nImg)].map((_, i) => `https://static.mercdn.net/item/detail/orig/photos/${id}_${i + 1}.jpg`);
    const info = document.body.innerText;
    const after = lab => ((info.match(new RegExp(lab + '\\n([^\\n]+)')) || [])[1] || '').trim();
    return { id, raw, crumbs, price, desc, images,
      cond: after('商品の状態'), payer: after('配送料の負担'), method: after('配送の方法'),
      area: after('発送元の地域'), days: after('発送までの日数') };
  }
  // 下载原图：用 GM_xmlhttpRequest，不受跨网站限制（Yahoo 页面也能下载煤炉的图片）
  function fetchImg(url) {
    return new Promise(res => {
      try {
        GM_xmlhttpRequest({ method: 'GET', url, responseType: 'blob',
          onload: r => res(r.status === 200 ? r.response : null), onerror: () => res(null), ontimeout: () => res(null) });
      } catch (e) { res(null); }
    });
  }
  function fetchImgS(url) {
    return new Promise(res => {
      try {
        GM_xmlhttpRequest({ method: 'GET', url, responseType: 'blob', timeout: 30000,
          onload: r => res({ status: r.status, blob: r.status === 200 ? r.response : null }), onerror: () => res({ status: 0 }), ontimeout: () => res({ status: 0 }) });
      } catch (e) { res({ status: 0 }); }
    });
  }
  async function downloadImages(src, say) {
    const files = [];
    const urls = [...src.images];
    // 煤炉的图片按 _1 _2 _3… 编号：不管页面上数到几张，都继续往后试，直到取不到为止（最多 20 张）
    const m = /^(https:\/\/static\.mercdn\.net\/item\/detail\/orig\/photos\/m\d+_)(\d+)\.jpg$/.exec(urls[urls.length - 1] || '');
    for (let i = 0; i < 20; i++) {
      let url = urls[i];
      const probe = !url;   // 页面上没数到、按编号往后试的
      if (probe && m) url = `${m[1]}${i + 1}.jpg`;
      if (!url) break;
      let b = null, st = 0;
      for (let k = 0; k < 3 && !b; k++) {   // 失败重试 3 次
        const r = await fetchImgS(url); st = r.status;
        if (r.blob && /^image\//.test(r.blob.type || 'image/jpeg') && r.blob.size >= 2000) b = r.blob;
        else if (probe && (st === 404 || st === 403)) break;   // 按编号试到头了
        else if (k < 2) await sleep(1500);
      }
      if (!b) {
        if (probe && (st === 404 || st === 403)) break;
        files.err = `第 ${i + 1} 张图下载失败（重试 3 次）`;
        break;
      }
      files.push(new File([b], `photo${i + 1}.jpg`, { type: b.type || 'image/jpeg' }));
      say(`下载图片 ${files.length}…`);
    }
    return files;
  }
  // ---- 从 Yahoo 商品页读原商品（统一成煤炉的格式）----
  const PREF_NAMES = ['北海道','青森県','岩手県','宮城県','秋田県','山形県','福島県','茨城県','栃木県','群馬県','埼玉県','千葉県','東京都','神奈川県','新潟県','富山県','石川県','福井県','山梨県','長野県','岐阜県','静岡県','愛知県','三重県','滋賀県','京都府','大阪府','兵庫県','奈良県','和歌山県','鳥取県','島根県','岡山県','広島県','山口県','徳島県','香川県','愛媛県','高知県','福岡県','佐賀県','長崎県','熊本県','大分県','宮崎県','鹿児島県','沖縄県'];
  const PREF_CODES = ['HOKKAIDO','AOMORI','IWATE','MIYAGI','AKITA','YAMAGATA','FUKUSHIMA','IBARAKI','TOCHIGI','GUNMA','SAITAMA','CHIBA','TOKYO','KANAGAWA','NIIGATA','TOYAMA','ISHIKAWA','FUKUI','YAMANASHI','NAGANO','GIFU','SHIZUOKA','AICHI','MIE','SHIGA','KYOTO','OSAKA','HYOGO','NARA','WAKAYAMA','TOTTORI','SHIMANE','OKAYAMA','HIROSHIMA','YAMAGUCHI','TOKUSHIMA','KAGAWA','EHIME','KOCHI','FUKUOKA','SAGA','NAGASAKI','KUMAMOTO','OITA','MIYAZAKI','KAGOSHIMA','OKINAWA'];
  // Yahoo 的卓球子类别 → 煤炉的卓球子类别
  const toMercariTT = leaf => /ラバー/.test(leaf) ? 'ラバー' : /ラケット|シェーク|ペン/.test(leaf) ? 'ラケット' : /ボール/.test(leaf) ? 'ボール'
    : /ウエア|ウェア/.test(leaf) ? 'ウェア' : /バッグ|ケース/.test(leaf) ? 'バッグ・ケース' : 'その他';
  const condToMercari = c => (c === '未使用' ? '新品、未使用' : c);
  const daysToMercari = d => /1\s*[~〜～]\s*2/.test(d) ? '1~2日で発送' : /2\s*[~〜～]\s*3/.test(d) ? '2~3日で発送' : '4~7日で発送';
  function nextData() { try { return JSON.parse(document.getElementById('__NEXT_DATA__').textContent); } catch (e) { return null; } }
  function deepFind(o, test, d = 0) { if (!o || typeof o !== 'object' || d > 10) return null; if (test(o)) return o; for (const k in o) { const r = deepFind(o[k], test, d + 1); if (r) return r; } return null; }

  function readSrcFlea(nd) {
    const it = deepFind(nd || nextData(), o => o.title && o.description != null && Array.isArray(o.images) && o.categoryList);
    if (!it) return null;
    const cats = (it.categoryList || []).map(c => c.name);
    const inTT = cats.includes('卓球');
    const pi = PREF_CODES.indexOf(it.location);
    return { from: 'f', id: it.id, raw: it.title, price: it.price, desc: it.description || '',
      images: (it.images || []).map(x => x.url).filter(Boolean),
      crumbs: inTT ? ['スポーツ', '卓球', toMercariTT(cats[cats.length - 1])] : [],
      catKey: 'F:' + cats.join(' > '), fleaPath: cats,
      fleaLeaf: inTT ? cats[cats.length - 1] : '',
      cond: condToMercari(it.condition?.text || ''), payer: '送料込み(出品者負担)',
      method: it.deliveryMethod?.id === 'YAMATO' ? 'らくらくメルカリ便' : 'ゆうゆうメルカリ便',
      area: pi >= 0 ? PREF_NAMES[pi] : '', days: daysToMercari(it.deliverySchedule?.text || '') };
  }
  function readSrcAuc() {
    const it = deepFind(nextData(), o => o.auctionId && o.title && Array.isArray(o.img));
    if (!it) return null;
    const path = (it.category?.path || []).map(c => c.name);
    const ti = path.indexOf('卓球');
    const leaf = ti >= 0 ? path.slice(ti + 1).join(' > ') : '';
    const html = it.descriptionHtml || (Array.isArray(it.description) ? it.description.join('\n') : it.description || '');
    const desc = String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div)>/gi, '\n').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
    const m0 = (it.shipping?.methods || [])[0]?.id || '';
    const SHIP_ID = { JP_YUPACKET: 'ship_delivery_yupacket', JP_YUPACKET_PLUS: 'ship_delivery_yupacket_plus', JP_YUPACK: 'ship_delivery_yupack', JP_YUPACKET_POST_MINI: 'ship_delivery_yupacket_post_mini' };
    return { from: 'a', id: it.auctionId, raw: it.title, price: it.bidorbuy || it.price, desc,
      images: (it.img || []).map(x => x.image).filter(Boolean),
      crumbs: ti >= 0 ? ['スポーツ', '卓球', toMercariTT(leaf)] : [],
      catKey: 'A:' + path.join(' > '), aucPath: path.join(' > '),
      aucCatId: (it.category?.path || []).slice(-1)[0]?.id || '', aucShip: SHIP_ID[m0] || '',
      cond: condToMercari(it.conditionName || ''), payer: it.chargeForShipping === 'buyer' ? '着払い(購入者負担)' : '送料込み(出品者負担)',
      method: /^JP_/.test(m0) ? 'ゆうゆうメルカリ便' : m0 ? 'らくらくメルカリ便' : 'ゆうゆうメルカリ便',
      area: it.seller?.location?.prefecture || it.location?.prefecture || '', days: daysToMercari(it.shipScheduleName || '') };
  }

  const CONDS = ['新品、未使用', '未使用に近い', '目立った傷や汚れなし', 'やや傷や汚れあり', '傷や汚れあり', '全体的に状態が悪い'];
  const M_SHIPS = ['ゆうゆうメルカリ便', 'らくらくメルカリ便', '梱包・発送たのメル便'];

  // ============ 煤炉出品页：自己填表（不靠插件） ============
  // 返回 null = 成功；返回字符串 = 出错原因
  async function mercariFill(src, t) {
    const say = s => toast(s, '#e33');
    const hrefA = h => [...document.querySelectorAll('a')].find(a => (a.getAttribute('href') || '') === h);
    const tap = el => (el.querySelector('button') || el).click();      // 类别等选项是「链接里套按钮」，点按钮才算选上
    // 点了以后确认页面有变化（网址变了或这个选项消失了）；没变就换个方式再点，最多 3 次
    const tapSure = async el => {
      const before = location.href;
      const changed = () => location.href !== before || !document.contains(el);
      for (let k = 0; k < 3; k++) {
        if (k === 0) tap(el); else if (k === 1) el.click(); else (el.querySelector('*') || el).dispatchEvent(new MouseEvent('click', { bubbles: true }));
        if (await waitFor(changed, 3000, 200)) return true;
      }
      return false;
    };
    // 回到出品页：等 10 秒；没回来就再点一次「更新する」，还不行就按浏览器的返回
    const backToCreate = async () => {
      const onCreate = () => location.pathname === '/sell/create';
      if (!await waitFor(onCreate, 10000)) {
        const up = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '更新する' && !b.disabled);
        if (up) { up.click(); await waitFor(onCreate, 6000); }
        if (!onCreate()) { history.back(); await waitFor(onCreate, 8000); }
      }
      await sleep(1200);
    };
    if (!await waitFor(() => document.querySelector('input[name="name"]'), 20000)) return '出品页没打开';

    // 1. 图片：下载原图 → 放进上传框 → 「次へ」
    say(`下载图片 0/${src.images.length}…`);
    const files = await downloadImages(src, say);
    if (!files.length) return '图片下载失败';
    if (files.err) return files.err + '，图不齐，这件不出品';
    window.__mbrImgCount = files.length;
    const upl = document.querySelector('[data-testid="photo-upload"]');
    if (!upl) return '找不到上传框';
    const dt = new DataTransfer();
    files.forEach(f => dt.items.add(f));
    upl.files = dt.files;
    upl.dispatchEvent(new Event('change', { bubbles: true }));
    // 上传后可能弹出：①「AI出品サポート」→ 点「スキップ」，不让 AI 乱填；②「画像編集」→ 点「次へ」
    for (let k = 0; k < files.length + 4; k++) {
      const pick = () => {
        const btns = [...document.querySelectorAll('button,a')].filter(b => b.offsetParent);
        const ai = /AI出品サポート/.test(document.body.innerText) && btns.find(b => b.textContent.trim() === 'スキップ');
        if (ai) return ai;
        return btns.find(b => b.tagName === 'BUTTON' && b.textContent.trim() === '次へ' && !b.disabled);
      };
      const nx = await waitFor(pick, k ? 3000 : 8000);
      if (!nx) break;
      await sleep(rand(400, 900));
      nx.click();
      await sleep(1200);
    }
    // 预览图在 photo-thumbnail 里
    if (!await waitFor(() => document.querySelectorAll('[data-testid="photo-thumbnail"]').length >= files.length, 30000)) return '图片没传上去';

    // 2. 类别：一级一级点
    if (src.crumbs.length) {
      say('选类别…');
      const entry = await waitFor(() => hrefA('/sell/categories'), 8000);
      if (entry) {
        tap(entry);
        for (const name of src.crumbs) {
          // 煤炉可能已经按图片预选了类别，文字会变成「スポーツこのカテゴリーを選択しています」
          const a = await waitFor(() => [...document.querySelectorAll('a')].find(x => { const s = x.textContent.trim(); return s === name || s === name + 'このカテゴリーを選択しています'; }), 10000);
          if (!a) return `类别里找不到「${name}」`;
          await sleep(rand(300, 700));
          if (!await tapSure(a)) return `点了类别「${name}」但页面没反应`;
          await sleep(1200);
        }
        await backToCreate();
      }
    }

    // 3. 商品状态
    const cond = t.cond || src.cond;
    if (cond) {
      say('选商品状态…');
      const entry = await waitFor(() => hrefA('/sell/conditions'), 8000);
      if (entry) {
        tap(entry);
        const a = await waitFor(() => [...document.querySelectorAll('a')].find(x => x.textContent.trim().startsWith(cond)), 10000);
        if (!a) return `状态里找不到「${cond}」`;
        await sleep(rand(300, 700));
        await tapSure(a);
        await backToCreate();
      }
    }

    // 4. 配送方式（らくらく / ゆうゆう / たのメル）
    const meth = t.mship || src.method;
    const curMeth = () => ((document.body.innerText.match(/配送の方法\n(?:変更する\n)?([^\n]+)/) || [])[1] || '').trim();
    if (meth && !curMeth().startsWith(meth)) {
      say('选配送方式…');
      const entry = await waitFor(() => hrefA('/sell/shipping_methods'), 8000);
      if (entry) {
        tap(entry);
        const r = await waitFor(() => [...document.querySelectorAll('input[type=radio][name="selectedShippingMethod"]')]
          .find(x => (x.closest('label') || x.parentElement).textContent.replace(/\s+/g, '').startsWith(meth)), 10000);
        if (r) {
          r.click();
          await sleep(600);
          const up = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '更新する');
          if (up) up.click();
        }
        await backToCreate();
      }
    }

    // 5. 运费负担 / 发货地 / 发货天数（按文字选下拉）
    const setSel = (name, txt) => {
      const el = document.querySelector(`select[name="${name}"]`);
      if (!el || !txt) return;
      const o = [...el.options].find(x => x.text.trim() === txt || x.text.trim().startsWith(txt));
      if (!o || el.value === o.value) return;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, o.value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setSel('shippingPayer', src.payer);
    setSel('shippingFromArea', src.area);
    setSel('shippingDuration', src.days);

    // 6. 文字：标题、说明、价格（最后填，避免被跳页影响）
    say('填标题、说明、价格…');
    await touchSet(document.querySelector('input[name="name"]'), t.title);
    await touchSet(document.querySelector('textarea[name="description"]'), t.desc != null ? t.desc : src.desc);
    await touchSet(document.querySelector('[data-testid="price-text-input"]'), t.price || src.price);
    await sleep(800);

    // 7. 检查（状态被 AI 改掉就重选一次）
    // 页面上「商品の状態」可能出现不止一次（提示气泡等），每一处后面的文字都看
    const condNow = () => { const s = document.body.innerText; let out = '', i = -1; while ((i = s.indexOf('商品の状態', i + 1)) >= 0) out += s.slice(i, i + 80) + '|'; return out; };
    if (cond && !condNow().includes(cond)) {
      const entry = hrefA('/sell/conditions');
      if (entry) {
        tap(entry);
        const a = await waitFor(() => [...document.querySelectorAll('a')].find(x => x.textContent.trim().startsWith(cond)), 10000);
        if (a) { tap(a); await backToCreate(); }
      }
      if (!condNow().includes(cond)) return `状态没选对（应为「${cond}」）`;
    }
    const det = (() => { const s = document.body.innerText; const i = s.indexOf('商品の詳細'); return s.slice(i, i + 200); })();
    if (/カテゴリーを選択する/.test(det)) return '类别没选上';
    if (document.querySelector('input[name="name"]').value !== t.title) return '标题没填上';
    return null;
  }

  const sameItem = m => { try { const u = new URL(m.itemUrl); return u.origin + u.pathname === location.origin + location.pathname; } catch (e) { return false; } };
  function multiPlatformUI(itemId, readFn = readSrc) {
    // 每次打开商品页一个专属编号：只有点了「开始」的这一份负责派发。
    // 煤炉是单页应用，看过的旧商品留下的监听不会撤掉，靠这个编号让它们不重复派发。
    const TAB_ID = Math.random().toString(36).slice(2);
    const memKey = 'mbr_last_' + itemId;

    const waitBtn = setInterval(() => {
      // 按钮放在大图正下方（原来フリマアシスト那排链接的位置）
      if (document.getElementById('mbr-btn')) return;
      let clone = document.querySelector('[data-testid="image-0"]')?.closest('.slick-slider');
      let inside = false;   // Yahoo 页面：放进主图区块里面的最后（放在它后面会被排版挤到页面最底下）
      if (!clone && readFn !== readSrc) {
        inside = true;
        // Yahoo 商品页：找最大的那张主图，按钮放在主图区块下面
        if (!readFn()) return;
        const big = [...document.querySelectorAll('img')].filter(i => { const r = i.getBoundingClientRect(); return r.width > 200 && r.top < 1400; })
          .sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
        if (!big) return;
        const h = big.getBoundingClientRect().height;
        clone = big;
        while (clone.parentElement && clone.parentElement.getBoundingClientRect().height < h + 160 && clone.parentElement !== document.body) clone = clone.parentElement;
      }
      if (!clone) return;
      clearInterval(waitBtn);
      const add = (id, text, bg, fn) => {
        const b = document.createElement('button');
        b.id = id; b.textContent = text; b.onclick = fn;
        b.style.cssText = `padding:8px 18px;border:none;border-radius:6px;color:#fff;background:${bg};cursor:pointer;font-size:15px;font-weight:bold`;
        const box = document.getElementById('mbr-btnbox') || (() => {
          const d = document.createElement('div'); d.id = 'mbr-btnbox';
          d.style.cssText = 'margin:10px 0 4px;display:flex;gap:8px';
          if (inside) clone.appendChild(d); else clone.insertAdjacentElement('afterend', d);
          return d;
        })();
        box.appendChild(b);
      };
      add('mbr-btn', '多平台出品', '#e33', openDialog);
      add('mbr-stop', '停止', '#555', () => {
        const m = getM();
        if (!m || !(m.phase === 'run' || m.phase === 'wait')) return toast('现在没有进行中的出品任务', '#555');
        if (m.owner !== TAB_ID && !confirm('正在进行的出品任务不是这一页发起的（可能是别的商品或面板的批量再出品）。确定要停止它吗？')) return;
        setM({ ...m, phase: 'stopped' }); toast('已停止', '#555');
      });
      // 单件出品：竖着三个按钮，点了直接去那个平台出一件（半自动，最后你自己点出品）
      const col = document.createElement('div');
      col.style.cssText = 'display:flex;flex-direction:column;gap:4px;margin-left:8px';
      [['m', '→ 煤炉 出一件'], ['f', '→ フリマ 出一件'], ['a', '→ オク 出一件']].forEach(([k, label]) => {
        const b = document.createElement('button');
        b.textContent = label;
        b.style.cssText = `padding:4px 12px;border:1px solid ${PLAT[k].color};border-radius:6px;background:#fff;color:${PLAT[k].color};cursor:pointer;font-size:13px;font-weight:bold;text-align:left`;
        b.onclick = () => singleList(k);
        col.appendChild(b);
      });
      document.getElementById('mbr-btnbox')?.appendChild(col);
      // ヤフオク 清单派来的「从煤炉出品到 ヤフオク」：自动点单件出品
      const cq = GM_getValue('mbr_a2m_cur', null);
      if (cq && cq.id === itemId && !cq.runId && Date.now() - cq.ts < 120e3) {
        setTimeout(() => { const c2 = GM_getValue('mbr_a2m_cur', null); if (!c2 || c2.token !== cq.token || c2.runId) return;
          const rid = singleList('a', !!cq.auto); GM_setValue('mbr_a2m_cur', { ...c2, runId: rid || 'fail' }); }, 2500);
      }
    }, 500);

    function singleList(k, auto = false) {
      const src = readFn();
      if (!src) return toast('读不到这件商品的信息', '#c00');
      const m0 = getM();
      if (m0 && (m0.phase === 'run' || m0.phase === 'wait') && m0.ts && Date.now() - m0.ts < 30 * 60e3) return toast('还有出品任务在进行，等它结束（或点「停止」）再试', '#c00');
      const cat = mapCategory(src.crumbs, src.raw, src);
      const task = { plat: k, title: src.raw, price: src.price, cat: k === 'f' ? cat.flea : k === 'a' ? cat.auc : undefined,
        fship: 'JAPAN_POST', ship: 'ship_delivery_yupacket', mship: k === 'm' ? 'ゆうゆうメルカリ便' : undefined, auto, manual: !auto };
      const runId = Date.now().toString(36);
      setM({ tasks: [task], i: 0, phase: 'run', runId, owner: TAB_ID, itemUrl: location.href, dry: false, cat, src,
        memKey, gap: null, nextNo: { prefix: '' }, msg: '' });
      fire();
      return runId;
    }

    function openDialog() {
      if (document.getElementById('mbr-dlg')) return;
      const src = readFn();
      if (!src) return toast('读不到这件商品的信息', '#c00');
      const { raw, crumbs, price } = src;
      const cat = mapCategory(crumbs, raw, src);
      const last = GM_getValue(memKey, null);
      const m = raw.normalize('NFKC').match(/^(.*?)[\s　]*([A-Za-z]+)(\d+)\s*$/);   // 全角 Ｒ３ 也算
      let base = raw, prefix = 'Z', start = 1;
      if (m) { base = m[1]; prefix = m[2]; start = +m[3] + 1; }
      if (last) { prefix = last.prefix; start = last.next; }

      const wrap = document.createElement('div');
      wrap.id = 'mbr-dlg';
      wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99998;display:flex;align-items:center;justify-content:center';
      const inp = 'padding:6px 8px;border:1px solid #aaa;border-radius:6px;font-size:15px';
      wrap.innerHTML = `
        <div style="display:flex;gap:12px;align-items:stretch;max-height:90vh">
        <div style="background:#fff;border-radius:12px;padding:20px 24px;width:720px;max-height:90vh;overflow:auto;font-size:15px;line-height:1.6;color:#222">
          <div style="font-weight:bold;font-size:18px;margin-bottom:10px">多平台出品</div>
          <label style="display:block">标题（不含编号）<br><textarea id="mm-base" rows="2" style="${inp};width:100%;box-sizing:border-box;resize:vertical;line-height:1.5"></textarea></label>
          ${cat.flea === 'ラケット' ? `<div id="mm-racket" style="margin-top:6px;font-size:15px;background:#fff7e0;padding:4px 8px;border-radius:6px">底板类型：
            <label style="cursor:pointer"><input type="radio" name="mm-rk" value="shake" ${/ペン/.test(raw) ? '' : 'checked'}> シェーク（横拍）</label>
            <label style="cursor:pointer;margin-left:12px"><input type="radio" name="mm-rk" value="pen" ${/ペン/.test(raw) ? 'checked' : ''}> ペン（直拍）</label>
            <span style="color:#888;font-size:13px">（Yahoo!フリマ、ヤフオク 的类别跟着变；煤炉不分）</span></div>` : ''}
          <div style="margin-top:6px;font-size:15px">编号：
            <label style="cursor:pointer"><input type="radio" name="mm-mode" value="num"> 加编号</label>
            <label style="cursor:pointer;margin-left:12px"><input type="radio" name="mm-mode" value="none"> 不加编号（直接用原标题）</label></div>
          <div id="mm-numrow" style="display:flex;gap:10px;align-items:end;flex-wrap:wrap;margin-top:6px">
            <label>编号前缀<br><input id="mm-pf" style="${inp};width:70px"></label>
            <label>起始编号<br><input id="mm-st" type="number" min="0" style="${inp};width:80px"></label>
            <button id="mm-gen" style="${inp};background:#06c;color:#fff;border:none;cursor:pointer">按编号生成全部标题</button>
          </div>
          <div style="font-size:13px;color:#666;margin-top:4px">编号在所选平台之间连续；前缀留空 = 不加编号。煤炉类别：${crumbs.join(' > ') || '（没读到）'} → Yahoo 类别：${cat.inTT ? '卓球 > ' + cat.flea : (cat.fPath || cat.aLearn) ? '用学过的' + (cat.vague ? '（「その他」类，保险起见半自动）' : '') : '<b style="color:#c00">这个类别还没学过：出品页上你手动选一次（这次半自动），以后自动</b>'}</div>
          <div style="margin-top:8px;font-size:14px">上货间隔：<input id="mm-gmin" type="number" min="5" style="${inp};width:70px"> ～ <input id="mm-gmax" type="number" min="5" style="${inp};width:70px"> 秒
            <span style="color:#888;font-size:13px">（在范围内随机；两个一样 = 固定间隔。用于自动出品的件与件之间）</span></div>
          <div id="mm-plats" style="margin-top:12px"></div>
          <div id="mm-err" style="color:#c00;margin-top:6px;font-size:14px"></div>
          <div style="display:flex;align-items:center;margin-top:14px">
            <button id="mm-dry" style="${inp};background:#888;color:#fff;border:none;cursor:pointer">试运行（都不出品）</button>
            <span style="flex:1"></span>
            <button id="mm-cancel" style="${inp};margin-left:6px;cursor:pointer">取消</button>
            <button id="mm-go" style="${inp};margin-left:6px;background:#e33;color:#fff;border:none;cursor:pointer;font-weight:bold">开始</button>
          </div>
        </div>
        <div id="mm-side" style="display:none;background:#fff;border-radius:12px;padding:18px 20px;width:420px;max-height:90vh;overflow:auto;font-size:15px;line-height:1.6;color:#222"></div>
        </div>`;
      document.body.appendChild(wrap);
      const $ = id => wrap.querySelector('#' + id);
      $('mm-base').value = base; $('mm-pf').value = prefix; $('mm-st').value = start;
      const hasNo = !!m || !!last;
      wrap.querySelector(`input[name="mm-mode"][value="${hasNo ? 'num' : 'none'}"]`).checked = true;
      const numMode = () => wrap.querySelector('input[name="mm-mode"]:checked').value === 'num';
      const syncMode = () => {
        $('mm-numrow').style.display = numMode() ? 'flex' : 'none';
        if (!numMode()) $('mm-base').value = raw;          // 不加编号：用完整原标题
        else if ($('mm-base').value === raw && m) $('mm-base').value = base;
      };
      wrap.querySelectorAll('input[name="mm-mode"]').forEach(r => r.addEventListener('change', () => { syncMode(); gen(); }));
      const GAP = GM_getValue('mbr_gap', { min: 20, max: 60 });
      $('mm-gmin').value = GAP.min; $('mm-gmax').value = GAP.max;

      const P = {
        m: { on: true, n: 1, price, titles: [], ov: [], mship: 'ゆうゆうメルカリ便' },
        f: { on: false, n: 1, price, titles: [], ov: [], cat: cat.flea, fship: 'JAPAN_POST' },
        a: { on: false, n: 1, price, titles: [], ov: [], cat: cat.auc, ship: cat.ship },
      };
      const AUTO = GM_getValue('mbr_auto2', { f: true, a: true });   // 记住上次选的模式
      P.f.auto = !!AUTO.f; P.a.auto = !!AUTO.a;
      const autoBox = k => `<label style="cursor:pointer;color:${P[k].auto ? '#c00' : '#555'};font-weight:${P[k].auto ? 'bold' : 'normal'}"><input type="checkbox" data-au="${k}" ${P[k].auto ? 'checked' : ''} style="width:16px;height:16px;vertical-align:middle"> 全自动（检查无误就自己点出品，有问题退回半自动）</label>`;
      const sel = (attr, k, opts, val) => `<select data-${attr}="${k}" style="${inp}">${opts.map(([v, l]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${l}</option>`).join('')}</select>`;

      function gen() {
        let n = parseInt($('mm-st').value, 10) || 0;
        const b = $('mm-base').value.replace(/\s*\n\s*/g, ' ').trim(), pf = $('mm-pf').value.trim();
        ['m', 'f', 'a'].forEach(k => {
          P[k].titles = [];
          P[k].ov = P[k].ov.slice(0, P[k].n);
          if (!P[k].on) return;
          for (let i = 0; i < P[k].n; i++) { P[k].titles.push(numMode() ? makeTitle(b, pf, n) : b); n++; }
        });
        draw();
      }
      function draw() {
        $('mm-plats').innerHTML = ['m', 'f', 'a'].map(k => {
          const p = P[k];
          const rows = p.on ? p.titles.map((t, i) => {
            const L = [...t].length, over = L > TITLE_LIMIT[k];
            return `<div style="display:flex;gap:6px;align-items:center;margin-top:6px">
              <span style="width:50px;font-size:13px;color:#666">标题${i + 1}</span>
              <textarea data-t="${k}:${i}" rows="${[...t].length > 30 ? 2 : 1}" style="${inp};flex:1;resize:vertical;line-height:1.5;font-family:inherit">${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</textarea>
              <span style="width:60px;font-size:13px;text-align:right;color:${over ? '#c00' : '#666'}">${L}/${TITLE_LIMIT[k]}</span>
              <button data-d="${k}:${i}" style="${inp};padding:4px 10px;cursor:pointer;border:none;color:#fff;background:${p.ov[i] && Object.keys(p.ov[i]).length ? '#f60' : '#999'}">详情${p.ov[i] && Object.keys(p.ov[i]).length ? '✎' : ''}</button></div>`;
          }).join('') : '';
          return `<div style="border:1px solid ${p.on ? PLAT[k].color : '#ddd'};border-radius:10px;padding:10px 12px;margin-top:10px;background:${p.on ? '#fffaf5' : '#fafafa'}">
            <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
              <label style="font-weight:bold;font-size:16px;flex:1;cursor:pointer"><input type="checkbox" data-on="${k}" ${p.on ? 'checked' : ''} style="width:18px;height:18px;vertical-align:middle"> ${PLAT[k].name}${k === 'm' ? '' : ` <span style="font-weight:normal;font-size:13px;color:#888">（${p.auto ? '全自动' : '半自动：填好后等你确认点出品'}）</span>`}</label>
              <label>数量 <input type="number" min="1" max="20" data-n="${k}" value="${p.n}" style="${inp};width:70px"></label>
              <label>价格 <input type="number" data-p="${k}" value="${p.price}" style="${inp};width:110px"></label>
            </div>
            ${p.on && k === 'm' ? `<div style="margin-top:6px;display:flex;gap:16px;flex-wrap:wrap">
                <span style="background:#ffe3c2;padding:2px 6px;border-radius:4px;font-weight:bold">配送：${sel('ms', k, M_SHIPS.slice(0, 2).map(x => [x, x]), p.mship)}</span></div>` : ''}
            ${p.on && k === 'f' ? `<div style="margin-top:6px;display:flex;gap:16px;flex-wrap:wrap">
                <span>类别：${sel('fc', k, learnedOpts('f', cat).concat([['', '★手动选类别（选一次会记住）']], FLEA_CATS.map(c => [c, '卓球 > ' + c])), p.cat)}</span>
                <span style="background:#ffe3c2;padding:2px 6px;border-radius:4px;font-weight:bold">配送：${sel('fs', k, Object.entries(FLEA_SHIPS), p.fship)}</span>${autoBox('f')}</div>` : ''}
            ${p.on && k === 'a' ? `<div style="margin-top:6px;display:flex;gap:16px;flex-wrap:wrap">
                <span>类别：${sel('ac', k, learnedOpts('a', cat).concat([['', '★手动选类别（选一次会记住）']], Object.keys(AUC_CATS).map(c => [c, AUC_CATS[c]])), p.cat)}</span>
                <span style="background:#ffe3c2;padding:2px 6px;border-radius:4px;font-weight:bold">配送：${sel('as', k, Object.entries(AUC_SHIPS), p.ship)}</span>
                <span style="color:#888;font-size:13px">结束日期自动选最晚的一天</span>${autoBox('a')}</div>` : ''}
            ${rows}</div>`;
        }).join('');
        check();
      }
      // ---- 详情面板：只改这一件的文字 ----
      const sideEl = wrap.querySelector('#mm-side');
      const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      function openSide(k, i) {
        const ov = P[k].ov[i] || {};
        const shipOpts = k === 'm' ? M_SHIPS.map(x => [x, x]) : k === 'f' ? Object.entries(FLEA_SHIPS) : Object.entries(AUC_SHIPS);
        const shipDef = k === 'm' ? P.m.mship : k === 'f' ? P.f.fship : P.a.ship;
        const tip = '';
        sideEl.style.display = 'block';
        sideEl.innerHTML = `
          <div style="font-weight:bold;font-size:17px;margin-bottom:8px">详情：${PLAT[k].name} 第 ${i + 1} 件</div>${tip}
          <label>标题<br><input id="sd-title" value="${esc(P[k].titles[i])}" style="${inp};width:100%"></label>
          <label style="display:block;margin-top:8px">价格 <input id="sd-price" type="number" value="${esc(ov.price ?? P[k].price)}" style="${inp};width:120px"></label>
          <label style="display:block;margin-top:8px">说明（厚度等在这里手动改）<br>
            <textarea id="sd-desc" style="${inp};width:100%;height:260px;font-size:14px">${esc(ov.desc ?? src.desc)}</textarea></label>
          <label style="display:block;margin-top:8px">商品状态 <select id="sd-cond" style="${inp}">${CONDS.map(c => `<option ${c === (ov.cond ?? src.cond) ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
          <label style="display:block;margin-top:8px">配送 <select id="sd-ship" style="${inp}">${shipOpts.map(([v, l]) => `<option value="${esc(v)}" ${v === (ov.ship ?? shipDef) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <div style="text-align:right;margin-top:12px">
            <button id="sd-reset" style="${inp};cursor:pointer">恢复原样</button>
            <button id="sd-ok" style="${inp};margin-left:6px;background:#06c;color:#fff;border:none;cursor:pointer">完成</button>
          </div>`;
        const q = id => sideEl.querySelector('#' + id);
        q('sd-reset').onclick = () => { P[k].ov[i] = {}; sideEl.style.display = 'none'; draw(); };
        q('sd-ok').onclick = () => {
          const o = {};
          const pr = parseInt(q('sd-price').value, 10);
          if (pr && pr !== P[k].price) o.price = pr;
          if (q('sd-desc').value !== src.desc) o.desc = q('sd-desc').value;
          if (q('sd-cond').value !== src.cond) o.cond = q('sd-cond').value;
          if (q('sd-ship').value !== shipDef) o.ship = q('sd-ship').value;
          P[k].ov[i] = o;
          P[k].titles[i] = q('sd-title').value;
          sideEl.style.display = 'none';
          draw();
        };
      }
      $('mm-plats').addEventListener('click', e => {
        const d = e.target.closest('[data-d]');
        if (d) { const [k, i] = d.dataset.d.split(':'); openSide(k, +i); }
      });

      function check() {
        const errs = [];
        const any = ['m', 'f', 'a'].some(k => P[k].on);
        if (!any) errs.push('至少勾选一个平台');
        ['m', 'f', 'a'].forEach(k => {
          if (!P[k].on) return;
          if (!(P[k].price >= 300)) errs.push(`${PLAT[k].name} 价格不对`);
          P[k].titles.forEach((t, i) => { if (!t.trim()) errs.push(`${PLAT[k].name} 标题${i + 1} 是空的`); if ([...t].length > TITLE_LIMIT[k]) errs.push(`${PLAT[k].name} 标题${i + 1} 超过${TITLE_LIMIT[k]}字`); });
        });
        $('mm-err').textContent = errs.join('；');
        return errs.length === 0;
      }
      $('mm-plats').addEventListener('change', e => {
        const d = e.target.dataset;
        if (d.on) { P[d.on].on = e.target.checked; gen(); }
        if (d.fc) P.f.cat = e.target.value;
        if (d.fs) P.f.fship = e.target.value;
        if (d.ms) P.m.mship = e.target.value;
        if (d.au) { P[d.au].auto = e.target.checked; GM_setValue('mbr_auto2', { f: P.f.auto, a: P.a.auto }); draw(); }
        if (d.ac) P.a.cat = e.target.value;
        if (d.as) P.a.ship = e.target.value;
      });
      $('mm-plats').addEventListener('input', e => {
        const d = e.target.dataset;
        if (d.n) { P[d.n].n = Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 1)); gen(); }
        if (d.p) { P[d.p].price = parseInt(e.target.value, 10) || 0; check(); }
        if (d.t) {
          const [k, i] = d.t.split(':'); P[k].titles[i] = e.target.value.replace(/\s*\n\s*/g, ' ');
          const L = [...e.target.value].length, s = e.target.nextElementSibling;
          s.textContent = `${L}/${TITLE_LIMIT[k]}`; s.style.color = L > TITLE_LIMIT[k] ? '#c00' : '#666';
          check();
        }
      });
      ['mm-base', 'mm-pf', 'mm-st'].forEach(id => $(id).addEventListener('input', gen));
      $('mm-gen').onclick = gen;
      $('mm-cancel').onclick = () => wrap.remove();
      const startRun = dry => {
        if (!check()) return;
        const q = GM_getValue(QUEUE, null);
        if (P.m.on && q && q.running && q.op === 'relist' && Date.now() - GM_getValue('mbr_qhb', 0) < 60e3 &&
          !confirm('面板里的「批量再出品」正在运行。\n两边都要打开煤炉出品页，同时跑可能把商品填错。\n建议等它结束或先暂停。仍要开始吗？')) return;
        const shipLines = [P.m.on && '煤炉：' + P.m.mship, P.f.on && 'Yahoo!フリマ：' + FLEA_SHIPS[P.f.fship], P.a.on && 'ヤフオク：' + AUC_SHIPS[P.a.ship]].filter(Boolean);
        if (shipLines.length && !confirm('请核对配送方式：\n\n' + shipLines.join('\n') + '\n\n（详情里单独改过的以详情为准）\n没问题点「确定」开始。')) return;
        const tasks = [];
        ['m', 'f', 'a'].forEach(k => {
          if (!P[k].on) return;
          const titles = dry ? P[k].titles.slice(0, 1) : P[k].titles;
          titles.forEach((t, i) => {
            const ov = P[k].ov[i] || {};
            tasks.push({ plat: k, title: t.trim(), price: ov.price || P[k].price, cat: P[k].cat,
              fsub: k === 'f' && P.f.cat === 'ラケット' && racket() ? (racket() === 'pen' ? 'ペンホルダー' : 'シェークハンド') : undefined,
              ship: k === 'a' ? (ov.ship || P[k].ship) : P[k].ship,
              fship: k === 'f' ? (ov.ship || P[k].fship) : P[k].fship,
              mship: k === 'm' ? (ov.ship || P.m.mship) : undefined,
              desc: ov.desc, cond: ov.cond, auto: !!P[k].auto });
          });
        });
        let gmin = Math.max(5, parseInt($('mm-gmin').value, 10) || 20), gmax = Math.max(5, parseInt($('mm-gmax').value, 10) || 60);
        if (gmax < gmin) [gmin, gmax] = [gmax, gmin];
        GM_setValue('mbr_gap', { min: gmin, max: gmax });
        const pf = numMode() ? $('mm-pf').value.trim() : '';
        const used = parseInt($('mm-st').value, 10) + ['m', 'f', 'a'].reduce((s, k) => s + (P[k].on ? P[k].n : 0), 0);
        wrap.remove();
        setM({ tasks, i: 0, phase: 'run', runId: Date.now().toString(36), owner: TAB_ID, itemUrl: location.href, dry, cat, src, memKey, gap: { min: gmin, max: gmax }, nextNo: { prefix: pf, next: used }, msg: '' });
        fire();
      };
      $('mm-dry').onclick = () => startRun(true);
      $('mm-go').onclick = () => startRun(false);
      // 底板类型：同步到 Yahoo!フリマ 子类别和 ヤフオク 类别
      const racket = () => document.querySelector('input[name="mm-rk"]:checked')?.value || '';
      document.querySelectorAll('input[name="mm-rk"]').forEach(r => r.addEventListener('change', () => {
        if (/^ラケット/.test(P.a.cat)) P.a.cat = racket() === 'pen' ? 'ラケット（ペン）' : 'ラケット（シェーク）';
        draw();
      }));
      if (racket() && /^ラケット/.test(P.a.cat)) P.a.cat = racket() === 'pen' ? 'ラケット（ペン）' : 'ラケット（シェーク）';
      syncMode();
      gen();
    }

    function fire() {
      const m = getM();
      if (!m || !sameItem(m) || m.phase !== 'run' || (m.owner && m.owner !== TAB_ID)) return;
      const t = m.tasks[m.i];
      const fk = (m.runId || '') + ':' + m.i;
      if (m.fired === fk) { setM({ ...m, dupFire: (m.dupFire || 0) + 1, dupBy: TAB_ID.slice(0, 4) }); return; }   // 这件已经派发过，不再开页面
      m.fired = fk; m.firedBy = TAB_ID.slice(0, 4);
      toast(`${m.i + 1}/${m.tasks.length}：${PLAT[t.plat].name}「${t.title}」…`, PLAT[t.plat].color);
      if (t.plat === 'm') {
        setM({ ...m, ts: Date.now() });   // 时间戳：过期的任务不会被目标页面误用
        GM_openInTab(location.origin + '/sell/create', { active: true, insert: true });
        return;
      }
      setM({ ...m, ts: Date.now() });
      GM_openInTab(t.plat === 'f' ? 'https://paypayfleamarket-sec.yahoo.co.jp/item/add' : 'https://auctions.yahoo.co.jp/sell/jp/show/submit', { active: true, insert: true });
    }

    // 关掉（或刷新）发起出品的商品页 = 停止这次多平台出品，下次重新设置
    window.addEventListener('pagehide', () => {
      const m = getM();
      if (m && m.owner === TAB_ID && (m.phase === 'run' || m.phase === 'wait')) setM({ ...m, phase: 'stopped', msg: '商品页已关闭' });
    });
    GM_addValueChangeListener('mbr_bgwarn', (_k, _o, w) => {
      const m = getM();
      if (w && m && m.owner === TAB_ID && (m.phase === 'run' || m.phase === 'wait')) toast(`⚠ ${w.name}在后台，会变慢甚至卡住，请切到那个标签页`, '#c00');
    });
    let counting = false;
    GM_addValueChangeListener(MKEY, async (_k, _o, m) => {
      if (!m || !sameItem(m) || (m.owner && m.owner !== TAB_ID)) return;
      if (m.phase === 'error') return toast('出错停止：' + m.msg, '#c00');
      if (m.phase === 'stopped') return toast('已停止', '#555');
      if (m.phase === 'done') return toast(m.msg || '全部完成', '#090');
      if (m.phase === 'wait' && !counting) {
        counting = true;
        try {
          const prev = m.tasks[m.i];
          if (m.i + 1 >= m.tasks.length) {
            if (!m.dry && m.nextNo.prefix) GM_setValue(m.memKey, m.nextNo);
            setM({ ...m, phase: 'done', msg: m.dry ? '试运行完成（都没有出品）' : `全部完成，共 ${m.tasks.length} 件` });
            return;
          }
          const next = m.tasks[m.i + 1];
          // 煤炉连续出品之间隔 20-60 秒；换到 Yahoo 或 Yahoo 之间（你手动点的）只隔几秒
          // 自动出品（煤炉，或勾了全自动的 Yahoo）之间用你设的间隔；半自动 Yahoo 和试运行只隔几秒
          const autoNext = next.plat === 'm' || next.auto;
          const g = m.gap || { min: BATCH_GAP_MIN, max: BATCH_GAP_MAX };
          const gap = (autoNext && !m.dry) ? rand(g.min, g.max) : rand(3, 6);
          for (let s = gap; s > 0; s--) {
            const cur = getM(); if (!cur || cur.phase !== 'wait') return;
            toast(`第 ${m.i + 1} 件完成，${s} 秒后做下一件（${PLAT[next.plat].name}）…`);
            await sleep(1000);
          }
          setM({ ...getM(), i: m.i + 1, phase: 'run' });
          fire();
        } finally { counting = false; }
      }
    });
  }

  // 目标页面共用：取当前多平台任务
  let myTaskKey = null;   // 这个页面领到的任务（runId:第几件），完成/失败/自动点出品前都要对得上
  const keyOf = m => (m.runId || m.ts) + ':' + m.i;
  const isMine = () => { const m = getM(); return !!m && m.phase === 'run' && keyOf(m) === myTaskKey; };
  async function curTask(plat) {
    const m = getM();
    if (!m || m.phase !== 'run' || !m.ts) return null;
    const ttl = plat === 'm' ? 3 * 60e3 : 60 * 60e3;   // 煤炉 3 分钟内、Yahoo 60 分钟内有效
    if (Date.now() - m.ts > ttl) return null;
    const t = m.tasks[m.i];
    if (!t || t.plat !== plat) return null;
    // 先到先得：同一件任务只让第一个打开的页面处理（同一标签页里翻页不算重复）
    let me; try { me = sessionStorage.mbrTab || (sessionStorage.mbrTab = Math.random().toString(36).slice(2)); } catch (e) { me = 'x'; }
    const key = m.ts + ':' + m.i;
    if (m.claim && m.claim.key === key && m.claim.tab !== me) {
      setM({ ...m, dupPage: (m.dupPage || 0) + 1 });
      toast('这是重复打开的页面，任务已由另一个页面处理，本页关闭', '#c00');
      closeSoon();
      return null;
    }
    if (!m.claim || m.claim.key !== key) setM({ ...m, claim: { key, tab: me } });
    // 两个页面几乎同时打开时可能都写了 claim：等一下再读，不是自己的就退出
    await sleep(400 + Math.random() * 300);
    const m2 = getM();
    if (!m2 || m2.claim?.tab !== me || m2.phase !== 'run') { toast('这是重复打开的页面，本页关闭', '#c00'); closeSoon(); return null; }
    myTaskKey = keyOf(m2);
    return { m: m2, t };
  }
  const taskDone = msg => { const m = getM(); if (m && m.phase === 'run' && keyOf(m) === myTaskKey) setM({ ...m, phase: 'wait', msg }); };
  const taskFail = msg => { const m = getM(); if (m && m.phase === 'run' && keyOf(m) === myTaskKey) setM({ ...m, phase: 'error', msg }); toast('出错：' + msg, '#c00'); };

  // 半自动页面顶部的黄色提示条
  function banner(html, onSkip) {
    let b = document.getElementById('mbr-banner');
    if (!b) {
      b = document.createElement('div');
      b.id = 'mbr-banner';
      b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483646;background:#ffe066;color:#222;font-size:16px;padding:12px 20px;box-shadow:0 2px 8px rgba(0,0,0,.25);display:flex;gap:12px;align-items:center';
      document.body.appendChild(b);
    }
    b.innerHTML = `<div style="flex:1">${html}</div>
      <button id="mbr-skip" style="padding:6px 12px;border:1px solid #888;border-radius:6px;background:#fff;cursor:pointer">跳过这件</button>
      <button id="mbr-stopall" style="padding:6px 12px;border:none;border-radius:6px;background:#555;color:#fff;cursor:pointer">停止全部</button>`;
    b.querySelector('#mbr-skip').onclick = () => { taskDone('跳过'); toast('已跳过，关闭这页'); closeSoon(); };
    b.querySelector('#mbr-stopall').onclick = () => { const m = getM(); if (m) setM({ ...m, phase: 'stopped' }); b.remove(); };
  }

  // 煤炉出品完成：离开出品页，而且不是在类别/状态/配送这些子页面里
  const mercariListed = () => !/^\/sell\/(create|categories|conditions|shipping_methods|brands|sizes|templates|draft)/.test(path()) && /^\/(item|sell|mypage)/.test(path());
  // 页面上红色的提示文字（排除脚本自己的提示）
  function redTexts() {
    const out = new Set();
    for (const e of document.querySelectorAll('p,span,div,li')) {
      if (e.children.length || e.closest('#mbr-banner,#mbr-toast')) continue;
      const t = e.textContent.trim();
      if (!t || t.length > 60) continue;
      const m = getComputedStyle(e).color.match(/\d+/g);
      if (m && +m[0] > 180 && +m[1] < 90 && +m[2] < 110 && e.getBoundingClientRect().height > 0) out.add(t);
    }
    return [...out].slice(0, 4);
  }
  // 2. 出品页在后台超过 5 秒：通知商品页提醒你切过去
  function watchBackground(name) {
    let since = 0, warned = false;
    setInterval(() => {
      if (!document.hidden) { since = 0; warned = false; return; }
      since = since || Date.now();
      if (!warned && Date.now() - since > 5000) { warned = true; GM_setValue('mbr_bgwarn', { ts: Date.now(), name }); }
    }, 1000);
  }

  // ============ 煤炉出品页（多平台 / 再出品 共用）：自己填表 ============
  async function sellPage() {
    const j = getJob();
    const mt = await curTask('m');
    const relist = !mt && j && j.op === 'relist' && j.phase === 'filling' && j.ts && Date.now() - j.ts < 3 * 60e3 && j.src ? j : null;
    if (!mt && !relist) return;

    if (mt) watchBackground('煤炉出品页');
    const fail = msg => {
      if (mt) {
        banner(`<b style="color:#c00">煤炉出错：</b>${msg}。<br>可以手动改好后自己点「出品する」（成功后会自动继续下一件），或者点「跳过这件」继续下一件。`);
        const bb = document.getElementById('mbr-banner'); if (bb) bb.style.background = '#ffd6d6';
        // 你手动出品成功（离开出品页）也算这件完成
        (async () => { if (await waitFor(mercariListed, 30 * 60e3, 1000)) { taskDone('手动出品成功'); closeSoon(); } })();
        return;
      }
      else if (getJob()?.phase === 'filling') { finishJob(false, msg); toast('出错：' + msg, '#c00'); }
    };
    const priceEl = () => document.querySelector('[data-testid="price-text-input"]');

    let title;
    if (mt) {
      const src = mt.m.src;
      title = mt.t.title;
      const err = await mercariFill(src, { title, price: mt.t.price, desc: mt.t.desc, cond: mt.t.cond, mship: mt.t.mship });
      if (err) return fail(err);
      if (mt.m.dry) {
        toast(`试运行：已全部填好（标题「${title}」），没有点出品。检查后手动关掉这页。`, '#06c');
        taskDone('试运行');
        return;
      }
      if (mt.t.manual) {   // 单件出品：填好后等你检查，自己点「出品する」
        banner(`<b>煤炉</b>：已填好「${title}」，配送「${mt.t.mship}」。请检查一下，没问题就点页面最下面的「<b>出品する</b>」。`);
        if (await waitFor(mercariListed, 60 * 60e3, 1000)) { taskDone('煤炉出品成功'); document.getElementById('mbr-banner')?.remove(); toast('出品成功', '#090'); }
        return;
      }
    } else {
      const src = relist.src;
      title = src.raw;
      trace('出品页：开始自己填表');
      const err = await mercariFill(src, { title, price: src.price });
      if (err) return fail(err);
    }
    await sleep(rand(1500, 3000));

    // 出品按钮灰着就再“碰”一次价格，最多 3 轮
    // 出品前核对图片：等上传完，数量要对
    const upMsg = () => /アップロードがすべて完了するまでお待ちください/.test(document.body.innerText);
    await waitFor(() => !upMsg(), 30000);
    const nThumb = document.querySelectorAll('[data-testid="photo-thumbnail"]').length;
    const want = window.__mbrImgCount || 0;
    if (upMsg()) return fail(`图片还在上传（页面上有 ${nThumb} 张${want ? '，应该是 ' + want + ' 张' : ''}）`);
    if (want && nThumb !== want) return fail(`图片数量不对：页面上 ${nThumb} 张，应该是 ${want} 张`);
    let btn = null;
    for (let round = 0; round < 3 && !btn; round++) {
      btn = await waitFor(() => {
        const b = document.querySelector('[data-testid="list-item-button"]');
        return b && !b.disabled && b.getAttribute('aria-disabled') !== 'true' ? b : null;
      }, 7000);
      if (!btn) await touchSet(priceEl(), priceEl()?.value || '');
    }
    if (!btn) {
      const empty = [];
      if (!priceEl()?.value) empty.push('价格');
      if (!document.querySelector('textarea[name="description"]')?.value) empty.push('说明');
      ['shippingPayer', 'shippingFromArea', 'shippingDuration'].forEach(n => {
        const s = document.querySelector(`select[name="${n}"]`);
        if (s && !s.value) empty.push({ shippingPayer: '运费负担', shippingFromArea: '发货地', shippingDuration: '发货天数' }[n]);
      });
      return fail('出品按钮一直不可用' + (empty.length ? '，空着的：' + empty.join('、') : '') + '。这页留着，你可以手动补完出品');
    }
    btn.click();
    toast(`已点出品「${title}」，等待完成…`);

    for (let t = 0; t < 60; t++) {
      await sleep(1000);
      if (!/\/sell\/create/.test(path())) {
        if (mt) taskDone('煤炉出品成功');
        else { trace('出品页：出品成功'); const jj = getJob(); if (jj?.noStop) finishJob(true, '已出品（来源商品不动）'); else setJob({ ...jj, phase: 'stop' }); }
        toast(`「${title}」出品成功`, '#090');
        closeSoon();
        return;
      }
    }
    const reds = redTexts();
    fail(`「${title}」点了出品但60秒没成功` + (reds.length ? '，页面提示：' + reds.join('／') : '，可能有必填项报错，请看这页'));
  }

  // ============ Yahoo!フリマ 出品页（半自动） ============
  async function fleaPage() {
    const ct = await curTask('f');
    if (!ct) return;
    watchBackground('Yahoo!フリマ 出品页');
    const { m, t } = ct;
    const titleEl = () => document.querySelector('input[placeholder^="商品名"]');
    const priceEl = () => document.querySelector('input[type="tel"]');
    const descEl = () => document.querySelector('textarea');
    const photoCount = () => [...document.querySelectorAll('img')].filter(i => /blob:|data:image|\/item|upload|image\.paypayfleamarket|auctions\.c\.yimg|static\.mercdn/.test(i.src) && i.naturalWidth > 40).length;

    // 学类别：你点「確認する」时记下类别编号（乒乓球的不学）
    if (!m.dry && m.cat?.key && !m.cat.inTT && !window.__mbrLearnA) {
      window.__mbrLearnA = true;
      document.addEventListener('click', e => {
        if (!e.target.closest('#submit_form_btn')) return;
        const id = catVal(); if (!id || id === '0') return;
        const box = document.getElementById('acMdCateChange')?.closest('dd,td,div');
        const name = (box?.innerText || '').replace(/変更|カテゴリを?変更する?/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
        const mp = GM_getValue(CATMAP, {}); mp[m.cat.key] = { ...(mp[m.cat.key] || {}), a: { id, name: name || id, at: Date.now() } }; GM_setValue(CATMAP, mp);
      }, true);
    }
    // ---- 自己填表（不靠插件）----
    const src = m.src;
    const sayF = x => toast(x, '#f60');
    const visF = e => { if (!e || e.getBoundingClientRect().height <= 0) return false; for (let x = e; x && x !== document.body; x = x.parentElement) { const cs = getComputedStyle(x); if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') return false; } return true; };
    if (!await waitFor(() => titleEl() && priceEl(), 30000)) return banner('<b style="color:#c00">Yahoo!フリマ 出品页没打开</b>');
    await sleep(1500);
    // 1. 图片：模拟把图片拖进拖放区
    let wantImg = 0;
    if (photoCount() === 0) {
      sayF('下载图片…');
      const files = await downloadImages(src, sayF);
      if (!files.length || files.err) return banner(`<b style="color:#c00">${files.err || '图片下载失败'}</b>，图不齐，没有自动出品。请手动加图片后自己点出品，或点「跳过这件」。`);
      wantImg = files.length;
      const zone = [...document.querySelectorAll('div')].filter(e => /ドラッグ/.test(e.textContent)).sort((x, y) => x.textContent.length - y.textContent.length)[1];
      const dt = new DataTransfer();
      files.forEach(f => dt.items.add(f));
      for (const type of ['dragenter', 'dragover', 'drop']) { zone?.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })); await sleep(200); }
      sayF('上传图片…');
      await waitFor(() => photoCount() >= files.length, 40000);
    }
    // 2. 说明、发货天数、发货地
    await touchSet(descEl(), t.desc != null ? t.desc : src.desc);
    const setSelF = (name, val) => { const el = document.querySelector(`select[name="${name}"]`); if (!el || !val) return; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, val); el.dispatchEvent(new Event('change', { bubbles: true })); };
    setSelF('timeToShip', { '1': 'ONE_TO_TWO_DAYS', '2': 'TWO_TO_THREE_DAYS', '4': 'THREE_TO_SEVEN_DAYS' }[(src.days || '1')[0]] || 'ONE_TO_TWO_DAYS');
    { const el = document.querySelector('select[name="prefectures"]'); const o = el && [...el.options].find(x => x.text.trim() === src.area); if (o) setSelF('prefectures', o.value); }
    // 3. 商品状态（煤炉「新品、未使用」= 这边的「未使用」）
    const condF = (t.cond || src.cond || '') === '新品、未使用' ? '未使用' : (t.cond || src.cond || '');
    if (condF) {
      const lab = [...document.querySelectorAll('span,p')].find(e => e.textContent.trim() === '商品の状態' && visF(e));
      const entry = lab && [...document.querySelectorAll('p')].find(p => p.textContent.trim() === '選択してください（必須）' && visF(p) && (lab.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (entry) {
        entry.parentElement.click();
        const op = await waitFor(() => [...document.querySelectorAll('p')].find(x => visF(x) && x.textContent.trim() === condF), 10000);
        if (op) { (op.closest('div[class]') || op.parentElement).click(); await sleep(1200); }
      }
    }
    // 4. 标题、价格
    await touchSet(titleEl(), t.title);
    if (t.price) await touchSet(priceEl(), t.price);

    // 自动选类别：スポーツ > 卓球 > 子类别
    let fcat = t.cat ?? m.cat?.flea ?? '';
    const isL = fcat.startsWith('LP:');
    // 没选类别（新的品种）→ 这次手动选；学过的但「その他」类 → 也让你确认
    if (!fcat || (isL && m.cat?.vague && !m.cat?.inTT)) t.auto = false;   // 没学过 / 「その他」类：你来确认
    // ラケット 下面还要再选一层：标题里有「ペン」就选ペンホルダー，否则シェークハンド（跟ヤフオク同一个规则）
    const fsub = fcat === 'ラケット' ? (t.fsub || null) ?? (/ペン/.test(t.title) ? 'ペンホルダー' : 'シェークハンド')
      // バッグ、ケース 下面也分一层：按标题里的字判断
      // ウエア 下面也分一层
      : fcat === 'ウエア' ? (/パンツ|ショーツ|短パン/.test(t.title) ? 'パンツ' : /ソックス|靴下/.test(t.title) ? 'ソックス' : /ジャージ|ウォームアップ|ジャケット|パーカー/.test(t.title) ? 'ウォームアップウエア' : 'シャツ')
      : fcat === 'バッグ、ケース' ? (/シューズ/.test(t.title) ? 'シューズケース' : /ボール/.test(t.title) ? 'ボールケース' : /ラケット/.test(t.title) ? 'ラケットケース' : 'その他バッグ、ケース')
      : '';
    const fpath = isL ? fcat.slice(3).split('>') : ['スポーツ', '卓球', fcat, fsub].filter(Boolean);
    const fleaf = fpath[fpath.length - 1];
    const target = fpath.join(' > ');
    // 选好后，类别栏会完整显示「スポーツ > 卓球 > ラバー」
    // 页面显示的是「スポーツ > 卓球 >ラバー」（最后一个 > 后没空格），所以比较时去掉所有空格
    const catIsSet = () => !!fcat && [...document.querySelectorAll('div,p,span,a,button')].some(e =>
      e.textContent.replace(/\s+/g, '') === target.replace(/\s+/g, '') && e.getBoundingClientRect().height > 0 && !e.closest('li'));
    // 真正显示出来才算：弹窗关着时仍在页面上，只是外层透明（opacity 0），所以要连外层一起看
    const vis = e => {
      if (!e || e.getBoundingClientRect().height <= 0) return false;
      for (let x = e; x && x !== document.body; x = x.parentElement) {
        const cs = getComputedStyle(x);
        if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') return false;
      }
      return true;
    };
    const visLi = name => [...document.querySelectorAll('li')].find(e => e.textContent.trim() === name && vis(e));
    const visBtn = name => [...document.querySelectorAll('button')].find(e => e.textContent.trim() === name && vis(e));
    const want = target.replace(/\s+/g, '');                       // スポーツ>卓球>ラバー
    // 选好后类别栏显示「スポーツ > 卓球 >ラバー」
    // 推荐弹窗（填完标题 Yahoo 会自己弹出来）里也有「スポーツ > 卓球 > ラバー」这行字，弹窗开着时不能算已选
    const sugRow = () => [...document.querySelectorAll('div')].find(e => vis(e) && e.textContent.replace(/\s+/g, '') === want + fleaf);
    const sugOpen = () => [...document.querySelectorAll('*')].some(e => e.childElementCount === 0 && vis(e) && e.textContent.trim() === 'カテゴリはこちらですか');
    const catIsSet2 = () => !!fcat && !sugOpen() && [...document.querySelectorAll('div,p')].some(e => vis(e) && e.textContent.replace(/\s+/g, '') === want);
    // 类别栏入口：显示「選択してください（必須）」的 p，点它的父元素（带点击事件）
    const catEntry = () => [...document.querySelectorAll('p,span,div')].find(e =>
      e.childElementCount === 0 && e.textContent.trim() === '選択してください（必須）' && vis(e));
    let catOk = catIsSet2();
    for (let attempt = 0; attempt < 3 && fcat && !catOk; attempt++) {
      try {
        toast(`选类别「${target}」…（第 ${attempt + 1} 次）`, '#f60');
        // 推荐弹窗已经自己弹出来了就直接处理，否则点类别栏打开
        if (!sugOpen()) {
          const f = catEntry();
          if (!f) break;
          f.parentElement.click();
        }
        // 标题已填时弹出「カテゴリはこちらですか」推荐列表；没有推荐时是分类树。最多等 15 秒
        const opened = await waitFor(() => sugRow() || sugOpen() || visLi('スポーツ') || visBtn('カテゴリ一覧'), 15000);
        if (!opened) throw new Error('类别弹窗没打开');
        if (sugRow() || sugOpen()) {
          const row = await waitFor(sugRow, 3000);
          if (row) {
            row.click();
            catOk = !!(await waitFor(catIsSet2, 8000));
            if (catOk) break;
          }
          const other = visBtn('他のカテゴリから選ぶ');
          if (!other) throw new Error('推荐里没有，也没找到「他のカテゴリから選ぶ」');
          other.click();
          await waitFor(() => visLi('スポーツ') || visBtn('カテゴリ一覧'), 15000);
        }
        if (!visLi('スポーツ') && visBtn('カテゴリ一覧')) { visBtn('カテゴリ一覧').click(); await waitFor(() => visLi('スポーツ'), 8000); }
        for (const name of fpath) {
          const li = await waitFor(() => visLi(name), 15000);
          if (!li) throw new Error('没找到类别 ' + name);
          li.click();
          await sleep(1500);
        }
        catOk = !!(await waitFor(catIsSet2, 8000));
      } catch (e) { catOk = false; await sleep(1000); }
    }

    // 像真人一样重新输入价格，让按钮重新判断
    const listBtn = () => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '出品する');
    const btnOn = () => { const b = listBtn(); return b && !b.disabled && b.getAttribute('aria-disabled') !== 'true'; };
    for (let round = 0; round < (catOk ? 3 : 1) && !btnOn(); round++) {
      await typeLikeHuman(priceEl(), t.price || priceEl()?.value || '');
      await sleep(1000);
    }
    // 配送方法：点对应的选项（日本郵便 / ヤマト運輸）
    const fship = t.fship || 'JAPAN_POST';
    const setFleaShip = () => {
      const r = document.querySelector(`input[type=radio][name="${fship}"]`);
      if (r && !r.checked) r.click();
      return !!r && r.checked;
    };
    setFleaShip();
    await sleep(800);

    // 出提示前再核对一遍：标题、类别、配送被插件覆盖了就重新填
    if (titleEl() && titleEl().value !== t.title) { await touchSet(titleEl(), t.title); }
    const fshipOk = setFleaShip();
    if (fcat && !catIsSet2()) catOk = false;
    const emp = btnOn() ? [] : emptyRequired();

    let tip = m.dry
      ? `<b>试运行</b>（Yahoo!フリマ）：标题「${t.title}」价格 ${t.price}。检查完<b>不要出品</b>，点「跳过这件」继续。`
      : `<b>Yahoo!フリマ</b> ${m.i + 1}/${m.tasks.length}：标题、价格已填${catOk ? '，类别已选「' + target + '」' + (fshipOk ? '，<b style="color:#c00">配送「' + FLEA_SHIPS[fship] + '」请核对</b>' : '') : (fcat ? '，<b style="color:#c00">类别没选上，请手动选（' + target + '）</b>' : '，<b style="color:#c00">请自己选类别（选好点出品后会记住，下次同类自动选）</b>')}。
         ${btnOn() ? '请检查一下，没问题就点页面最下面的「<b>出品する</b>」。'
                   : `<b style="color:#c00">出品按钮还是灰的</b>${emp.length ? '，看起来没填：' + emp.join('、') : ''}。可以点「再试一次」，或手动改一下价格再点空白处。`}`;
    // 学类别：你点「出品する」时，读页面上的类别，记成这个来源类别的对应（乒乓球的不学）
    if (!m.dry && m.cat?.key && !m.cat.inTT && !window.__mbrLearnF) {
      window.__mbrLearnF = true;
      document.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b || b.textContent.trim() !== '出品する') return;
        const c = [...document.querySelectorAll('div,p,span')].filter(x => x.childElementCount === 0 && vis(x) && !x.closest('li') && /\S\s*>\s*\S/.test(x.textContent) && x.textContent.length < 120)
          .map(x => x.textContent.trim()).sort((a, b) => b.length - a.length)[0];
        if (!c) return;
        const path = c.split(/\s*>\s*/).filter(Boolean);
        if (path.length < 2) return;
        const mp = GM_getValue(CATMAP, {}); mp[m.cat.key] = { ...(mp[m.cat.key] || {}), f: { path, at: Date.now() } }; GM_setValue(CATMAP, mp);
      }, true);
    }
    // 全自动：标题、类别、配送都对，按钮也亮，就自己点出品
    const imgOk = photoCount() >= wantImg;
    if (!imgOk) tip = `<b style="color:#c00">图片少了 ${wantImg - photoCount()} 张（应该 ${wantImg} 张）</b>。` + tip;
    if (t.auto && !m.dry && imgOk && btnOn() && catOk && fshipOk && titleEl()?.value === t.title) {
      banner(`<b>Yahoo!フリマ 全自动</b> ${m.i + 1}/${m.tasks.length}：检查无误，${'几秒后'}自动点「出品する」…`);
      await sleep(rand(2000, 4000));
      if (btnOn() && isMine()) { listBtn().click(); toast('已自动点出品，等待完成…', '#090'); }
    } else {
      if (t.auto && !m.dry) tip = '<b style="color:#c00">全自动检查没通过，退回半自动。</b> ' + tip;
      banner(tip);
    }
    // 「再试一次」：重新像真人一样输入价格
    const bb = document.getElementById('mbr-banner');
    if (bb && !m.dry) {
      const retry = document.createElement('button');
      retry.textContent = '再试一次';
      retry.style.cssText = 'padding:6px 12px;border:none;border-radius:6px;background:#06c;color:#fff;cursor:pointer';
      retry.onclick = async () => {
        await typeLikeHuman(priceEl(), t.price || priceEl()?.value || '');
        await sleep(800);
        const e2 = btnOn() ? [] : emptyRequired();
        retry.textContent = btnOn() ? '按钮已亮 ✓' : '还是灰' + (e2.length ? '：' + e2.join('、') : '');
      };
      bb.insertBefore(retry, bb.querySelector('#mbr-skip'));
    }
    toast(catOk ? '已填好，等你确认出品' : '请选类别后出品', '#f60');

    // 等你点出品：离开 /item/add 视为成功
    const start = location.href;
    // 只认明确的完成：页面出现「出品しました/出品が完了」，或者跳到了完成页 / 新商品页。点了别的链接不算
    const fleaDone = () => /出品が完了|出品しました|出品手続きが完了/.test(document.body.innerText.slice(0, 3000))
      || (location.href !== start && (/complete|done|finish|success/i.test(location.pathname) || /^\/item\/[a-z]\d{5,}/.test(location.pathname)));
    const done = await waitFor(fleaDone, 3600 * 1000, 1000);
    if (done) { taskDone('Yahoo!フリマ 出品成功'); document.getElementById('mbr-banner')?.remove(); toast('出品成功', '#090'); closeSoon(); }
  }

  // ============ ヤフオク 出品页（半自动） ============
  async function aucPage() {
    const ct = await curTask('a');
    if (!ct) return;
    watchBackground('ヤフオク 出品页');
    const { m, t } = ct;
    const p = location.pathname;
    const acat = t.cat ?? m.cat?.auc ?? '';
    const aL = acat.startsWith('LA:') ? { id: acat.slice(3).split('|')[0], name: acat.slice(3).split('|').slice(1).join('|') } : null;
    const want = aL ? (aL.name || '学过的类别') : acat ? (AUC_CATS[acat] || '') : '';
    if (!want || (aL && m.cat?.vague)) t.auto = false;   // 非乒乓球：类别要你手动选，不自动出品   // 例：'卓球 > ラバー'

    // 完成页
    if (/完了/.test(document.title) || /出品が完了|出品しました/.test(document.body.innerText.slice(0, 3000))) {
      taskDone('ヤフオク 出品成功');
      toast('ヤフオク 出品成功', '#090');
      closeSoon();
      return;
    }

    // 类别选择页：在单选列表里找到要的类别，勾上，点「このカテゴリに出品」
    if (/topsubmit|category/i.test(p + location.search) || /カテゴリ選択/.test(document.title)) {
      if (!want) return;
      // 只自动选一次。之后你自己再进类别页改别的，脚本不再插手
      if (sessionStorage.getItem('mbr_auc_cat_done_' + m.ts)) { toast('类别请自己选（脚本不再自动选）', '#888'); return; }
      const wantId = aL ? String(aL.id) : AUC_CAT_IDS[acat] || '';
      const rowText = r => { let el = r; while (el && el.textContent.replace(/\s+/g, '').length < 10) el = el.parentElement; return (el?.textContent || '').normalize('NFKC').replace(/\s+/g, ' ').trim(); };
      const findRadio = () => {
        const radios = [...document.querySelectorAll('input[type=radio][name="category"]')];
        // 先按类别编号找，找不到再按文字找
        return radios.find(r => wantId && r.value === wantId) || radios.find(r => {
          const row = rowText(r), i = row.indexOf(want);
          if (i < 0) return false;
          const after = row.slice(i + want.length).trim();
          return after === '' || after.startsWith('(');   // 防止匹配到更深一层
        });
      };
      let r = await waitFor(findRadio, 6000);
      if (!r) {
        // 搜索结果里没有，就去「履歴から選択する」
        const tab = [...document.querySelectorAll('a,li,span,div')].find(e => e.childElementCount === 0 && e.textContent.trim() === '履歴から選択する');
        if (tab) { (tab.closest('a,li') || tab).click(); await sleep(1500); r = await waitFor(findRadio, 8000); }
      }
      if (!r) { banner(`<b>ヤフオク 类别</b>：没自动找到「${want}」，请手动选，然后点「このカテゴリに出品」。`); return; }
      r.click();
      await sleep(rand(600, 1200));
      const go = await waitFor(() => [...document.querySelectorAll('input[type=submit],input[type=button],button,a')].find(b => /このカテゴリに出品/.test(b.value || b.textContent) && !b.disabled), 5000);
      if (go) { sessionStorage.setItem('mbr_auc_cat_done_' + m.ts, '1'); toast(`已选类别「${want}」`, '#090'); go.click(); }
      else banner(`<b>ヤフオク 类别</b>：已勾「${want}」，请点「このカテゴリに出品」。`);
      return;
    }

    // 确认页
    if (/確認/.test(document.title) && !/submit$/.test(p)) {
      if (/開始価格/.test(document.body.innerText) && !/定額/.test(document.body.innerText)) {
        return banner('<b style="color:#c00">确认页显示是「オークション」（開始価格）</b>，脚本不会点出品。请点「修正する」改成「定額」，或点「跳过这件」。');
      }
      if (t.auto && !m.dry) {
        banner(`<b>ヤフオク 全自动</b>（确认页）：自动点「出品する」…`);
        await sleep(rand(2000, 4000));
        const go = [...document.querySelectorAll('button,input[type=submit],input[type=button],a')]
          .find(b => /出品する/.test(b.value || b.textContent) && !/修正/.test(b.value || b.textContent) && !b.disabled);
        if (go && isMine()) { go.click(); return; }
      }
      banner(m.dry
        ? '<b>试运行</b>（ヤフオク 确认页）：<b>不要点出品</b>，点「跳过这件」继续。'
        : '<b>ヤフオク 确认页</b>：内容没问题就点「<b>出品する</b>」。');
      return;   // 点了出品会跳到完成页，那边再处理
    }

    // 输入页
    if (!/\/sell\/jp\/show\/submit/.test(p)) return;
    const titleEl = () => document.getElementById('fleaTitleForm') || document.querySelector('input[name="Title"]');
    const priceEl = () => document.getElementById('auc_BidOrBuyPrice_buynow') || document.querySelector('input[name="BidOrBuyPrice"]');
    const catVal = () => document.querySelector('input[name="category"]')?.value;
    const imgCount = () => [...document.querySelectorAll('img')].filter(i => i.naturalWidth > 40 && /auctions|yimg|blob:|data:image/.test(i.src) && i.closest('form')).length;

    if (!await waitFor(() => titleEl() && document.getElementById('acMdCateChange'), 30000)) return;
    await sleep(1500);

    // 先选类别（空白页直接去类别页，选完回来这个函数会再跑一次，再填内容）
    if ((!catVal() || catVal() === '0') && want && !sessionStorage.getItem('mbr_auc_cat_tried_' + m.ts)) {
      sessionStorage.setItem('mbr_auc_cat_tried_' + m.ts, '1');
      toast(`先去选类别「${want}」…`, '#c90');
      await sleep(800);
      document.getElementById('acMdCateChange').click();
      return;
    }

    // ---- 自己填表（不靠插件）----
    const src = m.src;
    const sayA = x => toast(x, '#c90');
    // 1. 图片：放进上传框
    let wantImgA = 0;
    const aucImgCount = () => { let n = 0; for (let i = 1; i <= 20; i++) if (document.getElementById('auc_image_fullpath' + i)?.value) n++; return n; };
    if (!document.getElementById('auc_image_fullpath1')?.value) {
      sayA('下载图片…');
      const files = await downloadImages(src, sayA);
      if (!files.length || files.err) return banner(`<b style="color:#c00">${files.err || '图片下载失败'}</b>，图不齐，没有自动出品。请手动加图片后自己点「確認する」，或点「跳过这件」。`);
      wantImgA = files.length;
      const inp = document.getElementById('selectFileMultiple');
      if (files.length && inp) {
        const dt = new DataTransfer();
        files.forEach(f => dt.items.add(f));
        inp.files = dt.files;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        sayA('上传图片…');
        await waitFor(() => document.getElementById('auc_image_fullpath' + files.length)?.value, 40000);
      }
    }
    // 2. 说明：写进编辑器（iframe），隐藏字段也写上
    {
      const text = t.desc != null ? t.desc : src.desc;
      const html = text.split('\n').map(l => l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('<br>');
      const fr = document.getElementById('rteEditorComposition0');
      if (fr?.contentDocument?.body) {
        fr.contentDocument.body.innerHTML = html;
        fr.contentDocument.body.dispatchEvent(new Event('input', { bubbles: true }));
        fr.contentDocument.body.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
      }
      const hid = document.querySelector('input[name="Description"]');
      if (hid) hid.value = html;
    }
    // 3. 状态、发货地、运费负担、发货天数
    const setSelA = (sel, val) => { const el = document.querySelector(sel); if (!el || val == null) return; el.value = val; el.dispatchEvent(new Event('change', { bubbles: true })); };
    const IST = { '新品、未使用': 'new', '未使用に近い': 'used10', '目立った傷や汚れなし': 'used20', 'やや傷や汚れあり': 'used40', '傷や汚れあり': 'used60', '全体的に状態が悪い': 'used80' };
    setSelA('select[name="istatus"]', IST[t.cond || src.cond] || 'new');
    { const el = document.querySelector('select[name="loc_cd"]'); const o = el && [...el.options].find(x => x.text.trim() === src.area); if (o) setSelA('select[name="loc_cd"]', o.value); }
    setSelA('#auc_shipping_who', /着払い/.test(src.payer || '') ? 'buyer' : 'seller');
    setSelA('select[name="shipschedule"]', { '1': '1', '2': '7', '4': '2' }[(src.days || '1')[0]] || '1');
    // 4. 标题、价格
    await touchSet(titleEl(), t.title);
    // 販売形式：一律强制「定額」，不用拍卖。切不过来就停下提示，绝不按拍卖出品
    {
      const labOf = r => (r.closest('label')?.textContent || (r.id && document.querySelector(`label[for="${r.id}"]`)?.textContent) || r.parentElement?.textContent || '').replace(/\s+/g, '');
      const isFixed = () => !!document.getElementById('auc_BidOrBuyPrice_buynow') && !document.querySelector('input[name="StartPrice"]:not([type=hidden])')?.offsetParent;
      for (let k = 0; k < 3 && !isFixed(); k++) {
        const r = [...document.querySelectorAll('input[type=radio]')].find(x => /^定額/.test(labOf(x)) || /定額/.test(labOf(x)) && !/オークション/.test(labOf(x)));
        const el = r || [...document.querySelectorAll('label,button,a,li,span,div')].filter(e => e.offsetParent && /^定額/.test(e.textContent.trim()) && e.textContent.trim().length < 12).pop();
        if (!el) break;
        sayA('販売形式改回「定額」…');
        el.click(); if (r) r.dispatchEvent(new Event('change', { bubbles: true }));
        await waitFor(isFixed, 5000);
      }
      if (!isFixed()) return banner('<b style="color:#c00">販売形式是「オークション」，没能自动改回「定額」</b>。脚本不会按拍卖出品。请手动把販売形式选成「<b>定額</b>」后刷新这页，或点「跳过这件」。');
    }
    if (t.price && priceEl()) await touchSet(priceEl(), t.price);

    // 配送方法：按弹窗里选的勾上（其他已勾的保留）
    let shipTxt = '';
    const shipId = t.ship || m.cat?.ship;
    const cb = shipId && document.getElementById(shipId);
    if (cb) {
      if (!cb.checked) cb.click();
      shipTxt = (cb.closest('label,li,div')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    }

    // 结束日期：选最晚的一天，小时不动
    const ymd = document.getElementById('ClosingYMD') || document.querySelector('select[name="ClosingYMD"]');
    let endTxt = '';
    if (ymd && ymd.options.length) {
      const last = ymd.options[ymd.options.length - 1];
      if (ymd.value !== last.value) {
        ymd.value = last.value;
        ymd.dispatchEvent(new Event('change', { bubbles: true }));
      }
      endTxt = last.textContent.trim();
    }

    // 清空「メーカー・ブランド」（会被自动填上不对的品牌，而且填得很慢）
    const brandFilled = () => !!(document.getElementById('brand_line_text')?.value || document.getElementById('brand_line_id')?.value);
    const clearBrand = () => {
      ['brand_line_text', 'series_line_text_1'].forEach(id => { const e = document.getElementById(id); if (e && e.value) nativeSet(e, ''); });
      ['brand_line_id', 'brand_line_id_1', 'brand_line_id_2'].forEach(id => { const e = document.getElementById(id); if (e) e.value = ''; });
    };
    toast('等品牌栏填完再清空…', '#c90');
    await waitFor(brandFilled, 8000);           // 最多等 8 秒让它填进来，没填就直接往下走
    let brandCleared = false;
    if (brandFilled()) {
      for (let k = 0; k < 3; k++) {             // 清完 3 秒后再看，又被填回来就再清
        if (brandFilled()) { clearBrand(); brandCleared = true; }
        await sleep(3000);
      }
    }

    // 插件填得慢，可能把前面勾的配送清掉：这里再确认一次
    const shipIds = Object.keys(AUC_SHIPS);
    if (shipId) {
      for (const id of shipIds) {
        const c = document.getElementById(id);
        if (!c) continue;
        if (id === shipId && !c.checked) c.click();
        if (id !== shipId && c.checked) c.click();
      }
      const c = document.getElementById(shipId);
      shipTxt = c && c.checked ? AUC_SHIPS[shipId] : '';
    }

    const catOk = catVal() && catVal() !== '0';
    banner(m.dry
      ? `<b>试运行</b>（ヤフオク）：标题「${t.title}」价格 ${t.price}。检查完<b>不要出品</b>，点「跳过这件」继续。`
      : `<b>ヤフオク</b> ${m.i + 1}/${m.tasks.length}：标题、价格已填${catOk ? '，类别已选' : '，<b style="color:#c00">类别没选上，请点「選択する」</b>'}${shipTxt ? '，<b style="color:#c00">配送「' + shipTxt + '」请核对</b>' : '，<b style="color:#c00">配送没勾上，请手动勾</b>'}${endTxt ? '，结束 ' + endTxt : ''}${brandCleared ? '，品牌已清空' : ''}。
         检查后点「<b>確認する</b>」，再在确认页点「<b>出品する</b>」。`);
    toast('等你确认', '#c90');
    // 全自动：类别、配送、标题都对，就点「確認する」
    const imgOkA = aucImgCount() >= wantImgA;
    if (t.auto && !m.dry && imgOkA && catOk && shipTxt && titleEl()?.value === t.title) {
      banner(`<b>ヤフオク 全自动</b> ${m.i + 1}/${m.tasks.length}：检查无误，自动点「確認する」…`);
      await sleep(rand(2000, 4000));
      const go = document.getElementById('submit_form_btn');
      if (go && isMine()) go.click();
    } else if (t.auto && !m.dry) {
      toast(imgOkA ? '全自动检查没通过，退回半自动，请看提示条' : `图片少了 ${wantImgA - aucImgCount()} 张，没有自动出品，请检查`, '#c00');
    }
  }

  // ============ 管理面板 ============
  const DB = 'mbr_items';           // { items: [...], at: timestamp }
  const QUEUE = 'mbr_queue';        // { op, ids:[], i, running, log:[] }

  function ageDays(txt) {
    const dm = (txt || '').match(/(\d{4})[\/年.-](\d{1,2})[\/月.-](\d{1,2})/);
    if (dm) return Math.floor((Date.now() - new Date(+dm[1], dm[2] - 1, +dm[3])) / 864e5);
    if (/半年以上前/.test(txt || '')) return 180;   // 煤炉超过半年不再显示数字
    const m = (txt || '').match(/(\d+)\s*(分|時間|日|か月|ヶ月|年)(以上)?前/);
    if (!m) return null;
    const n = +m[1];
    return { '分': 0, '時間': 0, '日': n, 'か月': n * 30, 'ヶ月': n * 30, '年': n * 365 }[m[2]];
  }

  async function loadAllIn(url, onProgress, maxRows = Infinity) {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:-5000px;top:0;width:1200px;height:900px';
    f.src = url;
    document.body.appendChild(f);
    await new Promise(r => f.onload = r);
    const d = () => f.contentDocument;
    await waitFor(() => d().querySelector('a[href*="/item/"], a[href*="/transaction/"]'), 20000);
    let prev = -1, same = 0;
    for (let k = 0; k < 400; k++) {
      const n = d().querySelectorAll('a[href*="/item/"], a[href*="/transaction/"]').length;
      onProgress(n);
      const more = btnByText(/もっと見る/, d());
      if (more) { more.click(); same = 0; }
      if (n === prev) same++; else same = 0;
      prev = n;
      if (!more && same >= 3) break;
      if (n >= maxRows) break;
      await sleep(1200);
    }
    const links = [...d().querySelectorAll('a[href*="/item/"], a[href*="/transaction/"]')];
    const rows = links.map(a => {
      const lines = a.innerText.split('\n').map(s => s.trim()).filter(Boolean);
      const txt = lines.join(' ');
      const id = a.href.split('/').filter(Boolean).pop().split('?')[0];
      // 卡片上的顺序：¥ / 价格 / 赞 / 评论 / 浏览。按位置读，不能在整段文字里找「三个连着的数字」：
      // 价格低于 1000 円（没有逗号）时会把价格当成赞数
      const yi = lines.findIndex(l => l === '¥' || /^¥\s*[\d,]+$/.test(l));
      const priceLine = yi >= 0 ? (/\d/.test(lines[yi]) ? lines[yi] : lines[yi + 1]) : '';
      const price = (priceLine.match(/[\d,]+/) || [])[0] || (txt.match(/¥\s*([\d,]+)/) || [])[1];
      const after = yi >= 0 ? lines.slice(yi + (/\d/.test(lines[yi]) ? 1 : 2)).filter(l => /^\d+$/.test(l)).slice(0, 3) : [];
      const nums = after.length === 3 ? [null, ...after] : [];
      const upd = (txt.match(/半年以上前|\d+\s*(分|時間|日|か月|ヶ月|年)(以上)?前|\d{4}[\/年.-]\d{1,2}[\/月.-]\d{1,2}日?/) || [''])[0];
      const img = a.querySelector('img');
      return {
        id, title: lines[0] || '',
        status: /\/transaction\//.test(a.href) ? 'sold' : (/公開停止中/.test(txt) ? 'stopped' : 'public'),
        likes: nums[1] ? +nums[1] : null, comments: nums[2] ? +nums[2] : null, views: nums[3] ? +nums[3] : null,
        price: price ? +price.replace(/,/g, '') : null,
        upd, days: ageDays(upd), thumb: img ? img.src : '',
      };
    });
    f.remove();
    return rows;
  }

  function openPanel() {
    if (document.getElementById('mbr-panel')) return;
    const P = document.createElement('div');
    P.id = 'mbr-panel';
    P.style.cssText = 'position:fixed;inset:0;z-index:2147483640;background:#fff;color:#222;font-size:16px;display:flex;flex-direction:column;font-family:sans-serif';
    const ip = 'padding:6px 8px;border:1px solid #bbb;border-radius:6px;font-size:16px';
    const bt = (bg = '#fff', fg = '#222') => `padding:7px 14px;border:1px solid #bbb;border-radius:6px;background:${bg};color:${fg};cursor:pointer;font-size:15px`;
    P.innerHTML = `
      <style>
        #mbr-panel input[type=checkbox]{width:20px;height:20px;vertical-align:middle;cursor:pointer}
        #mbr-panel label{cursor:pointer}
        #mbr-panel tbody tr{cursor:pointer}
        #mbr-panel tbody tr:hover{background:#f5f8ff}
        #mbr-panel tbody tr.on{background:#ffe9a8 !important;outline:2px solid #f0b400;outline-offset:-2px}
        #mbr-panel th.sort{cursor:pointer;user-select:none;color:#06c}
        #mbr-panel th{padding:8px;font-size:15px}
      </style>
      <div style="display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid #ddd;flex-wrap:wrap">
        <b style="font-size:15px">メルカリ助手<span style="color:#999;font-weight:normal;font-size:13px">${typeof GM_info !== 'undefined' ? ' v' + GM_info.script.version : ''}</span></b>
        <button id="mp-quick" style="${bt('#06c', '#fff')}">快速刷新（最近300条）</button>
        <button id="mp-scan" style="${bt()}">全量抓取（约15-20分钟）</button>
        <button id="mp-watch" style="${bt('#c50', '#fff')}">找出卖断货的和卖不动的</button>
        <button id="mp-special" style="${bt('#7a3', '#fff')}">特殊功能 ▾</button>
        <span style="display:none"><button id="mp-ana"></button><button id="mp-csv"></button><button id="mp-fix"></button></span>
        <span id="mp-at" style="color:#666"></span>
        <span id="mp-stale" style="display:none;background:#e00;color:#fff;font-weight:bold;padding:3px 10px;border-radius:4px"></span>
        <span style="flex:1"></span>
        <button id="mp-close" style="${bt()}">关闭</button>
      </div>
      <div style="display:flex;gap:10px;align-items:center;padding:8px 12px;border-bottom:1px solid #eee;flex-wrap:wrap">
        <input id="mp-kw" placeholder="标题关键词" style="${ip};width:180px">
        <label><input type="checkbox" class="mp-st" value="public" checked> 出品中</label>
        <label><input type="checkbox" class="mp-st" value="stopped" checked> 停止中</label>
        <label><input type="checkbox" class="mp-st" value="sold"> 已售出</label>
        <label title="煤炉显示的最后更新时间，不是出品日期">最后更新 ≥ <input id="mp-days" type="number" min="0" style="${ip};width:60px"> 天前</label>
        <label><input type="checkbox" id="mp-dup"> 只看重复</label>
        <span id="mp-count" style="color:#666"></span>
      </div>
      <div style="display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid #eee;flex-wrap:wrap">
        <label><input type="checkbox" id="mp-all"> 全选（当前筛选）</label> <button id="mp-add50" title="从最后勾选的那件的下一件开始，往下再勾 50 件" style="padding:3px 10px;border:1px solid #888;border-radius:4px;background:#fff;cursor:pointer">+50</button>
        <span id="mp-sel">已选 0</span>
        <button id="mp-relist" style="${bt('#e33', '#fff')}">批量再出品（停旧）</button>
        <button id="mp-delstop" style="${bt('#555', '#fff')}">删除停止中</button>
        <button id="mp-delsold" style="${bt('#555', '#fff')}">删除已售出</button>
        <span style="flex:1"></span>
        <span id="mp-q" style="color:#06c"></span>
        <span title="批量再出品、修复等每件之间等多久（随机取这个范围）。太短容易被当成异常操作，建议不低于 10 秒" style="font-size:14px">间隔 <input id="mp-g1" type="number" min="5" style="width:52px;${ip}">~<input id="mp-g2" type="number" min="5" style="width:52px;${ip}"> 秒</span>
        <button id="mp-qstop" style="${bt()}">暂停队列</button>
        <button id="mp-qgo" style="${bt()}">继续队列</button>
      </div>
      <div style="display:flex;flex:1;min-height:0">
        <div id="mp-list" style="flex:1;overflow:auto"></div>
        <div id="mp-log" style="width:340px;border-left:1px solid #ddd;overflow:auto;padding:8px 10px;font-size:14px;line-height:1.5;white-space:pre-wrap;background:#fafafa"></div>
      </div>`;
    document.body.appendChild(P);
    const $ = id => P.querySelector('#' + id);
    const selected = new Set();
    let view = [];
    let sortKey = null, sortDir = 1;   // null = 抓取顺序（更新新→旧）

    const data = () => GM_getValue(DB, { items: [], at: 0 });

    function render() {
      const { items, at } = data();
      const mins = at ? Math.floor((Date.now() - at) / 60e3) : 0;
      const st = $('mp-stale');
      if (at && mins >= 10) { st.style.display = ''; st.textContent = `⚠ 数据是 ${mins >= 120 ? Math.floor(mins / 60) + ' 小时' : mins + ' 分钟'}前的，建议重新抓取`; }
      else st.style.display = 'none';
      $('mp-at').textContent = at ? `共 ${items.length} 条（${new Date(at).toLocaleString()} 抓取）` : '还没有抓取';
      const kw = norm($('mp-kw').value).toLowerCase();
      const sts = [...P.querySelectorAll('.mp-st:checked')].map(c => c.value);
      const days = parseInt($('mp-days').value, 10);
      const groups = {};
      items.forEach(r => { const k = baseTitle(r.title); groups[k] = (groups[k] || 0) + 1; });
      view = items.filter(r =>
        sts.includes(r.status) &&
        (!kw || norm(r.title).toLowerCase().includes(kw)) &&
        (isNaN(days) || (r.days != null && r.days >= days)) &&
        (!$('mp-dup').checked || groups[baseTitle(r.title)] > 1));
      $('mp-count').textContent = `显示 ${view.length} 条`;
      if (sortKey) {
        const idx = new Map(items.map((r, i) => [r.id, i]));
        const val = r => sortKey === 'upd' ? (r.days ?? 99999) : r[sortKey];
        view = [...view].sort((a, b) => {
          const va = val(a), vb = val(b);
          if (va == null && vb == null) return idx.get(a.id) - idx.get(b.id);
          if (va == null) return 1;
          if (vb == null) return -1;
          return (va - vb) * sortDir || (idx.get(a.id) - idx.get(b.id)) * sortDir;
        });
      }
      const label = { public: '<span style="color:#090">出品中</span>', stopped: '<span style="color:#c60">停止中</span>', sold: '<span style="color:#888">已售出</span>' };
      const td = 'padding:8px 10px';
      const rowsHtml = view.slice(0, 3000).map(r => `
        <tr data-id="${r.id}" class="${selected.has(r.id) ? 'on' : ''}" style="border-bottom:1px solid #eee">
          <td style="${td}"><input type="checkbox" class="mp-ck" ${selected.has(r.id) ? 'checked' : ''}></td>
          <td style="padding:4px"><img src="https://static.mercdn.net/thumb/item/webp/${r.id}_1.jpg" loading="lazy" referrerpolicy="no-referrer" style="width:60px;height:60px;object-fit:cover;border-radius:6px;display:block"></td>
          <td style="${td}"><a href="/${r.status === 'sold' ? 'transaction' : 'item'}/${r.id}" target="_blank" style="color:#222;text-decoration:none">${r.title.replace(/</g, '&lt;')}</a></td>
          <td style="${td};white-space:nowrap;font-weight:bold">${label[r.status]}</td>
          <td style="${td};text-align:right">${r.price != null ? '¥' + r.price.toLocaleString() : ''}</td>
          <td style="${td};text-align:right">${r.views ?? ''}</td>
          <td style="${td};text-align:right">${r.likes ?? ''}</td>
          <td style="${td};white-space:nowrap;color:#555">${r.upd}</td>
        </tr>`).join('');
      const arrow = k => sortKey === k ? (sortDir > 0 ? ' ▲' : ' ▼') : ' ⇅';
      $('mp-list').innerHTML = `<table style="width:100%;border-collapse:collapse">
        <thead style="position:sticky;top:0;background:#f0f0f0;z-index:1"><tr>
          <th></th><th></th><th style="text-align:left">标题</th><th>状态</th>
          <th class="sort" data-k="price">价格${arrow('price')}</th>
          <th class="sort" data-k="views">浏览${arrow('views')}</th>
          <th class="sort" data-k="likes">赞${arrow('likes')}</th>
          <th class="sort" data-k="upd" title="煤炉显示的最后更新时间（改价、编辑、再出品都会刷新），不是出品日期">最后更新${sortKey === 'upd' ? (sortDir < 0 ? ' ▼ 旧→新' : ' ▲ 新→旧') : ' ⇅'}</th>
        </tr></thead><tbody>${rowsHtml}</tbody></table>`;
      updSel();
    }

    // 点表头排序：第一次升序（更新=最旧的在前），再点降序，第三次恢复原顺序
    $('mp-list').addEventListener('click', e => {
      const th = e.target.closest('th.sort');
      if (th) {
        const k = th.dataset.k;
        if (sortKey !== k) { sortKey = k; sortDir = k === 'upd' ? -1 : 1; }
        else if (sortDir === (k === 'upd' ? -1 : 1)) sortDir = -sortDir;
        else sortKey = null;
        render();
        return;
      }
      // 点整行任意位置 = 勾选/取消（点标题链接除外）
      const tr = e.target.closest('tbody tr');
      if (!tr || e.target.closest('a') || e.target.classList.contains('mp-ck')) return;
      const ck = tr.querySelector('.mp-ck');
      ck.checked = !ck.checked;
      ck.dispatchEvent(new Event('change', { bubbles: true }));
    });
    function updSel() { $('mp-sel').textContent = `已选 ${selected.size}`; }

    $('mp-list').addEventListener('change', e => {
      if (!e.target.classList.contains('mp-ck')) return;
      const id = e.target.closest('tr').dataset.id;
      e.target.checked ? selected.add(id) : selected.delete(id);
      e.target.closest('tr').classList.toggle('on', e.target.checked);
      updSel();
    });
    // +50：从当前列表里最后勾选的那件的下一件开始，往下勾 50 件
    $('mp-add50').onclick = () => {
      let last = -1;
      view.forEach((r, i) => { if (selected.has(r.id)) last = i; });
      view.slice(last + 1, last + 51).forEach(r => selected.add(r.id));
      render();
    };
    $('mp-all').onchange = e => { view.forEach(r => e.target.checked ? selected.add(r.id) : selected.delete(r.id)); render(); };
    ['mp-kw', 'mp-days'].forEach(i => $(i).addEventListener('input', render));
    // 切换状态时清空勾选，避免之前在别的状态下勾的商品被一起操作
    P.querySelectorAll('.mp-st').forEach(c => c.addEventListener('change', () => { selected.clear(); render(); }));
    $('mp-dup').addEventListener('change', render);
    $('mp-close').onclick = () => P.remove();

    async function scan(full) {
      $('mp-scan').disabled = $('mp-quick').disabled = true;
      const max = full ? Infinity : 300;
      try {
        const a = await loadAllIn('/mypage/listings', n => $('mp-at').textContent = `抓取出品中/停止中… ${n}`, max);
        const b = await loadAllIn('/mypage/listings/completed', n => $('mp-at').textContent = `抓取已售出… ${n}`, max);
        const fresh = new Map();
        [...a, ...b].forEach(r => { if (!fresh.has(r.id)) fresh.set(r.id, r); });
        let items;
        if (full) items = [...fresh.values()];
        else {
          // 合并：新抓到的覆盖旧的，放在前面
          const old = data().items.filter(r => !fresh.has(r.id));
          items = [...fresh.values(), ...old];
        }
        GM_setValue(DB, { items, at: Date.now() });
        const c = s => items.filter(r => r.status === s).length;
        log(`${full ? '全量抓取' : '快速刷新'}完成：出品中 ${c('public')}，停止中 ${c('stopped')}，已售出 ${c('sold')}`);
      } catch (e) { log('抓取出错：' + e.message); }
      $('mp-scan').disabled = $('mp-quick').disabled = false;
      render();
    }
    $('mp-scan').onclick = () => scan(true);
    $('mp-quick').onclick = () => scan(false);

    // ---- 队列 ----
    const getQ = () => GM_getValue(QUEUE, null);
    const setQ = q => GM_setValue(QUEUE, q);
    function log(s) {
      const el = $('mp-log');
      el.textContent = `${new Date().toLocaleTimeString()} ${s}\n` + el.textContent;
    }
    function showQ() {
      const q = getQ();
      $('mp-q').textContent = q ? `${q.label}：${q.i}/${q.ids.length}${q.running ? '（运行中）' : '（已暂停）'}` : '';
    }

    function enqueue(op, label, filterFn) {
      const { items } = data();
      const map = Object.fromEntries(items.map(r => [r.id, r]));
      const ids = [...selected].filter(id => map[id] && filterFn(map[id]));
      const skipped = selected.size - ids.length;
      if (!ids.length) return alert('选中的商品里没有可以执行这个操作的。');
      const cur = getQ();
      if (cur && cur.running) return alert('还有队列在运行，先暂停或等它结束。');
      if (op === 'relist') {
        const mm = GM_getValue(MKEY, null);
        const busy = mm && (mm.phase === 'run' || mm.phase === 'wait') && mm.ts && Date.now() - mm.ts < 60 * 60e3 &&
          mm.tasks.slice(mm.i).some(t => t.plat === 'm');
        if (busy && !confirm('「多平台出品」正在往煤炉出品。\n两边都要打开煤炉出品页，同时跑可能把商品填错。\n建议等它结束。仍要开始吗？')) return;
      }
      const warn = op === 'relist' ? '' : '\n删除后不能恢复。';
      if (!confirm(`${label}：${ids.length} 件${skipped ? `（${skipped} 件不符合条件已跳过）` : ''}。${warn}\n确定开始？`)) return;
      setQ({ op, label, ids, i: 0, running: true, ok: 0, ng: 0 });
      log(`开始 ${label}，共 ${ids.length} 件`);
      runQueue();
    }
    $('mp-relist').onclick = () => enqueue('relist', '批量再出品', r => r.status === 'public' || r.status === 'stopped');
    $('mp-delstop').onclick = () => enqueue('del-stopped', '删除停止中', r => r.status === 'stopped');
    $('mp-delsold').onclick = () => enqueue('del-sold', '删除已售出', r => r.status === 'sold');
    $('mp-qstop').onclick = () => { const q = getQ(); if (q) { setQ({ ...q, running: false }); log('已暂停'); showQ(); } };
    $('mp-qgo').onclick = () => { const q = getQ(); if (q && q.i < q.ids.length) { setQ({ ...q, running: true }); log('继续'); runQueue(); } };

    // 在隐藏 iframe 里打开编辑页，看是「出品を再開」（停止中）还是「一時停止」（出品中）
    // ============ 修复「再出品后图片变少」：先找出来让你核对，勾选后「用旧的重新出品 + 删掉图少的」 ============
    function headStatus(url) {
      return new Promise(res => {
        try { GM_xmlhttpRequest({ method: 'HEAD', url, timeout: 20000, onload: r => res(r.status), onerror: () => res(0), ontimeout: () => res(0) }); }
        catch (e) { res(0); }
      });
    }
    // 按编号 _1 _2 … 试，第一个取不到的编号前面就是张数；网络出错重试 3 次，还不行返回 null（查不准）
    async function countImgs(id) {
      let n = 0;
      for (let i = 1; i <= 20; i++) {
        let st = 0;
        // 用 webp 版地址试（HEAD 请求不可靠；小缩略图只有第 1 张）
        for (let k = 0; k < 3; k++) { st = (await fetchImgS(`https://static.mercdn.net/item/detail/webp/photos/${id}_${i}.jpg`)).status; if (st) break; await sleep(1000); }
        if (st === 200) n = i; else if (st === 404 || st === 403) break; else return null;
      }
      return n;
    }
    async function openFixDialog() {
      const items = data().items;
      if (!items.length) return alert('先「全量抓取」一次');
      const norm = t => String(t || '').trim();
      const stopped = items.filter(r => r.status === 'stopped');
      const byTitle = {};
      stopped.forEach(r => (byTitle[norm(r.title)] = byTitle[norm(r.title)] || { S: [], P: [] }).S.push(r));
      items.filter(r => r.status === 'public' && r.days != null && r.days <= 14 && byTitle[norm(r.title)]).forEach(r => byTitle[norm(r.title)].P.push(r));
      const groups = Object.entries(byTitle).filter(([, g]) => g.P.length);
      if (!groups.length) return alert('没找到「标题一样、新的在 14 天内出品、旧的停止中」的商品。');
      const W = document.createElement('div');
      W.id = 'mbr-fix';
      W.style.cssText = 'position:fixed;inset:24px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;font-size:14px;color:#222';
      W.innerHTML = `<div style="display:flex;gap:10px;align-items:center;padding:10px 12px;border-bottom:1px solid #ddd">
          <b style="font-size:17px">检查再出品图片</b><span id="fx-st" style="color:#666"></span><span style="flex:1"></span>
          <button id="fx-all" style="padding:6px 14px;border:1px solid #aaa;border-radius:6px;background:#fff;cursor:pointer">全选</button>
          <button id="fx-none" style="padding:6px 14px;border:1px solid #aaa;border-radius:6px;background:#fff;cursor:pointer">全不选</button>
          <button id="fx-go" disabled style="padding:6px 14px;border:none;border-radius:6px;background:#e33;color:#fff;cursor:pointer">执行已勾选的</button>
          <button id="fx-close" style="padding:6px 14px;border:1px solid #aaa;border-radius:6px;background:#fff;cursor:pointer">关闭</button></div>
        <div id="fx-body" style="flex:1;overflow:auto;padding:8px 12px"></div>`;
      document.body.appendChild(W);
      const $f = id => W.querySelector('#' + id);
      $f('fx-close').onclick = () => W.remove();
      // 1. 查张数（只查相关的商品）
      const ids = [...new Set(groups.flatMap(([, g]) => [...g.S, ...g.P].map(r => r.id)))];
      const cnt = {};
      for (let i = 0; i < ids.length; i++) {
        if (!document.getElementById('mbr-fix')) return;
        $f('fx-st').textContent = `查图片张数 ${i + 1}/${ids.length}…（只查不改）`;
        cnt[ids[i]] = await countImgs(ids[i]);
      }
      // 2. 主图指纹（用列表缩略图，判断是不是同一张照片）
      const hashes = GM_getValue(HKEY, {});
      for (let i = 0; i < ids.length; i++) {
        const r = items.find(x => x.id === ids[i]);
        if (r && thumbOf(r) && !hashes[r.id]) { $f('fx-st').textContent = `比对主图 ${i + 1}/${ids.length}…`; const h = await imgHash(thumbOf(r)); if (h) hashes[r.id] = h; }
      }
      GM_setValue(HKEY, hashes);
      const hv = id => hashes[id] ? [parseInt(hashes[id].slice(0, 8), 16), parseInt(hashes[id].slice(8), 16)] : null;
      const dist = (a, b) => { const x = hv(a), y = hv(b); return x && y ? hamming(x, y) : null; };
      // 同一对的判断：主图能比对就看主图；比对不了（缩略图取不到）就看时间——再出品时旧的是同一时刻停掉的，「最后更新」天数应该一样（差 ≤1 天）
      const it = id => items.find(x => x.id === id);
      const timeClose = (a, b) => { const x = it(a)?.days, y = it(b)?.days; return x != null && y != null && Math.abs(x - y) <= 1; };
      const same = (a, b) => { const d = dist(a, b); return d != null ? d <= 6 : timeClose(a, b); };
      // 诊断：每个候选（标题一样的 新↔旧）为什么配上 / 没配上
      const diag = [];
      groups.forEach(([, g]) => g.P.forEach(p => g.S.forEach(s => {
        const d = dist(s.id, p.id);
        const why = cnt[s.id] == null || cnt[p.id] == null ? '张数查不准' : d != null && d > 6 ? `主图不像（差 ${d}）` : d == null && !timeClose(s.id, p.id) ? '没有主图，时间也对不上' : cnt[p.id] >= cnt[s.id] ? '张数没变少' : '✓ 配上' + (d == null ? '（按时间）' : '');
        diag.push(`旧 ${s.id}（${cnt[s.id]}张）↔ 新 ${p.id}（${cnt[p.id]}张）：${why}`);
      })));
      // 3. 配对：标题一样 + 主图同一张；一对一才自动配，分不清的列为「需要手动确认」
      const one = [], fewer = [], manual = [];
      groups.forEach(([, g]) => {
        g.P.forEach(p => {
          const cand = g.S.filter(s => same(s.id, p.id) && cnt[s.id] != null && cnt[p.id] != null && cnt[p.id] < cnt[s.id]);
          if (!cand.length) return;
          const pClaims = g.P.filter(p2 => p2 !== p && cand.some(s => same(s.id, p2.id) && cnt[p2.id] != null && cnt[p2.id] < cnt[s.id]));
          const row = { s: cand[0], p };
          if (cand.length > 1 || pClaims.length) manual.push({ s: cand, p });
          else (cnt[p.id] === 1 ? one : fewer).push(row);
        });
      });
      const unknown = ids.filter(id => cnt[id] == null).length;
      $f('fx-st').textContent = `只剩 1 张：${one.length} 对｜少了几张：${fewer.length} 对｜需要手动确认：${manual.length}${unknown ? `｜张数查不准 ${unknown} 件（已排除）` : ''}`;
      const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const cell = r => `<td style="padding:4px"><img src="${thumbOf(r)}" style="width:48px;height:48px;object-fit:cover"></td>
        <td style="padding:4px"><a href="/item/${r.id}" target="_blank" style="color:#222">${esc(r.title)}</a><br><span style="color:#888">${r.id}・${esc(r.upd || '')}</span></td>
        <td style="padding:4px;text-align:center;font-weight:bold">${cnt[r.id]} 张</td>`;
      const table = (rows, label) => !rows.length ? '' : `<h3 style="margin:14px 0 6px">${label}（${rows.length}）</h3>
        <table style="width:100%;border-collapse:collapse"><tr style="background:#f0f0f0"><th></th><th colspan="3">旧的（停止中，用它重新出品）</th><th colspan="3">新的（出品中，图少了，会删掉）</th></tr>
        ${rows.map(x => `<tr style="border-bottom:1px solid #eee"><td><input type="checkbox" class="fx-c" data-s="${x.s.id}" data-p="${x.p.id}"></td>${cell(x.s)}${cell(x.p)}</tr>`).join('')}</table>`;
      $f('fx-body').innerHTML = `<div style="color:#666">请一对一对核对（点标题打开商品页看），对的勾上，最后点右上角「执行已勾选的」。默认都不勾。<br>
        执行时每一对：先用旧的重新出品一件（图片齐全），<b>成功后</b>才删掉图少的那件；重新出品失败就不删。</div>`
        + table(one, '只剩 1 张') + table(fewer, '少了几张（不是 1 张）')
        + `<details style="margin-top:16px"><summary style="cursor:pointer;color:#06c">诊断（${typeof GM_info !== 'undefined' ? GM_info.script.version : ''}）：候选 ${diag.length} 对，点开看每一对的情况</summary><pre style="font-size:12px;white-space:pre-wrap">${esc(diag.slice(0, 300).join('\n'))}</pre></details>`
        + (manual.length ? `<h3 style="margin:14px 0 6px">需要手动确认（${manual.length}）：同一个标题、同一张照片有好几件，分不清是哪一对，不自动处理</h3>`
          + manual.map(x => `<div>新的 <a href="/item/${x.p.id}" target="_blank">${esc(x.p.title)}</a>（${cnt[x.p.id]} 张）↔ 可能的旧的：${x.s.map(s => `<a href="/item/${s.id}" target="_blank">${s.id}</a>（${cnt[s.id]} 张）`).join('、')}</div>`).join('') : '');
      const upd = () => { const n = W.querySelectorAll('.fx-c:checked').length; $f('fx-go').disabled = !n; $f('fx-go').textContent = `执行已勾选的（${n} 对）`; };
      W.addEventListener('change', upd); upd();
      $f('fx-all').onclick = () => { W.querySelectorAll('.fx-c').forEach(c => { c.checked = true; }); upd(); };
      $f('fx-none').onclick = () => { W.querySelectorAll('.fx-c').forEach(c => { c.checked = false; }); upd(); };
      $f('fx-go').onclick = () => {
        const sel = [...W.querySelectorAll('.fx-c:checked')].map(c => [c.dataset.s, c.dataset.p]);
        if (!sel.length) return;
        if (getQ()?.running) return alert('还有队列在运行，先暂停或等它结束。');
        if (!confirm(`执行 ${sel.length} 对：\n每一对先用旧的重新出品（图片齐全），成功后删掉图少的那件。\n删除不能恢复。确定开始？`)) return;
        setQ({ op: 'fix', label: '修复图少的再出品', ids: sel.map(x => x[0]), pairs: Object.fromEntries(sel), i: 0, running: true, ok: 0, ng: 0 });
        W.remove();
        log(`开始修复 ${sel.length} 对`);
        runQueue();
      };
    }
    // ============ 核对说明：标题里的颜色 / 厚度 / 尾号，和说明（前半部分、第一行）对不对得上 ============
    async function openDescCheck(force) {
      const cachedDC = GM_getValue('mbr_res_desc', null);
      if (!force && cachedDC) return dcWindow(cachedDC);
      const ans = prompt('核对范围：\n・填数字 = 最近几小时内出品的（修复那批填 4）\n・填 0 或留空 = 全部出品中的商品（约 2000 件，要 20~40 分钟）', '0');
      if (ans === null) return;
      const hrs = +ans || 0;
      const ageH = u => { const s = String(u || '').normalize('NFKC'); const m = s.match(/(\d+)\s*(分|時間|日|か月|ヶ月|ケ月|年)/); return !m ? 1e9 : m[2] === '分' ? +m[1] / 60 : m[2] === '時間' ? +m[1] : m[2] === '日' ? +m[1] * 24 : m[2] === '年' ? +m[1] * 8760 : +m[1] * 720; };
      const list = data().items.filter(r => r.status === 'public' && (!hrs || ageH(r.upd) <= hrs));
      if (!list.length) return alert('没找到这段时间内出品的商品（先「快速刷新」一次）');
      const W = dcShell();
      let stop = false;
      W.querySelector('#dc-x').onclick = () => { stop = true; W.remove(); };
      const N = s => String(s || '').normalize('NFKC');
      const thick = s => [...new Set([...N(s).matchAll(/(?<![\d.])([0-2]\.\d)\s*(?:mm)?(?![\d.])|(?<![\d.])([12])\s*mm/gi)].map(m => (m[1] || m[2] + '.0')))].sort().join(',');
      const code = s => (N(s).trim().match(/(?:^|\s)([a-z]{1,3}\s?\d{1,3})$/i) || [])[1]?.replace(/\s/g, '').toUpperCase() || '';
      // 说明只看前半部分（后面常有一大串关键词，会混进别的颜色）
      const head = d => N(d).split(/\n\s*-{3,}|\n\s*#|\n\s*【キーワード/)[0].split('\n').slice(0, 15).join('\n');
      const readDesc = id => new Promise(res => {
        const f = document.createElement('iframe');
        f.style.cssText = 'position:fixed;left:-5000px;top:0;width:1000px;height:800px';
        f.src = '/sell/edit/' + id + '?mbrcheck=1';
        document.body.appendChild(f);
        f.onload = async () => { const t = await waitFor(() => f.contentDocument?.querySelector('textarea[name="description"]')?.value, 20000); res(t || null); f.remove(); };
      });
      const bad = [];
      let done = 0;
      const checkOne = async r => {
        const d = await readDesc(r.id);
        done++;
        W.querySelector('#dc-st').textContent = `读取说明 ${done}/${list.length}…（只读不改）｜有问题 ${bad.length} 件`;
        if (d == null) { bad.push({ r, why: ['说明读不出来（页面没打开或网络慢）。→ 点「改说明」手动看一下'] }); return; }
        const h = head(d), first = N(d).split('\n').find(x => x.trim()) || '';
        // 标题是对的（修复时标题用的是原商品自己的），所以建议都是「把说明改成跟标题一样」
        const why = [];
        const tc = colorsOf(baseNorm(r.title)), dc = colorsOf(baseNorm(h));
        if (tc && dc && tc !== dc) why.push(`颜色不一样：标题是「${tc}」，说明里是「${dc}」。→ 把说明里的颜色改成「${tc}」，并看一下图片颜色对不对`);
        const tt = thick(r.title), dt = thick(h);
        if (tt && dt && tt !== dt) why.push(`厚度不一样：标题是「${tt}」，说明里是「${dt}」。→ 把说明里的厚度改成「${tt}」`);
        const ts = spongeOf(r.title), ds = spongeOf(h);
        if (ts && ds && ts !== ds) why.push(ts === 'ox'
          ? '海绵对不上：标题是 OX（无海绵），说明写的是带海绵（有海绵厚度）。→ 把说明改成 OX（スポンジなし），删掉海绵厚度；图片如果是带海绵的也要换'
          : '海绵对不上：标题是带海绵，说明写的是 OX（无海绵）。→ 把说明改成带海绵，写上海绵厚度；图片也要确认');
        const tco = code(r.title), dco = code(first);
        if (tco && dco && tco !== dco) why.push(`尾号不一样：标题末尾是「${tco}」，说明第一行末尾是「${dco}」。→ 把说明第一行末尾改成「${tco}」`);
        if (why.length) bad.push({ r, why });
      };
      for (let i = 0; i < list.length; i += 3) { if (stop) return; await Promise.all(list.slice(i, i + 3).map(checkOne)); await sleep(300); }
      const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const res = { at: Date.now(), label: hrs ? `最近 ${hrs} 小时出品的` : '全部出品中的', total: list.length, bad: bad.map(x => ({ r: { id: x.r.id, title: x.r.title }, why: x.why })) };
      GM_setValue('mbr_res_desc', res);
      W.remove();
      dcWindow(res);
    }
    function dcShell() {
      document.getElementById('mbr-dc')?.remove();
      const W = document.createElement('div');
      W.id = 'mbr-dc';
      W.style.cssText = 'position:fixed;inset:24px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;font-size:14px;color:#222';
      W.innerHTML = `<div style="display:flex;gap:10px;align-items:center;padding:10px 12px;border-bottom:1px solid #ddd"><b style="font-size:17px">核对说明</b><span id="dc-st" style="color:#666"></span><span style="flex:1"></span>
        <button id="dc-redo" style="padding:5px 12px">重新检查</button><button id="dc-x" style="padding:5px 12px">关闭</button></div>
        <div id="dc-out" style="flex:1;overflow:auto;padding:8px 12px"></div>`;
      document.body.appendChild(W);
      W.querySelector('#dc-redo').onclick = () => { W.remove(); openDescCheck(true); };
      return W;
    }
    function dcWindow(res) {
      const W = dcShell();
      W.querySelector('#dc-x').onclick = () => W.remove();
      const marks = GM_getValue('mbr_done_marks', {});
      const isDone = id => !!marks['desc:' + id];
      const bad = [...res.bad].sort((a, b) => isDone(a.r.id) - isDone(b.r.id));
      const hrs = 0, list = { length: res.total };
      const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
      W.querySelector('#dc-st').innerHTML = `<b>${new Date(res.at).toLocaleString()} 的结果</b>｜${res.label} ${list.length} 件，有问题 ${bad.length} 件｜<b id="dc-prog" style="color:#090">已处理 ${bad.filter(x => isDone(x.r.id)).length} / ${bad.length}</b>`;
      W.querySelector('#dc-out').innerHTML = `<div style="color:#666;margin-bottom:6px;line-height:1.7">说明：以<b>标题为准</b>（修复时标题用的是原商品自己的，说明和图片是来源商品的）。<br>
        只比对说明的前半部分（后面的关键词列表不看）；说明里没写颜色 / 厚度 / 海绵 / 尾号的不算问题。<br>
        改法：点「改说明」打开编辑页 → 按红字提示改说明（有需要就删掉不对的图片）→ 点页面最下面的「変更する」保存。</div>
        <table style="width:100%;border-collapse:collapse"><tr style="background:#f0f0f0"><th style="text-align:left">标题</th><th style="text-align:left">哪里不对 → 怎么改</th><th></th></tr>
        ${bad.map(x => `<tr class="dc-row" style="border-bottom:1px solid #eee;${isDone(x.r.id) ? 'opacity:.4' : ''}"><td style="padding:4px"><label style="font-size:12px;color:#090;margin-right:6px"><input type="checkbox" class="dc-done" data-id="${x.r.id}" ${isDone(x.r.id) ? 'checked' : ''}>已处理</label>${esc(x.r.title)}<br><span style="color:#888">${x.r.id}</span></td><td style="padding:4px;color:#c00">${x.why.map(esc).join('<br>')}</td>
          <td><a href="/sell/edit/${x.r.id}" target="_blank" style="padding:4px 10px;border:1px solid #06c;border-radius:6px;color:#06c;text-decoration:none">改说明</a></td></tr>`).join('')}</table>`;
    
      W.querySelectorAll('.dc-done').forEach(c => c.onchange = () => {
        const m = GM_getValue('mbr_done_marks', {}); if (c.checked) m['desc:' + c.dataset.id] = Date.now(); else delete m['desc:' + c.dataset.id];
        GM_setValue('mbr_done_marks', m); c.closest('.dc-row').style.opacity = c.checked ? 0.4 : 1;
        W.querySelector('#dc-prog').textContent = `已处理 ${[...W.querySelectorAll('.dc-done')].filter(x => x.checked).length} / ${bad.length}`;
      });
    }
    // ============ 批量操作（单独一页，防误操作）：关键词找商品 → 下架 / 删除 / 改价 ============
    function openBulk(pre) {
      const snap = data();
      if (!snap.items.length) return alert('还没有抓取。请先「全量抓取」或「快速刷新」，再打开这里。');
      if (getQ()?.running) return alert('面板里的队列还在跑，等它结束再用批量操作。');
      const mins = Math.floor((Date.now() - snap.at) / 60e3);
      const items = snap.items.filter(r => r.status === 'public' || r.status === 'stopped').map(r => ({ ...r }));   // 已售出不参与
      const W = document.createElement('div');
      W.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#fff;display:flex;flex-direction:column;font-size:14px;color:#222';
      const b = (bg = '#fff', c = '#222') => `padding:6px 14px;border:1px solid #aaa;border-radius:6px;background:${bg};color:${c};cursor:pointer;font-size:14px`;
      W.innerHTML = `
        <div style="display:flex;gap:10px;align-items:center;padding:10px 14px;background:#fff4e0;border-bottom:2px solid #f60;flex-wrap:wrap">
          <b style="font-size:17px;color:#c50">批量操作（下架 / 删除 / 改价）</b>
          <span style="color:#666">用的是 ${new Date(snap.at).toLocaleString()} 抓取的数据（${items.length} 件，已售出不参与）</span>
          ${mins >= 10 ? `<span style="background:#e00;color:#fff;padding:2px 8px;border-radius:4px">⚠ 数据是 ${mins} 分钟前的，建议先回去重新抓取</span>` : ''}
          <span style="flex:1"></span><button id="bk-x" style="${b()}">关闭</button>
        </div>
        <div style="padding:8px 14px;border-bottom:1px solid #eee;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <input id="bk-kw" placeholder="关键词" style="padding:6px 8px;border:1px solid #aaa;border-radius:6px;width:260px;font-size:14px">
          <label><input type="checkbox" class="bk-st" value="public" checked> 出品中</label>
          <label><input type="checkbox" class="bk-st" value="stopped" checked> 停止中</label>
          <span id="bk-n" style="color:#06c"></span>
          <button id="bk-all" style="${b()}">全选（当前搜索结果）</button><button id="bk-none" style="${b()}">全不选</button>
          <b id="bk-sel" style="color:#c00"></b>
          <label><input type="checkbox" id="bk-only" ${pre ? 'checked' : ''}> 只看已勾选的</label>
        </div>
        <div style="padding:6px 14px;background:#f6f6f6;color:#444;line-height:1.7;border-bottom:1px solid #eee">
          <b>搜索规则：</b>只搜标题，不分大小写、全角半角。
          ① 空格隔开 = 同时包含：<code>ラバー 黒</code> → 标题里既有ラバー又有黒。
          ② 前面加减号 = 排除：<code>ラバー -中古</code> → 有ラバー、没有中古。
          ③ 竖线 = 任意一个：<code>黒|赤</code> → 有黒或有赤。
        </div>
        <div style="padding:8px 14px;border-bottom:1px solid #eee;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button id="bk-stop" style="${b('#c60', '#fff')}">下架已勾选的</button>
          <button id="bk-del" style="${b('#c00', '#fff')}">删除已勾选的</button>
          <span style="border-left:1px solid #ccc;height:24px"></span>
          改价：<select id="bk-pm" style="padding:5px"><option value="set">统一改成</option><option value="add">加减金额</option><option value="pct">按百分比</option></select>
          <input id="bk-pv" type="number" placeholder="如 1799 / -100 / -10" style="padding:5px;width:150px;border:1px solid #aaa;border-radius:6px">
          <button id="bk-price" style="${b('#06c', '#fff')}">预览改价</button>
          <span style="flex:1"></span><span id="bk-prog" style="font-weight:bold"></span>
          <button id="bk-halt" style="${b()};display:none">暂停</button>
        </div>
        <div style="flex:1;display:flex;min-height:0">
          <div id="bk-list" style="flex:1;overflow:auto"></div>
          <pre id="bk-log" style="width:420px;margin:0;padding:8px;overflow:auto;background:#fafafa;border-left:1px solid #ddd;font-size:12px;white-space:pre-wrap"></pre>
        </div>`;
      document.body.appendChild(W);
      const q = id => W.querySelector('#' + id);
      const blog = t => { const L = q('bk-log'); L.textContent = `${new Date().toLocaleTimeString()} ${t}\n` + L.textContent; };
      const sel = new Set(pre || []); let view = [], running = false, halt = false;
      const match = (title) => {
        const t = norm(title).toLowerCase();
        return norm(q('bk-kw').value).toLowerCase().split(' ').filter(Boolean).every(w => {
          if (w.startsWith('-') && w.length > 1) return !t.includes(w.slice(1));
          return w.split('|').filter(Boolean).some(x => t.includes(x));
        });
      };
      const stl = { public: '<span style="color:#090">出品中</span>', stopped: '<span style="color:#c60">停止中</span>', done: '<span style="color:#888">已删除</span>' };
      function draw() {
        const sts = [...W.querySelectorAll('.bk-st:checked')].map(c => c.value);
        view = items.filter(r => !r.gone && sts.includes(r.status) && match(r.title) && (!q('bk-only').checked || sel.has(r.id)));
        q('bk-n').textContent = `找到 ${view.length} 件`;
        q('bk-sel').textContent = `已选 ${sel.size} 件`;
        q('bk-list').innerHTML = `<table style="width:100%;border-collapse:collapse">${view.slice(0, 3000).map(r => `
          <tr style="border-bottom:1px solid #eee;${sel.has(r.id) ? 'background:#fff8e0' : ''}">
            <td style="padding:6px 8px;width:30px"><input type="checkbox" data-id="${r.id}" ${sel.has(r.id) ? 'checked' : ''} ${running ? 'disabled' : ''}></td>
            <td style="padding:6px 8px"><a href="/item/${r.id}" target="_blank" style="color:#222">${esc0(r.title)}</a></td>
            <td style="padding:6px 8px;width:70px">${stl[r.status] || r.status}</td>
            <td style="padding:6px 8px;width:90px;text-align:right">¥${(r.price || 0).toLocaleString()}</td></tr>`).join('')}</table>`;
        q('bk-list').querySelectorAll('[data-id]').forEach(c => c.onchange = () => { c.checked ? sel.add(c.dataset.id) : sel.delete(c.dataset.id); q('bk-sel').textContent = `已选 ${sel.size} 件`; c.closest('tr').style.background = c.checked ? '#fff8e0' : ''; });
      }
      q('bk-kw').oninput = () => draw();
      q('bk-only').onchange = () => draw();
      W.querySelectorAll('.bk-st').forEach(c => c.onchange = () => draw());
      q('bk-all').onclick = () => { if (!running) { view.forEach(r => sel.add(r.id)); draw(); } };
      q('bk-none').onclick = () => { if (!running) { sel.clear(); draw(); } };
      q('bk-x').onclick = () => { if (running && !confirm('还在执行，关闭会停止。确定关闭？')) return; halt = true; W.remove(); };
      q('bk-halt').onclick = () => { halt = true; blog('已请求暂停，做完当前这件就停'); };
      const chosen = () => items.filter(r => sel.has(r.id) && !r.gone);
      const sample = list => list.slice(0, 8).map(r => '・' + r.title.slice(0, 40)).join('\n') + (list.length > 8 ? `\n…等共 ${list.length} 件` : '');

      async function runBulk(label, list, op, priceOf) {
        if (getQ()?.running) return alert('面板里的队列在跑，等它结束再执行。');
        running = true; halt = false; q('bk-halt').style.display = ''; draw();
        let ok = 0, cf = 0; const skips = [];
        for (let i = 0; i < list.length; i++) {
          if (halt) { blog(`已暂停：做到 ${i}/${list.length}`); break; }
          const r = list[i];
          q('bk-prog').textContent = `${label}：${i + 1}/${list.length}`;
          let res = null;
          for (let att = 0; att < 3 && !halt; att++) {   // 下架/删除/改价重复做也不会乱，出错最多再试 2 次
            if (att) { blog(`${r.id}：第 ${att + 1} 次尝试…`); await sleep(15000); }
            const token = Math.random().toString(36).slice(2);
            setJob({ op, id: r.id, phase: 'run', token, price: priceOf ? priceOf(r) : undefined });
            const tab = GM_openInTab(location.origin + '/sell/edit/' + r.id, { active: false, insert: true });
            res = null;
            for (let t = 0; t < 90; t++) {
              await sleep(1000);
              const jj = getJob();
              if (jj && jj.token === token && (jj.phase === 'done' || jj.phase === 'error')) { res = jj; break; }
            }
            if (res?.phase !== 'done') { try { tab.close(); } catch (e) {} }
            if (res?.phase === 'done') break;
          }
          const good = res?.phase === 'done';
          blog(`${r.id} ${r.title.slice(0, 24)}：${res ? res.msg : '超时'}${good ? '' : '，跳过'}`);
          if (good) {
            ok++; cf = 0;
            const d = data();
            if (op === 'stop-del') { r.gone = true; d.items = d.items.filter(x => x.id !== r.id); }
            else if (op === 'b-stop') { r.status = 'stopped'; d.items = d.items.map(x => x.id === r.id ? { ...x, status: 'stopped' } : x); }
            else { r.price = priceOf(r); d.items = d.items.map(x => x.id === r.id ? { ...x, price: r.price } : x); }
            GM_setValue(DB, d); sel.delete(r.id);
          } else {
            skips.push(r); cf++;
            if (cf >= 3) { blog('⚠ 连续 3 件失败，已暂停（可能断网、登录掉了或网站改版）。检查后重新勾选再执行。'); break; }
          }
          draw();
          if (i + 1 < list.length && !halt) await sleep(rand(GAP_MIN, GAP_MAX) * 1000);
        }
        blog(`${label} 结束：成功 ${ok}，跳过 ${skips.length}` + (skips.length ? '\n【跳过的（什么都没改，可以再跑一次）】\n' + skips.map(r => `  ${r.id} ${r.title.slice(0, 30)}`).join('\n') : ''));
        running = false; q('bk-halt').style.display = 'none'; q('bk-prog').textContent = ''; draw(); render();
      }

      q('bk-stop').onclick = () => {
        if (running) return;
        const list = chosen().filter(r => r.status === 'public');
        if (!list.length) return alert('勾选的里面没有「出品中」的商品。');
        if (!confirm(`下架（出品中 → 停止中）共 ${list.length} 件：\n\n${sample(list)}\n\n确定？`)) return;
        runBulk('下架', list, 'b-stop');
      };
      q('bk-del').onclick = () => {
        if (running) return;
        const list = chosen();
        if (!list.length) return alert('还没有勾选。');
        if (!confirm(`删除共 ${list.length} 件（出品中 ${list.filter(r => r.status === 'public').length}、停止中 ${list.filter(r => r.status === 'stopped').length}）：\n\n${sample(list)}\n\n删除后无法恢复。确定？`)) return;
        if (prompt(`再确认一次：请输入要删除的件数「${list.length}」`) !== String(list.length)) return alert('件数不对，已取消。');
        runBulk('删除', list, 'stop-del');
      };
      q('bk-price').onclick = () => {
        if (running) return;
        const list = chosen();
        if (!list.length) return alert('还没有勾选。');
        const m = q('bk-pm').value, v = parseFloat(q('bk-pv').value);
        if (isNaN(v)) return alert('请先填改价的数字。');
        const calc = r => m === 'set' ? Math.round(v) : m === 'add' ? Math.round(r.price + v) : Math.round(r.price * (1 + v / 100));
        const rows = list.map(r => ({ r, np: calc(r) }));
        const okRows = rows.filter(x => x.np >= 300 && x.np <= 9999999 && x.np !== x.r.price);
        const bad = rows.filter(x => x.np < 300 || x.np > 9999999), same = rows.filter(x => x.np === x.r.price);
        const P = document.createElement('div');
        P.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center';
        P.innerHTML = `<div style="background:#fff;border-radius:10px;padding:16px;width:min(760px,94vw);max-height:88vh;display:flex;flex-direction:column">
          <b style="font-size:16px">改价预览：要改 ${okRows.length} 件</b>
          <div style="color:#c00;margin:4px 0">${bad.length ? `低于 ¥300 或超出上限，跳过 ${bad.length} 件。` : ''}${same.length ? `价格没变，跳过 ${same.length} 件。` : ''}</div>
          <div style="overflow:auto;flex:1;border:1px solid #eee"><table style="width:100%;border-collapse:collapse">${rows.map(x => `<tr style="border-bottom:1px solid #eee;${okRows.includes(x) ? '' : 'color:#aaa;text-decoration:line-through'}">
            <td style="padding:5px 8px">${esc0(x.r.title)}</td><td style="padding:5px 8px;text-align:right;white-space:nowrap">¥${x.r.price.toLocaleString()} → <b>¥${x.np.toLocaleString()}</b></td></tr>`).join('')}</table></div>
          <div style="margin-top:10px;text-align:right"><button id="pv-no" style="${b()}">取消</button> <button id="pv-go" style="${b('#06c', '#fff')}" ${okRows.length ? '' : 'disabled'}>确定改价 ${okRows.length} 件</button></div></div>`;
        W.appendChild(P);
        P.querySelector('#pv-no').onclick = () => P.remove();
        P.querySelector('#pv-go').onclick = () => { P.remove(); const map = new Map(okRows.map(x => [x.r.id, x.np])); runBulk('改价', okRows.map(x => x.r), 'b-price', r => map.get(r.id)); };
      };
      draw();
    }

    function openFixHistory() {
      const W = document.createElement('div');
      W.style.cssText = 'position:fixed;inset:24px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;font-size:14px;color:#222;padding:12px';
      W.innerHTML = `<div style="display:flex;gap:10px;align-items:center"><b style="font-size:17px">修复记录（核对说明）</b><span style="flex:1"></span><button id="fh-x" style="padding:5px 12px">关闭</button></div>
        <div style="color:#666;margin:6px 0">把面板右边日志里「开始修复 N 件」之后的内容全部复制，粘贴到下面，点「整理」。</div>
        <textarea id="fh-t" style="height:120px;width:100%;font-size:12px"></textarea><div><button id="fh-go" style="padding:6px 14px;margin:6px 0;background:#06c;color:#fff;border:none;border-radius:6px">整理</button></div>
        <div id="fh-out" style="flex:1;overflow:auto"></div>`;
      document.body.appendChild(W);
      W.querySelector('#fh-x').onclick = () => W.remove();
      W.querySelector('#fh-go').onclick = () => {
        const txt = W.querySelector('#fh-t').value;
        const map = Object.fromEntries(data().items.map(r => [r.id, r]));
        const pairs = {}, done = new Set();
        for (const m of txt.matchAll(/(m\d+)：用 (f:z\w+|m\d+) 的图片重新出品/g)) pairs[m[1]] = m[2];
        for (const m of txt.matchAll(/(m\d+)：完成|(m\d+)：新的已出品/g)) done.add(m[1] || m[2]);
        const rows = [...done].filter(id => pairs[id]);
        const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
        W.querySelector('#fh-out').innerHTML = `<div style="margin:6px 0">共 ${rows.length} 件需要核对说明（新商品的标题 = 下面的标题，在「出品中」里按标题搜就能找到）：</div>
          <table style="width:100%;border-collapse:collapse"><tr style="background:#f0f0f0"><th>#</th><th style="text-align:left">新商品标题（核对它的说明）</th><th style="text-align:left">当时用的来源（说明是从它来的）</th></tr>
          ${rows.map((id, i) => { const s = pairs[id], fl = /^f:/.test(s), sid = fl ? s.slice(2) : s, sr = map[sid];
            return `<tr style="border-bottom:1px solid #eee"><td>${i + 1}</td><td>${esc(map[id]?.title || '（标题不在数据里：' + id + '）')}</td>
              <td><a href="${fl ? 'https://paypayfleamarket.yahoo.co.jp/item/' + sid : '/item/' + sid}" target="_blank">${esc(sr?.title || sid)}</a>${fl ? '（フリマ）' : ''}</td></tr>`; }).join('')}</table>`;
      };
    }
    // ============ 找出所有「只有 1 张图」的出品中商品，找同一种、图片齐全的商品当来源 ============
    const SHOP_DEFAULT = 'https://jp.mercari.com/user/profile/979774619, https://jp.mercari.com/user/profile/425953204';   // 老婆的店、朋友的店（照片经店主同意使用）
    // 可以填好几个店铺（一行一个 / 逗号隔开）
    async function loadShop(say) {
      const urls = String(GM_getValue('mbr_shopurl', SHOP_DEFAULT) || '').split(/[\s,，、]+/).filter(u => /\/user\/profile\/\d+/.test(u));
      const out = [];
      for (const u of urls) { try { (await loadOneShop(u, say)).forEach(r => out.push(r)); } catch (e) {} }
      return out;
    }
    async function loadOneShop(url, say) {
      const caches = GM_getValue('mbr_shopcache2', {});
      const cache = caches[url];
      if (cache && Date.now() - cache.at < 6 * 3600e3) return cache.items;
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;left:-5000px;top:0;width:1200px;height:900px';
      f.src = url;
      document.body.appendChild(f);
      await new Promise(r => f.onload = r);
      const d = () => f.contentDocument;
      await waitFor(() => d()?.querySelector('a[href*="/item/m"]'), 30000);
      let last = 0, same = 0;
      for (let k = 0; k < 200 && same < 3; k++) {
        const n = d().querySelectorAll('a[href*="/item/m"]').length;
        say?.(`读取参考店铺（${url.match(/\d+$/)?.[0] || ''}）的商品 ${n}…`);
        same = n === last ? same + 1 : 0; last = n;
        const more = [...d().querySelectorAll('button')].find(b => b.textContent.trim() === 'もっと見る');
        if (!more) break;
        more.click();
        await sleep(1500);
      }
      const items = [...new Map([...d().querySelectorAll('a[href*="/item/m"]')].map(a => {
        const id = (a.getAttribute('href').match(/m\d+/) || [])[0];
        const lab = a.querySelector('[aria-label$="のサムネイル"]')?.getAttribute('aria-label') || '';
        return [id, { id, title: lab.replace(/のサムネイル$/, ''), status: 'shop', shop: true, thumb: '' }];
      })).values()].filter(r => r.id && r.title);
      f.remove();
      const all = GM_getValue('mbr_shopcache2', {}); all[url] = { at: Date.now(), items }; GM_setValue('mbr_shopcache2', all);
      return items;
    }
    async function openSingleDialog(force) {
      const items = data().items;
      const cached = GM_getValue('mbr_res_single', null);
      if (!force && cached) return showSingle(null, cached);
      if (!items.some(r => r.status === 'public')) return alert('先「全量抓取」一次');
      const age = Math.floor((Date.now() - (data().at || 0)) / 60e3);
      if (age >= 10 && !confirm(`数据是 ${age} 分钟前抓取的。这期间删掉或改过的商品还会出现在结果里。\n建议先「快速刷新」或「全量抓取」再检查。\n\n仍然用旧数据检查吗？（执行时每件还会再确认商品还在不在）`)) return;
      return showSingle(null, null);
    }
    function singleShell() {
      const W = document.createElement('div');
      W.id = 'mbr-single';
      W.style.cssText = 'position:fixed;inset:24px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;font-size:14px;color:#222';
      const b2 = 'padding:6px 14px;border:1px solid #aaa;border-radius:6px;background:#fff;cursor:pointer';
      W.innerHTML = `<div style="display:flex;gap:10px;align-items:center;padding:10px 12px;border-bottom:1px solid #ddd">
          <b style="font-size:17px">找出只有 1 张图的商品</b><span id="sg-st" style="color:#666"></span><span style="flex:1"></span>
          <button id="sg-redo" style="${b2}">重新检查</button>
          <button id="sg-all" style="${b2}">全选</button><button id="sg-none" style="${b2}">全不选</button>
          <button id="sg-go" disabled style="padding:6px 14px;border:none;border-radius:6px;background:#e33;color:#fff;cursor:pointer">执行已勾选的</button>
          <button id="sg-close" style="${b2}">关闭</button></div>
        <div id="sg-body" style="flex:1;overflow:auto;padding:8px 12px"></div>`;
      document.body.appendChild(W);
      return W;
    }
    async function showSingle(W0, cached) {
      document.getElementById('mbr-single')?.remove();
      const W = singleShell();
      const items = data().items;
      const $s = id => W.querySelector('#' + id);
      let stop = false;
      $s('sg-close').onclick = () => { stop = true; W.remove(); };
      $s('sg-redo').onclick = () => { stop = true; W.remove(); openSingleDialog(true); };
      if (cached) return renderSingle(cached);
      // 1. 每件出品中的商品只查「第 2 张图在不在」
      const pub = items.filter(r => r.status === 'public');
      const has2 = {};
      let done = 0;
      const one = async r => {
        let st = 0;
        for (let k = 0; k < 3; k++) { st = (await fetchImgS(`https://static.mercdn.net/item/detail/webp/photos/${r.id}_2.jpg`)).status; if (st) break; await sleep(1000); }
        has2[r.id] = st === 200 ? true : (st === 404 || st === 403) ? false : null;

        done++; if (done % 10 === 0) $s('sg-st').textContent = `查第 2 张图 ${done}/${pub.length}…（只查不改）`;
      };
      for (let i = 0; i < pub.length; i += 4) { if (stop) return; await Promise.all(pub.slice(i, i + 4).map(one)); }
      const singles = pub.filter(r => has2[r.id] === false);
      const unknown = pub.filter(r => has2[r.id] == null).length;
      // 2. 给每件找来源：标题像 + 主图同一张 + 有 2 张以上
      const hashes = GM_getValue(HKEY, {});
      const getH = async r => { if (!hashes[r.id] && thumbOf(r)) { const h = await imgHash(thumbOf(r)); if (h) hashes[r.id] = h; } return hashes[r.id] ? [parseInt(hashes[r.id].slice(0, 8), 16), parseInt(hashes[r.id].slice(8), 16)] : null; };
      const bgCache = {};
      const bg = r => bgCache[r.id] || (bgCache[r.id] = bigrams(sigOf(r.title)));
      const cntCache = {};
      const rows = [];
      let shopItems = [];
      try { shopItems = await loadShop(t => { $s('sg-st').textContent = t; }); } catch (e) {}
      const own = new Set(items.map(r => r.id));
      const pool = [...items, ...shopItems.filter(r => !own.has(r.id))];
      for (let i = 0; i < singles.length; i++) {
        if (stop) return;
        const p = singles[i];
        $s('sg-st').textContent = `找来源 ${i + 1}/${singles.length}…`;
        const pb = bg(p), ph = await getH(p);
        const scored = pool.filter(r => r.id !== p.id && has2[r.id] !== false).map(r => ({ r, j: jacc(pb, bg(r)) })).filter(x => x.j >= 0.3).sort((a, b) => b.j - a.j);
        const cand = scored.filter(x => x.j >= 0.5 && colorOk(colorsOf(baseNorm(x.r.title)), colorsOf(baseNorm(p.title))) && spongeOk(x.r.title, p.title)).map(x => x.r);
        const found = [];
        for (const c of cand.slice(0, 100)) {
          const ch = await getH(c);
          if (!ph || !ch || hamming(ph, ch) > 6) continue;
          if (!(c.id in cntCache)) cntCache[c.id] = await countImgs(c.id);
          if (cntCache[c.id] >= 2) found.push(c);
        }
        const ord = { stopped: 0, public: 1, sold: 2, shop: 3 };
        found.sort((a, b) => cntCache[b.id] - cntCache[a.id] || ord[a.status] - ord[b.status]);
        // 没找到时：最接近的 3 个，写明为什么没选上
        let near = [];
        if (!found.length) {
          for (const x of scored.slice(0, 3)) {
            const c = x.r, why = [];
            if (x.j < 0.5) why.push(`标题只像 ${Math.round(x.j * 100)}%`);
            if (!colorOk(colorsOf(baseNorm(c.title)), colorsOf(baseNorm(p.title)))) why.push('颜色不同');
            if (!spongeOk(c.title, p.title)) why.push('OX / 带海绵不同');
            const ch = await getH(c); const dd = ph && ch ? hamming(ph, ch) : null;
            if (dd == null) why.push('主图没法比对'); else if (dd > 6) why.push(`主图不像（差 ${dd}）`);
            if (!(c.id in cntCache)) cntCache[c.id] = await countImgs(c.id);
            if (!(cntCache[c.id] >= 2)) why.push(`只有 ${cntCache[c.id] ?? '?'} 张`);
            near.push({ c, why });
          }
        }
        rows.push({ p, found, near });
      }
      // 煤炉里没找到的：去 Yahoo!フリマ 的商品里找（需要先在 フリマ 面板抓取过）
      const fitems = GM_getValue('mbr_fitems', { items: [] }).items || [];
      const fCnt = {};
      const fleaCount = id => new Promise(res => {
        GM_xmlhttpRequest({ method: 'GET', url: 'https://paypayfleamarket.yahoo.co.jp/item/' + id, timeout: 30000,
          onload: r => { try { const m = r.responseText.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/); const src = m && readSrcFlea(JSON.parse(m[1])); res(src ? src.images.length : null); } catch (e) { res(null); } },
          onerror: () => res(null), ontimeout: () => res(null) });
      });
      const noSrc = rows.filter(x => !x.found.length);
      for (let i = 0; i < noSrc.length && fitems.length; i++) {
        if (stop) return;
        const x = noSrc[i];
        $s('sg-st').textContent = `去 フリマ 找来源 ${i + 1}/${noSrc.length}…`;
        const pb = bg(x.p), ph = await getH(x.p);
        const cand = fitems.filter(r => colorOk(colorsOf(baseNorm(r.title)), colorsOf(baseNorm(x.p.title))) && spongeOk(r.title, x.p.title) && jacc(pb, bigrams(sigOf(r.title))) >= 0.5).slice(0, 15);
        for (const c of cand) {
          const ch = await getH({ id: 'f:' + c.id, thumb: c.thumb });
          if (!ph || !ch || hamming(ph, ch) > 6) continue;
          if (!(c.id in fCnt)) fCnt[c.id] = await fleaCount(c.id);
          if (fCnt[c.id] >= 2) x.found.push({ id: c.id, title: c.title, status: { OPEN: 'public', CLOSE: 'stopped', SOLD: 'sold' }[c.status], thumb: c.thumb, flea: true });
        }
        x.found.sort((a, b) => fCnt[b.id] - fCnt[a.id]);
      }
      for (const id in fCnt) cntCache['f:' + id] = fCnt[id];
      GM_setValue(HKEY, hashes);
      // 结果保存下来，下次打开直接显示，不用重跑
      const slim = r => r && { id: r.id, title: r.title, price: r.price, status: r.status, thumb: r.thumb, flea: r.flea, shop: r.shop };
      const res = { at: Date.now(), nPub: pub.length, nSingles: singles.length, unknown, noFlea: !fitems.length,
        rows: rows.map(x => ({ p: slim(x.p), found: x.found.map(slim), near: (x.near || []).map(n => ({ c: slim(n.c), why: n.why })) })),
        cnt: Object.fromEntries(Object.entries(cntCache)) };
      GM_setValue('mbr_res_single', res);
      renderSingle(res);
      return;
      // 显示（嵌在 showSingle 里，能用 W / $s）
      function renderSingle(res) {
      const rows = res.rows, cntCache = res.cnt, unknown = res.unknown, fitems = res.noFlea ? [] : [1];
      const pub = { length: res.nPub }, singles = { length: res.nSingles };
      const marks = GM_getValue('mbr_done_marks', {});
      const isDone = id => !!marks['single:' + id];
      rows.sort((a, b) => isDone(a.p.id) - isDone(b.p.id));
      const ok = rows.filter(x => x.found.length), none = rows.filter(x => !x.found.length);
      const nDone = rows.filter(x => isDone(x.p.id)).length;
      $s('sg-st').innerHTML = `<b>${new Date(res.at).toLocaleString()} 的结果</b>｜只有 1 张图：${singles.length} 件（找到来源 ${ok.length}｜没找到 ${none.length}）｜<b style="color:#090">已处理 ${nDone} / ${rows.length}</b>${unknown ? `｜查不准 ${unknown} 件` : ''}`;
      const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const ST = { public: '出品中', stopped: '停止中', sold: '已售出' };
      $s('sg-body').innerHTML = `<div style="color:#666;line-height:1.7">请一件件核对：左边是只有 1 张图的商品；右边选一个「同一种、图片齐全」的来源（默认选图最多的）。对的勾上，点「执行已勾选的」。<br>
        执行时：<b>只借来源的图片</b>，标题、说明、类别、状态、配送、价格全部用左边这件自己的，重新出品一件；成功后才删掉左边只有 1 张图的那件。来源商品不会被停止或改动。</div>
        ${ok.length ? `<table style="width:100%;border-collapse:collapse;margin-top:8px"><tr style="background:#f0f0f0"><th></th><th colspan="2">只有 1 张图（会删掉）</th><th>选来源（图片齐全，只读图片）</th></tr>
        ${ok.map((x, i) => `<tr class="sg-row" style="border-bottom:1px solid #eee;vertical-align:top;${isDone(x.p.id) ? 'opacity:.4' : ''}"><td><label style="font-size:12px;color:#090;white-space:nowrap"><input type="checkbox" class="sg-done" data-id="${x.p.id}" ${isDone(x.p.id) ? 'checked' : ''}>已处理</label><br><input type="checkbox" class="sg-c" data-i="${i}" title="勾选 = 执行时处理这件"></td>
          <td style="padding:4px"><img src="${thumbOf(x.p)}" style="width:48px;height:48px;object-fit:cover"></td>
          <td style="padding:4px"><a href="/item/${x.p.id}" target="_blank" style="color:#222">${esc(x.p.title)}</a><br><span style="color:#888">${x.p.id}・¥${(x.p.price || 0).toLocaleString()}</span></td>
          <td style="padding:4px">${x.found.slice(0, 5).map((c, k) => `<label style="display:flex;gap:6px;align-items:center;margin-bottom:3px"><input type="radio" name="sg-r${i}" value="${c.flea ? 'f:' + c.id : c.id}" ${k === 0 ? 'checked' : ''}>
            <img src="${c.flea ? c.thumb : thumbOf({ id: c.id })}" style="width:36px;height:36px;object-fit:cover"><b>${c.flea ? cntCache['f:' + c.id] : cntCache[c.id]} 张</b>・${c.flea ? '<b style="color:#f03">フリマ</b>' : c.shop ? '<b style="color:#a0a">参考店铺</b>' : '煤炉・' + (ST[c.status] || '')}・<a href="${c.flea ? 'https://paypayfleamarket.yahoo.co.jp/item/' + c.id : '/item/' + c.id}" target="_blank" style="color:#222">${esc(c.title)}</a></label>`).join('')}</td></tr>`).join('')}</table>` : ''}
        ${!fitems.length ? '<div style="color:#c60;margin-top:8px">提示：还没抓取过 Yahoo!フリマ 的商品，所以没去 フリマ 找来源。先去 フリマ「出品した商品」页面用面板「抓取」一次，再回来点这个功能。</div>' : ''}
        ${none.length ? `<h3 style="margin:14px 0 6px">没找到来源（${none.length}）：煤炉和 フリマ 都没找到，可能本来就只拍了 1 张，需要你手动处理</h3>`
          + `<div style="color:#666;margin-bottom:6px">下面每件列出最接近的 3 个候选和没选上的原因。你认得出是同一种（只是照片 / 写法不同）的，可以勾上、选它当来源（只借图片，说明标题都用你这件的）。只有 1 张图的候选不能选。</div>`
          + none.map(x => { const i = ok.length + none.indexOf(x); return `<div class="sg-row" style="border-bottom:1px solid #eee;padding:6px 0;display:flex;gap:8px;${isDone(x.p.id) ? 'opacity:.4' : ''}">
              <label style="font-size:12px;color:#090;white-space:nowrap"><input type="checkbox" class="sg-done" data-id="${x.p.id}" ${isDone(x.p.id) ? 'checked' : ''}>已处理</label>
              <input type="checkbox" class="sg-c" data-i="${i}" ${x.near.some(n => cntCache[n.c.id] >= 2) ? '' : 'disabled'}>
              <img src="${thumbOf(x.p)}" style="width:44px;height:44px;object-fit:cover"><div style="flex:1"><a href="/item/${x.p.id}" target="_blank">${esc(x.p.title)}</a>（${x.p.id}）
              ${x.near.map(n => `<label style="display:flex;gap:6px;align-items:center;margin-top:3px;color:#555"><input type="radio" name="sg-r${i}" value="${n.c.id}" ${cntCache[n.c.id] >= 2 ? '' : 'disabled'}>
                <img src="${thumbOf({ id: n.c.id })}" style="width:32px;height:32px;object-fit:cover">${n.c.shop ? '<b style="color:#a0a">参考店铺</b>・' : ''}<a href="/item/${n.c.id}" target="_blank" style="color:#333">${esc(n.c.title)}</a>
                <span style="color:#c60">（${n.why.join('、') || '?'}）</span></label>`).join('') || '<span style="color:#999">没有相近的商品</span>'}</div></div>`; }).join('') : ''}`;
      const upd = () => { const n = W.querySelectorAll('.sg-c:checked').length; $s('sg-go').disabled = !n; $s('sg-go').textContent = `执行已勾选的（${n} 件）`; };
      W.addEventListener('change', upd); upd();
      $s('sg-all').onclick = () => { W.querySelectorAll('.sg-c').forEach(c => { c.checked = true; }); upd(); };
      $s('sg-none').onclick = () => { W.querySelectorAll('.sg-c').forEach(c => { c.checked = false; }); upd(); };
      $s('sg-go').onclick = () => {
        const all = [...ok, ...none];
        const sel = [...W.querySelectorAll('.sg-c:checked')].map(c => { const x = all[+c.dataset.i]; const src = W.querySelector(`input[name="sg-r${c.dataset.i}"]:checked`)?.value; return { src, bad: x.p.id, title: x.p.title, price: x.p.price }; }).filter(x => x.src);
        if (!sel.length) return;
        if (getQ()?.running) return alert('还有队列在运行，先暂停或等它结束。');
        if (!confirm(`执行 ${sel.length} 件：\n只借来源的图片，其他（标题、说明、价格…）全用原来那件的，重新出品；成功后删掉只有 1 张图的那件。\n来源商品不动。删除不能恢复。确定开始？`)) return;
        setQ({ op: 'fix1', label: '修复只有 1 张图的商品', ids: sel.map(x => x.bad), jobs: Object.fromEntries(sel.map(x => [x.bad, x])), i: 0, running: true, ok: 0, ng: 0 });
        W.remove();
        log(`开始修复 ${sel.length} 件`);
        runQueue();
      };
    
      // 「已处理」：勾了记住，变灰，下次排到最后
      W.querySelectorAll('.sg-done').forEach(c => c.onchange = () => {
        const m = GM_getValue('mbr_done_marks', {}); if (c.checked) m['single:' + c.dataset.id] = Date.now(); else delete m['single:' + c.dataset.id];
        GM_setValue('mbr_done_marks', m); c.closest('.sg-row').style.opacity = c.checked ? 0.4 : 1;
        const n = [...W.querySelectorAll('.sg-done')].filter(x => x.checked).length;
        const b = $s('sg-st').querySelector('b[style*="090"]'); if (b) b.textContent = `已处理 ${n} / ${rows.length}`;
      });
      }
    }
    // 商品还在不在：在后台打开它的编辑页看（删掉的商品图片还会留在服务器上，所以不能靠图片判断）
    async function existsCheck(id) {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;left:-5000px;top:0;width:1000px;height:800px';
      f.src = '/sell/edit/' + id + '?mbrcheck=1';
      document.body.appendChild(f);
      await new Promise(r => f.onload = r);
      const r = await waitFor(() => {
        const d = f.contentDocument; if (!d) return null;
        if (d.querySelector('[data-testid="delete-button"]') || btnByText(/出品を再開|一時停止/, d)) return 'yes';
        if (/ページが見つかりません|削除された可能性/.test(d.body?.innerText || '')) return 'no';
        return null;
      }, 20000);
      f.remove();
      return r === 'yes' ? true : r === 'no' ? false : null;
    }
    async function checkStatus(id) {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;left:-5000px;top:0;width:1000px;height:800px';
      f.src = '/sell/edit/' + id + '?mbrcheck=1';
      document.body.appendChild(f);
      await new Promise(r => f.onload = r);
      const st = await waitFor(() => {
        const d = f.contentDocument; if (!d) return null;
        if (btnByText(/出品を再開/, d)) return 'stopped';
        if (btnByText(/一時停止|出品を停止/, d)) return 'public';
        return null;
      }, 20000);
      f.remove();
      return st || 'unknown';
    }

    let busy = false;
    // 心跳：队列在这个标签页里跑着时，每 15 秒写一次时间，别的标签页据此判断「真的在跑」还是「上次关掉留下的」
    setInterval(() => { if (busy) GM_setValue('mbr_qhb', Date.now()); }, 15000);
    // 关掉这个标签页 = 放弃这次队列，下次回来重新设置
    window.addEventListener('pagehide', () => { if (busy) GM_setValue(QUEUE, null); });
    const qgap = () => { const g = GM_getValue('mbr_qgap', { min: 10, max: 10 }); return rand(g.min, g.max) * 1000; };
    function skipReport(q) {
      const sk = q.skips || []; if (!sk.length) return;
      const A = sk.filter(x => x.kind === 'check'), B = sk.filter(x => x.kind !== 'check');
      if (A.length) log(`【需核对 ${A.length} 件】新的可能已出品，请逐个看一下：\n` + A.map(x => `  ${location.origin}/item/${x.id}  ${x.msg}`).join('\n'));
      if (B.length) log(`【安全跳过 ${B.length} 件】什么都没改，可以以后重新跑：\n` + B.map(x => `  ${x.id}  ${x.msg}`).join('\n'));
    }
    // 派一件后台任务并等结果
    async function runJob(op, id, phase, url, active, limitSec, extra = {}) {
      const token = Math.random().toString(36).slice(2);
      setJob({ op, id, phase, token, ...extra });
      const tab = GM_openInTab(location.origin + url, { active, insert: true });
      for (let t = 0; t < limitSec; t++) {
        await sleep(1000);
        const jj = getJob();
        if (jj && jj.token === token && (jj.phase === 'done' || jj.phase === 'error')) { if (jj.phase === 'done' || op === 'stop-del') { try { tab.close(); } catch (e) {} } return jj; }
        if (!getQ()?.running) break;
      }
      try { tab.close(); } catch (e) {}
      return null;
    }
    async function runQueue() {
      if (busy) return; busy = true;
      GM_setValue('mbr_qhb', Date.now());
      try {
        while (true) {
          const q = getQ(); showQ();
          if (!q || !q.running) break;
          if (q.i >= q.ids.length) {
            setQ({ ...q, running: false }); log(`${q.label} 完成：成功 ${q.ok}，失败/跳过 ${q.ng}`); skipReport(q); showQ();
            break;
          }
          const id = q.ids[q.i];
          if (q.op === 'fix1') {
            const J = q.jobs[id];
            if (await existsCheck(id) === false) {
              log(`${id}：这件已经不存在（已删除），跳过，不重新出品`);
              const q3 = getQ(); setQ({ ...q3, i: q3.i + 1, ng: q3.ng + 1 }); continue;
            }
            log(`${id}：用 ${J.src} 的图片重新出品…`);
            // 只借来源的图片；标题、说明、类别、状态、配送、价格全部用这件自己的
            let rA, imgs = null;
            if (/^f:/.test(J.src)) {
              const fid = J.src.slice(2);
              const fsrc = await new Promise(res => GM_xmlhttpRequest({ method: 'GET', url: 'https://paypayfleamarket.yahoo.co.jp/item/' + fid, timeout: 30000,
                onload: r => { try { const m = r.responseText.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/); res(m && readSrcFlea(JSON.parse(m[1]))); } catch (e) { res(null); } },
                onerror: () => res(null), ontimeout: () => res(null) }));
              if (fsrc && fsrc.images.length >= 2) imgs = fsrc.images;
            } else imgs = [`https://static.mercdn.net/item/detail/orig/photos/${J.src}_1.jpg`];   // 后面的 _2 _3… 下载时会自动往后取
            if (!imgs) rA = { phase: 'error', msg: '读不到来源商品的图片' };
            else rA = await runJob('relist', id, 'clone', '/item/' + id, true, 240, { noStop: true, imgOverride: imgs });
            let ok = false, msg;
            if (rA?.phase === 'done') {
              const rB = await runJob('stop-del', id, 'run', '/sell/edit/' + id, true, 90);
              ok = rB?.phase === 'done';
              msg = ok ? '完成：已重新出品（图片齐全），只有 1 张图的已删除' : `新的已出品，但只有 1 张图的 ${id} 没删掉（${rB?.msg || '超时'}），请手动删`;
              const hist = GM_getValue('mbr_fixhist', []); hist.push({ t: Date.now(), bad: id, title: J.title, src: J.src, v: 2 }); GM_setValue('mbr_fixhist', hist.slice(-2000));
            } else msg = `重新出品失败（${rA?.msg || '超时'}），原来那件没动`;
            log(`${id}：${msg}`);
            if (!getQ()) break;
            const q2 = getQ();
            setQ({ ...q2, i: q2.i + 1, ok: q2.ok + (ok ? 1 : 0), ng: q2.ng + (ok ? 0 : 1) });
            if (q2.i + 1 < q2.ids.length) await sleep(qgap());
            continue;
          }
          if (q.op === 'fix') {
            const P = q.pairs[id];
            log(`${id}：用旧的重新出品…`);
            const rA = await runJob('relist', id, 'clone', '/item/' + id, true, 240);
            let ok = false, msg;
            if (rA?.phase === 'done') {
              log(`${id}：重新出品成功，删除图少的 ${P}…`);
              const rB = await runJob('stop-del', P, 'run', '/sell/edit/' + P, true, 90);
              ok = rB?.phase === 'done';
              msg = ok ? `完成：已重新出品（图片齐全），图少的 ${P} 已删除` : `新的已出品，但图少的 ${P} 没删掉（${rB?.msg || '超时'}），请手动删`;
            } else msg = `重新出品失败（${rA?.msg || '超时'}），图少的 ${P} 没动`;
            log(`${id}：${msg}`);
            if (!getQ()) break;
            const q2 = getQ();
            setQ({ ...q2, i: q2.i + 1, ok: q2.ok + (ok ? 1 : 0), ng: q2.ng + (ok ? 0 : 1) });
            if (q2.i + 1 < q2.ids.length) await sleep(qgap());
            continue;
          }
          const first = { relist: 'clone', 'del-stopped': 'run', 'del-sold': 'run' }[q.op];
          const url = { relist: '/item/' + id, 'del-stopped': '/sell/edit/' + id, 'del-sold': '/transaction/' + id }[q.op];
          const limit = q.op === 'relist' ? 240 : 60;
          // 出错先重试（最多再试 2 次）。再出品只有「还没开始填表」时才重试——填了表/提交了就绝不重来，免得出两件一样的
          let res = null, ok = false, reached = first, stopped = false;
          for (let att = 0; att < 3; att++) {
            if (att) { log(`${id}：第 ${att + 1} 次尝试…`); await sleep(15000); if (!getQ()?.running) { stopped = true; break; } }
            const token = Math.random().toString(36).slice(2);
            setJob({ op: q.op, id, phase: first, token });
            const tab = GM_openInTab(location.origin + url, { active: q.op === 'relist', insert: true });
            res = null; reached = first;
            for (let t = 0; t < limit; t++) {
              await sleep(1000);
              const jj = getJob();
              if (jj && jj.token === token) {
                if (jj.phase === 'done' || jj.phase === 'error') { res = jj; break; }
                reached = jj.phase;
              }
              if (!getQ()?.running) break;
            }
            if (!res && !getQ()?.running) { try { tab.close(); } catch (e) {} stopped = true; break; }
            ok = !!res && res.phase === 'done';
            if (ok) break;
            try { tab.close(); } catch (e) {}
            if (q.op === 'relist' && reached !== 'clone') break;   // 已经开始填表/提交，不重试
            if (q.op === 'relist' && await checkStatus(id) === 'stopped') break;   // 旧的已经停了（可能其实成功了），不重试
          }
          if (stopped) break;
          let kind = '';   // '' 成功；skip 安全跳过；check 需核对
          // 再出品失败/超时：核实旧商品是不是已经停止了；已停止就算成功
          if (!ok && q.op === 'relist') {
            log(`${id}：${res ? res.msg : '超时'}，核实实际状态…`);
            const st = await checkStatus(id);
            const wasPublic = data().items.find(r => r.id === id)?.status === 'public';
            if (st === 'stopped' && wasPublic) {
              ok = true;
              res = { ...(res || {}), phase: 'done', msg: '核实：旧的已停止，算成功' };
            } else if (reached === 'clone') {
              kind = 'skip';
              res = { ...(res || {}), phase: 'error', msg: `重试 3 次都没成功（还没开始填表，什么都没改），跳过` };
            } else {
              kind = 'check';
              res = { ...(res || {}), phase: 'error', msg: `新的可能已经出品了，但旧的还是${st === 'public' ? '出品中' : '未知状态'}。不重试，跳过，请核对` };
            }
          } else if (!ok) kind = 'skip';
          log(`${id}：${res ? res.msg : '超时，跳过'}`);
          const tr = (res || getJob() || {}).trace;
          if (tr && tr.length) log('  步骤：\n  ' + tr.join('\n  '));
          // 更新本地数据
          const d = data();
          if (ok) {
            if (q.op === 'relist') d.items = d.items.map(r => r.id === id ? { ...r, status: 'stopped' } : r);
            else d.items = d.items.filter(r => r.id !== id);
            GM_setValue(DB, d);
            selected.delete(id);
          }
          const q2 = getQ(); if (!q2) break;
          const skips = (q2.skips || []).concat(ok ? [] : [{ id, kind, msg: res ? res.msg : '超时' }]);
          const cf = ok ? 0 : (q2.cf || 0) + 1;
          setQ({ ...q2, i: q2.i + 1, ok: q2.ok + (ok ? 1 : 0), ng: q2.ng + (ok ? 0 : 1), skips, cf });
          if (cf >= 3) {
            setQ({ ...getQ(), running: false });
            log('⚠ 连续 3 件失败，队列已暂停（可能断网、登录掉了或网站改版）。检查一下后点「继续队列」。');
            break;
          }
          render();
          await sleep(q.op === 'relist' ? qgap() : rand(GAP_MIN, GAP_MAX) * 1000);
        }
      } finally { busy = false; showQ(); render(); }
    }

    $('mp-fix').onclick = () => openFixDialog();
    { const g = GM_getValue('mbr_qgap', { min: 10, max: 10 }); $('mp-g1').value = g.min; $('mp-g2').value = g.max;
      const save = () => { let a = Math.max(5, +$('mp-g1').value || 10), b = Math.max(a, +$('mp-g2').value || a); $('mp-g1').value = a; $('mp-g2').value = b; GM_setValue('mbr_qgap', { min: a, max: b }); };
      $('mp-g1').onchange = save; $('mp-g2').onchange = save; }
    const esc0 = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    $('mp-watch').onclick = () => openWatch(ids => openBulk(ids));
    const openCatMap = () => {
      const mp = GM_getValue(CATMAP, {});
      const V = document.createElement('div');
      V.style.cssText = 'position:fixed;inset:60px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.5);display:flex;flex-direction:column;font-size:14px;color:#222';
      const e = x => String(x ?? '').replace(/</g, '&lt;');
      V.innerHTML = `<div style="display:flex;padding:10px 12px;border-bottom:1px solid #ddd"><b style="font-size:17px">学过的类别对应</b><span style="flex:1"></span><button id="cm-x" style="padding:5px 14px">关闭</button></div>
        <div style="flex:1;overflow:auto;padding:8px 12px"><table style="width:100%;border-collapse:collapse">${Object.entries(mp).map(([k, v]) => `<tr style="border-bottom:1px solid #eee">
          <td style="padding:5px">${e(k.replace(/^M:/, '煤炉 ').replace(/^F:/, 'フリマ ').replace(/^A:/, 'オク '))}</td>
          <td style="padding:5px">フリマ → ${v.f ? e(v.f.path.join(' > ')) : '<span style="color:#aaa">没学</span>'}<br>オク → ${v.a ? e(v.a.name) : '<span style="color:#aaa">没学</span>'}</td>
          <td><button data-k="${e(k)}">删除</button></td></tr>`).join('') || '<tr><td style="color:#888;padding:10px">还没有。非乒乓球商品出品时手动选一次类别，点出品后就会记在这里。</td></tr>'}</table></div>`;
      document.body.appendChild(V);
      V.querySelector('#cm-x').onclick = () => V.remove();
      V.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { const m2 = GM_getValue(CATMAP, {}); delete m2[b.dataset.k]; GM_setValue(CATMAP, m2); b.closest('tr').remove(); });
    };
    $('mp-special').onclick = () => specialMenu([
      ['学过的类别对应（非乒乓球）', '#06c', () => openCatMap(),
        '用途：非乒乓球商品往 Yahoo 出品时，第一次你在出品页手动选类别，点出品后脚本记住「煤炉这个类别 → フリマ / オク 选哪个」，以后同类自动选、可以全自动。<br>这里能看到所有记下的对应，选错了就删掉，下次会重新学。「その他」这种笼统的类别，就算学过也会退回半自动让你确认。'],
      ['销售分析', '#7a3', () => $('mp-ana').click(),
        '用途：看哪些商品卖得好、断货了、滞销、有人点赞没人买。<br>用法：先点「全量抓取」（要包含已售出），再点这里。第一次要识别主图，会等几分钟，之后很快。<br>4 个标签：畅销榜｜断货提醒（N 个月内卖过、现在没在卖）｜滞销｜有人看没人买。每个都能导出 CSV。点一行展开看每一件。'],
      ['批量操作（下架 / 删除 / 改价）', '#c50', () => openBulk(),
        '用途：用关键词一口气找出商品，一口气勾选，然后批量下架、删除或改价。<br>用法：先「全量抓取」（或「快速刷新」），再点这里。会打开单独的一页，直接用刚抓好的数据，已售出的不参与。<br>防误操作：执行前列出件数和标题让你确认；删除要再输入件数确认；改价先显示「原价 → 新价」预览，低于 ¥300 的自动跳过。出错重试 2 次，还不行就跳过；连续 3 件失败自动暂停。'],
      ['导出全部商品（CSV）', '#555', () => $('mp-csv').click(),
        '用途：把抓到的全部商品（标题、状态、价格、浏览、赞、最后更新、ID）下载成 Excel 能打开的 CSV，可以发给别的 AI 分析。<br>用法：先「全量抓取」，再点这里。'],
      ['找出只有 1 张图的商品', '#c33', () => openSingleDialog(),
        '用途：找出所有「出品中、但只有 1 张图」的商品（包括旧商品已经删掉、上面那个功能配不上对的）。<br>用法：<br>① 先「全量抓取」。<br>② 点这里：只查不改。先查每件有没有第 2 张图（2000 件约 10~20 分钟），再给每件找「标题像 + 主图同一张 + 有 2 张以上」的商品当来源（出品中 / 停止中 / 已售出都可以）。<br>③ 你一件件核对，右边可以换来源，对的勾上，点「执行已勾选的」。<br>④ 每件：用来源的图片重新出品（<b>标题、价格用原来那件的</b>），成功后才删掉只有 1 张图的那件；来源商品不动。<br>「没找到来源」的单独列出，可能本来就只拍了 1 张，需要手动处理。<br><b>结果会保存</b>：下次打开直接显示上次的结果，想要最新的点「重新检查」。每件有「已处理」勾选框，勾了会记住、变灰、排到最后。'],
      ['核对说明（颜色 / 厚度 / 尾号）', '#06c', () => openDescCheck(),
        '用途：找出「标题和说明对不上」的商品——颜色、厚度、OX / 带海绵不一样，或者标题尾号和说明第一行的尾号不一样。<br>用法：先「快速刷新」，再点这里，输入要核对最近几小时内出品的（修复那批大约从凌晨 2:38 开始，填 4 左右）。只读不改，每件在后台打开编辑页读说明，100 件约 5~10 分钟。<br>结果只列有问题的，点「改说明」打开编辑页手动改。<br><b>结果会保存</b>：下次打开直接显示，想要最新的点「重新检查」。每件有「已处理」勾选框，勾了会记住、变灰。'],
      ['修复记录（核对说明）', '#06c', () => openFixHistory(),
        '用途：5.57 及以前的「找出只有 1 张图的商品」有个错误：<b>说明、状态、配送用的是来源商品的</b>（只有标题和价格是自己的），颜色、厚度可能对不上。这里列出那批商品，方便你逐件核对改说明。<br>用法：在面板右边日志里，从「开始修复 N 件」往后全部复制，粘贴到这里的框里，点「整理」。会列出：新商品的标题（=原来的标题）、当时用的来源（标题、ID，点开看来源的说明）。你按标题找到新商品，对照改说明。<br>5.58 以后只借图片，不会再有这个问题。'],
      ['设置参考店铺', '#a0a', () => { const u = prompt('「找出只有 1 张图的商品」找来源时，还会去这些店铺找（只借图片）。\n填店铺主页链接（https://jp.mercari.com/user/profile/数字），好几个用逗号隔开，留空 = 不用：', GM_getValue('mbr_shopurl', SHOP_DEFAULT)); if (u !== null) { GM_setValue('mbr_shopurl', u.trim()); GM_setValue('mbr_shopcache2', {}); } },
        '现在是：' + esc0(GM_getValue('mbr_shopurl', SHOP_DEFAULT)) + '<br><b>只填店主同意你用他照片的店铺</b>（家人、说好了的朋友）。没经过同意用别人拍的照片，违反煤炉规则，会被删商品 / 处罚账号。店铺商品读一次会记住 6 小时。'],
      ['检查再出品图片', '#f60', () => $('mp-fix').click(),
        '用途：批量再出品后，新商品的图片比原来少（比如只剩 1 张）时用来修复。<br>用法：<br>① 先抓取（抓取时间要比出问题的那次再出品晚）。<br>② 点这里：只查不改，找出「标题一样、新的图少了」的新旧对，列成对照表。<br>③ 你一对对核对（点标题看商品），对的勾上，点「执行已勾选的」。<br>④ 每一对：先用旧的（停止中、图片齐的）重新出品一件，<b>成功后</b>才删掉图少的那件；失败就不删。<br>建议第一次只勾 1 对试。底部「诊断」能看到每一对没配上的原因。'],
    ]);
    $('mp-csv').onclick = () => {
      const d = data(); if (!d.items.length) return alert('先抓取一次');
      const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      const ST = { public: '出品中', stopped: '停止中', sold: '已售出' };
      const lines = [['标题', '状态', '价格', '浏览', '赞', '最后更新', '商品ID'].map(q).join(',')]
        .concat(d.items.map(r => [r.title, ST[r.status] || r.status, r.price, r.views, r.likes, r.upd, r.id].map(q).join(',')));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv' }));
      a.download = `メルカリ全商品_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
    };
    $('mp-ana').onclick = () => { const d = data(); if (!d.items.length) return alert('先抓取一次'); if (!d.items.some(r => r.status === 'sold')) alert('提示：数据里没有已售出的商品，畅销榜和断货提醒会是空的。用「全量抓取」才会包含已售出。'); openAnalysis(d.items); };
    render(); showQ();
    // 上次关掉时没做完的队列：不继续，直接清掉（另一个标签页正在跑的除外）
    const q = getQ();
    if (q) {
      if (q.running && Date.now() - GM_getValue('mbr_qhb', 0) < 60e3) log(`另一个标签页正在运行「${q.label}」（${q.i}/${q.ids.length}），这里不要再开`);
      else { setQ(null); if (q.i < q.ids.length) log(`上次的「${q.label}」做到 ${q.i}/${q.ids.length} 就关掉了，已清除，请重新勾选`); showQ(); }
    }
  }

  function addPanelButton() {
    if (document.getElementById('mbr-open')) return;
    const b = document.createElement('button');
    b.id = 'mbr-open';
    b.textContent = '助手面板';
    b.style.cssText = 'position:fixed;left:20px;bottom:80px;z-index:2147483600;padding:14px 26px;border:none;border-radius:28px;background:#e33;color:#fff;font-size:18px;font-weight:bold;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,.3)';
    // 不在「出品した商品」页时：先跳过去，到了自动打开面板
    b.onclick = () => { if (/^\/mypage\/listings/.test(location.pathname)) openPanel(); else { sessionStorage.mbrOpenPanel = '1'; location.href = '/mypage/listings'; } };
    document.body.appendChild(b);
    if (sessionStorage.mbrOpenPanel && /^\/mypage\/listings/.test(location.pathname)) { delete sessionStorage.mbrOpenPanel; setTimeout(openPanel, 1500); }
  }

  // OX（不带海绵）还是带海绵：OX / スポンジなし → 'ox'；写了海绵厚度（0.5~2.5mm）或 スポンジあり → 'sp'；都没写 → ''
  const spongeOf = t => {
    const s = String(t || '').normalize('NFKC');
    if (/(^|[^a-z])ox([^a-z]|$)|スポンジ\s*(なし|無し|無)|ノースポンジ|一枚ラバー/i.test(s)) return 'ox';
    if (/スポンジ\s*(あり|有り|付き|付)/.test(s) || /(?<![\d.])(0\.[5-9]|1\.\d|2\.[0-5])\s*(mm|ミリ)?(?![\d.])|(?<![\d.])[12]\s*mm/i.test(s)) return 'sp';
    return '';
  };
  const thickOf = t => [...new Set([...norm(t).matchAll(/(?<![\d.])([0-2]\.\d)\s*(?:mm)?(?![\d.])|(?<![\d.])([12])\s*mm/gi)].map(m => (m[1] || m[2] + '.0')))].sort().join(',');
  const thickOk = (a, b) => { const x = thickOf(a), y = thickOf(b); return !x || !y || x === y; };
  const spongeOk = (a, b) => { const x = spongeOf(a), y = spongeOf(b); return !x || !y || x === y; };
  const thumbOf = r => (/^m\d+$/.test(r.id) ? `https://static.mercdn.net/thumb/item/webp/${r.id}_1.jpg` : '') || (r.thumb && /^https?:/.test(r.thumb) ? r.thumb : '');
  // 「特殊功能」菜单：每个功能带使用说明
  function specialMenu(list) {
    document.getElementById('mbr-special')?.remove();
    const W = document.createElement('div');
    W.id = 'mbr-special';
    W.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center';
    W.innerHTML = `<div style="background:#fff;border-radius:10px;padding:16px 18px;width:min(720px,94vw);max-height:90vh;overflow:auto;font-size:14px;color:#222">
      <div style="display:flex;align-items:center;margin-bottom:10px"><b style="font-size:17px">特殊功能</b><span style="flex:1"></span><button id="sp-x" style="padding:4px 12px;border:1px solid #aaa;border-radius:6px;background:#fff;cursor:pointer">关闭</button></div>
      ${list.map(([name, bg, , help], i) => `<div style="border:1px solid #eee;border-radius:8px;padding:10px 12px;margin-bottom:10px">
        <button data-i="${i}" style="padding:7px 16px;border:none;border-radius:6px;background:${bg};color:#fff;cursor:pointer;font-size:15px;font-weight:bold">${name}</button>
        <div style="margin-top:6px;line-height:1.7;color:#444">${help}</div></div>`).join('')}</div>`;
    document.body.appendChild(W);
    W.querySelector('#sp-x').onclick = () => W.remove();
    W.onclick = e => { if (e.target === W) W.remove(); };
    W.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { W.remove(); list[+b.dataset.i][2](); });
  }
  // ============ 销售分析：自动识别同一种商品（主图指纹 + 标题），4 个标签 ============
  const HKEY = 'mbr_imghash';   // { 商品id: 'hex 指纹' }
  // 颜色统一成一个说法
  const COLOR_SYN = { 赤: ['赤', 'レッド', 'red'], 黒: ['黒', 'ブラック', 'black'], 青: ['青', 'ブルー', 'blue'], 緑: ['緑', 'グリーン', 'green'],
    紫: ['紫', 'パープル', 'purple'], 黄: ['黄', 'イエロー', 'yellow'], 白: ['白', 'ホワイト', 'white'], ピンク: ['ピンク', 'pink'], オレンジ: ['オレンジ', 'orange'], 水色: ['水色'] };
  const STOP = ['卓球', 'スポーツ', '人気', 'ピンポン', '新品', '未使用', '送料無料', '送料込み', 'おすすめ', '大人気', '公式', '正規品', 'カラー', 'color'];
  const baseNorm = t => String(t || '').normalize('NFKC').toLowerCase().replace(/[【】\[\]（）()「」『』!！?？☆★♪・,，、。#＃]/g, ' ').replace(/\s+/g, ' ').trim();
  const normTitle = t => { let s = baseNorm(t); for (let k = 0; k < 2; k++) s = s.replace(/\s*[a-z]{1,2}\s?\d{1,3}$/i, '').trim(); return s; };
  const colorsOf = s => Object.keys(COLOR_SYN).filter(c => COLOR_SYN[c].some(w => s.includes(w))).sort().join(',');
  const colorOk = (a, b) => !a || !b || a === b;      // 有一边没写颜色就不看颜色
  // 议价 / 专用单：标题只有价格，或带「様」「専用」「リクエスト」「まとめ」——标题不可信，只按主图找原商品
  const isDeal = t => { const s = baseNorm(t); return /^[\d,\s]+[-ー−~〜]\s*[\d,]+\s*(円)?$/.test(s) || /様|専用|リクエスト|まとめ|おまとめ/.test(s); };
  // 标题指纹：去编号、去颜色、去常见无意义词、去空格，再切成两个字一组（不管词的顺序和空格怎么断）
  const sigOf = t => {
    let s = normTitle(t);
    Object.values(COLOR_SYN).flat().forEach(w => { s = s.split(w).join(' '); });
    STOP.forEach(w => { s = s.split(w).join(' '); });
    return s.replace(/\s+/g, '');
  };
  const bigrams = s => { const out = new Set(); for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2)); return out; };
  const jacc = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; a.forEach(x => { if (b.has(x)) n++; }); return n / (a.size + b.size - n); };
  // 主图指纹：缩成 9×8 灰度，比较相邻像素明暗（dHash）
  async function imgHash(url) {
    const b = await fetchImg(url);
    if (!b) return null;
    try {
      const bmp = await createImageBitmap(b);
      const c = document.createElement('canvas'); c.width = 9; c.height = 8;
      const g = c.getContext('2d'); g.drawImage(bmp, 0, 0, 9, 8);
      const d = g.getImageData(0, 0, 9, 8).data;
      let bits = '';
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const p = (y * 9 + x) * 4, q = p + 4;
        bits += (d[p] * 3 + d[p + 1] * 6 + d[p + 2]) > (d[q] * 3 + d[q + 1] * 6 + d[q + 2]) ? '1' : '0';
      }
      return parseInt(bits.slice(0, 32), 2).toString(16).padStart(8, '0') + parseInt(bits.slice(32), 2).toString(16).padStart(8, '0');
    } catch (e) { return null; }
  }
  const popc = n => { n -= (n >>> 1) & 0x55555555; n = (n & 0x33333333) + ((n >>> 2) & 0x33333333); return (((n + (n >>> 4)) & 0xF0F0F0F) * 0x1010101) >>> 24; };
  const hamming = (a, b) => popc((a[0] ^ b[0]) >>> 0) + popc((a[1] ^ b[1]) >>> 0);

  function groupItems(items, hashes) {
    const n = items.length, par = items.map((_, i) => i);
    const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par[b] = a; };
    const info = items.map(r => { const sig = sigOf(r.title);
      return { deal: isDeal(r.title), sig, bg: bigrams(sig), col: colorsOf(baseNorm(r.title)),
        h: hashes[r.id] ? [parseInt(hashes[r.id].slice(0, 8), 16), parseInt(hashes[r.id].slice(8), 16)] : null }; });
    // 1. 标题指纹完全一样（议价单除外）
    const bySig = {};
    info.forEach((x, i) => { if (x.deal || x.sig.length < 4) return; const k = x.sig + '|' + x.col + '|' + thickOf(items[i].title) + '|' + spongeOf(items[i].title); if (k in bySig) uni(bySig[k], i); else bySig[k] = i; });
    // 2. 主图几乎一样 → 同一种（议价单也靠这条找回原商品）
    // 3. 主图比较像 + 标题文字大部分相同 → 同一种
    for (let i = 0; i < n; i++) {
      const a = info[i];
      for (let j = i + 1; j < n; j++) {
        const b = info[j];
        if (!colorOk(a.col, b.col) || find(i) === find(j) || !thickOk(items[i].title, items[j].title) || !spongeOk(items[i].title, items[j].title)) continue;
        const d = a.h && b.h ? hamming(a.h, b.h) : 99;
        if (d <= 6) { uni(i, j); continue; }
        if (a.deal || b.deal) continue;
        const sa = a.bg.size, sb = b.bg.size;
        if (!sa || !sb || Math.min(sa, sb) / Math.max(sa, sb) < 0.45) continue;   // 长度差太多，不可能很像
        const jc = jacc(a.bg, b.bg);
        if (d <= 14 && jc >= 0.5) { uni(i, j); continue; }
        // 只看标题不可靠（申/龍、丁寧/陳夢、左/右利き 标题几乎一样但不是同一种），只在有一边没有主图时才用，而且要求非常像
        if (d === 99 && jc >= 0.85) uni(i, j);
      }
    }
    const groups = {};
    items.forEach((r, i) => { const g = find(i); (groups[g] = groups[g] || []).push({ r, i }); });
    const out = [], dealLeft = [];
    Object.values(groups).forEach(list => {
      // 整组都是议价单（主图没找到原商品）：归到一个「无法识别」组
      if (list.every(x => info[x.i].deal)) { dealLeft.push(...list.map(x => x.r)); return; }
      const named = list.filter(x => !info[x.i].deal);
      const cnt = {}; named.forEach(x => { const k = normTitle(x.r.title); cnt[k] = (cnt[k] || 0) + 1; });
      out.push(mkGroup(Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0], list.map(x => x.r)));
    });
    if (dealLeft.length) out.push(mkGroup('专用 / 议价单（主图没找到原商品）', dealLeft));
    return out;
  }
  function mkGroup(name, list) {
    const by = s => list.filter(r => r.status === s);
    const sold = by('sold'), pub = by('public'), stop = by('stopped');
    return { name, list, thumb: list.find(r => r.thumb)?.thumb || '', sold: sold.length, pub: pub.length, stop: stop.length,
      revenue: sold.reduce((s, r) => s + (r.price || 0), 0),
      lastSold: sold.length ? Math.min(...sold.map(r => r.days ?? 99999)) : null,
      oldestPub: pub.length ? Math.max(...pub.map(r => r.days ?? 0)) : null,
      pubViews: pub.reduce((s, r) => s + (r.views || 0), 0), pubLikes: pub.reduce((s, r) => s + (r.likes || 0), 0) };
  }

  async function openAnalysis(items) {
    if (document.getElementById('mbr-ana')) return;
    const W = document.createElement('div');
    W.id = 'mbr-ana';
    W.style.cssText = 'position:fixed;inset:24px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;font-size:14px;color:#222';
    const bt = (on) => `padding:6px 14px;border:1px solid #aaa;border-radius:6px;cursor:pointer;background:${on ? '#06c' : '#fff'};color:${on ? '#fff' : '#222'}`;
    W.innerHTML = `<div style="display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid #ddd;flex-wrap:wrap">
        <b style="font-size:17px">销售分析</b><span id="an-tabs" style="display:flex;gap:6px"></span>
        <span id="an-opt"></span><span style="flex:1"></span>
        <button id="an-csv" style="${bt()}">导出 Excel（CSV）</button><button id="an-close" style="${bt()}">关闭</button></div>
      <div id="an-body" style="flex:1;overflow:auto;padding:8px 12px">准备中…</div>`;
    document.body.appendChild(W);
    const $ = id => W.querySelector('#' + id);
    $('an-close').onclick = () => W.remove();

    // 主图指纹：算过的存起来，只算新的
    const hashes = GM_getValue(HKEY, {});
    const need = items.filter(r => thumbOf(r) && !hashes[r.id]);
    for (let i = 0; i < need.length; i += 8) {
      if (!document.getElementById('mbr-ana')) return;
      $('an-body').textContent = `第一次需要识别商品主图：${i}/${need.length}（算过的会记住，下次很快）…`;
      const part = need.slice(i, i + 8);
      const hs = await Promise.all(part.map(r => imgHash(thumbOf(r))));
      part.forEach((r, k) => { if (hs[k]) hashes[r.id] = hs[k]; });
      if (i % 200 === 0) GM_setValue(HKEY, hashes);
    }
    GM_setValue(HKEY, hashes);
    $('an-body').textContent = '分组中…';
    await sleep(50);
    const groups = groupItems(items, hashes);

    const opt = { days: 30, likes: 3, months: 5 };
    const TABS = {
      best: { name: '畅销榜', rows: () => groups.filter(g => g.sold).sort((a, b) => b.sold - a.sold || b.revenue - a.revenue),
        cols: [['已售', g => g.sold], ['销售额', g => '¥' + g.revenue.toLocaleString()], ['均价', g => '¥' + Math.round(g.revenue / g.sold).toLocaleString()], ['出品中', g => g.pub], ['停止中', g => g.stop]] },
      out: { name: '断货提醒', rows: () => groups.filter(g => g.sold && !g.pub && g.lastSold != null && g.lastSold <= opt.months * 30).sort((a, b) => b.sold - a.sold), opt: 'months',
        cols: [['已售', g => g.sold], ['最近卖出', g => g.lastSold != null && g.lastSold < 99999 ? g.lastSold + ' 天前' : '半年以上'], ['停止中（可再出品）', g => g.stop]],
        tip: '最近 N 个月内卖出过、但现在一件都没在卖的商品：补货，或者把停止中的再出品' },
      slow: { name: '滞销', rows: () => groups.filter(g => g.pub && !g.sold && g.oldestPub >= opt.days).sort((a, b) => b.oldestPub - a.oldestPub),
        cols: [['出品中', g => g.pub], ['挂了最久', g => g.oldestPub + ' 天'], ['平均浏览', g => Math.round(g.pubViews / g.pub)]],
        tip: '在卖、一件没卖出、挂了很久的商品：考虑降价或再出品', opt: 'days' },
      watch: { name: '有人看没人买', rows: () => groups.filter(g => g.pub && g.pubLikes >= opt.likes).sort((a, b) => b.pubLikes - a.pubLikes),
        cols: [['出品中的赞', g => g.pubLikes], ['出品中的浏览', g => g.pubViews], ['出品中', g => g.pub], ['已售', g => g.sold]],
        tip: '在卖的商品被点了不少赞：降价时煤炉会通知点过赞的人', opt: 'likes' },
    };
    let tab = 'best';
    const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const ST = { public: ['出品中', '#090'], stopped: ['停止中', '#c60'], sold: ['已售出', '#888'] };
    function draw() {
      $('an-tabs').innerHTML = Object.entries(TABS).map(([k, t]) => `<button data-tab="${k}" style="${bt(k === tab)}">${t.name}（${t.rows().length}）</button>`).join('');
      const T = TABS[tab];
      $('an-opt').innerHTML = T.opt === 'months' ? `最近 <input id="an-v" type="number" value="${opt.months}" style="width:50px"> 个月内卖过` : T.opt === 'days' ? `挂了 ≥ <input id="an-v" type="number" value="${opt.days}" style="width:60px"> 天`
        : T.opt === 'likes' ? `赞 ≥ <input id="an-v" type="number" value="${opt.likes}" style="width:60px">` : '';
      const v = $('an-v'); if (v) v.onchange = () => { opt[T.opt] = Math.max(0, +v.value || 0); draw(); };
      const rows = T.rows();
      $('an-body').innerHTML = `<div style="color:#666;margin-bottom:6px">${T.tip || '按卖出件数排序'}。共 ${groups.length} 种商品（${items.length} 件）。点一行展开看每一件。</div>
        <table style="width:100%;border-collapse:collapse"><thead style="position:sticky;top:0;background:#f0f0f0"><tr><th></th><th style="text-align:left">商品（自动识别）</th>${T.cols.map(c => `<th>${c[0]}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((g, i) => `<tr data-g="${i}" style="border-bottom:1px solid #eee;cursor:pointer">
          <td>${g.thumb ? `<img src="${g.thumb}" style="width:44px;height:44px;object-fit:cover">` : ''}</td>
          <td>${esc(g.name)} <span style="color:#999">（${g.list.length} 件）</span></td>${T.cols.map(c => `<td style="text-align:center">${c[1](g)}</td>`).join('')}</tr>
          <tr data-d="${i}" style="display:none"><td></td><td colspan="${T.cols.length + 1}" style="background:#fafafa;padding:4px 8px">${g.list.map(r =>
            `<div><a href="/item/${r.id}" target="_blank" style="color:#222">${esc(r.title)}</a> <span style="color:${ST[r.status][1]}">${ST[r.status][0]}</span> ¥${(r.price || 0).toLocaleString()} 浏览${r.views ?? '-'} 赞${r.likes ?? '-'} <span style="color:#999">${esc(r.upd)}</span></div>`).join('')}</td></tr>`).join('')}</tbody></table>`;
      W.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
      W.querySelectorAll('tr[data-g]').forEach(tr => tr.onclick = () => { const d = W.querySelector(`tr[data-d="${tr.dataset.g}"]`); d.style.display = d.style.display === 'none' ? '' : 'none'; });
    }
    $('an-csv').onclick = () => {
      const T = TABS[tab];
      const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      const lines = [['商品', '件数', ...T.cols.map(c => c[0])].map(q).join(',')]
        .concat(T.rows().map(g => [g.name, g.list.length, ...T.cols.map(c => c[1](g))].map(q).join(',')));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' }));
      a.download = `メルカリ分析_${T.name}_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
    };
    draw();
  }

  // ============ Yahoo!フリマ 面板：抓取 / 批量改价 / 批量停止 / 批量删除 ============
  const FDB = 'mbr_fitems';     // { items:[{id,title,price,status:'OPEN'|'CLOSE',views,likes,age,thumb}], at }
  const FQ = 'mbr_fqueue';      // { op:'price'|'stop'|'del', label, ids, prices:{id:新价}, i, running, ok, ng }
  const FJOB = 'mbr_fjob';      // 编辑页任务 { id, op, price, token, ts, phase:'run'|'done'|'fail', msg }
  const FSEEN = 'mbr_fseen';   // フリマ 商品存档 { id: 商品 }，删了也保留
  const FOP = { price: '批量改价', stop: '批量停止', del: '批量删除', relist: '批量再出品' };

  // ---- 编辑页：执行一件 ----
  async function fleaEditWorker() {
    const id = location.pathname.split('/')[2];
    const j = GM_getValue(FJOB, null);
    if (!j || j.id !== id || j.phase !== 'run' || Date.now() - j.ts > 3 * 60e3) return;
    const finish = (phase, msg) => { const cur = GM_getValue(FJOB, null); if (cur && cur.token === j.token) GM_setValue(FJOB, { ...cur, phase, msg }); };
    const isVis = e => { if (!e) return false; const r = e.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false;
      for (let x = e; x && x !== document.body; x = x.parentElement) { const cs = getComputedStyle(x); if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') return false; } return true; };
    const btn = re => [...document.querySelectorAll('button')].find(b => re.test(b.textContent.trim()) && isVis(b) && !b.disabled);
    const editPath = location.pathname;
    const left = () => waitFor(() => location.pathname !== editPath, 20000);
    try {
      toast(`助手：${FOP[j.op]}（${id}）…`, '#f60');
      if (!await waitFor(() => btn(/^変更する$/), 20000)) return finish('fail', '编辑页没加载出来');
      await sleep(rand(800, 1500));
      if (j.op === 'price') {
        const pe = document.querySelector('input[type="tel"]');
        if (!pe) return finish('fail', '找不到价格栏');
        await typeLikeHuman(pe, j.price);
        await sleep(800);
        if (String(pe.value).replace(/\D/g, '') !== String(j.price)) return finish('fail', '价格没填进去');
        btn(/^変更する$/).click();
      } else {
        if (j.op === 'stop' && !btn(/^出品を停止する$/) && btn(/出品を再開/)) return finish('done', '本来就是停止状态');
        const main = btn(j.op === 'stop' ? /^出品を停止する$/ : /^商品を削除する$/);
        if (!main) return finish('fail', j.op === 'stop' ? '没有「出品を停止する」（可能已经停止了）' : '没有「商品を削除する」');
        main.click();
        // 确认弹窗：点里面的确认按钮
        // 确认窗口的「OK」不一定是 button，所以按文字找所有元素，取最里层、最后出现的那个
        const okRe = j.op === 'stop' ? /^(停止する|OK|はい)$/ : /^(削除する|OK|はい)$/;
        const findOk = () => [...document.querySelectorAll('button,a,span,div,p,li')]
          .filter(e => e !== main && okRe.test(e.textContent.trim()) && isVis(e) && ![...e.children].some(c => okRe.test(c.textContent.trim()))).pop() || null;
        const ok = await waitFor(findOk, 10000);
        if (ok) { await sleep(rand(500, 1000)); ok.click(); }
      }
      let done = !!(await left());
      // 没跳转：确认窗口可能还开着（切到别的窗口时页面会变慢），再点几次
      for (let k = 0; k < 3 && !done && j.op !== 'price'; k++) {
        const again = [...document.querySelectorAll('button,a,span,div,p,li')].filter(e => /^(OK|はい|削除する|停止する)$/.test(e.textContent.trim()) && isVis(e) && !e.children.length).pop();
        if (again) again.click();
        done = !!(await waitFor(() => location.pathname !== editPath, 10000));
      }
      // 还是没跳转：直接去查商品页，确认结果
      if (!done && j.op === 'del') {
        const h = await fetch('/item/' + id, { credentials: 'include' }).then(r => r.status === 404 ? '' : r.text()).catch(() => null);
        if (h === '') done = true;
        else if (h) {
          const mm = h.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
          try { if (mm && !deepFind(JSON.parse(mm[1]), o => o.id === id && o.title)) done = true; } catch (e) {}
        }
      }
      if (done) { finish('done', 'OK'); toast('完成', '#090'); }
      else finish('fail', '点了按钮但页面没跳转，可能弹出了别的提示，这页留着你看一下');
    } catch (e) { finish('fail', '出错：' + e.message); }
  }

  function addFleaPanelButton() {
    if (document.getElementById('mbr-fopen')) return;
    const b = document.createElement('button');
    b.id = 'mbr-fopen';
    b.textContent = '助手面板';
    b.style.cssText = 'position:fixed;left:20px;bottom:80px;z-index:2147483600;padding:14px 26px;border:none;border-radius:28px;background:#f03;color:#fff;font-size:18px;font-weight:bold;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,.3)';
    b.onclick = () => { if (/^\/my\/item\/selling/.test(location.pathname)) openFleaPanel(); else { sessionStorage.mbrOpenFPanel = '1'; location.href = '/my/item/selling'; } };
    if (sessionStorage.mbrOpenFPanel && /^\/my\/item\/selling/.test(location.pathname)) { delete sessionStorage.mbrOpenFPanel; setTimeout(openFleaPanel, 1500); }
    document.body.appendChild(b);
  }

  // ============ 煤炉：找出卖断货的和卖不动的（只看，不改） ============
  async function openWatch(onSend) {
    if (document.getElementById('mbr-watch')) return;
    const cur = GM_getValue('mbr_items', { items: [] }).items || [];
    if (!cur.length) return alert('先「全量抓取」（要包含已售出）');
    const now = Date.now();
    // 存档：记下每件第一次见到的时间（按「最后更新」往回推，取最早），删掉的旧件也保留
    const seen = GM_getValue('mbr_mseen', {});
    cur.forEach(r => { const t = now - (r.days ?? 0) * 864e5; const o = seen[r.id]; seen[r.id] = { ...r, first: o?.first ? Math.min(o.first, t) : t }; });
    GM_setValue('mbr_mseen', seen);
    const curIds = new Set(cur.map(r => r.id));
    const all = cur.map(r => ({ ...r, first: seen[r.id].first }))
      .concat(Object.values(seen).filter(r => !curIds.has(r.id) && r.status !== 'sold').map(r => ({ ...r, status: 'gone' })));
    const W = document.createElement('div');
    W.id = 'mbr-watch';
    W.style.cssText = 'position:fixed;inset:24px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;font-size:14px;color:#222';
    const bt = (bg = '#fff', c = '#222') => `padding:6px 14px;border:1px solid #aaa;border-radius:6px;background:${bg};color:${c};cursor:pointer`;
    const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    W.innerHTML = `<div style="display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid #ddd;flex-wrap:wrap">
        <b style="font-size:17px">找出卖断货的和卖不动的</b><span id="wt-tabs" style="display:flex;gap:6px;flex-wrap:wrap"></span><span style="flex:1"></span>
        <button id="wt-send" style="${bt('#c50', '#fff')}">把勾选的送到「批量操作」</button><button id="wt-x" style="${bt()}">关闭</button></div>
      <div id="wt-opt" style="padding:6px 12px;border-bottom:1px solid #eee;color:#444;line-height:1.9"></div>
      <div id="wt-body" style="flex:1;overflow:auto;padding:6px 12px">准备中…</div>`;
    document.body.appendChild(W);
    const $ = id => W.querySelector('#' + id);
    $('wt-x').onclick = () => W.remove();
    // フリマ 已售出（参考）
    const fSold = (GM_getValue(FDB, { items: [] }).items || []).filter(r => r.status === 'SOLD');
    const hashes = GM_getValue(HKEY, {});
    const need = all.concat(fSold).filter(r => thumbOf(r) && !hashes[r.id]);
    for (let i = 0; i < need.length; i += 8) {
      if (!document.getElementById('mbr-watch')) return;
      $('wt-body').textContent = `识别商品主图：${i}/${need.length}（算过的会记住，下次很快）…`;
      const part = need.slice(i, i + 8);
      const hs = await Promise.all(part.map(r => imgHash(thumbOf(r))));
      part.forEach((r, k) => { if (hs[k]) hashes[r.id] = hs[k]; });
      if (i % 200 === 0) GM_setValue(HKEY, hashes);
    }
    GM_setValue(HKEY, hashes);
    $('wt-body').textContent = '分组中…'; await sleep(50);
    const groups = groupItems(all, hashes);
    const hv = id => hashes[id] ? [parseInt(hashes[id].slice(0, 8), 16), parseInt(hashes[id].slice(8), 16)] : null;
    const fInfo = fSold.map(r => ({ r, h: hv(r.id), bg: bigrams(sigOf(r.title)) }));
    const G = groups.map((g, gid) => {
      const L = g.list, by = st => L.filter(r => r.status === st);
      const sold = by('sold'), pub = by('public'), stop = by('stopped');
      const live = L.filter(r => r.status !== 'sold');
      const sd = sold.map(r => r.days ?? 99999);
      const gh = L.slice(0, 20).map(r => ({ h: hv(r.id), bg: bigrams(sigOf(r.title)) }));
      const fCnt = fInfo.filter(m => thickOk(m.r.title, L[0].title) && gh.some(x => { const d = x.h && m.h ? hamming(x.h, m.h) : 99; return d <= 6 || (d <= 14 && jacc(x.bg, m.bg) >= 0.5); })).length;
      const keep = [...pub].sort((a, b) => (b.likes || 0) - (a.likes || 0) || (b.views || 0) - (a.views || 0))[0];
      return { gid, g, name: g.name, L, sold: sold.length, pub, stop, fCnt, keepId: keep?.id,
        lastSold: sd.length ? Math.min(...sd) : null, soldIn: n => sd.filter(d => d <= n * 30).length,
        earliest: live.length ? Math.floor((now - Math.min(...live.map(r => r.first || now))) / 864e5) : 0,
        relists: Math.max(0, live.length - 1),
        views: live.reduce((a, r) => a + (r.views || 0), 0), likes: live.reduce((a, r) => a + (r.likes || 0), 0),
        price: (pub[0] || sold[0] || L[0]).price, thumb: thumbOf(pub[0] || sold[0] || L[0]) };
    });
    const opt = { months: 5, days: 60, relists: 2, likes: 2, hot: 3, few: 1 };
    const TABS = {
      out: ['🔴 卖断货了', g => g.soldIn(opt.months) && !g.pub.length,
        g => `N 个月内卖出过、现在一件都没在卖。停止中的可以直接再出品，没有的要补货。`],
      low: ['🟠 快断货', g => g.soldIn(opt.months) >= 2 && g.pub.length > 0 && g.pub.length <= opt.few, () => '最近卖得不错，但只剩很少几件在卖，考虑补货。'],
      slow: ['🔵 卖不动', g => g.pub.length && !g.sold && !g.fCnt && (g.earliest >= opt.days || g.relists >= opt.relists) && g.likes <= opt.likes,
        () => '在卖，但同款在煤炉和フリマ都没卖出过，挂了很久或重挂过好几次，也没什么人点赞。考虑下架 / 删除 / 大幅降价。'],
      watch: ['🟣 有人看没人买', g => g.pub.length && !g.soldIn(opt.months) && g.likes >= opt.hot,
        () => '在卖、最近没卖出，但赞不少。降价时煤炉会通知点过赞的人，可以试试小幅降价。'],
      dup: ['🟡 重复出品', g => g.pub.length >= 2, () => '同款同时挂了好几件。绿底【建议留下】是赞/浏览最多的那件。分组可能有错，请逐组看。'],
    };
    let tab = 'out'; const pick = new Set();
    function draw() {
      $('wt-tabs').innerHTML = Object.entries(TABS).map(([k, t]) => `<button data-t="${k}" style="${bt(tab === k ? '#06c' : '#fff', tab === k ? '#fff' : '#222')}">${t[0]} ${G.filter(t[1]).length}</button>`).join('');
      $('wt-tabs').querySelectorAll('[data-t]').forEach(b => b.onclick = () => { tab = b.dataset.t; draw(); });
      $('wt-opt').innerHTML = `<b style="color:#06c">${TABS[tab][2]()}</b><br>
        近 <input id="o-m" type="number" value="${opt.months}" style="width:45px"> 个月算「最近」；卖不动：同款最早 ≥ <input id="o-d" type="number" value="${opt.days}" style="width:55px"> 天或重挂 ≥ <input id="o-r" type="number" value="${opt.relists}" style="width:40px"> 次、合计赞 ≤ <input id="o-l" type="number" value="${opt.likes}" style="width:40px">；
        有人看：赞 ≥ <input id="o-h" type="number" value="${opt.hot}" style="width:40px">；快断货：在卖 ≤ <input id="o-f" type="number" value="${opt.few}" style="width:40px"> 件。
        <span style="color:#888">（フリマ 已售出 ${fSold.length} 件参与对比；「同款最早」从存档算，刚开始会偏短）</span>
        <button id="wt-all" style="${bt()}">全选本页</button> <button id="wt-none" style="${bt()}">全不选</button> <b id="wt-n" style="color:#c00">已选 ${pick.size}</b>`;
      [['o-m', 'months'], ['o-d', 'days'], ['o-r', 'relists'], ['o-l', 'likes'], ['o-h', 'hot'], ['o-f', 'few']].forEach(([i, k]) => $(i).onchange = e => { opt[k] = +e.target.value || 0; draw(); });
      const gs = G.filter(TABS[tab][1]).sort((a, b) => tab === 'slow' ? b.earliest - a.earliest : tab === 'watch' ? b.likes - a.likes : b.soldIn(opt.months) - a.soldIn(opt.months) || b.sold - a.sold);
      // 每行一个商品：在卖的（卖断货那栏没有在卖的，就列停止中的，方便再出品）
      const rowsOf = g => {
        const L = tab === 'out' ? (g.stop.length ? g.stop : [g.L.find(r => r.status === 'sold')]) : g.pub;
        return L.filter(Boolean).sort((a, b) => (b.id === g.keepId) - (a.id === g.keepId)).map((r, k) => ({ r, g, first: k === 0 }));
      };
      const rows = gs.flatMap(rowsOf);
      const canPick = r => r.status === 'public' || r.status === 'stopped';
      $('wt-all').onclick = () => { rows.forEach(x => { if (canPick(x.r) && !(tab === 'dup' && x.r.id === x.g.keepId)) pick.add(x.r.id); }); draw(); };
      $('wt-none').onclick = () => { pick.clear(); draw(); };
      const ST = { public: '<span style="color:#090">出品中</span>', stopped: '<span style="color:#c60">停止中</span>', sold: '<span style="color:#888">已售出</span>' };
      $('wt-body').innerHTML = rows.length ? `<table style="width:100%;border-collapse:collapse"><thead style="position:sticky;top:0;background:#f0f0f0"><tr>
        <th></th><th></th><th style="text-align:left">标题</th><th>状态</th><th>价格</th><th>煤炉已售<br>（近 ${opt.months} 月）</th><th>最近卖出</th><th>在卖/停止</th><th>同款最早</th><th>重挂</th><th>合计 浏览/赞</th><th>フリマ 已售</th></tr></thead><tbody>${rows.map(({ r, g, first }) => `
        <tr style="border-bottom:1px solid #eee;${first ? 'border-top:3px solid #bbb;' : ''}${tab === 'dup' && r.id === g.keepId ? 'background:#eefbe9' : ''}">
          <td>${canPick(r) ? `<input type="checkbox" data-id="${r.id}" ${pick.has(r.id) ? 'checked' : ''}>` : ''}</td>
          <td><img src="${thumbOf(r)}" style="width:44px;height:44px;object-fit:cover"></td>
          <td><a href="/item/${r.id}" target="_blank" style="color:#222">${esc(r.title)}</a>${tab === 'dup' ? (r.id === g.keepId ? ' <b style="color:#090">【建议留下】</b>' : ' <span style="color:#c60">【多出来的】</span>') : ''}</td>
          <td style="text-align:center">${ST[r.status] || ''}</td>
          <td style="text-align:right">¥${(r.price || 0).toLocaleString()}</td>
          ${first ? `<td style="text-align:center">${g.sold}（${g.soldIn(opt.months)}）</td>
          <td style="text-align:center">${g.lastSold == null ? '-' : g.lastSold >= 180 ? '半年以上' : g.lastSold + ' 天前'}</td>
          <td style="text-align:center">${g.pub.length} / ${g.stop.length}</td>
          <td style="text-align:center">${g.earliest} 天</td><td style="text-align:center">${g.relists}</td>
          <td style="text-align:center">${g.views} / ${g.likes}</td><td style="text-align:center">${g.fCnt}</td>` : '<td colspan="7"></td>'}</tr>`).join('')}</tbody></table>` : '<div style="padding:20px;color:#888">这一类没有商品</div>';
      $('wt-body').querySelectorAll('[data-id]').forEach(c => c.onchange = () => { c.checked ? pick.add(c.dataset.id) : pick.delete(c.dataset.id); $('wt-n').textContent = `已选 ${pick.size}`; });
    }
    $('wt-send').onclick = () => { if (!pick.size) return alert('还没有勾选'); W.remove(); onSend([...pick]); };
    draw();
  }

  // ============ 腾位置：找出 フリマ 卖不动的商品（按同款看） ============
  async function openRoom(onPick) {
    if (document.getElementById('mbr-room')) return;
    const cur = GM_getValue(FDB, { items: [] }).items;
    if (!cur.length) return alert('先点「抓取」');
    if (!cur.some(r => r.status === 'SOLD')) alert('数据里没有已售出，结果不准。请重新「抓取」一次。');
    const W = document.createElement('div');
    W.id = 'mbr-room';
    W.style.cssText = 'position:fixed;inset:24px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;font-size:14px;color:#222';
    const bt = (bg = '#fff', c = '#222') => `padding:6px 14px;border:1px solid #aaa;border-radius:6px;background:${bg};color:${c};cursor:pointer`;
    const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    W.innerHTML = `<div style="display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid #ddd;flex-wrap:wrap">
        <b style="font-size:17px">腾位置（フリマ 卖不动的）</b><span id="rm-tabs" style="display:flex;gap:6px"></span><span style="flex:1"></span>
        <button id="rm-pick" style="${bt('#c00', '#fff')}">加入勾选（回面板执行）</button><button id="rm-x" style="${bt()}">关闭</button></div>
      <div id="rm-opt" style="padding:6px 12px;border-bottom:1px solid #eee;color:#444"></div>
      <div id="rm-body" style="flex:1;overflow:auto;padding:6px 12px">准备中…</div>`;
    document.body.appendChild(W);
    const $ = id => W.querySelector('#' + id);
    $('rm-x').onclick = () => W.remove();
    const now = Date.now(), dd = t => t ? Math.floor((now - Date.parse(t)) / 864e5) : null;
    // フリマ：当前数据 + 存档里已经消失的旧件（删掉的）
    const seen = GM_getValue(FSEEN, {});
    const curIds = new Set(cur.map(r => r.id));
    const fl = cur.concat(Object.values(seen).filter(r => !curIds.has(r.id)).map(r => ({ ...r, status: r.status === 'SOLD' ? 'SOLD' : 'GONE' })))
      .map(r => ({ id: r.id, title: r.title, thumb: r.thumb, price: r.price, views: r.views || 0, likes: r.likes || 0, raw: r.status,
        open: dd(r.open), soldDays: r.status === 'SOLD' ? dd(r.upd) : null,
        status: { OPEN: 'public', CLOSE: 'stopped', SOLD: 'sold' }[r.status] || 'stopped' }));
    // 煤炉已售出（煤炉面板抓过才有）
    const mSold = (GM_getValue('mbr_items', { items: [] }).items || []).filter(r => r.status === 'sold');
    const hashes = GM_getValue(HKEY, {});
    const need = fl.concat(mSold).filter(r => thumbOf(r) && !hashes[r.id]);
    for (let i = 0; i < need.length; i += 8) {
      if (!document.getElementById('mbr-room')) return;
      $('rm-body').textContent = `识别商品主图：${i}/${need.length}（算过的会记住，下次很快）…`;
      const part = need.slice(i, i + 8);
      const hs = await Promise.all(part.map(r => imgHash(thumbOf(r))));
      part.forEach((r, k) => { if (hs[k]) hashes[r.id] = hs[k]; });
      if (i % 200 === 0) GM_setValue(HKEY, hashes);
    }
    GM_setValue(HKEY, hashes);
    $('rm-body').textContent = '分组中…'; await sleep(50);
    const groups = groupItems(fl, hashes);
    const hv = id => hashes[id] ? [parseInt(hashes[id].slice(0, 8), 16), parseInt(hashes[id].slice(8), 16)] : null;
    const mInfo = mSold.map(r => ({ r, h: hv(r.id), bg: bigrams(sigOf(r.title)) }));
    const rows = [];
    groups.forEach(g => {
      const L = g.list, open = L.filter(r => r.raw === 'OPEN');
      if (!open.length) return;
      const sold = L.filter(r => r.raw === 'SOLD');
      const earliest = Math.max(...L.map(r => r.open ?? 0));
      const copies = L.filter(r => r.raw !== 'SOLD').length;
      const lastSold = sold.length ? Math.min(...sold.map(r => r.soldDays ?? 99999)) : null;
      const views = L.filter(r => r.raw !== 'SOLD').reduce((a, r) => a + r.views, 0), likes = L.filter(r => r.raw !== 'SOLD').reduce((a, r) => a + r.likes, 0);
      // 煤炉同款卖出几件：主图几乎一样，或者主图比较像 + 标题大部分一样
      const gh = L.map(r => ({ h: hv(r.id), bg: bigrams(sigOf(r.title)) }));
      const mCnt = mInfo.filter(m => gh.some(x => { const d = x.h && m.h ? hamming(x.h, m.h) : 99; return d <= 6 || (d <= 14 && jacc(x.bg, m.bg) >= 0.5); })).length;
      const keepId = [...open].sort((a, b) => b.likes - a.likes || b.views - a.views)[0].id;
      const gid = rows.length;
      open.forEach(r => rows.push({ r, g, gid, earliest, copies, relists: copies - 1, fSold: sold.length, lastSold, mCnt, views, likes, multi: open.length >= 2, keepMe: r.id === keepId }));
    });
    const opt = { days: 60, relists: 2, likes: 2, months: 5 };
    const cat = x => {
      if (x.lastSold != null && x.lastSold <= opt.months * 30) return 'keep';
      if (x.multi) return 'dup';
      const old = x.earliest >= opt.days || x.relists >= opt.relists;
      if (!x.fSold && !x.mCnt && old && x.likes <= opt.likes) return 'red';
      if (!x.fSold && x.mCnt && old) return 'orange';
      return 'other';
    };
    const TABS = { red: '🔴 建议下架', orange: '🟠 フリマ 卖不动・煤炉卖得动', dup: '🟡 重复出品', keep: '🟢 保留', other: '⚪ 其他（观察）' };
    let tab = 'red'; const pick = new Set();
    function draw() {
      rows.forEach(x => x.c = cat(x));
      $('rm-tabs').innerHTML = Object.entries(TABS).map(([k, n]) => `<button data-t="${k}" style="${bt(tab === k ? '#06c' : '#fff', tab === k ? '#fff' : '#222')}">${n} ${rows.filter(x => x.c === k).length}</button>`).join('');
      $('rm-tabs').querySelectorAll('[data-t]').forEach(b => b.onclick = () => { tab = b.dataset.t; draw(); });
      $('rm-opt').innerHTML = `标准：同款最早上架 ≥ <input id="o-d" type="number" value="${opt.days}" style="width:55px"> 天，或重挂 ≥ <input id="o-r" type="number" value="${opt.relists}" style="width:45px"> 次；
        合计赞 ≤ <input id="o-l" type="number" value="${opt.likes}" style="width:45px">；<input id="o-m" type="number" value="${opt.months}" style="width:45px"> 个月内 フリマ 卖出过 = 保留。
        <span style="color:#888">（煤炉已售出 ${mSold.length} 件参与对比${mSold.length ? '' : '：没有数据，请在煤炉面板「全量抓取」'}）</span>
        ${tab === 'dup' ? '<br><b style="color:#c60">重复出品：每组同款全部列出，绿底【建议留下】是赞/浏览最多的那件，下面【多出来的】是其余的。「全选本页」不会勾【建议留下】。分组可能有错（厚度、OX 不同），请逐组看一下。</b><br>' : ''}
        <button id="rm-all" style="${bt()}">全选本页</button> <button id="rm-none" style="${bt()}">全不选</button> <b id="rm-n" style="color:#c00">已选 ${pick.size}</b>`;
      [['o-d', 'days'], ['o-r', 'relists'], ['o-l', 'likes'], ['o-m', 'months']].forEach(([i, k]) => $(i).onchange = e => { opt[k] = +e.target.value || 0; draw(); });
      const list = rows.filter(x => x.c === tab).sort((a, b) => tab === 'dup' ? (b.earliest - a.earliest || a.gid - b.gid || b.keepMe - a.keepMe) : b.earliest - a.earliest);
      $('rm-all').onclick = () => { list.forEach(x => { if (!(tab === 'dup' && x.keepMe)) pick.add(x.r.id); }); draw(); };
      $('rm-none').onclick = () => { pick.clear(); draw(); };
      $('rm-body').innerHTML = `<table style="width:100%;border-collapse:collapse"><thead style="position:sticky;top:0;background:#f0f0f0"><tr>
        <th></th><th></th><th style="text-align:left">标题</th><th>价格</th><th title="同款里最早那一件到今天">同款最早上架</th><th>重挂</th><th>同款合计 浏览/赞</th><th>フリマ 卖出</th><th>煤炉卖出</th></tr></thead><tbody>${list.map(x => `
        <tr style="border-bottom:1px solid #eee;${tab === 'dup' && x.keepMe ? 'border-top:3px solid #888;background:#eefbe9' : ''}">
          <td><input type="checkbox" data-id="${x.r.id}" ${pick.has(x.r.id) ? 'checked' : ''}></td>
          <td>${x.r.thumb ? `<img src="${x.r.thumb}" style="width:44px;height:44px;object-fit:cover">` : ''}</td>
          <td><a href="/item/${x.r.id}" target="_blank" style="color:#222">${esc(x.r.title)}</a>${tab === 'dup' ? (x.keepMe ? ' <b style="color:#090">【建议留下】</b>' : ' <span style="color:#c60">【多出来的】</span>') : x.multi ? ' <span style="color:#c90">（同款还有在卖的）</span>' : ''}</td>
          <td style="text-align:right">¥${(x.r.price || 0).toLocaleString()}</td>
          <td style="text-align:center">${x.earliest} 天</td><td style="text-align:center">${x.relists}</td>
          <td style="text-align:center">${x.views} / ${x.likes}</td>
          <td style="text-align:center">${x.fSold ? `${x.fSold}（最近 ${x.lastSold} 天前）` : '0'}</td>
          <td style="text-align:center">${x.mCnt}</td></tr>`).join('')}</tbody></table>${list.length ? '' : '<div style="padding:20px;color:#888">这一类没有商品</div>'}`;
      $('rm-body').querySelectorAll('[data-id]').forEach(c => c.onchange = () => { c.checked ? pick.add(c.dataset.id) : pick.delete(c.dataset.id); $('rm-n').textContent = `已选 ${pick.size}`; });
    }
    $('rm-pick').onclick = () => { if (!pick.size) return alert('还没有勾选'); onPick([...pick]); W.remove(); };
    draw();
  }

  function openFleaPanel() {
    if (document.getElementById('mbr-fpanel')) return;
    const W = document.createElement('div');
    W.id = 'mbr-fpanel';
    const bt = (bg = '#fff', c = '#222') => `padding:6px 12px;border:1px solid #aaa;border-radius:6px;background:${bg};color:${c};cursor:pointer;font-size:14px`;
    W.style.cssText = 'position:fixed;inset:20px;z-index:2147483646;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.4);display:flex;flex-direction:column;font-size:14px;color:#222';
    W.innerHTML = `
      <div style="display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid #ddd;flex-wrap:wrap">
        <b style="font-size:17px">Yahoo!フリマ 助手<span style="color:#999;font-weight:normal;font-size:13px">${typeof GM_info !== 'undefined' ? ' v' + GM_info.script.version : ''}</span></b>
        <button id="fp-scrape" style="${bt('#06c', '#fff')}">抓取</button>
        <button id="fp-special" style="${bt('#7a3', '#fff')}">特殊功能 ▾</button>
        <span style="display:none"><button id="fp-ana"></button><button id="fp-csv"></button></span>
        <span id="fp-at" style="color:#666"></span>
        <span id="fp-stale" style="display:none;background:#e00;color:#fff;font-weight:bold;padding:3px 10px;border-radius:4px"></span>
        <span style="flex:1"></span><button id="fp-close" style="${bt()}">关闭</button></div>
      <div style="display:flex;gap:10px;align-items:center;padding:8px 12px;border-bottom:1px solid #eee;flex-wrap:wrap">
        <label><input type="checkbox" class="fp-st" value="OPEN" checked> 出品中</label>
        <label><input type="checkbox" class="fp-st" value="CLOSE" checked> 停止中</label>
        <label><input type="checkbox" class="fp-st" value="SOLD"> 已售出</label>

        <label>关键词 <input id="fp-kw" placeholder="ラバー 黒 / -中古 / 黒|赤" title="空格=同时包含；-词=排除；黒|赤=任意一个" style="padding:4px 6px;border:1px solid #aaa;border-radius:4px;width:200px"></label>
        <span id="fp-count" style="color:#666"></span></div>
      <div id="fp-row2" style="display:flex;gap:14px;align-items:center;padding:6px 12px;border-bottom:1px solid #eee;background:#fff8e1;flex-wrap:wrap">
        <b style="color:#a60">出品中的商品再筛选：</b>
        <label title="同一种商品挂了 2 件以上（标题去掉编号后比对；做过销售分析的也会比对主图）"><input type="checkbox" id="fp-dup"> 只看重复（同一种挂了 2 件以上）</label>
        <label title="同一种商品（包括以前卖掉的）一件都没卖出过；需要抓取时连已售出一起抓"><input type="checkbox" id="fp-never"> 只看从没卖出过的</label>
        <span style="color:#999;font-size:12px">（只在勾了「出品中」时出现；两个可以同时勾）</span></div>
      <div style="display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid #eee;flex-wrap:wrap">
        <label><input type="checkbox" id="fp-all"> 全选（当前筛选）</label>
        <button id="fp-add50" style="${bt()}">+50</button>
        <span id="fp-sel">已选 0</span>
        <span style="margin-left:10px">改价：<select id="fp-pm" style="padding:4px"><option value="set">统一设为</option><option value="add">每件加</option><option value="sub">每件减</option></select>
          <input id="fp-pv" type="number" min="0" style="padding:4px 6px;border:1px solid #aaa;border-radius:4px;width:90px"> 円</span>
        <button id="fp-price" style="${bt('#f60', '#fff')}">批量改价</button>
        <button id="fp-relist" style="${bt('#e33', '#fff')}">批量再出品（停旧）</button>
        <button id="fp-stop" style="${bt('#555', '#fff')}">批量停止</button>
        <button id="fp-del" style="${bt('#c00', '#fff')}">批量删除</button>
        <button id="fp-qstop" style="${bt()}">暂停</button>
        <button id="fp-qgo" style="${bt()}">继续</button>
        <span id="fp-q" style="color:#06c;font-weight:bold"></span></div>
      <div style="flex:1;display:flex;min-height:0">
        <div id="fp-list" style="flex:1;overflow:auto"></div>
        <div id="fp-log" style="width:300px;overflow:auto;border-left:1px solid #eee;padding:6px;font-size:12px;color:#444;white-space:pre-wrap"></div></div>`;
    document.body.appendChild(W);
    const $ = id => W.querySelector('#' + id);
    const data = () => GM_getValue(FDB, { items: [], at: 0 });
    const getQ = () => GM_getValue(FQ, null);
    const setQ = q => GM_setValue(FQ, q);
    const log = m => { $('fp-log').textContent = new Date().toLocaleTimeString() + ' ' + m + '\n' + $('fp-log').textContent; };
    const selected = new Set();
    let view = [];
    const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');

    function render() {
      const { items, at } = data();
      const mins = at ? Math.floor((Date.now() - at) / 60e3) : 0;
      if (at && mins >= 10) { $('fp-stale').style.display = ''; $('fp-stale').textContent = `⚠ 数据是 ${mins >= 120 ? Math.floor(mins / 60) + ' 小时' : mins + ' 分钟'}前的，建议重新抓取`; }
      else $('fp-stale').style.display = 'none';
      $('fp-at').textContent = at ? `共 ${items.length} 条（${new Date(at).toLocaleString()} 抓取）` : '还没有抓取';
      const sts = [...W.querySelectorAll('.fp-st:checked')].map(c => c.value);
      const kws = norm($('fp-kw').value).toLowerCase().split(' ').filter(Boolean);
      const kwOk = t => { t = norm(t).toLowerCase(); return kws.every(w => w.startsWith('-') && w.length > 1 ? !t.includes(w.slice(1)) : w.split('|').filter(Boolean).some(x => t.includes(x))); };
      view = items.filter(r => sts.includes(r.status) && kwOk(r.title));
      const openOn = sts.includes('OPEN');
      $('fp-row2').style.display = openOn ? 'flex' : 'none';
      const dupOn = openOn && $('fp-dup').checked, neverOn = openOn && $('fp-never').checked;
      if (dupOn || neverOn) {
        // 用全部商品（含已售出）分组，再只看出品中的
        const all = items.map(r => ({ ...r, status: { OPEN: 'public', CLOSE: 'stopped', SOLD: 'sold' }[r.status] }));
        const gs = groupItems(all, GM_getValue(HKEY, {}));
        const gi = {}, gOpen = {}, gSold = {};
        gs.forEach((g, k) => g.list.forEach(r => { gi[r.id] = k; gOpen[k] = (gOpen[k] || 0) + (r.status === 'public' ? 1 : 0); gSold[k] = (gSold[k] || 0) + (r.status === 'sold' ? 1 : 0); }));
        view = view.filter(r => r.status === 'OPEN' && (!dupOn || gOpen[gi[r.id]] >= 2) && (!neverOn || !gSold[gi[r.id]]));
        view.sort((a, b) => gi[a.id] - gi[b.id]);
        if (neverOn && !items.some(r => r.status === 'SOLD')) log('提示：数据里没有已售出，「从没卖出过」不准，请重新抓取');
      }
      if (fsort && !dupOn && !neverOn) {
        const tm = r => Date.parse((r.status === 'SOLD' ? r.upd : r.open) || '') || 0;
        const val = r => fsort === 'time' ? tm(r) : r[fsort] ?? -1;
        view = [...view].sort((a, b) => (val(a) - val(b)) * fdir);
      }
      const arr = k => fsort === k ? (fdir > 0 ? ' ▲' : ' ▼') : ' ⇅';
      $('fp-count').textContent = `显示 ${view.length} 条`;
      $('fp-list').innerHTML = `<table style="width:100%;border-collapse:collapse"><thead style="position:sticky;top:0;background:#f0f0f0"><tr>
        <th></th><th></th><th style="text-align:left">标题</th><th>状态</th>
        <th class="fp-sort" data-k="price" style="cursor:pointer;color:#06c">价格${arr('price')}</th>
        <th class="fp-sort" data-k="views" style="cursor:pointer;color:#06c">浏览${arr('views')}</th>
        <th class="fp-sort" data-k="likes" style="cursor:pointer;color:#06c">赞${arr('likes')}</th>
        <th class="fp-sort" data-k="time" style="cursor:pointer;color:#06c" title="在卖的按出品时间，已售出的按成交时间">时间${arr('time')}</th></tr></thead><tbody>${view.map(r => `
        <tr style="border-bottom:1px solid #eee;${r.status === 'CLOSE' ? 'background:#fff8e6' : ''}">
          <td><input type="checkbox" data-id="${r.id}" ${selected.has(r.id) ? 'checked' : ''}></td>
          <td>${r.thumb ? `<img src="${r.thumb}" style="width:44px;height:44px;object-fit:cover">` : ''}</td>
          <td><a href="/item/${r.id}" target="_blank" style="color:#222">${esc(r.title)}</a></td>
          <td style="text-align:center;color:${r.status === 'OPEN' ? '#090' : r.status === 'SOLD' ? '#888' : '#c60'}">${{ OPEN: '出品中', CLOSE: '停止中', SOLD: '已售出' }[r.status]}</td>
          <td style="text-align:right">¥${(r.price || 0).toLocaleString()}</td>
          <td style="text-align:right">${r.views ?? ''}</td><td style="text-align:right">${r.likes ?? ''}</td>
          <td style="text-align:center;color:#888">${esc(r.age)}</td></tr>`).join('')}</tbody></table>`;
      $('fp-sel').textContent = `已选 ${selected.size}`;
    }
    // 点表头排序：第一次从大到小（时间是新→旧），再点反过来，第三次恢复
    let fsort = null, fdir = -1;
    $('fp-list').addEventListener('click', e => {
      const th = e.target.closest('.fp-sort'); if (!th) return;
      const k = th.dataset.k;
      if (fsort !== k) { fsort = k; fdir = -1; } else if (fdir === -1) fdir = 1; else fsort = null;
      render();
    });
    $('fp-list').addEventListener('change', e => { const id = e.target.dataset.id; if (!id) return; e.target.checked ? selected.add(id) : selected.delete(id); $('fp-sel').textContent = `已选 ${selected.size}`; });
    W.querySelectorAll('.fp-st').forEach(c => c.addEventListener('change', () => { selected.clear(); render(); }));
    $('fp-kw').addEventListener('input', render);
    ['fp-dup', 'fp-never'].forEach(id => $(id).addEventListener('change', () => { selected.clear(); render(); }));
    $('fp-all').onchange = e => { view.forEach(r => e.target.checked ? selected.add(r.id) : selected.delete(r.id)); render(); };
    $('fp-add50').onclick = () => { let last = -1; view.forEach((r, i) => { if (selected.has(r.id)) last = i; }); view.slice(last + 1, last + 51).forEach(r => selected.add(r.id)); render(); };
    $('fp-close').onclick = () => W.remove();
    // 统一成分析用的格式（天数用真实时间算：已售出用成交时间，在卖的用出品时间）
    const toAna = () => data().items.map(r => {
      const t = r.status === 'SOLD' ? r.upd : r.open;
      const days = t ? Math.floor((Date.now() - Date.parse(t)) / 864e5) : null;
      return { id: r.id, title: r.title, price: r.price, views: r.views, likes: r.likes, thumb: r.thumb, upd: r.age, days,
        status: { OPEN: 'public', CLOSE: 'stopped', SOLD: 'sold' }[r.status] };
    });
    $('fp-ana').onclick = () => { const it = toAna(); if (!it.length) return alert('先抓取一次'); if (!it.some(r => r.status === 'sold')) alert('数据里没有已售出，先重新「抓取」一次（新版会连已售出一起抓）'); openAnalysis(it); };
    $('fp-special').onclick = () => specialMenu([
      ['腾位置（找出卖不动的）', '#c00', () => openRoom(ids => { ids.forEach(id => selected.add(id)); render(); log(`已从「腾位置」勾选 ${ids.length} 件，可以点「批量停止」或「批量删除」`); }),
        '用途：フリマ 最多 500 件，找出该让位置的商品。<br>用法：先点「抓取」（会连已售出一起抓）；最好也在煤炉面板「全量抓取」过，这样能参考煤炉的销量。<br>按「同款」看：上架天数取同款最早那一件（重挂过的不会被当成新的），浏览、赞是同款合计，还会数重挂了几次。<br>4 类：🔴 建议下架｜🟠 フリマ 卖不动但煤炉卖得动｜🟡 重复出品｜🟢 保留。勾选后点「加入勾选」，回到面板用「批量停止 / 批量删除」。<br>从这一版起每次抓取都会存档，删掉的旧件也记得，越用越准。'],
      ['销售分析', '#7a3', () => $('fp-ana').click(),
        '用途：看哪些商品卖得好、断货了（N 个月内卖过、现在没在卖）、滞销、有人点赞没人买。<br>用法：先点「抓取」（会连已售出一起抓），再点这里。第一次要识别主图，フリマ 的图比较大，可能等几分钟。'],
      ['导出全部商品（CSV）', '#555', () => $('fp-csv').click(),
        '用途：把抓到的全部商品（标题、状态、价格、浏览、赞、出品时间、成交/更新时间、ID）下载成 CSV，可以发给别的 AI 分析。<br>用法：先「抓取」，再点这里。'],
    ]);
    $('fp-csv').onclick = () => {
      const it = data().items; if (!it.length) return alert('先抓取一次');
      const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      const lines = [['标题', '状态', '价格', '浏览', '赞', '出品时间', '最后更新', '商品ID'].map(q).join(',')]
        .concat(it.map(r => [r.title, { OPEN: '出品中', CLOSE: '停止中', SOLD: '已售出' }[r.status], r.price, r.views, r.likes, (r.open || '').slice(0, 10), (r.upd || '').slice(0, 10), r.id].map(q).join(',')));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv' }));
      a.download = `フリマ全商品_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
    };

    // ---- 抓取：后台读每一页的数据 ----
    $('fp-scrape').onclick = async () => {
      $('fp-scrape').disabled = true;
      try {
        const items = [];
        for (let p = 1; p <= 40; p++) {
          log(`抓取第 ${p} 页…`);
          const h = await fetch('/my/item/selling?page=' + p, { credentials: 'include' }).then(r => r.text());
          const m = h.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
          const s = m && JSON.parse(m[1])?.props?.initialState?.myState?.my?.sellingItems;
          const its = s?.items || [];
          if (!its.length) break;
          its.forEach(x => items.push({ id: x.id, title: x.title, price: x.price, status: x.sellStatus === 'OPEN' ? 'OPEN' : 'CLOSE',
            views: x.viewCount, likes: x.likeCount, age: x.elapsedTimeMessage || '', thumb: x.image?.url || '', open: x.openTime || '', upd: x.updateTime || '' }));
          if (its.length < 50) break;
          await sleep(rand(600, 1200));
        }
        // 已售出（取引中・取引完了）
        for (let p = 1; p <= 80; p++) {
          log(`抓取已售出第 ${p} 页…`);
          const h = await fetch('/my/item/sold?page=' + p, { credentials: 'include' }).then(r => r.text());
          const m = h.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
          const its = (m && JSON.parse(m[1])?.props?.initialState?.myState?.my?.soldItems?.items) || [];
          if (!its.length) break;
          its.forEach(x => items.push({ id: x.id, title: x.title, price: x.price, status: 'SOLD', views: x.viewCount, likes: x.likeCount,
            age: x.elapsedTimeMessage || '', thumb: x.image?.url || '', open: x.openTime || '', upd: x.updateTime || '' }));
          if (its.length < 50) break;
          await sleep(rand(600, 1200));
        }
        GM_setValue(FDB, { items, at: Date.now() });
        // 存档：每件见过的商品都记下来（删掉后也不丢），「腾位置」用它算同款最早上架时间、重挂次数
        { const seen = GM_getValue(FSEEN, {}); items.forEach(r => { seen[r.id] = { ...(seen[r.id] || {}), ...r }; }); GM_setValue(FSEEN, seen); }
        log(`抓取完成：出品中 ${items.filter(r => r.status === 'OPEN').length}，停止中 ${items.filter(r => r.status === 'CLOSE').length}，已售出 ${items.filter(r => r.status === 'SOLD').length}`);
        selected.clear(); render();
      } catch (e) { log('抓取出错：' + e.message); }
      $('fp-scrape').disabled = false;
    };

    // ---- 队列 ----
    function showQ() { const q = getQ(); $('fp-q').textContent = q ? `${q.label}：${q.i}/${q.ids.length}${q.running ? '（运行中）' : '（已暂停）'}` : ''; }
    function enqueue(op, okFn, extra = {}, extraMsg = '') {
      const map = Object.fromEntries(data().items.map(r => [r.id, r]));
      const ids = [...selected].filter(id => map[id] && okFn(map[id]));
      const skipped = selected.size - ids.length;
      if (!ids.length) return alert('选中的商品里没有可以执行这个操作的。');
      if (getQ()?.running) return alert('还有队列在运行，先暂停或等它结束。');
      if (!confirm(`${FOP[op]}：${ids.length} 件${skipped ? `（${skipped} 件不符合条件已跳过）` : ''}。${extraMsg}${op === 'del' ? '\n删除后不能恢复。' : ''}\n确定开始？`)) return;
      if (op === 'del' && !confirm(`再确认一次：删除 ${ids.length} 件商品，不能恢复。`)) return;
      setQ({ op, label: FOP[op], ids, i: 0, running: true, ok: 0, ng: 0, ...extra });
      log(`开始 ${FOP[op]}，共 ${ids.length} 件`);
      runQueue();
    }
    $('fp-stop').onclick = () => enqueue('stop', r => r.status === 'OPEN');
    $('fp-relist').onclick = () => enqueue('relist', r => r.status === 'OPEN' || r.status === 'CLOSE', {}, '\n每件：自动出一件一样的新商品，成功后把旧的停止。每件之间隔 20~60 秒。\n第一次建议只选 1~2 件试。');
    $('fp-del').onclick = () => enqueue('del', r => r.status !== 'SOLD');
    $('fp-price').onclick = () => {
      const mode = $('fp-pm').value, v = parseInt($('fp-pv').value, 10);
      if (isNaN(v) || v < 0) return alert('请先填金额');
      const map = Object.fromEntries(data().items.map(r => [r.id, r]));
      const prices = {}, lines = [], bad = [];
      [...selected].forEach(id => { const r = map[id]; if (!r || r.status === 'SOLD') return;
        const np = mode === 'set' ? v : mode === 'add' ? r.price + v : r.price - v;
        if (np < 300 || np > 9999999) bad.push(r.title.slice(0, 20) + ` → ¥${np}`);
        else if (np !== r.price) { prices[id] = np; lines.push(`¥${r.price} → ¥${np}  ${r.title.slice(0, 22)}`); } });
      if (bad.length) log(`低于 300 円，跳过 ${bad.length} 件：\n` + bad.join('\n'));
      if (!lines.length) return alert('没有需要改价的商品（新价格和原价一样，或者低于 300 円）。');
      log('改价预览：\n' + lines.join('\n'));
      enqueue('price', r => r.id in prices, { prices }, `\n\n预览（前 10 件，完整列表在右边日志）：\n${lines.slice(0, 10).join('\n')}`);
    };
    $('fp-qstop').onclick = () => { const q = getQ(); if (q) { setQ({ ...q, running: false }); log('已暂停'); showQ(); } };
    $('fp-qgo').onclick = () => { const q = getQ(); if (q && q.i < q.ids.length) { setQ({ ...q, running: true }); log('继续'); runQueue(); } };

    let busy = false;
    window.addEventListener('pagehide', () => {
      if (busy) GM_setValue(FQ, null);
      const m = getM();
      if (m && /^frl/.test(m.runId || '') && (m.phase === 'run' || m.phase === 'wait')) setM({ ...m, phase: 'stopped', msg: '面板已关闭' });
    });
    // 打开编辑页做一件（改价 / 停止 / 删除），等结果
    async function editJob(id, op, price) {
      const token = Math.random().toString(36).slice(2);
      GM_setValue(FJOB, { id, op, price, token, ts: Date.now(), phase: 'run' });
      const tab = GM_openInTab(`https://paypayfleamarket.yahoo.co.jp/item/${id}/edit`, { active: true, insert: true });
      let res = null;
      for (let s = 0; s < 90 && !res; s++) {
        await sleep(1000);
        const j = GM_getValue(FJOB, null);
        if (j && j.token === token && j.phase !== 'run') res = j;
      }
      if (res?.phase === 'done' || !res) { try { tab.close(); } catch (e) {} }   // 失败的页面留着给你看
      return res;
    }
    // 再出品一件：读旧商品 → 用多平台出品的流程在出品页自动填好、全自动出品
    async function relistOne(id) {
      const h = await fetch('/item/' + id, { credentials: 'include' }).then(r => r.text()).catch(() => '');
      const m = h.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      let src = null; try { src = m && readSrcFlea(JSON.parse(m[1])); } catch (e) {}
      if (!src || !src.images.length) return { phase: 'fail', msg: '读不到旧商品的信息' };
      const cat = mapCategory(src.crumbs, src.raw, src);
      const mm = GM_getValue(MKEY, null);
      if (mm && (mm.phase === 'run' || mm.phase === 'wait') && mm.ts && Date.now() - mm.ts < 30 * 60e3) return { phase: 'fail', msg: '多平台出品正在运行，等它结束再再出品' };
      const runId = 'frl' + Date.now().toString(36);
      setM({ tasks: [{ plat: 'f', title: src.raw, price: src.price, cat: cat.flea, fship: src.method === 'らくらくメルカリ便' ? 'YAMATO' : 'JAPAN_POST', auto: true }],
        i: 0, phase: 'run', runId, owner: runId, itemUrl: 'flea-relist', dry: false, cat, src, gap: null, nextNo: { prefix: '' }, msg: '', ts: Date.now() });
      const tab = GM_openInTab('https://paypayfleamarket-sec.yahoo.co.jp/item/add', { active: true, insert: true });
      log(`${id}：再出品中（出品页自动填写，全自动）…`);
      for (let s = 0; s < 600; s++) {   // 最多等 10 分钟：自动检查没通过时会停在出品页等你处理
        await sleep(1000);
        const x = getM();
        if (!x || x.runId !== runId) return { phase: 'fail', msg: '任务被别的操作覆盖了' };
        if (x.phase === 'wait') { setM({ ...x, phase: 'done' }); return /跳过/.test(x.msg || '') ? { phase: 'fail', msg: '你点了跳过' } : { phase: 'done' }; }
        if (x.phase === 'error' || x.phase === 'stopped') return { phase: 'fail', msg: x.msg || '已停止' };
      }
      try { tab.close(); } catch (e) {}
      const x = getM(); if (x && x.runId === runId) setM({ ...x, phase: 'stopped' });
      return { phase: 'fail', msg: '10 分钟没完成，跳过' };
    }
    async function runQueue() {
      if (busy) return; busy = true;
      try {
        while (true) {
          const q = getQ(); showQ();
          if (!q || !q.running) break;
          if (q.i >= q.ids.length) { setQ({ ...q, running: false }); log(`${q.label} 完成：成功 ${q.ok}，失败 ${q.ng}`);
            const sk = q.skips || [], A = sk.filter(x => x.kind === 'check'), B = sk.filter(x => x.kind !== 'check');
            if (A.length) log(`【需核对 ${A.length} 件】新的可能已出品，请逐个看一下：\n` + A.map(x => `  https://paypayfleamarket.yahoo.co.jp/item/${x.id}  ${x.msg}`).join('\n'));
            if (B.length) log(`【安全跳过 ${B.length} 件】可以以后重新跑：\n` + B.map(x => `  ${x.id}  ${x.msg}`).join('\n'));
            showQ(); break; }
          const id = q.ids[q.i];
          let res;
          if (q.op === 'relist') {
            res = await relistOne(id);
            const wasClosed = data().items.find(r => r.id === id)?.status === 'CLOSE';
            if (res?.phase === 'done' && !wasClosed) {   // 新的出品成功了，再把旧的停止（本来就停止中的不用）
              const st = await editJob(id, 'stop');
              if (st?.phase !== 'done') res = { phase: 'fail', msg: '新的已出品，但旧的没停掉：' + (st?.msg || '超时') + '，请手动停止旧的' };
            }
          } else {
            // 停止 / 删除 / 改价：重复做也不会乱，出错最多再试 2 次
            for (let att = 0; att < 3; att++) {
              if (att) { log(`${id}：第 ${att + 1} 次尝试…`); await sleep(15000); if (!getQ()?.running) break; }
              res = await editJob(id, q.op, q.prices?.[id]);
              if (res?.phase === 'done') break;
            }
          }
          const ok = res?.phase === 'done';
          log(`${id}：${ok ? '成功' : res ? '失败：' + res.msg : '超时，跳过'}`);
          if (ok) {   // 面板数据跟着更新
            const d = data();
            const items = q.op === 'del' ? d.items.filter(r => r.id !== id)
              : d.items.map(r => r.id !== id ? r : (q.op === 'stop' || q.op === 'relist') ? { ...r, status: 'CLOSE' } : { ...r, price: q.prices[id] });
            GM_setValue(FDB, { ...d, items }); selected.delete(id); render();
          }
          const q2 = getQ(); if (!q2) break;
          // 再出品失败：新的可能已经出了，算「需核对」；其它算「安全跳过」
          const kind = ok ? '' : (q.op === 'relist' && !/读不到旧商品|多平台出品正在运行/.test(res?.msg || '') ? 'check' : 'skip');
          const skips = (q2.skips || []).concat(ok ? [] : [{ id, kind, msg: res ? res.msg : '超时' }]);
          const cf = ok ? 0 : (q2.cf || 0) + 1;
          setQ({ ...q2, i: q2.i + 1, ok: q2.ok + (ok ? 1 : 0), ng: q2.ng + (ok ? 0 : 1), skips, cf });
          if (cf >= 3) { setQ({ ...getQ(), running: false }); log('⚠ 连续 3 件失败，队列已暂停（可能断网、登录掉了或网站改版）。检查一下后点「继续队列」。'); break; }
          if (q2.i + 1 < q2.ids.length) await sleep((q.op === 'relist' ? rand(BATCH_GAP_MIN, BATCH_GAP_MAX) : rand(GAP_MIN, GAP_MAX)) * 1000);
        }
      } finally { busy = false; showQ(); }
    }

    render(); showQ();
    const q = getQ();
    if (q) { setQ(null); if (q.i < q.ids.length) log(`上次的「${q.label}」做到 ${q.i}/${q.ids.length} 就关掉了，已清除，请重新勾选`); showQ(); }
  }

  // ============ ヤフオク：抓取自己出品中的清单（第 1 步，只读） ============
  const AKEY = 'mbr_aitems';   // { items:[{id,title,price,thumb}], at }
  function aucListButton() {
    if (document.getElementById('mbr-abtn')) return;
    const b = document.createElement('button');
    b.id = 'mbr-abtn'; b.textContent = 'ヤフオク 出品中清单';
    b.style.cssText = 'position:fixed;right:16px;top:120px;z-index:2147483647;padding:10px 16px;border:none;border-radius:8px;background:#c50;color:#fff;font-size:15px;font-weight:bold;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.3)';
    b.onclick = openAucList;
    document.body.appendChild(b);
    { const pr0 = GM_getValue('mbr_aprog2', null); if (pr0?.running && pr0.page === +(new URLSearchParams(location.search).get('page') || 1) && Date.now() - pr0.ts < 10 * 60e3) openAucList(); }
  }
  function parseAucList(doc, base) {
    const out = new Map();
    doc.querySelectorAll('a[href*="/jp/auction/"]').forEach(a => {
      if (a.closest('[id^="mbr-"]')) return;   // 跳过助手自己窗口里的链接（清单窗口里也有每件商品的链接）
      const m = a.href.match(/\/jp\/auction\/([a-z]?\d{6,})/i); if (!m) return;
      const id = m[1], t = (a.textContent || a.title || '').replace(/\s+/g, ' ').trim();
      let rid = id; { let el = a; for (let k = 0; k < 8 && el; k++, el = el.parentElement) { const mm = (el.innerText || el.textContent || '').match(/商品ID[：:]\s*([a-z]\d{6,})/i); if (mm) { if (mm[1].replace(/^[a-z]/i, '') === id.replace(/^[a-z]/i, '')) rid = mm[1]; break; } } }
      const o = out.get(rid) || { id: rid, title: '', price: null, thumb: '' };
      { const li = a.closest('li'); const t = (li?.innerText || '').replace(/\s+/g, ' ');
        if (/商品ID/.test(t)) {
          const pm = t.match(/([\d,]+)円/); if (pm) o.price = +pm[1].replace(/,/g, '');
          if (!o.thumb) { const im = li.querySelector('img[src*="yimg"]'); if (im) o.thumb = im.currentSrc || im.src; }
          // 残り時間：「10時間」「3日」「15分」「1日 2時間」，紧挨在「商品ID」前面
          const tm = t.match(/((?:\d+日\s*)?(?:\d+時間\s*)?(?:\d+分\s*)?)\s*商品ID/);
          if (tm && tm[1].trim()) { const g = tm[1]; const d = +(g.match(/(\d+)日/) || [0, 0])[1], h = +(g.match(/(\d+)時間/) || [0, 0])[1], mi = +(g.match(/(\d+)分/) || [0, 0])[1];
            o.endAt = Date.now() + ((d * 24 + h) * 60 + mi) * 60e3; o.endTxt = g.trim(); }
        } }
      if (t.length > o.title.length) o.title = t;
      const img = a.querySelector('img'); if (img && !o.thumb) o.thumb = img.getAttribute('src') || '';
      if (o.price == null && !a.closest('li')) { let el = a; for (let k = 0; k < 6 && el; k++, el = el.parentElement) { const pm = (el.textContent || '').match(/([\d,]{3,})\s*円/); if (pm) { o.price = +pm[1].replace(/,/g, ''); break; } } }
      out.set(rid, o);
    });
    if (!out.size) ([...doc.body.childNodes].filter(n => !(n.id || '').startsWith('mbr-')).map(n => n.innerText || n.textContent || '').join('\n')).split('\n').forEach(l => { const m = l.match(/商品ID[：:]\s*([a-z]?\d{6,})/i); if (m && !out.has(m[1])) out.set(m[1], { id: m[1], title: '', price: null, thumb: '' }); });
    const next = [...doc.querySelectorAll('a')].find(a => /^(次へ|次の\d*件|次のページ|>)$/.test(a.textContent.trim()) || /次へ/.test(a.textContent.trim()));
    return { items: [...out.values()], next: next ? new URL(next.getAttribute('href'), base).href : null };
  }
  const aSoon = r => r.endAt && r.endAt - Date.now() < 24 * 3600e3;   // 24 小时内会自动结束
  function openAucList() {
    if (document.getElementById('mbr-alist')) return;
    const W = document.createElement('div');
    W.id = 'mbr-alist';
    W.style.cssText = 'position:fixed;inset:24px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;font-size:14px;color:#222';
    const bt = (bg = '#fff', c = '#222') => `padding:6px 14px;border:1px solid #aaa;border-radius:6px;background:${bg};color:${c};cursor:pointer`;
    const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    W.innerHTML = `<div style="display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid #ddd;flex-wrap:wrap">
        <b style="font-size:17px">ヤフオク 出品中清单<span style="color:#999;font-weight:normal;font-size:13px">${typeof GM_info !== 'undefined' ? ' v' + GM_info.script.version : ''}</span></b>
        <button id="al-go" style="${bt('#06c', '#fff')}">从这一页开始抓取</button>
        <button id="al-csv" style="${bt()}">导出 CSV</button>
        <span style="border-left:1px solid #ccc;height:24px"></span>
        核对搜索：第 <input id="al-from" type="number" value="1" style="width:60px"> ~ <input id="al-to" type="number" value="50" style="width:60px"> 件
        <button id="al-chk" style="${bt('#c50', '#fff')}">开始核对</button><button id="al-stop" style="${bt()}">暂停</button>
        <select id="al-flt" style="padding:5px"><option value="">全部</option><option value="mu">只看搜不到+不确定</option><option value="miss">只看搜不到</option><option value="ok">只看搜得到</option><option value="unk">只看不确定</option><option value="none">只看没核对</option></select>
        <span style="border-left:1px solid #ccc;height:24px"></span>
        <button id="al-ckall" style="${bt()}">全选当前显示的</button><button id="al-cknone" style="${bt()}">全不选</button>
        下架间隔 <input id="al-eg1" type="number" value="${GM_getValue('mbr_aegap', { a: 5, b: 10 }).a}" style="width:45px">~<input id="al-eg2" type="number" value="${GM_getValue('mbr_aegap', { a: 5, b: 10 }).b}" style="width:45px">秒
        <button id="al-endsel" style="${bt('#c00', '#fff')}">下架已勾选的</button><b id="al-cknum" style="color:#c00"></b>
        <button id="al-log" style="${bt('#555', '#fff')}">下架记录</button>
        <button id="al-a2m" style="${bt('#7a3', '#fff')}">搜不到的 → 对应煤炉</button>
        <button id="al-end" style="${bt('#c00', '#fff')}">搜不到的 一口气下架</button>
        <span id="al-st" style="color:#666"></span><span style="flex:1"></span><button id="al-x" style="${bt()}">关闭</button></div>
      <div id="al-pbox" style="display:none;padding:8px 12px;background:#fffbe6;border-bottom:1px solid #eee">
        <div style="display:flex;align-items:center;gap:10px"><b id="al-plab" style="white-space:nowrap"></b>
        <div style="flex:1;height:18px;background:#eee;border-radius:9px;overflow:hidden"><div id="al-pbar" style="height:100%;width:0;background:#06c;transition:width .3s"></div></div>
        <b id="al-pnum" style="white-space:nowrap"></b></div></div>
      <div style="padding:6px 12px;background:#f6f6f6;color:#444;line-height:1.7">① 先打开 My オク 的「<b>出品中</b>」列表第 1 页，点「从这一页开始抓取」（自动翻页，只读）。<br>
        ② 核对搜索：用每件的标题去<b>公开搜索</b>（不带登录信息），看结果里有没有这件。每件隔 5~15 秒，只查不改；出现验证码、访问限制或连续 3 次出错会自动停。结果会保存，可以分几次做。<b>这个标签页请保持在前台</b>，放后台 Chrome 会把它拖得很慢。</div>
      <div id="al-body" style="flex:1;overflow:auto;padding:6px 12px"></div>`;
    document.body.appendChild(W);
    const $ = id => W.querySelector('#' + id);
    $('al-x').onclick = () => W.remove();
    const prog = (label, cur, total, extra = '') => { const pb = W.querySelector('#al-pbox'); if (!pb) return;
      if (label == null) { pb.style.display = 'none'; return; }
      pb.style.display = ''; W.querySelector('#al-plab').textContent = label;
      const pct = total ? Math.min(100, Math.round(cur / total * 100)) : 0;
      W.querySelector('#al-pbar').style.width = pct + '%';
      W.querySelector('#al-pnum').textContent = `${cur} / ${total || '?'}（${pct}%）${extra}`; };
    const aSel = new Set();
    let aLimit = 200;
    const show = () => {
      const d = GM_getValue(AKEY, null);
      $('al-st').textContent = d ? `共 ${d.items.length} 件（${new Date(d.at).toLocaleString()} 抓取）` : '还没有抓取';
      const R = GM_getValue('mbr_achk', {});
      const lab = { ok: '<span style="color:#090">搜得到</span>', miss: '<b style="color:#c00">搜不到</b>', unk: '<span style="color:#c90">不确定</span>', auto: '<span style="color:#888">已到期结束</span>' };
      const f = $('al-flt').value;
      const n = { ok: 0, miss: 0, unk: 0 }; if (d) d.items.forEach(r => { const x = R[r.id]?.res; if (x) n[x]++; });
      if (d) $('al-st').textContent = `出品中 ${d.items.filter(r => !R[r.id]?.ended && !R[r.id]?.alreadyEnded && !/^\s*(取り消し|取消)/.test(r.title)).length} 件（已下架的在「下架记录」）｜24 小时内结束 ${d.items.filter(aSoon).length}（会核对；搜不到的也会一起下架）｜搜得到 ${n.ok}｜搜不到 ${n.miss}｜不确定 ${n.unk}｜没核对 ${d.items.length - n.ok - n.miss - n.unk}`;
      $('al-body').innerHTML = d ? `<table style="width:100%;border-collapse:collapse">${d.items.map((r, i) => ({ r, i })).filter(({ r }) => !R[r.id]?.ended && !R[r.id]?.alreadyEnded && !/^\s*(取り消し|取消)/.test(r.title)).filter(({ r }) => !f || (f === 'none' ? !R[r.id] : f === 'mu' ? ['miss', 'unk'].includes(R[r.id]?.res) : R[r.id]?.res === f)).slice(0, aLimit).map(({ r, i }) => `<tr style="border-bottom:1px solid #eee">
        <td><input type="checkbox" class="al-ck" data-id="${r.id}" ${aSel.has(r.id) ? 'checked' : ''} ${R[r.id]?.ended ? 'disabled' : ''}></td>
        <td style="padding:4px 6px;white-space:nowrap">${R[r.id]?.res ? lab[R[r.id].res] : ''}${R[r.id]?.ended ? '<br><span style="color:#888">已下架</span>' : R[r.id]?.endErr ? '<br><span style="color:#c60">下架失败：' + R[r.id].endErr + '</span>' : ''}${R[r.id]?.relisted ? '<br><span style="color:#06c">已从煤炉出品</span>' : ''}</td>
        <td style="padding:4px 6px;color:#888">${i + 1}</td><td>${r.thumb ? `<img loading="lazy" src="${esc(r.thumb)}" style="width:40px;height:40px;object-fit:cover">` : ''}</td>
        <td style="padding:4px 6px"><a href="https://page.auctions.yahoo.co.jp/jp/auction/${r.id}" target="_blank" style="color:#222">${esc(r.title)}</a></td>
        <td style="padding:4px 6px;color:#888">${r.id}</td><td style="padding:4px 6px;white-space:nowrap;${aSoon(r) ? 'color:#fff;background:#999' : 'color:#888'}">${r.endAt ? (aSoon(r) ? (r.endAt < Date.now() ? '24小时内结束（已到期）' : '24小时内结束：还剩 ' + Math.max(0, Math.round((r.endAt - Date.now()) / 3600e3)) + ' 小时') : '还剩 ' + (r.endTxt || Math.round((r.endAt - Date.now()) / 3600e3) + '小时')) : ''}</td><td style="padding:4px 6px;text-align:right">${r.price != null ? '¥' + r.price.toLocaleString() : ''}</td></tr>`).join('')}</table>` + `<div style="padding:10px;text-align:center"><button id="al-more" style="padding:6px 20px">显示更多（现在显示前 ${aLimit} 件）</button></div>` : '';
      const mb = W.querySelector('#al-more'); if (mb) mb.onclick = () => { aLimit += 300; show(); };
    };
    // 翻页：直接打开 ?page=N（每页 50 件），读完这一页再打开下一页；进度存起来，整页刷新后接着做。
    // 只有「网址的页码 = 进度里要读的页码」的那个标签页会接着做，别的标签页不会抢着写
    const pageNo = () => +(new URLSearchParams(location.search).get('page') || 1);
    const run = async () => {
      let pr = GM_getValue('mbr_aprog2', null);
      if (!pr || !pr.running || pr.page !== pageNo() || Date.now() - pr.ts > 10 * 60e3) return;
      $('al-go').disabled = true;
      await waitFor(() => /商品ID/.test(document.body.innerText), 20000);
      await sleep(1500);
      const tm = document.body.innerText.match(/\/\s*([\d,]+)件/); const total = tm ? +tm[1].replace(/,/g, '') : (pr.total || 0);
      const { items } = parseAucList(document, location.href);
      pr = GM_getValue('mbr_aprog2', null); if (!pr || pr.token === undefined) return;
      items.forEach(r => { pr.all[r.id] = r; });
      const pages = Math.max(1, Math.ceil(total / 50));
      const n = Object.keys(pr.all).length;
      prog('抓取清单', n, total, `　第 ${pr.page} / ${pages} 页`);
      $('al-st').textContent = `第 ${pr.page} / ${pages} 页：本页 ${items.length} 件，共 ${n} 件…`;
      if (pr.page < pages && items.length) {
        GM_setValue('mbr_aprog2', { ...pr, total, page: pr.page + 1, ts: Date.now() });
        await sleep(rand(2000, 4000));
        const u = new URL(location.href); u.searchParams.set('page', pr.page + 1); location.href = u.href;
        return;
      }
      const list = Object.values(pr.all).filter(r => !/^\s*(取り消し|取消|終了)/.test(r.title));
      { const R = GM_getValue('mbr_achk', {}); let ch = 0; list.forEach(r => { const nn = r.id.replace(/^[a-z]/i, ''); if (nn !== r.id && R[nn] && !R[r.id]) { R[r.id] = R[nn]; delete R[nn]; ch++; } }); if (ch) GM_setValue('mbr_achk', R); }
      GM_setValue(AKEY, { items: list, at: Date.now() });
      GM_setValue('mbr_aprog2', null);
      show();
      prog('抓取完成', list.length, total);
      $('al-st').textContent += `　完成：${pr.page} 页，${list.length} 件${total && Math.abs(list.length - total) > 5 ? `（和页面上的 ${total} 件对不上，请截图给 Claude）` : ''}`;
      $('al-go').disabled = false;
    };
    $('al-go').onclick = () => {
      if (pageNo() !== 1) { GM_setValue('mbr_aprog2', { all: {}, page: 1, running: true, token: Math.random(), ts: Date.now() }); const u = new URL(location.href); u.searchParams.delete('page'); location.href = u.href; return; }
      GM_setValue('mbr_aprog2', { all: {}, page: 1, running: true, token: Math.random(), ts: Date.now() }); run();
    };
    { const pr0 = GM_getValue('mbr_aprog2', null); if (pr0?.running && pr0.page === pageNo() && Date.now() - pr0.ts < 10 * 60e3) setTimeout(run, 500); }
    const runEnd = async list => {
      let A = Math.max(2, +$('al-eg1').value || 5), B = Math.max(A, +$('al-eg2').value || A); GM_setValue('mbr_aegap', { a: A, b: B });
      let ok = 0, skip = 0, ng = 0, cf = 0;
      const isEnded = id => new Promise(res => GM_xmlhttpRequest({ method: 'GET', timeout: 20000, url: 'https://page.auctions.yahoo.co.jp/jp/auction/' + id,
        onload: x => res(/このオークションは終了しています|オークションは終了しました/.test(x.responseText || '')), onerror: () => res(false), ontimeout: () => res(false) }));
      for (let k = 0; k < list.length && document.getElementById('mbr-alist'); k++) {
        const id = list[k].id;
        $('al-st').textContent = `下架中 ${k + 1}/${list.length}（成功 ${ok}，已结束跳过 ${skip}，失败跳过 ${ng}）`;
        prog('下架', k + 1, list.length, `　成功 ${ok}｜已结束 ${skip}｜失败 ${ng}`);
        const R2 = GM_getValue('mbr_achk', {});
        if (await isEnded(id)) {   // 已经结束了（自动结束 / 之前下架过）：不用动，跳过
          skip++; R2[id] = { ...(R2[id] || {}), alreadyEnded: Date.now(), endErr: undefined }; GM_setValue('mbr_achk', R2); continue;
        }
        const res = await aucEnd(id);
        const R3 = GM_getValue('mbr_achk', {});
        if (res.ok) { ok++; cf = 0; aSel.delete(id); R3[id] = { ...(R3[id] || {}), ended: Date.now(), endErr: undefined }; }
        else { ng++; cf++; R3[id] = { ...(R3[id] || {}), endErr: res.msg }; }
        GM_setValue('mbr_achk', R3);
        if (cf >= 5) { alert('连续 5 件下架失败（' + res.msg + '），可能是登录掉了或网络问题，已停止。'); break; }
        if (k + 1 < list.length) await sleep(rand(A * 1000, B * 1000));
      }
      prog('下架结束', list.length, list.length, `　成功 ${ok}｜已结束 ${skip}｜失败 ${ng}`);
      show(); cknum(); alert(`下架结束：成功 ${ok}｜本来就结束了 ${skip}｜失败跳过 ${ng}\n详情看「下架记录」`);
    };
    $('al-flt').onchange = () => show();
    const cknum = () => { $('al-cknum').textContent = aSel.size ? `已选 ${aSel.size}` : ''; };
    $('al-body').addEventListener('change', e => { const c = e.target.closest('.al-ck'); if (!c) return; c.checked ? aSel.add(c.dataset.id) : aSel.delete(c.dataset.id); cknum(); });
    $('al-ckall').onclick = () => { $('al-body').querySelectorAll('.al-ck:not(:disabled)').forEach(c => aSel.add(c.dataset.id)); show(); cknum(); };
    $('al-cknone').onclick = () => { aSel.clear(); show(); cknum(); };
    $('al-endsel').onclick = async () => {
      const d = GM_getValue(AKEY, null); if (!d) return;
      const list = d.items.filter(r => aSel.has(r.id) && !GM_getValue('mbr_achk', {})[r.id]?.ended);
      if (!list.length) return alert('还没有勾选');
      if (!confirm(`下架（出品取消）已勾选的 ${list.length} 件：\n\n${list.slice(0, 8).map(r => '・' + r.title.slice(0, 40)).join('\n')}${list.length > 8 ? '\n…' : ''}\n\n有人出价的会跳过。下架后不能恢复。确定？`)) return;
      if (prompt(`再确认一次：请输入件数「${list.length}」`) !== String(list.length)) return alert('件数不对，已取消');
      await runEnd(list);
    };
    $('al-a2m').onclick = () => openA2M();
    $('al-log').onclick = () => {
      const d = GM_getValue(AKEY, { items: [] }), R = GM_getValue('mbr_achk', {});
      const byId = Object.fromEntries(d.items.map(r => [r.id, r]));
      const rows = Object.entries(R).filter(([, x]) => x.ended || x.endErr).map(([id, x]) => ({ id, x, r: byId[id] || { title: '(清单里已经没有)', id } }))
        .sort((a, b) => (b.x.ended || 0) - (a.x.ended || 0));
      const ok = rows.filter(y => y.x.ended), ng = rows.filter(y => !y.x.ended);
      const cnt = k => ok.filter(y => (y.x.res || 'none') === k).length;
      const LB = { miss: '<b style="color:#c00">搜不到</b>', ok: '<b style="color:#090">搜得到</b>', unk: '<span style="color:#c90">不确定</span>', none: '<span style="color:#888">没核对</span>' };
      const V = document.createElement('div');
      V.style.cssText = 'position:fixed;inset:40px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.5);display:flex;flex-direction:column;font-size:14px;color:#222';
      const row = y => `<tr style="border-bottom:1px solid #eee"><td style="padding:4px 8px;white-space:nowrap">${LB[y.x.res || 'none']}</td>
        <td style="padding:4px 8px;white-space:nowrap;color:#666">${y.x.ended ? new Date(y.x.ended).toLocaleString() : ''}</td>
        <td style="padding:4px 8px"><a href="https://page.auctions.yahoo.co.jp/jp/auction/${y.id}" target="_blank" style="color:#222">${String(y.r.title).replace(/</g, '&lt;')}</a>${y.x.relisted ? ' <span style="color:#06c">（已从煤炉重新出品）</span>' : ''}</td>
        <td style="padding:4px 8px;color:#888">${y.id}</td>${y.x.ended ? '' : `<td style="padding:4px 8px;color:#c60">${String(y.x.endErr || '').replace(/</g, '&lt;')}</td>`}</tr>`;
      V.innerHTML = `<div style="display:flex;gap:10px;align-items:center;padding:10px 12px;border-bottom:1px solid #ddd">
          <b style="font-size:17px">下架记录</b><span>已下架 <b>${ok.length}</b> 件：搜不到 <b style="color:#c00">${cnt('miss')}</b>｜搜得到 <b style="color:#090">${cnt('ok')}</b>｜不确定 ${cnt('unk')}｜没核对 ${cnt('none')}｜下架失败 <b style="color:#c60">${ng.length}</b></span>
          <span style="flex:1"></span><button id="lg-x" style="${bt()}">关闭</button></div>
        <div style="flex:1;overflow:auto;padding:6px 12px">
          ${cnt('ok') ? '<div style="background:#fee;color:#c00;padding:6px 10px;margin:4px 0;border-radius:6px">⚠ 有「搜得到」的商品被下架了，请看一下是不是你手动勾选的。</div>' : ''}
          <h3 style="margin:8px 0">已下架（新的在上面）</h3><table style="width:100%;border-collapse:collapse">${ok.map(row).join('') || '<tr><td style="color:#888;padding:8px">还没有</td></tr>'}</table>
          ${(() => { const ae = Object.entries(R).filter(([, x]) => x.alreadyEnded && !x.ended).map(([id, x]) => ({ id, x, r: byId[id] || { title: '(清单里已经没有)' } }));
            return ae.length ? `<h3 style="margin:14px 0 8px;color:#888">本来就已经结束（自动结束等），跳过 ${ae.length} 件</h3><table style="width:100%;border-collapse:collapse">${ae.map(y => `<tr style="border-bottom:1px solid #eee"><td style="padding:4px 8px"><a href="https://page.auctions.yahoo.co.jp/jp/auction/${y.id}" target="_blank" style="color:#666">${String(y.r.title).replace(/</g, '&lt;')}</a></td><td style="padding:4px 8px;color:#888">${y.id}</td></tr>`).join('')}</table>` : ''; })()}
          ${ng.length ? `<h3 style="margin:14px 0 8px;color:#c60">下架失败（没动，请手动看）</h3><table style="width:100%;border-collapse:collapse">${ng.map(row).join('')}</table>` : ''}
        </div>`;
      W.appendChild(V);
      V.querySelector('#lg-x').onclick = () => V.remove();
    };
    $('al-end').onclick = async () => {
      const d = GM_getValue(AKEY, null); if (!d) return alert('先抓取清单');
      const R = GM_getValue('mbr_achk', {});
      const list = d.items.filter(r => R[r.id]?.res === 'miss' && !R[r.id].ended);
      if (!list.length) return alert('没有「搜不到」的（或者都已经下架了）');
      if (!confirm(`下架（出品取消）「搜不到」的 ${list.length} 件：\n\n${list.slice(0, 8).map(r => '・' + r.title.slice(0, 40)).join('\n')}${list.length > 8 ? '\n…' : ''}\n\n有人出价的会跳过。下架后不能恢复。确定？`)) return;
      if (prompt(`再确认一次：请输入件数「${list.length}」`) !== String(list.length)) return alert('件数不对，已取消');
      await runEnd(list);
    };
    let chkRun = false;
    $('al-stop').onclick = () => { chkRun = false; $('al-st').textContent += '　（做完当前这件就停）'; };
    const searchOne = r => new Promise(res => {
      const q = r.title.replace(/[【】\[\]（）()「」『』!！?？★☆◆◇■□●○※/／|｜]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
      GM_xmlhttpRequest({ method: 'GET', anonymous: true, timeout: 30000,
        url: 'https://auctions.yahoo.co.jp/search/search?p=' + encodeURIComponent(q) + '&va=' + encodeURIComponent(q) + '&exflg=1&b=1&n=100',
        onload: x => {
          const h = x.responseText || '';
          if (x.status !== 200 || /captcha|アクセスが集中|ただいまアクセス|不正なアクセス|ロボット/i.test(h.slice(0, 20000)) && !/\/jp\/auction\//.test(h)) return res({ res: 'unk', block: true, msg: 'HTTP ' + x.status });
          if (h.includes(r.id)) return res({ res: 'ok' });
          if (/\/jp\/auction\/[a-z]?\d{6,}/i.test(h) || /該当する商品はありません|一致する商品はありません|見つかりませんでした/.test(h)) return res({ res: 'miss' });
          res({ res: 'unk', msg: '搜索结果页读不懂' });
        },
        onerror: () => res({ res: 'unk', msg: '网络错误' }), ontimeout: () => res({ res: 'unk', msg: '超时' }) });
    });
    $('al-chk').onclick = async () => {
      const d = GM_getValue(AKEY, null); if (!d) return alert('先抓取清单');
      if (chkRun) return;
      const from = Math.max(1, +$('al-from').value || 1), to = Math.min(d.items.length, +$('al-to').value || d.items.length);
      const list = d.items.slice(from - 1, to).filter(r => r.title && !GM_getValue('mbr_achk', {})[r.id]?.res);
      if (!list.length) return alert('这个范围都核对过了（或者没有标题）');
      if (!confirm(`核对第 ${from}~${to} 件中还没核对的 ${list.length} 件，每件隔 5~15 秒，大约 ${Math.round(list.length * 10 / 60)} 分钟。\n只查不改，搜索不带登录信息。开始？`)) return;
      chkRun = true; let cf = 0;
      for (let k = 0; k < list.length && chkRun && document.getElementById('mbr-alist'); k++) {
        const r = list[k];
        if (r.endAt && r.endAt < Date.now()) { const R0 = GM_getValue('mbr_achk', {}); R0[r.id] = { ...(R0[r.id] || {}), res: 'auto', t: Date.now() }; GM_setValue('mbr_achk', R0); continue; }
        const x = await searchOne(r);
        const R = GM_getValue('mbr_achk', {}); R[r.id] = { res: x.res, t: Date.now() }; GM_setValue('mbr_achk', R);
        show();
        $('al-st').textContent += `　核对中 ${k + 1}/${list.length}`;
        prog('核对搜索', k + 1, list.length, `　约剩 ${Math.round((list.length - k - 1) * 10 / 60)} 分钟`);
        if (x.block) { alert('出现访问限制 / 验证码，已停止。过几个小时再继续。'); break; }
        cf = x.res === 'unk' ? cf + 1 : 0;
        if (cf >= 3) { alert('连续 3 次读不到搜索结果（' + (x.msg || '') + '），已停止。截图给 Claude 看看。'); break; }
        if (k + 1 < list.length) await sleep(rand(5000, 15000));
      }
      chkRun = false; show(); prog('核对结束', list.length, list.length);
    };
    $('al-csv').onclick = () => {
      const d = GM_getValue(AKEY, null); if (!d) return alert('先抓取');
      const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      const csv = '﻿' + ['核对结果,标题,价格,ID,链接'].concat(d.items.map(r => [({ ok: '搜得到', miss: '搜不到', unk: '不确定' })[GM_getValue('mbr_achk', {})[r.id]?.res] || '', r.title, r.price, r.id, 'https://page.auctions.yahoo.co.jp/jp/auction/' + r.id].map(q).join(','))).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'yahuoku_selling.csv'; a.click();
    };
    show();
  }

  // ============ ヤフオク：结束（出品取消）一件。在取消页里点按钮；有人出价就不做 ============
  async function aucEnd(aid) {
    const token = Math.random().toString(36).slice(2);
    GM_setValue('mbr_aend', { aid, token, phase: 'run', ts: Date.now() });
    const tab = GM_openInTab('https://page.auctions.yahoo.co.jp/jp/show/cancelauction?aID=' + aid, { active: true, insert: true });
    const ended = () => new Promise(res => GM_xmlhttpRequest({ method: 'GET', timeout: 20000, url: 'https://page.auctions.yahoo.co.jp/jp/auction/' + aid,
      onload: x => res(/このオークションは終了しています|オークションは終了しました/.test(x.responseText || '')), onerror: () => res(false), ontimeout: () => res(false) }));
    for (let t = 0; t < 90; t++) {
      await sleep(1000);
      const j = GM_getValue('mbr_aend', null);
      if (!j || j.token !== token) continue;
      // 点了「取り消す」后页面会跳到商品页，取消页的脚本来不及回报，所以去商品页确认「終了」
      if (j.phase === 'clicked' && t % 3 === 2) { if (await ended()) { try { tab.close(); } catch (e) {} return { ok: true, msg: '已下架' }; } if (Date.now() - j.ct > 30000) return { ok: false, msg: '点了取り消す但没确认结束，请看那个页面' }; continue; }
      if (j.phase !== 'run' && j.phase !== 'clicked') { if (j.phase === 'done') { try { tab.close(); } catch (e) {} } return { ok: j.phase === 'done', msg: j.msg }; }
    }
    return { ok: false, msg: '超时（取消页面留着没关，请截图）' };
  }
  async function aucCancelWorker() {
    const j = GM_getValue('mbr_aend', null);
    const aid = new URLSearchParams(location.search).get('aID');
    if (!j || j.aid !== aid || j.phase !== 'run' || Date.now() - j.ts > 120e3) return;
    const fin = (phase, msg) => { const c = GM_getValue('mbr_aend', null); if (c && c.token === j.token) GM_setValue('mbr_aend', { ...c, phase, msg }); };
    const clickable = re => [...document.querySelectorAll('button,input[type=submit],input[type=button],a')].find(e => re.test((e.value || e.textContent || '').trim()) && e.offsetParent !== null);
    toast('助手：下架这件…', '#c00');
    await waitFor(() => document.body && document.body.innerText.length > 200, 20000);
    await sleep(1500);
    const txt = () => document.body.innerText;
    if (/取り消しました|取消しました|出品を取り消し(まし)?た|終了しました/.test(txt())) return fin('done', '本来就已经结束了');
    // 页面上本来就有「入札者がいる場合は…」的固定说明，不能拿来判断有没有人出价；有人出价时取消页会多出入札者的选项
    if (document.querySelector('input[name*="bidder" i], select[name*="bidder" i]') || /入札者を(削除|取り消)/.test(txt())) return fin('fail', '有人出价，跳过（请手动处理）');
    const b1 = clickable(/^(取り消す|出品を取り消す|取り消しする|確認する|次へ)$/);
    if (!b1) return fin('fail', '找不到取消按钮');
    await sleep(rand(800, 1500));
    { const c = GM_getValue('mbr_aend', null); if (c && c.token === j.token) GM_setValue('mbr_aend', { ...c, phase: 'clicked', ct: Date.now() }); }
    b1.click();
    const done = await waitFor(() => /取り消しました|取消しました|出品を取り消しました|終了しました/.test(txt()) ? 'ok'
      : clickable(/^(取り消す|出品を取り消す|取り消しする)$/) && location.href, 20000);
    if (done !== 'ok') {
      const b2 = clickable(/^(取り消す|出品を取り消す|取り消しする)$/);
      if (b2 && b2 !== b1) { await sleep(rand(800, 1500)); b2.click(); }
      const ok2 = await waitFor(() => /取り消しました|取消しました|出品を取り消しました|終了しました/.test(txt()), 20000);
      if (!ok2) return fin('fail', '点了取消但没看到成功提示，请手动确认');
    }
    fin('done', '已下架');
    setTimeout(() => window.close(), 1500);
  }

  // ============ 搜不到的 → 对应煤炉（必须主图一致），你选，再出品到 ヤフオク，成功后下架旧的 ============
  async function openA2M() {
    if (document.getElementById('mbr-a2m')) return;
    const d = GM_getValue(AKEY, null); if (!d) return alert('先抓取清单');
    const R = GM_getValue('mbr_achk', {});
    const miss = d.items.filter(r => R[r.id]?.res === 'miss' && !R[r.id].ended && !R[r.id].relisted);
    if (!miss.length) return alert('没有「搜不到」的商品（先「开始核对」）');
    const mItems = (GM_getValue('mbr_items', { items: [] }).items || []);
    if (!mItems.length) return alert('没有煤炉的数据。请先在煤炉面板「全量抓取」一次（之后会保存，不用每次抓）。');
    const W = document.createElement('div');
    W.id = 'mbr-a2m';
    W.style.cssText = 'position:fixed;inset:16px;z-index:2147483647;background:#fff;border-radius:10px;box-shadow:0 4px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;font-size:14px;color:#222';
    const bt = (bg = '#fff', c = '#222') => `padding:6px 14px;border:1px solid #aaa;border-radius:6px;background:${bg};color:${c};cursor:pointer`;
    const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    W.innerHTML = `<div style="display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid #ddd;flex-wrap:wrap">
        <b style="font-size:17px">搜不到的 → 对应煤炉</b>
        <select id="am-mode" style="padding:5px"><option value="semi">半自动（每件最后你点出品）</option><option value="auto">全自动</option></select>
        <label><input type="checkbox" id="am-end" checked> 出品成功后下架 ヤフオク 旧的</label>
        <button id="am-go" style="${bt('#c00', '#fff')}">开始出品已选的</button><button id="am-stop" style="${bt()}">暂停</button>
        <span id="am-st" style="color:#666"></span><span style="flex:1"></span><button id="am-x" style="${bt()}">关闭</button></div>
      <div style="padding:6px 12px;background:#f6f6f6;color:#444">只列<b>主图一致</b>的煤炉商品（标题只用来排序；厚度、颜色、OX/海绵不同的不列）。左边是 ヤフオク 搜不到的那件，右边点选对应的煤炉商品，没有对的就选「不对应」。选择会保存。</div>
      <div style="display:flex;flex:1;min-height:0"><div id="am-body" style="flex:1;overflow:auto;padding:6px 12px">准备中…</div>
      <pre id="am-log" style="width:360px;margin:0;padding:8px;overflow:auto;background:#fafafa;border-left:1px solid #ddd;font-size:12px;white-space:pre-wrap"></pre></div>`;
    document.body.appendChild(W);
    const $ = id => W.querySelector('#' + id);
    const log = t => { $('am-log').textContent = `${new Date().toLocaleTimeString()} ${t}\n` + $('am-log').textContent; };
    let stop = false, running = false;
    $('am-x').onclick = () => { if (running && !confirm('还在出品，关闭会停止。确定？')) return; stop = true; W.remove(); };
    $('am-stop').onclick = () => { stop = true; log('做完当前这件就停'); };
    // ヤフオク 主图：清单里没有就读商品页（不带登录）
    const aThumb = r => r.thumb && /^https?:/.test(r.thumb) ? r.thumb : null;
    const hashes = GM_getValue(HKEY, {});
    for (let i = 0; i < miss.length; i++) {
      if (!document.getElementById('mbr-a2m')) return;
      const r = miss[i];
      $('am-body').textContent = `读取 ヤフオク 主图 ${i + 1}/${miss.length}…`;
      if (!aThumb(r)) {
        const html = await new Promise(res => GM_xmlhttpRequest({ method: 'GET', anonymous: true, timeout: 20000, url: 'https://page.auctions.yahoo.co.jp/jp/auction/' + r.id, onload: x => res(x.responseText || ''), onerror: () => res(''), ontimeout: () => res('') }));
        const m = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/); if (m) r.thumb = m[1];
        await sleep(rand(1500, 3000));
      }
      if (aThumb(r) && !hashes['a:' + r.id]) { const h = await imgHash(r.thumb); if (h) hashes['a:' + r.id] = h; }
    }
    const needM = mItems.filter(r => thumbOf(r) && !hashes[r.id]);
    for (let i = 0; i < needM.length; i += 8) {
      if (!document.getElementById('mbr-a2m')) return;
      $('am-body').textContent = `识别煤炉主图 ${i}/${needM.length}（算过的会记住）…`;
      const part = needM.slice(i, i + 8), hs = await Promise.all(part.map(r => imgHash(thumbOf(r))));
      part.forEach((r, k) => { if (hs[k]) hashes[r.id] = hs[k]; });
    }
    GM_setValue(HKEY, hashes);
    { const d2 = GM_getValue(AKEY, d); d2.items = d2.items.map(x => miss.find(y => y.id === x.id) || x); GM_setValue(AKEY, d2); }
    const hv = k => hashes[k] ? [parseInt(hashes[k].slice(0, 8), 16), parseInt(hashes[k].slice(8), 16)] : null;
    const mInfo = mItems.map(r => ({ r, h: hv(r.id), bg: bigrams(sigOf(r.title)), col: colorsOf(baseNorm(r.title)) }));
    const rows = miss.map(a => {
      const ah = hv('a:' + a.id), abg = bigrams(sigOf(a.title)), acol = colorsOf(baseNorm(a.title));
      if (!ah) return { a, cands: [], noimg: true };
      const cands = mInfo.map(m => ({ ...m, d: m.h ? hamming(ah, m.h) : 99, j: jacc(abg, m.bg) }))
        .filter(m => m.d <= 10 && colorOk(acol, m.col) && thickOk(a.title, m.r.title) && spongeOk(a.title, m.r.title))
        .sort((x, y) => (x.d - x.j * 10) - (y.d - y.j * 10) || ({ public: 0, stopped: 1, sold: 2 }[x.r.status] - { public: 0, stopped: 1, sold: 2 }[y.r.status])).slice(0, 6);
      return { a, cands };
    });
    const pick = GM_getValue('mbr_a2m_pick', {});
    const ST = { public: '<span style="color:#090">出品中</span>', stopped: '<span style="color:#c60">停止中</span>', sold: '<span style="color:#888">已售出</span>' };
    function draw() {
      const n = rows.filter(x => pick[x.a.id] && pick[x.a.id] !== 'none').length;
      $('am-st').textContent = `搜不到 ${rows.length} 件｜有候选 ${rows.filter(x => x.cands.length).length}｜已选 ${n}`;
      $('am-body').innerHTML = rows.map(({ a, cands, noimg }) => `<div style="display:flex;gap:12px;border-bottom:2px solid #ddd;padding:10px 0;align-items:flex-start">
        <div style="width:230px;flex:none"><img src="${esc(a.thumb || '')}" style="width:200px;height:200px;object-fit:cover;border:3px solid #c00"><br>
          <b style="color:#c00">ヤフオク 搜不到</b><br><a href="https://page.auctions.yahoo.co.jp/jp/auction/${a.id}" target="_blank">${esc(a.title)}</a></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-start">${noimg ? '<div style="color:#c60;padding:20px">读不到 ヤフオク 主图，无法核对图片</div>' : !cands.length ? '<div style="color:#888;padding:20px">煤炉里没有主图一致的</div>' : ''}
          ${cands.map(c => `<label style="width:170px;cursor:pointer;border:3px solid ${pick[a.id] === c.r.id ? '#06c' : '#eee'};border-radius:6px;padding:4px">
            <input type="radio" name="p_${a.id}" value="${c.r.id}" ${pick[a.id] === c.r.id ? 'checked' : ''}>
            <img src="${thumbOf(c.r)}" style="width:160px;height:160px;object-fit:cover;display:block"><span style="font-size:12px">${ST[c.r.status] || ''}・¥${(c.r.price || 0).toLocaleString()}・图差 ${c.d}</span><br>
            <a href="/item/${c.r.id}" onclick="event.stopPropagation()" target="_blank" style="font-size:12px;color:#222">${esc(c.r.title)}</a></label>`).join('')}
          ${cands.length ? `<label style="cursor:pointer;padding:10px"><input type="radio" name="p_${a.id}" value="none" ${pick[a.id] === 'none' ? 'checked' : ''}> 不对应</label>` : ''}</div></div>`).join('');
      $('am-body').querySelectorAll('input[type=radio]').forEach(x => x.onchange = () => { pick[x.name.slice(2)] = x.value; GM_setValue('mbr_a2m_pick', pick); draw(); });
    }
    draw();
    // 链接里的 /item/ 要去煤炉
    $('am-body').addEventListener('click', e => { const aa = e.target.closest('a[href^="/item/"]'); if (aa) { e.preventDefault(); window.open('https://jp.mercari.com' + aa.getAttribute('href'), '_blank'); } });

    $('am-go').onclick = async () => {
      if (running) return;
      const jobs = rows.filter(x => pick[x.a.id] && pick[x.a.id] !== 'none').map(x => ({ a: x.a, mid: pick[x.a.id] }));
      if (!jobs.length) return alert('还没有选');
      const auto = $('am-mode').value === 'auto', endOld = $('am-end').checked;
      if (!confirm(`从煤炉出品到 ヤフオク：${jobs.length} 件（${auto ? '全自动' : '半自动：每件最后你自己点出品'}）。\n${endOld ? '每件出品成功后，下架 ヤフオク 那件搜不到的旧商品（有人出价的跳过）。' : '不下架旧的。'}\n第一次建议只选 1~2 件试。开始？`)) return;
      const m0 = getM(); if (m0 && (m0.phase === 'run' || m0.phase === 'wait') && m0.ts && Date.now() - m0.ts < 30 * 60e3) return alert('还有多平台出品任务在进行，先在商品页点「停止」');
      running = true; stop = false; let cf = 0, ok = 0;
      for (let k = 0; k < jobs.length && !stop && document.getElementById('mbr-a2m'); k++) {
        const { a, mid } = jobs[k];
        $('am-st').textContent = `出品中 ${k + 1}/${jobs.length}（成功 ${ok}）`;
        const token = Math.random().toString(36).slice(2);
        GM_setValue('mbr_a2m_cur', { id: mid, auto, token, ts: Date.now() });
        const tab = GM_openInTab('https://jp.mercari.com/item/' + mid, { active: true, insert: true });
        let res = null; const limit = auto ? 600 : 1800;
        for (let t = 0; t < limit && !res; t++) {
          await sleep(1000);
          const c = GM_getValue('mbr_a2m_cur', null);
          if (!c || c.token !== token) { res = 'lost'; break; }
          if (c.runId === 'fail') { res = 'fail'; break; }
          const m = getM();
          if (c.runId && m && m.runId === c.runId) { if (m.phase === 'done') res = 'ok'; else if (m.phase === 'stopped') res = 'fail'; }
          if (!c.runId && t > 90) res = 'fail';
        }
        try { tab.close(); } catch (e) {}
        GM_setValue('mbr_a2m_cur', null);
        if (res === 'ok') {
          ok++; cf = 0; log(`✓ ${a.title.slice(0, 30)}：已从煤炉出品到 ヤフオク`);
          const R2 = GM_getValue('mbr_achk', {}); R2[a.id] = { ...R2[a.id], relisted: Date.now(), from: mid }; GM_setValue('mbr_achk', R2);
          if (endOld) { const e = await aucEnd(a.id); log(`  旧的 ${a.id}：${e.ok ? '已下架' : '没下架（' + e.msg + '），请手动'}`); if (e.ok) { const R3 = GM_getValue('mbr_achk', {}); R3[a.id] = { ...R3[a.id], ended: Date.now() }; GM_setValue('mbr_achk', R3); } }
        } else {
          cf++; log(`✗ ${a.title.slice(0, 30)}：没完成（${res || '超时'}），跳过，不重试；旧的没动`);
          if (cf >= 3) { log('⚠ 连续 3 件失败，已暂停'); break; }
        }
        if (k + 1 < jobs.length && !stop) await sleep(rand(15000, 30000));
      }
      running = false; $('am-st').textContent = `结束：成功 ${ok}/${jobs.length}`;
    };
  }

  // ============ 路由（煤炉是单页应用，路径变化时重新判断） ============
  let lastPath = '';
  const ran = new Set();                 // 同一个标签页里，每个任务只执行一次
  const once = (key, fn) => { if (ran.has(key)) return; ran.add(key); fn(); };
  function route() {
    if (path() === lastPath) return;
    lastPath = path();
    if (window.top !== window.self) return;   // 抓取用的 iframe 里不运行
    const p = path();
    if (location.hostname === 'paypayfleamarket.yahoo.co.jp') {
      addFleaPanelButton();   // 任何页面都显示
      if (/^\/item\/[^/]+\/edit/.test(p)) { once('fedit:' + p, fleaEditWorker); return; }
      const id = (p.match(/^\/item\/([^/?#]+)\/?$/) || [])[1]; if (id) once('fsrc:' + id, () => multiPlatformUI(id, readSrcFlea));
      return;
    }
    if (location.hostname === 'page.auctions.yahoo.co.jp' && /^\/jp\/show\/cancelauction/i.test(p)) { once('acancel', aucCancelWorker); return; }
    if (/^(page\.)?auctions\.yahoo\.co\.jp$/.test(location.hostname) && /^\/jp\/auction\//.test(p)) { const id = p.split('/')[3]; if (id) once('asrc:' + id, () => multiPlatformUI(id, readSrcAuc)); return; }
    if (/yahoo\.co\.jp$/.test(location.hostname)) {
      // 状态提示：方便判断脚本有没有加载、任务对不对
      const m = getM();
      const ver = (typeof GM_info !== 'undefined' && GM_info.script.version) || '';
      const t = m && m.tasks ? m.tasks[m.i] : null;
      toast(`助手 ${ver} 已加载｜${m ? `任务 ${m.i + 1}/${m.tasks?.length} ${t ? PLAT[t.plat].name : '?'}｜状态 ${m.phase}｜${m.ts ? Math.round((Date.now() - m.ts) / 1000) + ' 秒前派发' : '没有派发时间'}｜派发者 ${m.firedBy || '?'}${m.dupFire ? `｜拦下重复派发 ${m.dupFire} 次(${m.dupBy})` : ''}${m.dupPage ? `｜关掉重复页面 ${m.dupPage} 个` : ''}` : '没有任务'}`, '#777');
    }
    if (location.hostname === 'paypayfleamarket-sec.yahoo.co.jp') { if (/^\/item\/add/.test(p)) once('flea', fleaPage); return; }
    if (location.hostname === 'auctions.yahoo.co.jp') { if (!/^\/(sell|jp)\//.test(p)) { aucListButton(); return; } once('auc:' + p, aucPage); return; }
    addPanelButton();   // 任何页面都显示
    if (/^\/item\//.test(p)) once('item:' + idFromPath(), itemPage);
    else if (/^\/sell\/create/.test(p)) once('sell', sellPage);
    else if (/^\/sell\/edit\//.test(p)) once('edit:' + idFromPath(), editPageWorker);
    else if (/^\/transaction\//.test(p)) once('tx:' + idFromPath(), transactionPageWorker);
  }
  route();
  setInterval(route, 1000);
})();
