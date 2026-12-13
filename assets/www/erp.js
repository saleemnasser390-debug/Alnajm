/* نجم الجملة - وحدة المحاسبة والمخزون (المرحلة 1) */
(function () {
  'use strict';
  const G = window;
  const SCHEMA = 5;
  const PHONE_CAT = 'هواتف ذكية';
  const CONDS = ['جديد', 'مستعمل', 'مجدد'];
  const DEV_ST = { instock: 'في المخزون', sold: 'مباع', repair: 'في الصيانة', returned: 'مرتجع', lost: 'مفقود / تالف' };
  const EXP_CATS = ['إيجار', 'كهرباء', 'ماء', 'إنترنت', 'رواتب', 'مواصلات', 'ضيافة', 'أخرى'];
  const round = n => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
  const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
  const p2 = n => String(n).padStart(2, '0');
  const isoDay = ts => { const d = new Date(ts); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  const dstr = ts => new Date(ts).toLocaleDateString('en-GB');
  const tstr = ts => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const E = s => escapeHtml(s);
  const $ = id => document.getElementById(id);
  const fail = error => ({ ok: false, error });
  const ok = doc => ({ ok: true, doc });
  const ERP = (G.ERP = {});

  // ================= التخزين: مصدران (localStorage + ملف على الجهاز) =================
  let pending = null, saveTimer = null;
  function nativeFlush() {
    if (pending == null) return;
    const j = pending; pending = null;
    try { G.flutter_inappwebview.callHandler('persistDb', j); } catch (e) { /* خارج التطبيق */ }
  }
  function pickNewest() {
    let local = null, nat = null;
    try { const r = localStorage.getItem(STORAGE_KEY); if (r) local = JSON.parse(r); } catch (e) { local = null; }
    try { if (G.__NATIVE_DB__) nat = JSON.parse(G.__NATIVE_DB__); } catch (e) { nat = null; }
    const best = local && nat ? ((nat.__savedAt || 0) > (local.__savedAt || 0) ? nat : local) : (local || nat);
    if (best && typeof best === 'object') state = { ...deepClone(defaultState), ...best };
  }
  function installSave() {
    G.saveState = function () {
      let j;
      try { state.schema = SCHEMA; state.__savedAt = Date.now(); j = JSON.stringify(state); }
      catch (e) { showToast('فشل تجهيز البيانات للحفظ', 'error'); return; }
      try { localStorage.setItem(STORAGE_KEY, j); }
      catch (e) { showToast('تعذر الحفظ المحلي، تم الحفظ في ذاكرة الجهاز', 'error'); }
      pending = j; clearTimeout(saveTimer); saveTimer = setTimeout(nativeFlush, 600);
    };
    document.addEventListener('visibilitychange', () => { if (document.hidden) nativeFlush(); });
    G.addEventListener('pagehide', nativeFlush);
  }

  // ================= الترحيل والتطبيع =================
  const item = id => state.inventory.find(i => i.id === id);
  const devs = (itemId, st) => state.devices.filter(d => d.itemId === itemId && (!st || d.status === st));
  const avail = it => (it.tracked ? devs(it.id, 'instock').length : num(it.qty));
  const cust = id => state.customers.find(c => c.id === id);
  const supp = id => state.suppliers.find(s => s.id === id);
  const curUser = () => (state.currentUser && state.currentUser.name) || '';
  function hist(d, text) { (d.hist = d.hist || []).push({ ts: Date.now(), text }); }

  function ensureCollections() {
    ['suppliers', 'devices', 'invoices', 'purchases', 'vouchers', 'ledger', 'cash', 'dayCloses', 'employees', 'rents', 'journal', 'stocktakes', 'adjustments', 'scrap', 'techs', 'tickets', 'techs'].forEach(k => { if (!Array.isArray(state[k])) state[k] = []; });
    if (!state.counters || typeof state.counters !== 'object') state.counters = {};
    ['purchase', 'receipt', 'payment', 'saleReturn', 'purchaseReturn', 'ticket', 'service'].forEach(k => { if (!state.counters[k]) state.counters[k] = 1; });
    if (!state.nextInvoice) state.nextInvoice = 1001;
    if (!state.rates || typeof state.rates !== 'object') state.rates = {};
    ['journal', 'stocktake', 'adjust', 'transfer'].forEach(k => { if (!state.counters[k]) state.counters[k] = 1; });
    state.customers.forEach(c => { c.debt = round(num(c.debt)); });
    state.inventory.forEach(i => {
      i.qty = num(i.qty); if (i.reorder == null) i.reorder = 2;
    });
  }
  function convertPhones() {
    state.inventory.forEach(it => {
      if (it.category === PHONE_CAT && !it.tracked) {
        it.tracked = true;
        const n = Math.max(0, Math.floor(num(it.qty)));
        for (let k = 0; k < n; k++) {
          const d = { id: genId('d'), itemId: it.id, imei: k === 0 && it.imei ? it.imei : '', condition: 'جديد', buyDate: Date.now(), supplierId: '', cost: num(it.cost), status: 'instock', note: k === 0 && it.imei ? '' : 'مرحّل - أدخل رقم IMEI', hist: [] };
          hist(d, 'ترحيل من المخزون القديم');
          state.devices.push(d);
        }
      }
    });
  }
  function syncTracked() {
    state.inventory.forEach(it => { if (it.tracked) it.qty = devs(it.id, 'instock').length; });
  }
  function reconcileCustomers() {
    state.customers.forEach(c => {
      const sum = round(state.ledger.filter(l => l.party === 'c' && l.partyId === c.id).reduce((a, l) => a + l.debit - l.credit, 0));
      if (Math.abs(sum - c.debt) > 0.005) {
        const diff = round(c.debt - sum);
        state.ledger.push({ id: genId('l'), ts: Date.now(), party: 'c', partyId: c.id, kind: sum === 0 && !state.ledger.some(l => l.partyId === c.id) ? 'opening' : 'adjust', ref: '', debit: diff > 0 ? diff : 0, credit: diff < 0 ? -diff : 0, label: sum === 0 ? 'رصيد افتتاحي' : 'تسوية رصيد' });
      }
    });
  }
  function migrateTechs() {
    if (state.techsMigrated) return;
    const names = new Set((state.techs || []).filter(Boolean));
    state.tickets.forEach(t => { if (t.tech) names.add(t.tech); });
    names.forEach(nm => {
      if (!state.employees.some(e => e.name === nm)) state.employees.unshift({ id: genId('e'), name: nm, phone: '', job: 'فني صيانة', salary: 0, cur: BASE, start: '', active: true, bals: {}, owed: 0, tech: true, techType: 'صيانة', pct: 100 });
    });
    state.tickets.forEach(t => { if (t.tech && !t.techId) { const e = state.employees.find(x => x.tech && x.name === t.tech); if (e) t.techId = e.id; } });
    state.techsMigrated = true;
  }
  function migrateScrap() {
    (state.scrap || []).forEach(sc => {
      if (sc.migrated) return;
      const names = String(sc.parts || '').split(/[,،\n]+/).map(x => x.trim()).filter(x => x && x !== 'غير محدد');
      const list = names.length ? names : [sc.device || 'قطعة تشليح'];
      const costs = splitCost(round(num(sc.cost)), list.length);
      sc.itemIds = list.map((n, i) => { const it = newItemObj(n + ' (' + (sc.device || 'تشليح') + ')', 'قطع تشليح', 0); it.qty = 1; it.cost = costs[i]; state.inventory.unshift(it); return it.id; });
      sc.migrated = true; sc.total = num(sc.cost); sc.cur = BASE;
    });
  }
  function migrateCurrency() {
    state.cash.forEach(k => { if (!k.cur) { k.cur = BASE; k.rate = 1; k.base = k.amount; } });
    state.ledger.forEach(l => { if (!l.cur) { l.cur = BASE; l.rate = 1; } });
    ['invoices', 'purchases', 'vouchers'].forEach(a => state[a].forEach(x => { if (!x.cur) { x.cur = BASE; x.rate = 1; } }));
    state.tickets.forEach(t => { if (!t.cur) { t.cur = BASE; t.rate = 1; } });
    if (!state.walletsPurged) {
      const gone = state.wallets.filter(w => w.type !== 'bank').map(w => w.id);
      state.wallets = state.wallets.filter(w => w.type === 'bank');
      if (gone.length) state.cash = state.cash.filter(k => gone.indexOf(k.acct) < 0);
      state.walletsPurged = true;
    }
    if (!state.exchangePurged) { delete state.exchangeTx; state.exchangePurged = true; }
    migrateScrap();
    migrateTechs();
    if (!state.walletsOpened) {
      state.wallets.forEach(w => {
        if (!w.type) w.type = 'wallet';
        const has = state.cash.some(k => k.acct === w.id);
        const b = round(num(w.balance));
        if (!has && b !== 0) state.cash.push({ id: genId('k'), ts: Date.now(), dir: b > 0 ? 'in' : 'out', amount: Math.abs(b), cur: BASE, rate: 1, base: Math.abs(b), acct: w.id, cat: 'رصيد افتتاحي', refType: 'opening', refId: w.id, note: 'ترحيل رصيد المحفظة', notice: '' });
      });
      state.walletsOpened = true;
    }
    state.wallets.forEach(w => { if (!w.type) w.type = 'wallet'; w.balance = acctBalance(w.id, BASE); });
  }
  function normalize() { ensureCollections(); migrateCurrency(); migrateRepairs(); convertPhones(); syncTracked(); reconcileCustomers(); rebuildRepairsMirror(); }

  // ================= العملات والحسابات =================
  const BASE = 'YER';
  const CURS = { YER: { name: 'ريال يمني', sym: 'ر.ي' }, SAR: { name: 'ريال سعودي', sym: 'ر.س' }, USD: { name: 'دولار أمريكي', sym: '$' } };
  const CUR_LIST = ['YER', 'SAR', 'USD'];
  const FIXED_ACCTS = [{ id: 'cash', name: 'الصندوق الرئيسي', type: 'main' }, { id: 'daily', name: 'صندوق اليومية', type: 'daily' }, { id: 'petty', name: 'نثريات المحل', type: 'petty' }];
  const ACCT_TYPE_NAME = { main: 'صندوق رئيسي', daily: 'صندوق يومية', petty: 'نثريات', bank: 'بنك', wallet: 'محفظة' };
  const allAccts = () => FIXED_ACCTS.concat((state.wallets || []).map(w => ({ id: w.id, name: w.name, type: w.type || 'wallet', bank: w.bank || '', no: w.no || '' })));
  const acctExists = a => !!allAccts().find(x => x.id === a);
  const acctName = a => (allAccts().find(x => x.id === a) || { name: 'حساب محذوف' }).name;
  const acctType = a => (allAccts().find(x => x.id === a) || { type: '' }).type;
  const emp = id => state.employees.find(e => e.id === id);
  function rateNow(cur) {
    if (cur === BASE) return 1;
    const r = num(state.rates && state.rates[cur]);
    if (r > 0) return r;
    for (let i = state.ledger.length - 1; i >= 0; i--) if (state.ledger[i].cur === cur && num(state.ledger[i].rate) > 0) return num(state.ledger[i].rate);
    for (let i = state.cash.length - 1; i >= 0; i--) if (state.cash[i].cur === cur && num(state.cash[i].rate) > 0) return num(state.cash[i].rate);
    return 0;
  }
  function curRate(d) {
    const cur = (d && d.cur) || BASE;
    if (!CURS[cur]) return { error: 'عملة غير مدعومة' };
    if (cur === BASE) return { cur, rate: 1 };
    const rate = num(d.rate);
    if (!(rate > 0)) return { error: 'أدخل سعر الصرف إلى الريال اليمني (' + CURS[cur].name + ')' };
    return { cur, rate };
  }
  let AMB = { cur: BASE, rate: 1, notice: '' };
  function curWrap(fn, pick) {
    return function (d) {
      d = d || {};
      const C = curRate(pick ? pick(d) : d);
      if (C.error) return fail(C.error);
      const prev = AMB; AMB = { cur: C.cur, rate: C.rate, notice: String(d.bankNotice || '').trim() };
      try {
        const r = fn(d);
        if (r && r.ok && r.doc && typeof r.doc === 'object' && r.doc.rate == null) { r.doc.cur = C.cur; r.doc.rate = C.rate; }
        if (r && r.ok && C.cur !== BASE) { state.rates = state.rates || {}; state.rates[C.cur] = C.rate; }
        return r;
      } finally { AMB = prev; }
    };
  }
  function curWrapId(fn, getSrc) {
    return function (id, d) {
      d = d || {};
      const C = curRate(getSrc(id, d));
      if (C.error) return fail(C.error);
      const prev = AMB; AMB = { cur: C.cur, rate: C.rate, notice: String(d.bankNotice || '').trim() };
      try { return fn(id, d); } finally { AMB = prev; }
    };
  }
  const bv = (amount, x) => round(num(amount) * num((x && x.rate) || 1));

  function recalcParty(party, id) {
    const p = party === 'c' ? cust(id) : party === 's' ? supp(id) : emp(id);
    if (!p) return;
    const by = {};
    state.ledger.forEach(l => {
      if (l.party === party && l.partyId === id) { const c = l.cur || BASE; by[c] = round((by[c] || 0) + (party === 'c' ? l.debit - l.credit : l.credit - l.debit)); }
    });
    p.bals = by;
    const eq = round(CUR_LIST.reduce((a, c) => a + (by[c] || 0) * rateNow(c), 0));
    if (party === 'c') p.debt = eq; else if (party === 's') p.balance = eq; else p.owed = eq;
  }
  function addLedger(party, partyId, kind, ref, debit, credit, label, ts) {
    state.ledger.push({ id: genId('l'), ts: ts || Date.now(), party, partyId, kind, ref, debit: round(debit), credit: round(credit), label, cur: AMB.cur, rate: AMB.rate });
    recalcParty(party, partyId);
  }
  function addCash(dir, amount, acct, cat, refType, refId, note, ts) {
    amount = round(amount);
    if (!(amount > 0)) return;
    acct = acct || 'cash';
    const nt = (note || '') + (AMB.notice && acctType(acct) === 'bank' ? ' • إشعار بنكي ' + AMB.notice : '');
    state.cash.push({ id: genId('k'), ts: ts || Date.now(), dir, amount, cur: AMB.cur, rate: AMB.rate, base: round(amount * AMB.rate), acct, cat, refType, refId, note: nt, notice: acctType(acct) === 'bank' ? AMB.notice : '' });
    const w = state.wallets.find(x => x.id === acct);
    if (w) w.balance = acctBalance(acct, BASE);
  }
  function acctBalance(acct, cur) {
    cur = cur || BASE;
    return round(state.cash.filter(k => k.acct === acct && (k.cur || BASE) === cur).reduce((a, k) => a + (k.dir === 'in' ? k.amount : -k.amount), 0));
  }
  const acctBals = acct => { const o = {}; CUR_LIST.forEach(c => { o[c] = acctBalance(acct, c); }); return o; };
  const payLabel = { cash: 'نقدي', credit: 'آجل', partial: 'دفع جزئي', bank: 'بنكي' };

  // ================= العمليات (المنطق المحاسبي) =================
  function resolvePay(pm, total, paidIn, hasParty, acct, d) {
    let paid;
    if (pm === 'cash') paid = total;
    else if (pm === 'bank') {
      paid = total;
      if (acctType(acct) !== 'bank') return { error: 'اختر حساباً بنكياً للدفع البنكي' };
    } else if (pm === 'credit') paid = 0;
    else if (pm === 'partial') {
      paid = round(num(paidIn));
      if (!(paid > 0 && paid < total)) return { error: 'المبلغ المدفوع يجب أن يكون أكبر من صفر وأقل من الإجمالي' };
    } else return { error: 'اختر طريقة الدفع' };
    if (pm !== 'cash' && pm !== 'bank' && !hasParty) return { error: 'اختر الطرف (عميل / مورد) للدفع الآجل أو الجزئي' };
    if (paid > 0 && !acctExists(acct)) return { error: 'حساب الدفع غير صالح' };
    if (paid > 0 && acctType(acct) === 'bank' && d && !String(d.bankNotice || '').trim()) return { error: 'أدخل رقم الإشعار البنكي' };
    return { paid };
  }

  function createSale(d) {
    const lines = (d.lines || []).filter(l => l.itemId);
    if (!lines.length) return fail('أضف صنفاً واحداً على الأقل');
    const need = {}, used = new Set(), out = [];
    for (const l of lines) {
      const it = item(l.itemId);
      if (!it) return fail('صنف غير موجود في المخزون');
      const price = num(l.price);
      if (!(price > 0)) return fail('أدخل سعراً صحيحاً للصنف: ' + it.name);
      if (it.tracked) {
        const dv = state.devices.find(x => x.id === l.deviceId);
        if (!dv || dv.itemId !== it.id) return fail('اختر رقم IMEI للجهاز: ' + it.name);
        if (dv.status !== 'instock') return fail('الجهاز ' + (dv.imei || '') + ' غير متوفر في المخزون');
        if (used.has(dv.id)) return fail('تكرر نفس الجهاز في الفاتورة');
        used.add(dv.id);
        out.push({ itemId: it.id, name: it.name, qty: 1, price, cost: num(dv.cost), deviceId: dv.id, imei: dv.imei });
      } else {
        const q = Math.floor(num(l.qty));
        if (q < 1) return fail('الكمية غير صحيحة للصنف: ' + it.name);
        need[it.id] = (need[it.id] || 0) + q;
        if (need[it.id] > num(it.qty)) return fail('الكمية المطلوبة من "' + it.name + '" (' + need[it.id] + ') أكبر من المتوفر (' + num(it.qty) + ')');
        out.push({ itemId: it.id, name: it.name, qty: q, price, cost: num(it.cost) });
      }
    }
    const subtotal = round(out.reduce((a, l) => a + l.qty * l.price, 0));
    const discount = round(Math.max(0, num(d.discount)));
    if (discount > subtotal) return fail('الخصم أكبر من إجمالي الفاتورة');
    const total = round(subtotal - discount);
    if (!(total > 0)) return fail('إجمالي الفاتورة يجب أن يكون أكبر من صفر');
    const c = d.customerId ? cust(d.customerId) : null;
    if (d.customerId && !c) return fail('العميل غير موجود');
    const acct = d.acct || 'cash';
    const pay = resolvePay(d.payMethod, total, d.paid, !!c, acct, d);
    if (pay.error) return fail(pay.error);
    const paid = pay.paid, ts = Date.now(), no = state.nextInvoice++;
    out.forEach(l => {
      if (l.deviceId) {
        const dv = state.devices.find(x => x.id === l.deviceId);
        dv.status = 'sold'; dv.soldInv = no; dv.soldTo = c ? c.name : ''; hist(dv, 'بيع بالفاتورة #' + no);
      } else { const it = item(l.itemId); it.qty = num(it.qty) - l.qty; }
    });
    const inv = { id: genId('inv'), type: 'sale', no, ts, cur: AMB.cur, rate: AMB.rate, bankNotice: AMB.notice, date: dstr(ts), customerId: c ? c.id : '', customerName: c ? c.name : (d.customerName || 'عميل نقدي'), lines: out, subtotal, discount, total, paid, remaining: round(total - paid), payMethod: d.payMethod, acct, note: d.note || '', user: curUser() };
    state.invoices.unshift(inv);
    if (c && inv.remaining > 0) {
      addLedger('c', c.id, 'invoice', no, total, 0, 'فاتورة مبيعات #' + no, ts);
      if (paid > 0) addLedger('c', c.id, 'payment', no, 0, paid, 'دفعة عند البيع #' + no, ts);
    }
    if (paid > 0) addCash('in', paid, acct, 'مبيعات', 'invoice', inv.id, 'فاتورة #' + no, ts);
    syncTracked();
    return ok(inv);
  }

  function returnedMap(refId) {
    const m = {};
    state.invoices.filter(x => x.type === 'saleReturn' && x.refId === refId).forEach(r => r.lines.forEach(l => { m[l.lineIdx] = (m[l.lineIdx] || 0) + l.qty; }));
    return m;
  }

  function createSaleReturn(d) {
    const inv = state.invoices.find(x => x.id === d.invoiceId && x.type === 'sale');
    if (!inv) return fail('اختر فاتورة المبيعات الأصلية');
    const rm = returnedMap(inv.id), factor = inv.subtotal > 0 ? inv.total / inv.subtotal : 1, out = [];
    for (const s of d.items || []) {
      const q = Math.floor(num(s.qty));
      if (q < 1) continue;
      const l = inv.lines[s.idx];
      if (!l) return fail('سطر غير صالح');
      const left = l.qty - (rm[s.idx] || 0);
      if (q > left) return fail('الكمية المرتجعة من "' + l.name + '" أكبر من المتاح للإرجاع (' + left + ')');
      out.push({ lineIdx: s.idx, itemId: l.itemId, name: l.name, qty: q, price: round(l.price * factor), cost: l.cost, deviceId: l.deviceId || '', imei: l.imei || '' });
    }
    if (!out.length) return fail('حدّد صنفاً واحداً على الأقل للإرجاع');
    const total = round(out.reduce((a, l) => a + l.qty * l.price, 0));
    const c = inv.customerId ? cust(inv.customerId) : null;
    const refund = d.refund === 'account' ? 'account' : 'cash';
    if (refund === 'account' && !c) return fail('الفاتورة بدون عميل مسجل، اختر الإرجاع نقداً');
    const acct = d.acct || 'cash';
    if (refund === 'cash' && !acctExists(acct)) return fail('حساب الصرف غير صالح');
    const ts = Date.now(), no = state.counters.saleReturn++;
    out.forEach(l => {
      if (l.deviceId) { const dv = state.devices.find(x => x.id === l.deviceId); if (dv) { dv.status = 'instock'; hist(dv, 'مرتجع من الفاتورة #' + inv.no); } }
      else { const it = item(l.itemId); if (it) it.qty = num(it.qty) + l.qty; }
    });
    const ret = { id: genId('ret'), type: 'saleReturn', no, cur: AMB.cur, rate: AMB.rate, refId: inv.id, refNo: inv.no, ts, date: dstr(ts), customerId: inv.customerId, customerName: inv.customerName, lines: out, total, refund, acct, note: d.note || '', user: curUser() };
    state.invoices.unshift(ret);
    if (refund === 'account') addLedger('c', c.id, 'return', 'R' + no, 0, total, 'مرتجع مبيعات R-' + no + ' (فاتورة #' + inv.no + ')', ts);
    else addCash('out', total, acct, 'مرتجع مبيعات', 'invoice', ret.id, 'مرتجع R-' + no, ts);
    syncTracked();
    return ok(ret);
  }

  function createPurchase(d) {
    const s = supp(d.supplierId);
    if (!s) return fail('اختر المورد');
    const lines = (d.lines || []).filter(l => l.itemId), out = [];
    if (!lines.length) return fail('أضف صنفاً واحداً على الأقل');
    const seen = new Set();
    for (const l of lines) {
      const it = item(l.itemId);
      if (!it) return fail('صنف غير موجود');
      const price = num(l.price);
      if (!(price > 0)) return fail('أدخل سعر الشراء للصنف: ' + it.name);
      if (it.tracked) {
        const imeis = (l.imeis || []).map(x => String(x).trim()).filter(Boolean);
        if (!imeis.length) return fail('أدخل أرقام IMEI للجهاز: ' + it.name);
        for (const im of imeis) {
          if (im.length < 6) return fail('رقم IMEI/Serial قصير جداً: ' + im);
          if (seen.has(im) || state.devices.some(x => x.imei === im && x.status !== 'returned')) return fail('رقم IMEI مكرر أو موجود مسبقاً: ' + im);
          seen.add(im);
        }
        if (l.cond && CONDS.indexOf(l.cond) < 0) return fail('حالة الجهاز غير صالحة');
        out.push({ itemId: it.id, name: it.name, qty: imeis.length, price, imeis, cond: l.cond || 'جديد' });
      } else {
        const q = Math.floor(num(l.qty));
        if (q < 1) return fail('الكمية غير صحيحة للصنف: ' + it.name);
        out.push({ itemId: it.id, name: it.name, qty: q, price });
      }
    }
    const subtotal = round(out.reduce((a, l) => a + l.qty * l.price, 0));
    const discount = round(Math.max(0, num(d.discount)));
    if (discount > subtotal) return fail('الخصم أكبر من إجمالي الفاتورة');
    const total = round(subtotal - discount);
    if (!(total > 0)) return fail('إجمالي الفاتورة يجب أن يكون أكبر من صفر');
    const acct = d.acct || 'cash';
    const pay = resolvePay(d.payMethod, total, d.paid, true, acct, d);
    if (pay.error) return fail(pay.error);
    const paid = pay.paid, ts = Date.now(), no = state.counters.purchase++;
    out.forEach(l => {
      const it = item(l.itemId);
      if (it.tracked) {
        l.deviceIds = [];
        l.imeis.forEach(im => {
          const dv = { id: genId('d'), itemId: it.id, imei: im, condition: l.cond, buyDate: ts, supplierId: s.id, cost: round(l.price * AMB.rate), status: 'instock', note: '', hist: [], purchaseNo: no };
          hist(dv, 'شراء بالفاتورة P-' + no + ' من ' + s.name);
          state.devices.push(dv); l.deviceIds.push(dv.id);
        });
        it.cost = round(l.price * AMB.rate);
      } else {
        const oldQ = Math.max(0, num(it.qty));
        it.cost = oldQ > 0 ? round((oldQ * num(it.cost) + l.qty * round(l.price * AMB.rate)) / (oldQ + l.qty)) : round(l.price * AMB.rate);
        it.qty = oldQ + l.qty;
      }
    });
    const pur = { id: genId('pur'), type: 'purchase', no, ts, cur: AMB.cur, rate: AMB.rate, bankNotice: AMB.notice, date: dstr(ts), supplierId: s.id, supplierName: s.name, supplierRef: d.supplierRef || '', lines: out, subtotal, discount, total, paid, remaining: round(total - paid), payMethod: d.payMethod, acct, note: d.note || '', user: curUser() };
    state.purchases.unshift(pur);
    addLedger('s', s.id, 'purchase', 'P' + no, 0, total, 'فاتورة مشتريات P-' + no, ts);
    if (paid > 0) { addLedger('s', s.id, 'payment', 'P' + no, paid, 0, 'دفعة عند الشراء P-' + no, ts); addCash('out', paid, acct, 'مشتريات', 'purchase', pur.id, 'فاتورة P-' + no, ts); }
    syncTracked();
    return ok(pur);
  }

  function purchaseReturnedMap(refId) {
    const m = {};
    state.purchases.filter(x => x.type === 'purchaseReturn' && x.refId === refId).forEach(r => r.lines.forEach(l => { m[l.lineIdx] = (m[l.lineIdx] || 0) + l.qty; }));
    return m;
  }

  function createPurchaseReturn(d) {
    const pur = state.purchases.find(x => x.id === d.purchaseId && x.type === 'purchase');
    if (!pur) return fail('اختر فاتورة المشتريات الأصلية');
    const s = supp(pur.supplierId);
    if (!s) return fail('المورد غير موجود');
    const rm = purchaseReturnedMap(pur.id), out = [];
    for (const sel of d.items || []) {
      const l = pur.lines[sel.idx];
      if (!l) return fail('سطر غير صالح');
      const it = item(l.itemId);
      if (!it) return fail('الصنف غير موجود');
      if (it.tracked) {
        const ids = (sel.deviceIds || []).filter(Boolean);
        for (const id of ids) {
          const dv = state.devices.find(x => x.id === id);
          if (!dv || (l.deviceIds || []).indexOf(id) < 0) return fail('جهاز غير تابع لهذه الفاتورة');
          if (dv.status !== 'instock') return fail('الجهاز ' + dv.imei + ' ليس في المخزون ولا يمكن إرجاعه');
        }
        if (ids.length) out.push({ lineIdx: sel.idx, itemId: it.id, name: it.name, qty: ids.length, price: l.price, deviceIds: ids });
      } else {
        const q = Math.floor(num(sel.qty));
        if (q < 1) continue;
        const left = l.qty - (rm[sel.idx] || 0);
        if (q > left) return fail('الكمية المرتجعة من "' + l.name + '" أكبر من المتاح (' + left + ')');
        if (q > num(it.qty)) return fail('لا توجد كمية كافية في المخزون لإرجاع "' + l.name + '"');
        out.push({ lineIdx: sel.idx, itemId: it.id, name: it.name, qty: q, price: l.price });
      }
    }
    if (!out.length) return fail('حدّد صنفاً واحداً على الأقل للإرجاع');
    const total = round(out.reduce((a, l) => a + l.qty * l.price, 0));
    const refund = d.refund === 'cash' ? 'cash' : 'account';
    const acct = d.acct || 'cash';
    if (refund === 'cash' && !acctExists(acct)) return fail('حساب الاستلام غير صالح');
    const ts = Date.now(), no = state.counters.purchaseReturn++;
    out.forEach(l => {
      if (l.deviceIds) l.deviceIds.forEach(id => { const dv = state.devices.find(x => x.id === id); dv.status = 'returned'; hist(dv, 'مرتجع للمورد (P-' + pur.no + ')'); });
      else { const it = item(l.itemId); it.qty = num(it.qty) - l.qty; }
    });
    const ret = { id: genId('pret'), type: 'purchaseReturn', no, cur: AMB.cur, rate: AMB.rate, refId: pur.id, refNo: pur.no, ts, date: dstr(ts), supplierId: s.id, supplierName: s.name, lines: out, total, refund, acct, note: d.note || '', user: curUser() };
    state.purchases.unshift(ret);
    if (refund === 'account') addLedger('s', s.id, 'return', 'PR' + no, total, 0, 'مرتجع مشتريات PR-' + no + ' (P-' + pur.no + ')', ts);
    else { addLedger('s', s.id, 'return', 'PR' + no, total, 0, 'مرتجع مشتريات PR-' + no, ts); addLedger('s', s.id, 'refund', 'PR' + no, 0, total, 'استرداد نقدي PR-' + no, ts); addCash('in', total, acct, 'مرتجع مشتريات', 'purchase', ret.id, 'PR-' + no, ts); }
    syncTracked();
    return ok(ret);
  }

  function createVoucher(d) {
    const type = d.type === 'out' ? 'out' : 'in';
    const amount = round(num(d.amount));
    if (!(amount > 0)) return fail('أدخل مبلغاً صحيحاً');
    const acct = d.acct || 'cash';
    if (!acctExists(acct)) return fail('الحساب غير صالح');
    if (acctType(acct) === 'bank' && !AMB.notice) return fail('أدخل رقم الإشعار البنكي');
    const party = d.party;
    let partyId = '', partyName = '', category = (d.category || '').trim();
    if (party === 'customer') {
      if (type !== 'in') return fail('سند الصرف لا يكون لعميل');
      const c = cust(d.partyId); if (!c) return fail('اختر العميل');
      partyId = c.id; partyName = c.name;
    } else if (party === 'supplier') {
      if (type !== 'out') return fail('سند القبض لا يكون من مورد');
      const s = supp(d.partyId); if (!s) return fail('اختر المورد');
      partyId = s.id; partyName = s.name;
    } else if (party === 'employee') {
      if (type !== 'out') return fail('سند القبض لا يكون من موظف');
      const e = emp(d.partyId); if (!e) return fail('اختر الموظف');
      partyId = e.id; partyName = e.name;
    } else if (party === 'other' || party === 'expense') {
      if (!category) return fail('اختر / اكتب البند');
      partyName = category;
    } else return fail('اختر نوع السند');
    const ts = Date.now(), no = type === 'in' ? state.counters.receipt++ : state.counters.payment++;
    const v = { id: genId('v'), type, no, ts, cur: AMB.cur, rate: AMB.rate, bankNotice: AMB.notice, date: dstr(ts), party, partyId, partyName, category, amount, acct, note: d.note || '', user: curUser() };
    state.vouchers.unshift(v);
    const code = (type === 'in' ? 'RC' : 'PV') + no;
    if (party === 'customer') addLedger('c', partyId, 'receipt', code, 0, amount, 'سند قبض ' + code + (v.note ? ' - ' + v.note : ''), ts);
    if (party === 'supplier') addLedger('s', partyId, 'payment', code, amount, 0, 'سند صرف ' + code + (v.note ? ' - ' + v.note : ''), ts);
    if (party === 'employee') addLedger('e', partyId, 'payment', code, amount, 0, 'سند صرف ' + code + ' (' + (category || 'دفعة') + ')' + (v.note ? ' - ' + v.note : ''), ts);
    addCash(type, amount, acct, party === 'customer' ? 'تحصيل من عميل' : party === 'supplier' ? 'سداد مورد' : party === 'employee' ? 'دفعة موظف: ' + partyName : (type === 'in' ? 'مقبوضات: ' : 'مصروف: ') + category, 'voucher', v.id, code, ts);
    return ok(v);
  }

  function daySummary(iso, acct, cur) {
    acct = acct || 'cash'; cur = cur || BASE;
    const start = new Date(iso + 'T00:00:00').getTime(), end = start + 86400000;
    const mine = state.cash.filter(k => k.acct === acct && (k.cur || BASE) === cur);
    const opening = round(mine.filter(k => k.ts < start).reduce((a, k) => a + (k.dir === 'in' ? k.amount : -k.amount), 0));
    const cr = mine.filter(k => k.ts >= start && k.ts < end).sort((a, b) => a.ts - b.ts);
    const rows = state.cash.filter(k => k.acct === acct && k.ts >= start && k.ts < end).sort((a, b) => a.ts - b.ts);
    const tin = round(cr.filter(k => k.dir === 'in').reduce((a, k) => a + k.amount, 0));
    const tout = round(cr.filter(k => k.dir === 'out').reduce((a, k) => a + k.amount, 0));
    const cats = {};
    cr.forEach(k => { const key = (k.dir === 'in' ? '+ ' : '- ') + k.cat; cats[key] = round((cats[key] || 0) + k.amount); });
    return { iso, acct, cur, opening, in: tin, out: tout, closing: round(opening + tin - tout), rows, cats };
  }

  function statementRows(party, id, cur) {
    const bal = {};
    return state.ledger.filter(l => l.party === party && l.partyId === id && (!cur || (l.cur || BASE) === cur)).sort((a, b) => a.ts - b.ts).map(l => {
      const c = l.cur || BASE;
      bal[c] = round((bal[c] || 0) + (party === 'c' ? l.debit - l.credit : l.credit - l.debit));
      return { ts: l.ts, label: l.label, debit: l.debit, credit: l.credit, bal: bal[c], cur: c, rate: l.rate || 1 };
    });
  }

  // ================= تذاكر الصيانة والبرمجة =================
  const T_ST = ['قيد الانتظار', 'جاري الفحص', 'بانتظار قطعة', 'جاهز للتسليم', 'تم التسليم', 'ملغى'];
  const T_SERV = ['صيانة هاردوير', 'برمجة', 'تفليش', 'فك حساب'];
  const PRECHECK = ['الشاشة', 'اللمس', 'الشحن', 'البطارية', 'الكاميرا', 'السماعة', 'الميكروفون', 'الأزرار', 'الشبكة / الواي فاي', 'البصمة / الوجه'];
  const deptOf = t => (t.service === 'صيانة هاردوير' ? 'maint' : 'prog');
  const deptName = d => (d === 'maint' ? 'الصيانة' : 'البرمجة');
  const tk = id => state.tickets.find(t => t.id === id);
  const isClosed = t => t.status === 'تم التسليم' || t.status === 'ملغى';
  const tLog = (t, text) => { (t.log = t.log || []).push({ ts: Date.now(), text, user: curUser() }); };
  const partsPrice = t => round(t.parts.reduce((a, p) => a + p.qty * p.price, 0));
  const partsCost = t => round(t.parts.reduce((a, p) => a + p.qty * p.cost, 0));
  const tGross = t => round(num(t.labor) + partsPrice(t));
  const tTotal = t => (t.status === 'تم التسليم' && t.total != null ? t.total : round(Math.max(0, tGross(t) - num(t.discount))));
  const tDeposits = t => round((t.deposits || []).reduce((a, d) => a + d.amount, 0));
  const sumBy = (arr, f) => round(arr.reduce((a, x) => a + f(x), 0));

  function migrateRepairs() {
    if (state.ticketsMigrated) return;
    (state.repairs || []).forEach(r => {
      if (!r || !r.id || state.tickets.some(t => t.id === r.id)) return;
      const closed = r.status === 'تم التسليم', total = round(num(r.total)), paid = round(num(r.paid)), ts = Date.now();
      const t = { id: r.id, no: state.counters.ticket++, ts, date: dstr(ts), customerId: '', customerName: r.customer || '', phone: r.phone || '', service: r.type === 'صيانة هاردوير' ? 'صيانة هاردوير' : 'برمجة', device: r.device || '', imei: '', issue: r.issue || '', passcode: '', precheck: {}, precheckNote: '', status: closed ? 'تم التسليم' : (r.status === 'جاهز للتسليم' ? 'جاهز للتسليم' : 'جاري الفحص'), tech: '', dueDate: r.dueDate || '', labor: total, discount: 0, parts: [], deposits: paid > 0 ? [{ id: genId('dp'), ts, amount: paid, acct: 'cash', legacy: true }] : [], log: [{ ts, text: 'مُرحّلة من النظام القديم', user: '' }], deviceId: '', internal: false, legacy: true, user: '' };
      if (closed) { t.legacyClosed = true; t.total = total; t.partsCost = 0; t.deliveredTs = ts; t.finalPaid = 0; t.remaining = Math.max(0, round(total - paid)); t.docType = ''; }
      state.tickets.push(t);
    });
    state.ticketsMigrated = true;
  }
  function rebuildRepairsMirror() {
    state.repairs = state.tickets.map(t => ({ id: t.id, type: t.service, customer: t.customerName, phone: t.phone, device: t.device, issue: t.issue, total: tTotal(t), paid: tDeposits(t), dueDate: t.dueDate || '', status: isClosed(t) ? 'تم التسليم' : 'قيد التنفيذ' }));
  }

  const techList = () => state.employees.filter(e => e.tech && e.active !== false);
  function linkTech(t, d) {
    let e = d.techId ? emp(d.techId) : null;
    const nm = String(d.tech != null ? d.tech : (e ? e.name : t.tech || '')).trim();
    if (!e && nm) e = state.employees.find(x => x.tech && x.name === nm) || null;
    t.techId = e ? e.id : ''; t.tech = e ? e.name : nm;
  }
  function createTicket(d) {
    const c = d.customerId ? cust(d.customerId) : null;
    let internal = null;
    if (d.deviceId) {
      internal = state.devices.find(x => x.id === d.deviceId);
      if (!internal || internal.status !== 'instock') return fail('الجهاز غير متوفر في المخزون');
    }
    const name = internal ? 'جهاز المحل' : (c ? c.name : String(d.customerName || '').trim());
    if (!name) return fail('اسم العميل مطلوب');
    const it = internal ? item(internal.itemId) : null;
    const device = internal ? (it ? it.name : 'جهاز') : String(d.device || '').trim();
    if (!device) return fail('اكتب نوع الجهاز');
    const issue = String(d.issue || '').trim();
    if (!issue) return fail('اكتب العطل / المطلوب');
    if (T_SERV.indexOf(d.service) < 0) return fail('اختر نوع الخدمة');
    const receiptNo = String(d.receiptNo || '').trim();
    if (!internal) {
      if (!receiptNo) return fail('رقم السند من دفتر الصيانة مطلوب');
      const dup = state.tickets.find(x => !x.internal && x.status !== 'ملغى' && String(x.receiptNo || '').toLowerCase() === receiptNo.toLowerCase());
      if (dup) return fail('رقم السند ' + receiptNo + ' مستخدم في التذكرة T-' + dup.no);
    }
    const imei = internal ? internal.imei : String(d.imei || '').trim();
    if (imei && imei.length < 6) return fail('رقم IMEI قصير جداً');
    const labor = round(num(d.labor));
    if (labor < 0) return fail('الأجور غير صحيحة');
    const ts = Date.now(), no = state.counters.ticket++;
    const t = { id: genId('t'), no, ts, date: dstr(ts), customerId: c ? c.id : '', customerName: name, phone: c && c.phone ? c.phone : String(d.phone || '').trim(), service: d.service, receiptNo, device, imei, issue, cur: AMB.cur, rate: AMB.rate, faultType: String(d.faultType || ''), bringer: String(d.bringer || '').trim(), bringerPhone: String(d.bringerPhone || '').trim(), accessories: d.accessories || {}, accNote: String(d.accNote || ''), passcode: String(d.passcode || ''), precheck: d.precheck || {}, precheckNote: String(d.precheckNote || ''), status: 'قيد الانتظار', tech: String(d.tech || '').trim(), dueDate: d.dueDate || '', labor, discount: 0, parts: [], deposits: [], log: [], deviceId: internal ? internal.id : '', internal: !!internal, user: curUser() };
    tLog(t, 'فتح التذكرة');
    if (internal) { internal.status = 'repair'; hist(internal, 'دخل الصيانة - تذكرة T-' + no); }
    linkTech(t, d);
    state.tickets.unshift(t);
    syncTracked();
    return ok(t);
  }

  function updateTicket(id, f) {
    const t = tk(id);
    if (!t) return fail('التذكرة غير موجودة');
    if (isClosed(t)) return fail('التذكرة مغلقة ولا يمكن تعديلها');
    if (f.labor != null && round(num(f.labor)) < 0) return fail('الأجور غير صحيحة');
    if (f.discount != null && round(num(f.discount)) < 0) return fail('الخصم غير صحيح');
    if (f.imei != null && !t.internal && String(f.imei).trim() && String(f.imei).trim().length < 6) return fail('رقم IMEI قصير جداً');
    if (f.status != null && f.status !== t.status) {
      if (T_ST.indexOf(f.status) < 0 || f.status === 'تم التسليم' || f.status === 'ملغى') return fail('حالة غير صالحة');
      tLog(t, 'الحالة: ' + t.status + ' ← ' + f.status); t.status = f.status;
    }
    if (f.receiptNo != null && !t.internal) {
      const rn = String(f.receiptNo).trim();
      if (!rn && t.receiptNo) return fail('رقم السند من دفتر الصيانة مطلوب');
      if (rn) {
        const dup = state.tickets.find(x => x.id !== t.id && !x.internal && x.status !== 'ملغى' && String(x.receiptNo || '').toLowerCase() === rn.toLowerCase());
        if (dup) return fail('رقم السند ' + rn + ' مستخدم في التذكرة T-' + dup.no);
        if (rn !== t.receiptNo) { tLog(t, 'رقم السند: ' + (t.receiptNo || '-') + ' ← ' + rn); t.receiptNo = rn; }
      }
    }
    if (f.techId != null || f.tech != null) linkTech(t, f);
    if (f.dueDate != null) t.dueDate = f.dueDate;
    if (f.labor != null) { const l = round(num(f.labor)); if (l !== t.labor) { tLog(t, 'الأجور: ' + t.labor + ' ← ' + l); t.labor = l; } }
    if (f.discount != null) t.discount = round(num(f.discount));
    ['issue', 'passcode', 'precheckNote', 'faultType', 'bringer', 'bringerPhone', 'accNote'].forEach(k => { if (f[k] != null) t[k] = String(f[k]); });
    if (!t.internal) ['imei', 'device'].forEach(k => { if (f[k] != null) t[k] = String(f[k]).trim(); });
    if (f.precheck) t.precheck = f.precheck;
    if (f.accessories) t.accessories = f.accessories;
    return ok(t);
  }

  function ticketInspect(id, d) {
    const t = tk(id);
    if (!t) return fail('التذكرة غير موجودة');
    if (isClosed(t)) return fail('التذكرة مغلقة');
    const text = String(d.text || '').trim();
    if (!text) return fail('اكتب نتيجة الفحص');
    const amount = round(num(d.amount));
    if (amount < 0) return fail('المبلغ غير صحيح');
    const prev = num(t.labor);
    let mode = d.mode || 'add';
    if (amount > 0 && prev > 0) {
      if (mode === 'add') t.labor = round(prev + amount);
      else if (mode === 'modify') t.labor = amount;
      else if (mode === 'deduct') t.labor = round(Math.max(0, prev - partsPrice(t)));
    } else if (amount > 0) { t.labor = amount; mode = 'add'; }
    else if (mode === 'deduct' && prev > 0) t.labor = round(Math.max(0, prev - partsPrice(t)));
    else mode = 'none';
    t.inspection = { text, amount, mode, prevLabor: prev, ts: Date.now(), user: curUser() };
    tLog(t, 'نتيجة الفحص: ' + text + (amount > 0 ? ' (المبلغ ' + amount + ' - ' + ({ add: 'إضافة على المتفق عليه', modify: 'تعديل المتفق عليه', deduct: 'خصم القطع' }[mode] || '') + ')' : ''));
    if (d.status && d.status !== t.status && T_ST.indexOf(d.status) >= 0 && d.status !== 'تم التسليم' && d.status !== 'ملغى') { tLog(t, 'الحالة: ' + t.status + ' ← ' + d.status); t.status = d.status; }
    return ok(t);
  }
  function ticketPricePart(id, d) {
    const t = tk(id);
    if (!t) return fail('التذكرة غير موجودة');
    if (isClosed(t)) return fail('التذكرة مغلقة');
    const prev = num(t.labor), amount = round(num(d.amount));
    if (d.mode === 'modify') {
      const nl = round(num(d.newLabor));
      if (nl < 0) return fail('المبلغ غير صحيح');
      t.labor = nl; tLog(t, 'تعديل المبلغ المتفق عليه: ' + prev + ' ← ' + nl);
    } else if (d.mode === 'deduct') {
      t.labor = round(Math.max(0, prev - amount)); tLog(t, 'خصم قيمة القطع ' + amount + ' من المبلغ المتفق عليه: ' + prev + ' ← ' + t.labor);
    } else tLog(t, 'قيمة القطع ' + amount + ' أُضيفت على المبلغ المتفق عليه');
    return ok(t);
  }
  function addTechnician(d) {
    const name = String(d.name || '').trim();
    if (!name) return fail('اسم الفني مطلوب');
    if (state.employees.some(e => e.name === name)) return fail('الاسم مستخدم لموظف / فني آخر');
    const pct = d.pct === '' || d.pct == null ? 100 : round(num(d.pct));
    if (pct < 0 || pct > 100) return fail('نسبة الفني بين 0 و 100');
    const type = ['صيانة', 'برمجة', 'صيانة وبرمجة'].indexOf(d.type) >= 0 ? d.type : 'صيانة';
    const e = { id: genId('e'), name, phone: String(d.phone || '').trim(), job: 'فني ' + type, salary: 0, cur: BASE, start: '', active: true, bals: {}, owed: 0, tech: true, techType: type, pct };
    state.employees.unshift(e);
    return ok(e);
  }
  function ticketAddPart(id, d) {
    const t = tk(id);
    if (!t) return fail('التذكرة غير موجودة');
    if (isClosed(t)) return fail('التذكرة مغلقة');
    const it = item(d.itemId);
    if (!it || it.tracked) return fail('اختر قطعة من المخزون');
    const q = Math.floor(num(d.qty));
    if (q < 1) return fail('الكمية غير صحيحة');
    if (q > num(it.qty)) return fail('الكمية المتوفرة من "' + it.name + '" هي ' + num(it.qty) + ' فقط');
    const price = round(num(d.price));
    if (price < 0) return fail('السعر غير صحيح');
    it.qty = num(it.qty) - q; it.installedCount = (it.installedCount || 0) + q;
    const ex = t.parts.find(p => p.itemId === it.id && p.price === price && p.cost === num(it.cost));
    if (ex) ex.qty += q; else t.parts.push({ pid: genId('tp'), itemId: it.id, name: it.name, qty: q, cost: num(it.cost), price });
    tLog(t, 'سحب قطعة: ' + it.name + ' × ' + q);
    return ok(t);
  }

  function ticketRemovePart(id, pid) {
    const t = tk(id);
    if (!t) return fail('التذكرة غير موجودة');
    if (isClosed(t)) return fail('التذكرة مغلقة');
    const k = t.parts.findIndex(p => p.pid === pid);
    if (k < 0) return fail('القطعة غير موجودة');
    const p = t.parts[k], it = item(p.itemId);
    if (it) { it.qty = num(it.qty) + p.qty; it.installedCount = Math.max(0, (it.installedCount || 0) - p.qty); }
    t.parts.splice(k, 1);
    tLog(t, 'إرجاع قطعة للمخزون: ' + p.name + ' × ' + p.qty);
    return ok(t);
  }

  function ticketDeposit(id, d) {
    const t = tk(id);
    if (!t) return fail('التذكرة غير موجودة');
    if (isClosed(t)) return fail('التذكرة مغلقة');
    if (t.internal) return fail('لا يوجد عربون لجهاز المحل');
    const amount = round(num(d.amount)), acct = d.acct || 'cash';
    if (!(amount > 0)) return fail('أدخل مبلغ العربون');
    if (!acctExists(acct)) return fail('الحساب غير صالح');
    if (acctType(acct) === 'bank' && !AMB.notice) return fail('أدخل رقم الإشعار البنكي');
    const ts = Date.now();
    t.deposits.push({ id: genId('dp'), ts, amount, acct });
    addCash('in', amount, acct, 'عربون ' + deptName(deptOf(t)), 'ticket', t.id, 'تذكرة T-' + t.no, ts);
    tLog(t, 'استلام عربون ' + amount);
    return ok(t);
  }

  function ticketDeliver(id, d) {
    const t = tk(id);
    if (!t) return fail('التذكرة غير موجودة');
    if (isClosed(t)) return fail('التذكرة مغلقة');
    const pc = partsCost(t), ts = Date.now();
    if (t.internal) {
      const dv = state.devices.find(x => x.id === t.deviceId);
      if (dv) { dv.cost = round(num(dv.cost) + pc + num(t.labor)); dv.status = 'instock'; hist(dv, 'خرج من الصيانة - تذكرة T-' + t.no + ' (تكلفة الإصلاح ' + round(pc + num(t.labor)) + ')'); }
      t.status = 'تم التسليم'; t.deliveredTs = ts; t.total = 0; t.partsCost = pc; tLog(t, 'إنهاء - أُضيفت التكلفة لقيمة الجهاز');
      syncTracked();
      return ok({ ticket: t, doc: null });
    }
    const gross = tGross(t), disc = round(Math.max(0, num(d.discount != null ? d.discount : t.discount)));
    if (disc > gross) return fail('الخصم أكبر من إجمالي التذكرة');
    const rc = d.receiver || null;
    if (rc && rc.self === false && !String(rc.name || '').trim()) return fail('اكتب اسم الشخص المستلِم');
    const total = round(gross - disc), dep = tDeposits(t);
    let due = round(total - dep), refund = 0, paid = 0, rem = 0;
    const c = d.customerId ? cust(d.customerId) : (t.customerId ? cust(t.customerId) : null);
    const acct = d.acct || 'cash';
    if (due < 0) { refund = round(-due); due = 0; }
    if (due > 0) {
      const pay = resolvePay(d.payMethod, due, d.paid, !!c, acct, d);
      if (pay.error) return fail(pay.error);
      paid = pay.paid; rem = round(due - paid);
    }
    if ((paid > 0 || refund > 0) && !acctExists(acct)) return fail('الحساب غير صالح');
    t.discount = disc; t.total = total; t.partsCost = pc; t.status = 'تم التسليم'; t.deliveredTs = ts;
    if (c) { t.customerId = c.id; t.customerName = c.name; if (!t.phone) t.phone = c.phone || ''; }
    t.finalPaid = paid; t.remaining = rem; t.refund = refund; t.acct = acct;
    t.receiver = rc ? { self: rc.self !== false, name: String(rc.name || '').trim(), phone: String(rc.phone || '').trim(), hasReceipt: rc.hasReceipt !== false } : null;
    tLog(t, 'تسليم الجهاز - الإجمالي ' + total + (t.receiver && !t.receiver.self ? ' - المستلم: ' + t.receiver.name : '') + (t.receiver && !t.receiver.hasReceipt ? ' (بدون السند الأصلي)' : ''));
    const te = t.techId ? emp(t.techId) : null;
    if (te) {
      const net = round(total - round(pc / (t.rate || 1))), pct = Math.min(100, Math.max(0, num(te.pct != null ? te.pct : 100))), share = round(net * pct / 100);
      if (share > 0) { addLedger('e', te.id, 'commission', 'T' + t.no, 0, share, 'نصيب الفني - تذكرة T-' + t.no + ' (' + t.device + ')', ts); t.techShare = { net, pct, amount: share, cur: AMB.cur, rate: AMB.rate }; }
    }
    if (refund > 0) addCash('out', refund, acct, 'استرجاع زيادة العربون', 'ticket', t.id, 'تذكرة T-' + t.no, ts);
    if (c && rem > 0) {
      addLedger('c', c.id, 'invoice', 'T' + t.no, total, 0, 'فاتورة ' + t.service + ' T-' + t.no, ts);
      if (dep > 0) addLedger('c', c.id, 'payment', 'T' + t.no, 0, dep, 'عربون مخصوم T-' + t.no, ts);
      if (paid > 0) addLedger('c', c.id, 'payment', 'T' + t.no, 0, paid, 'دفعة عند التسليم T-' + t.no, ts);
    }
    let docOut = null;
    if (d.doc === 'receipt' && paid > 0) {
      const r = createVoucher({ type: 'in', party: 'other', category: deptName(deptOf(t)) + ' - تذكرة T-' + t.no, amount: paid, acct, note: t.device, cur: AMB.cur, rate: AMB.rate, bankNotice: AMB.notice });
      if (r.ok) { t.docType = 'receipt'; t.voucherId = r.doc.id; docOut = { kind: 'voucher', id: r.doc.id }; }
    } else if (paid > 0) addCash('in', paid, acct, deptName(deptOf(t)) + ' - تسليم', 'ticket', t.id, 'تذكرة T-' + t.no, ts);
    if (!docOut && total > 0) {
      const lines = [];
      if (gross > 0) lines.push({ itemId: '', name: deptName(deptOf(t)) + ' - ' + t.device, qty: 1, price: gross, cost: 0 });
      const paidAll = round(dep + paid - refund);
      const inv = { id: genId('inv'), type: 'service', no: state.counters.service++, cur: t.cur || BASE, rate: t.rate || 1, ts, date: dstr(ts), customerId: c ? c.id : '', customerName: t.customerName, lines, subtotal: gross, discount: disc, total, paid: paidAll, remaining: rem, payMethod: rem > 0 ? (paidAll > 0 ? 'partial' : 'credit') : 'cash', acct, ticketId: t.id, ticketNo: t.no, note: '', user: curUser() };
      state.invoices.unshift(inv); t.docType = 'invoice'; t.invoiceId = inv.id; docOut = { kind: 'invoice', id: inv.id };
    }
    return ok({ ticket: t, doc: docOut });
  }

  function ticketCancel(id, d) {
    const t = tk(id);
    if (!t) return fail('التذكرة غير موجودة');
    if (isClosed(t)) return fail('التذكرة مغلقة');
    const dep = tDeposits(t), acct = d.acct || 'cash', ts = Date.now();
    if (dep > 0 && d.refundDeposit && !acctExists(acct)) return fail('الحساب غير صالح');
    t.parts.forEach(p => { const it = item(p.itemId); if (it) { it.qty = num(it.qty) + p.qty; it.installedCount = Math.max(0, (it.installedCount || 0) - p.qty); } });
    t.parts = [];
    if (dep > 0) {
      if (d.refundDeposit) { addCash('out', dep, acct, 'استرجاع عربون تذكرة ملغاة', 'ticket', t.id, 'تذكرة T-' + t.no, ts); t.refund = dep; }
      else t.keptDeposit = dep;
    }
    if (t.internal) { const dv = state.devices.find(x => x.id === t.deviceId); if (dv) { dv.status = 'instock'; hist(dv, 'إلغاء تذكرة الصيانة T-' + t.no); } }
    t.status = 'ملغى'; t.cancelledTs = ts; tLog(t, 'إلغاء التذكرة' + (d.reason ? ': ' + d.reason : ''));
    syncTracked();
    return ok(t);
  }

  // ================= التقارير =================
  function rangeOf(kind, from, to) {
    const now = new Date(), s0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (kind === 'today') return [s0, s0 + 864e5];
    if (kind === 'week') return [s0 - ((new Date(s0).getDay() + 1) % 7) * 864e5, s0 + 864e5];
    if (kind === 'month') return [new Date(now.getFullYear(), now.getMonth(), 1).getTime(), s0 + 864e5];
    if (kind === 'custom') return [new Date(from + 'T00:00:00').getTime(), new Date(to + 'T00:00:00').getTime() + 864e5];
    return [0, Infinity];
  }
  function report(rg) {
    const a = rg[0], b = rg[1], inR = ts => ts >= a && ts < b;
    const lc = l => l.qty * num(l.cost);
    const sales = state.invoices.filter(x => x.type === 'sale' && inR(x.ts)), sret = state.invoices.filter(x => x.type === 'saleReturn' && inR(x.ts));
    const S = { count: sales.length, returns: sret.length, gross: sumBy(sales, x => bv(x.total, x)), retTotal: sumBy(sret, x => bv(x.total, x)), cost: round(sumBy(sales, x => sumBy(x.lines, lc)) - sumBy(sret, x => sumBy(x.lines, lc))) };
    S.rev = round(S.gross - S.retTotal); S.profit = round(S.rev - S.cost);
    const dept = { maint: { count: 0, rev: 0, cost: 0 }, prog: { count: 0, rev: 0, cost: 0 } };
    state.tickets.forEach(t => {
      if (t.internal || t.legacyClosed) return;
      const D = dept[deptOf(t)];
      if (t.status === 'تم التسليم' && t.deliveredTs && inR(t.deliveredTs)) { D.count++; D.rev = round(D.rev + bv(t.total, t)); D.cost = round(D.cost + num(t.partsCost)); }
      if (t.status === 'ملغى' && t.keptDeposit && inR(t.cancelledTs || 0)) D.rev = round(D.rev + bv(t.keptDeposit, t));
    });
    ['maint', 'prog'].forEach(k => { dept[k].profit = round(dept[k].rev - dept[k].cost); });
    const exp = state.vouchers.filter(v => v.type === 'out' && v.party === 'expense' && inR(v.ts)), byCat = {};
    exp.forEach(v => { byCat[v.category] = round((byCat[v.category] || 0) + bv(v.amount, v)); });
    state.journal.forEach(j => {
      if (!inR(j.ts) || j.kind === 'transfer') return;
      if (j.debit && j.debit.t === 'expense') byCat[j.debit.cat] = round((byCat[j.debit.cat] || 0) + bv(j.amount, j));
    });
    state.tickets.forEach(t => {
      if (t.techShare && t.deliveredTs && inR(t.deliveredTs)) byCat['عمولات الفنيين'] = round((byCat['عمولات الفنيين'] || 0) + bv(t.techShare.amount, t));
    });
    const E_ = { total: round(Object.keys(byCat).reduce((x, k) => x + byCat[k], 0)), byCat };
    const otherInc = round(state.journal.filter(j => inR(j.ts) && j.kind !== 'transfer' && j.credit && j.credit.t === 'income').reduce((x, j) => x + bv(j.amount, j), 0));
    const fx = round(state.journal.filter(j => inR(j.ts) && j.kind === 'transfer').reduce((x, j) => x + num(j.fxDiff), 0));
    const adj = round(state.adjustments.filter(x => inR(x.ts)).reduce((x, a) => x + num(a.value), 0));
    const gross = round(S.profit + dept.maint.profit + dept.prog.profit);
    const revenue = round(S.rev + dept.maint.rev + dept.prog.rev);
    const rc = state.vouchers.filter(v => v.type === 'in' && inR(v.ts)), pv = state.vouchers.filter(v => v.type === 'out' && inR(v.ts));
    return { sales: S, maint: dept.maint, prog: dept.prog, expenses: E_, revenue, grossProfit: gross, net: round(gross + otherInc + fx + adj - E_.total), otherIncome: otherInc, fxDiff: fx, stockAdj: adj, purchases: sumBy(state.purchases.filter(x => x.type === 'purchase' && inR(x.ts)), x => bv(x.total, x)), receipts: sumBy(rc, v => bv(v.amount, v)), payments: sumBy(pv, v => bv(v.amount, v)) };
  }
  function inventoryReport() {
    const rows = state.inventory.map(it => {
      const q = avail(it), val = it.tracked ? sumBy(devs(it.id, 'instock'), d => num(d.cost)) : round(q * num(it.cost));
      return { id: it.id, name: it.name, cat: it.category, qty: q, cost: it.tracked ? (q ? round(val / q) : 0) : num(it.cost), value: val, retailValue: round(q * num(it.retail)), low: q <= num(it.reorder), tracked: !!it.tracked };
    });
    const cats = {};
    rows.forEach(r => { const c = cats[r.cat] = cats[r.cat] || { qty: 0, value: 0, retailValue: 0 }; c.qty += r.qty; c.value = round(c.value + r.value); c.retailValue = round(c.retailValue + r.retailValue); });
    return { rows, cats, totalQty: rows.reduce((a, r) => a + r.qty, 0), totalValue: sumBy(rows, r => r.value), totalRetail: sumBy(rows, r => r.retailValue) };
  }

  // ================= الحسابات: تحويلات، قيود، موظفون، إيجارات =================
  function inAmb(cur, rate, notice, fn) { const prev = AMB; AMB = { cur, rate, notice: notice || '' }; try { return fn(); } finally { AMB = prev; } }

  function createTransfer(d) {
    const from = d.from, to = d.to, amount = round(num(d.amount));
    if (!acctExists(from) || !acctExists(to)) return fail('اختر حسابين صالحين');
    if (!(amount > 0)) return fail('أدخل مبلغاً صحيحاً');
    const C = curRate({ cur: d.cur, rate: d.rate });
    if (C.error) return fail(C.error);
    const toCur = d.toCur || C.cur;
    if (from === to && toCur === C.cur) return fail('لا يمكن التحويل لنفس الحساب بنفس العملة');
    let toAmount = amount, toRate = C.rate;
    if (toCur !== C.cur) {
      toAmount = round(num(d.toAmount));
      if (!(toAmount > 0)) return fail('أدخل المبلغ المستلم بالعملة الأخرى');
      const T = curRate({ cur: toCur, rate: d.toRate });
      if (T.error) return fail(T.error);
      toRate = T.rate;
    } else if (num(d.toRate) > 0 && toCur !== BASE) toRate = num(d.toRate);
    if (acctType(to) === 'bank' && !String(d.bankNotice || '').trim() && d.requireNotice) return fail('أدخل رقم الإشعار البنكي');
    const ts = Date.now(), no = state.counters.transfer++;
    const fxDiff = round(toAmount * toRate - amount * C.rate);
    const j = { id: genId('j'), kind: 'transfer', no, ts, date: dstr(ts), from, to, amount, cur: C.cur, rate: C.rate, toAmount, toCur, toRate, fxDiff, note: String(d.note || ''), user: curUser(), bankNotice: String(d.bankNotice || '').trim() };
    state.journal.unshift(j);
    inAmb(C.cur, C.rate, j.bankNotice, () => addCash('out', amount, from, 'تحويل إلى ' + acctName(to), 'journal', j.id, 'قيد تحويل J-' + no, ts));
    inAmb(toCur, toRate, j.bankNotice, () => addCash('in', toAmount, to, 'تحويل من ' + acctName(from), 'journal', j.id, 'قيد تحويل J-' + no, ts));
    return ok(j);
  }

  const LEG_T = { acct: 'حساب نقدي/بنك', customer: 'عميل', supplier: 'مورد', employee: 'موظف', expense: 'مصروف', income: 'إيراد' };
  function legName(l) {
    if (!l) return '';
    if (l.t === 'acct') return acctName(l.id);
    if (l.t === 'customer') return (cust(l.id) || {}).name || 'عميل';
    if (l.t === 'supplier') return (supp(l.id) || {}).name || 'مورد';
    if (l.t === 'employee') return (emp(l.id) || {}).name || 'موظف';
    return l.cat || '';
  }
  function legValid(l) {
    if (!l || !LEG_T[l.t]) return 'اختر نوع الحساب';
    if (l.t === 'acct' && !acctExists(l.id)) return 'اختر الحساب النقدي';
    if (l.t === 'customer' && !cust(l.id)) return 'اختر العميل';
    if (l.t === 'supplier' && !supp(l.id)) return 'اختر المورد';
    if (l.t === 'employee' && !emp(l.id)) return 'اختر الموظف';
    if ((l.t === 'expense' || l.t === 'income') && !String(l.cat || '').trim()) return 'اكتب بند المصروف/الإيراد';
    return '';
  }
  function createJournal(d) {
    const amount = round(num(d.amount));
    if (!(amount > 0)) return fail('أدخل مبلغاً صحيحاً');
    const dr = d.debit, cr = d.credit;
    let e1 = legValid(dr) || legValid(cr);
    if (e1) return fail(e1);
    if (dr.t === cr.t && (dr.id || dr.cat) === (cr.id || cr.cat)) return fail('الطرفان متطابقان');
    if (dr.t === 'income') return fail('الإيراد يكون في الطرف الدائن فقط');
    if (cr.t === 'expense') return fail('المصروف يكون في الطرف المدين فقط');
    const C = curRate({ cur: d.cur, rate: d.rate });
    if (C.error) return fail(C.error);
    const ts = Date.now(), no = state.counters.journal++;
    const j = { id: genId('j'), kind: d.kind || 'manual', no, ts, date: dstr(ts), debit: { t: dr.t, id: dr.id || '', cat: dr.cat || '' }, credit: { t: cr.t, id: cr.id || '', cat: cr.cat || '' }, amount, cur: C.cur, rate: C.rate, note: String(d.note || ''), user: curUser() };
    state.journal.unshift(j);
    const code = 'J' + no, label = 'قيد يومية ' + code + (j.note ? ' - ' + j.note : '');
    inAmb(C.cur, C.rate, '', () => {
      [[dr, true], [cr, false]].forEach(([l, isDebit]) => {
        if (l.t === 'acct') addCash(isDebit ? 'in' : 'out', amount, l.id, isDebit ? 'قيد: ' + legName(cr) : 'قيد: ' + legName(dr), 'journal', j.id, code, ts);
        else if (l.t === 'customer') addLedger('c', l.id, 'journal', code, isDebit ? amount : 0, isDebit ? 0 : amount, label, ts);
        else if (l.t === 'supplier') addLedger('s', l.id, 'journal', code, isDebit ? amount : 0, isDebit ? 0 : amount, label, ts);
        else if (l.t === 'employee') addLedger('e', l.id, 'journal', code, isDebit ? amount : 0, isDebit ? 0 : amount, label, ts);
      });
    });
    return ok(j);
  }

  // ---- الموظفون ----
  function addEmployee(d) {
    const name = String(d.name || '').trim();
    if (!name) return fail('اسم الموظف مطلوب');
    if (state.employees.some(e => e.name === name)) return fail('الموظف موجود مسبقاً');
    const cur = d.cur || BASE;
    if (!CURS[cur]) return fail('عملة غير مدعومة');
    const e = { id: genId('e'), name, phone: String(d.phone || '').trim(), job: String(d.job || '').trim(), salary: round(num(d.salary)), cur, start: d.start || '', active: true, bals: {}, owed: 0 };
    state.employees.unshift(e);
    return ok(e);
  }
  function accrueSalary(d) {
    const e = emp(d.empId);
    if (!e) return fail('الموظف غير موجود');
    const amount = round(num(d.amount != null && d.amount !== '' ? d.amount : e.salary));
    if (!(amount > 0)) return fail('حدّد مبلغ الراتب');
    const month = d.month || isoDay(Date.now()).slice(0, 7);
    if (state.journal.some(j => j.kind === 'salary' && j.empId === e.id && j.month === month) && !d.force) return fail('تم احتساب راتب هذا الشهر مسبقاً');
    const r = createJournal({ kind: 'salary', debit: { t: 'expense', cat: 'رواتب' }, credit: { t: 'employee', id: e.id }, amount, cur: d.cur || e.cur, rate: d.rate, note: 'راتب شهر ' + month });
    if (r.ok) { r.doc.empId = e.id; r.doc.month = month; }
    return r;
  }
  function employeePay(d) {
    const e = emp(d.empId);
    if (!e) return fail('الموظف غير موجود');
    const kind = d.kind === 'advance' ? 'advance' : d.kind === 'settle' ? 'settle' : 'salary';
    const amount = round(num(d.amount));
    if (!(amount > 0)) return fail('أدخل مبلغاً صحيحاً');
    const C = curRate(d);
    if (C.error) return fail(C.error);
    if (!acctExists(d.acct || 'cash')) return fail('الحساب غير صالح');
    if (acctType(d.acct) === 'bank' && !String(d.bankNotice || '').trim()) return fail('أدخل رقم الإشعار البنكي');
    if (kind === 'salary') {
      const j = createJournal({ kind: 'salary', debit: { t: 'expense', cat: 'رواتب' }, credit: { t: 'employee', id: e.id }, amount, cur: C.cur, rate: C.rate, note: 'راتب ' + (d.month || isoDay(Date.now()).slice(0, 7)) });
      if (!j.ok) return j;
      j.doc.empId = e.id; j.doc.month = d.month || isoDay(Date.now()).slice(0, 7);
    }
    return createVoucher({ type: 'out', party: 'employee', partyId: e.id, category: kind === 'advance' ? 'سلفة' : 'راتب', amount, cur: C.cur, rate: C.rate, acct: d.acct || 'cash', bankNotice: d.bankNotice, note: d.note || (kind === 'advance' ? 'سلفة' : 'راتب') });
  }

  // ---- الإيجارات ----
  function addRent(d) {
    const name = String(d.name || '').trim();
    if (!name) return fail('اسم الإيجار مطلوب');
    const amount = round(num(d.amount));
    if (!(amount > 0)) return fail('أدخل مبلغ الإيجار');
    const cur = d.cur || BASE;
    if (!CURS[cur]) return fail('عملة غير مدعومة');
    const r = { id: genId('rn'), name, amount, cur, dueDay: Math.min(31, Math.max(1, Math.floor(num(d.dueDay)) || 1)), note: String(d.note || ''), active: true, payments: [] };
    state.rents.unshift(r);
    return ok(r);
  }
  function payRent(d) {
    const r = state.rents.find(x => x.id === d.rentId);
    if (!r) return fail('الإيجار غير موجود');
    const month = d.month || isoDay(Date.now()).slice(0, 7);
    if (r.payments.some(p => p.month === month) && !d.force) return fail('تم سداد إيجار هذا الشهر مسبقاً');
    const v = createVoucher({ type: 'out', party: 'expense', category: 'إيجار', amount: d.amount != null && d.amount !== '' ? d.amount : r.amount, cur: d.cur || r.cur, rate: d.rate, acct: d.acct || 'cash', bankNotice: d.bankNotice, note: r.name + ' - ' + month });
    if (v.ok) r.payments.push({ month, ts: Date.now(), voucherId: v.doc.id, amount: v.doc.amount, cur: v.doc.cur });
    return v;
  }

  // ---- الجرد والتسوية ----
  const ADJ_REASONS = ['تالف', 'فقد / سرقة', 'استخدام داخلي', 'هدية / عينة', 'تصحيح خطأ إدخال', 'أخرى'];
  function createAdjustment(d) {
    const it = item(d.itemId);
    if (!it) return fail('اختر الصنف');
    const reason = String(d.reason || '').trim();
    if (!reason) return fail('اختر سبب التسوية');
    const ts = Date.now(), no = state.counters.adjust++;
    if (it.tracked) {
      const dv = state.devices.find(x => x.id === d.deviceId && x.itemId === it.id);
      if (!dv) return fail('اختر الجهاز (IMEI) المراد تسويته');
      if (dv.status !== 'instock') return fail('الجهاز ليس في المخزون');
      dv.status = 'lost'; hist(dv, 'تسوية مخزون: ' + reason);
      const a = { id: genId('ad'), no, kind: 'adjust', ts, date: dstr(ts), itemId: it.id, name: it.name + ' (' + dv.imei + ')', qty: -1, cost: num(dv.cost), value: -num(dv.cost), reason, user: curUser() };
      state.adjustments.unshift(a); syncTracked(); return ok(a);
    }
    const q = Math.trunc(num(d.qty));
    if (!q) return fail('أدخل كمية (موجبة للزيادة، سالبة للنقص)');
    if (num(it.qty) + q < 0) return fail('الكمية الحالية (' + num(it.qty) + ') لا تكفي للنقص المطلوب');
    it.qty = num(it.qty) + q;
    const a = { id: genId('ad'), no, kind: 'adjust', ts, date: dstr(ts), itemId: it.id, name: it.name, qty: q, cost: num(it.cost), value: round(q * num(it.cost)), reason, user: curUser() };
    state.adjustments.unshift(a);
    return ok(a);
  }
  function saveStocktake(d) {
    let st = d.id ? state.stocktakes.find(x => x.id === d.id) : null;
    if (st && st.status === 'settled') return fail('الجرد مُسوّى ولا يمكن تعديله');
    if (!st) {
      const ts = Date.now();
      st = { id: genId('st'), no: state.counters.stocktake++, ts, date: dstr(ts), status: 'draft', lines: [], missing: [], note: '', user: curUser() };
      state.stocktakes.unshift(st);
    }
    st.note = String(d.note || '');
    st.lines = (d.lines || []).filter(l => l.counted !== '' && l.counted != null).map(l => {
      const it = item(l.itemId);
      return { itemId: l.itemId, name: it ? it.name : '؟', sys: num(l.sys), counted: Math.max(0, Math.floor(num(l.counted))), cost: it ? num(it.cost) : 0, tracked: !!(it && it.tracked) };
    });
    st.missing = (d.missing || []).slice();
    return ok(st);
  }
  function settleStocktake(id) {
    const st = state.stocktakes.find(x => x.id === id);
    if (!st) return fail('الجرد غير موجود');
    if (st.status === 'settled') return fail('تمت التسوية مسبقاً');
    const ts = Date.now(); let loss = 0, gain = 0; const done = [];
    st.lines.forEach(l => {
      const it = item(l.itemId); if (!it || it.tracked) return;
      const diff = l.counted - l.sys;
      if (!diff) return;
      it.qty = Math.max(0, num(it.qty) + diff);
      const a = { id: genId('ad'), no: state.counters.adjust++, kind: 'stocktake', ts, date: dstr(ts), itemId: it.id, name: it.name, qty: diff, cost: num(it.cost), value: round(diff * num(it.cost)), reason: 'جرد #' + st.no, user: curUser() };
      state.adjustments.unshift(a); done.push(a);
      if (a.value < 0) loss += -a.value; else gain += a.value;
    });
    (st.missing || []).forEach(did => {
      const dv = state.devices.find(x => x.id === did);
      if (!dv || dv.status !== 'instock') return;
      dv.status = 'lost'; hist(dv, 'مفقود في الجرد #' + st.no);
      const it = item(dv.itemId);
      const a = { id: genId('ad'), no: state.counters.adjust++, kind: 'stocktake', ts, date: dstr(ts), itemId: dv.itemId, name: (it ? it.name : 'جهاز') + ' (' + dv.imei + ')', qty: -1, cost: num(dv.cost), value: -num(dv.cost), reason: 'جرد #' + st.no, user: curUser() };
      state.adjustments.unshift(a); done.push(a); loss += num(dv.cost);
    });
    st.status = 'settled'; st.settledTs = ts; st.loss = round(loss); st.gain = round(gain);
    syncTracked();
    return ok(st);
  }
  function itemMovements(itemId) {
    const rows = [];
    state.invoices.forEach(x => x.lines && x.lines.forEach(l => {
      if (l.itemId !== itemId) return;
      if (x.type === 'sale') rows.push({ ts: x.ts, type: 'بيع #' + x.no, out: l.qty, in: 0, note: x.customerName });
      if (x.type === 'saleReturn') rows.push({ ts: x.ts, type: 'مرتجع مبيعات R-' + x.no, in: l.qty, out: 0, note: x.customerName });
    }));
    state.purchases.forEach(x => x.lines && x.lines.forEach(l => {
      if (l.itemId !== itemId) return;
      if (x.type === 'purchase') rows.push({ ts: x.ts, type: 'شراء P-' + x.no, in: l.qty, out: 0, note: x.supplierName });
      if (x.type === 'purchaseReturn') rows.push({ ts: x.ts, type: 'مرتجع مشتريات PR-' + x.no, out: l.qty, in: 0, note: x.supplierName });
    }));
    state.tickets.forEach(t => { if (t.status === 'ملغى') return; (t.parts || []).forEach(p => { if (p.itemId === itemId) rows.push({ ts: p.ts || t.ts, type: 'قطعة لتذكرة T-' + t.no, out: p.qty, in: 0, note: t.customerName }); }); });
    state.adjustments.forEach(a => { if (a.itemId === itemId) rows.push({ ts: a.ts, type: (a.kind === 'stocktake' ? 'جرد' : 'تسوية') + ' - ' + a.reason, in: a.qty > 0 ? a.qty : 0, out: a.qty < 0 ? -a.qty : 0, note: '' }); });
    rows.sort((a, b) => a.ts - b.ts);
    return { rows, totalIn: rows.reduce((a, r) => a + r.in, 0), totalOut: rows.reduce((a, r) => a + r.out, 0) };
  }

  // ---- تقارير الحسابات ----
  function acctStatement(acct, cur, rg) {
    const a = rg ? rg[0] : 0, b = rg ? rg[1] : Infinity;
    const all = state.cash.filter(k => k.acct === acct && (k.cur || BASE) === cur).sort((x, y) => x.ts - y.ts);
    let bal = round(all.filter(k => k.ts < a).reduce((s, k) => s + (k.dir === 'in' ? k.amount : -k.amount), 0));
    const opening = bal;
    const rows = all.filter(k => k.ts >= a && k.ts < b).map(k => { bal = round(bal + (k.dir === 'in' ? k.amount : -k.amount)); return { ts: k.ts, cat: k.cat, note: k.note, in: k.dir === 'in' ? k.amount : 0, out: k.dir === 'out' ? k.amount : 0, bal, rate: k.rate || 1 }; });
    return { opening, rows, closing: bal, totalIn: round(rows.reduce((s, r) => s + r.in, 0)), totalOut: round(rows.reduce((s, r) => s + r.out, 0)) };
  }
  function trialBalance() {
    const money = allAccts().map(a => ({ id: a.id, name: a.name, type: a.type, bals: acctBals(a.id) }));
    const mk = (arr, f) => arr.map(x => ({ id: x.id, name: x.name, bals: Object.assign({ YER: 0, SAR: 0, USD: 0 }, f(x)) })).filter(x => CUR_LIST.some(c => x.bals[c] !== 0));
    const tot = (rows, c) => round(rows.reduce((a, r) => a + (r.bals[c] || 0), 0));
    const customers = mk(state.customers, c => c.bals || {}), suppliers = mk(state.suppliers, s => s.bals || {}), employees = mk(state.employees, e => e.bals || {});
    const out = { money, customers, suppliers, employees, totals: {} };
    CUR_LIST.forEach(c => { out.totals[c] = { money: tot(money, c), customers: tot(customers, c), suppliers: tot(suppliers, c), employees: tot(employees, c) }; });
    return out;
  }
  function dailyJournal(iso) {
    const start = new Date(iso + 'T00:00:00').getTime(), end = start + 86400000, rows = [];
    state.journal.filter(j => j.ts >= start && j.ts < end).forEach(j => {
      if (j.kind === 'transfer') rows.push({ ts: j.ts, ref: 'J-' + j.no, desc: j.note || 'تحويل', dr: acctName(j.to), cr: acctName(j.from), amount: j.toAmount, cur: j.toCur, extra: j.toCur !== j.cur ? j.amount + ' ' + CURS[j.cur].sym + ' ← تحويل عملة' : '' });
      else rows.push({ ts: j.ts, ref: 'J-' + j.no, desc: j.note || (j.kind === 'salary' ? 'استحقاق راتب' : 'قيد يدوي'), dr: legName(j.debit), cr: legName(j.credit), amount: j.amount, cur: j.cur, extra: '' });
    });
    state.cash.filter(k => k.ts >= start && k.ts < end && k.refType !== 'journal').forEach(k => {
      const a = acctName(k.acct);
      rows.push({ ts: k.ts, ref: k.note || '', desc: k.cat, dr: k.dir === 'in' ? a : k.cat, cr: k.dir === 'in' ? k.cat : a, amount: k.amount, cur: k.cur || BASE, extra: '' });
    });
    const pn = l => (l.party === 'c' ? (cust(l.partyId) || {}).name : l.party === 's' ? (supp(l.partyId) || {}).name : (emp(l.partyId) || {}).name) || '';
    state.ledger.filter(l => l.ts >= start && l.ts < end && ['invoice', 'purchase', 'return', 'opening', 'adjust'].indexOf(l.kind) >= 0).forEach(l => {
      const n = pn(l), amt = l.debit || l.credit;
      let dr, cr;
      if (l.party === 'c') { if (l.kind === 'return') { dr = 'مرتجع مبيعات'; cr = n; } else { dr = n; cr = l.kind === 'invoice' ? 'مبيعات / خدمات' : 'أرصدة افتتاحية'; } }
      else if (l.party === 's') { if (l.kind === 'return') { dr = n; cr = 'مرتجع مشتريات'; } else { dr = l.kind === 'purchase' ? 'مشتريات' : 'أرصدة افتتاحية'; cr = n; } }
      else return;
      rows.push({ ts: l.ts, ref: l.ref || '', desc: l.label, dr, cr, amount: amt, cur: l.cur || BASE, extra: '' });
    });
    rows.sort((a, b) => a.ts - b.ts);
    return rows;
  }

  createSale = curWrap(createSale);
  createPurchase = curWrap(createPurchase);
  createVoucher = curWrap(createVoucher);
  createSaleReturn = curWrap(createSaleReturn, d => { const x = state.invoices.find(v => v.id === d.invoiceId); return x ? { cur: x.cur, rate: x.rate } : d; });
  createPurchaseReturn = curWrap(createPurchaseReturn, d => { const x = state.purchases.find(v => v.id === d.purchaseId); return x ? { cur: x.cur, rate: x.rate } : d; });
  createTicket = curWrap(createTicket);
  const tkSrc = (id, d) => { const t = tk(id); return t ? { cur: t.cur, rate: t.rate } : d; };
  ticketDeposit = curWrapId(ticketDeposit, tkSrc);
  ticketDeliver = curWrapId(ticketDeliver, tkSrc);
  ticketCancel = curWrapId(ticketCancel, tkSrc);
  ERP.engine = { createTransfer, createJournal, addEmployee, addTechnician, ticketInspect, ticketPricePart, accrueSalary, employeePay, addRent, payRent, createAdjustment, saveStocktake, settleStocktake, itemMovements, acctStatement, trialBalance, dailyJournal, acctBals, allAccts, acctType, acctName, rateNow, createSale, createSaleReturn, createPurchase, createPurchaseReturn, createVoucher, createTicket, updateTicket, ticketAddPart, ticketRemovePart, ticketDeposit, ticketDeliver, ticketCancel, report, rangeOf, inventoryReport, tTotal, tDeposits, daySummary, statementRows, acctBalance, returnedMap, purchaseReturnedMap, normalize, syncTracked, addLedger, addCash, recalcParty, round, num };
  ERP.__ui = [];

  // ================= أدوات الواجهة =================
  const IN = 'w-full bg-[#090a0d] border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-white';
  const LB = 'block text-[11px] font-bold text-slate-300 mb-1';
  const CARD = 'luxury-card rounded-3xl p-4 space-y-3';
  const ROW = 'bg-black/35 border border-white/10 rounded-2xl p-3';
  const BG = 'gold-gradient text-black font-black py-2.5 px-3 rounded-xl text-xs';
  const BD = 'bg-slate-800 text-amber-300 font-bold py-2 px-3 rounded-xl text-[11px]';
  const BR = 'bg-rose-950/70 text-rose-300 font-bold py-2 px-3 rounded-xl text-[11px]';
  const fld = (l, h, cls) => '<div class="' + (cls || '') + '"><label class="' + LB + '">' + l + '</label>' + h + '</div>';
  const empty = t => '<div class="text-xs text-slate-400 text-center py-6">' + t + '</div>';
  const m = n => fmt(n);
  const sel = (id, opts, val, on) => '<select id="' + id + '" ' + (on ? 'onchange="' + on + '"' : '') + ' class="' + IN + '">' + opts.map(o => '<option value="' + E(o[0]) + '"' + (String(o[0]) === String(val) ? ' selected' : '') + '>' + E(o[1]) + '</option>').join('') + '</select>';
  const mc = (n, cur) => fmt(n) + ' ' + ((CURS[cur || BASE] || CURS[BASE]).sym);
  function acctOptsK(kind, cur) {
    cur = cur || BASE;
    return allAccts().filter(a => (kind === 'bank' ? a.type === 'bank' : kind === 'cash' ? a.type !== 'bank' : true)).map(a => [a.id, a.name + ' (' + ACCT_TYPE_NAME[a.type] + ') • ' + mc(acctBalance(a.id, cur), cur)]);
  }
  const acctOpts = cur => acctOptsK('any', cur || BASE);
  function balHtml(bals, eq) {
    const parts = CUR_LIST.filter(c => bals && Math.abs(num(bals[c])) > 0.004).map(c => mc(bals[c], c));
    if (!parts.length) return mc(0, BASE);
    return parts.join(' + ') + (parts.length > 1 || (bals && !(bals[BASE]) ) ? ' <span class="text-[10px] text-slate-400">(≈ ' + m(eq) + ' ر.ي)</span>' : '');
  }
  function curRow(p, D, fn) {
    return '<div class="grid grid-cols-2 gap-2">' + fld('العملة', sel(p + '-cur', CUR_LIST.map(c => [c, CURS[c].name + ' (' + CURS[c].sym + ')']), D.cur, 'ERP.' + fn + '(this.value)')) +
      '<div id="' + p + '-ratebox" class="' + (D.cur === BASE ? 'hidden' : '') + '">' + fld('سعر الصرف مقابل الريال اليمني', '<input id="' + p + '-rate" type="number" min="0" step="any" value="' + (D.rate || '') + '" oninput="ERP.' + fn + 'Rate(this.value)" class="' + IN + '" placeholder="1 ' + CURS[D.cur === BASE ? 'USD' : D.cur].sym + ' = ؟ ر.ي">') + '</div></div>';
  }
  function balText(bals, eq) { const parts = CUR_LIST.filter(c => bals && Math.abs(num(bals[c])) > 0.004).map(c => fmt(bals[c]) + ' ' + CURS[c].sym); return parts.length ? parts.join(' + ') : fmt(0) + ' ' + CURS[BASE].sym; }
  function curUi(p, D) { show(p + '-ratebox', D.cur !== BASE); const r = $(p + '-rate'); if (r) r.value = D.rate || ''; }
  const custOpts = (first) => [['', first || '— اختر عميلاً —']].concat(state.customers.map(c => [c.id, c.name + (c.phone ? ' - ' + c.phone : '')]));
  const suppOpts = () => [['', '— اختر مورداً —']].concat(state.suppliers.map(s => [s.id, s.name]));
  const seg = (name, items, cur) => '<div class="erp-seg" id="' + name + '">' + items.map(i => '<button type="button" data-v="' + i[0] + '" class="' + (i[0] === cur ? 'on' : '') + '" onclick="ERP.' + name.replace(/-/g, '_') + '(\'' + i[0] + '\')">' + i[1] + '</button>').join('') + '</div>';
  const segOn = (name, v) => { const el = $(name); if (el) [].forEach.call(el.children, b => b.classList.toggle('on', b.dataset.v === v)); };
  const setTxt = (id, t) => { const el = $(id); if (el) el.innerHTML = t; };
  const show = (id, on) => { const el = $(id); if (el) el.classList.toggle('hidden', !on); };

  const layer = n => $(n === 1 ? 'erp-modal' : 'erp-modal' + n);
  const qlayer = () => { let h = 1; [2, 3].forEach(n => { const l = $('erp-modal' + n); if (l && l.classList.contains('erp-open')) h = n; }); return h + 1; };
  let QL = 2;
  function openModal(title, body, n) {
    n = n || 1;
    let el = layer(n);
    if (!el) { el = document.createElement('div'); el.id = n === 1 ? 'erp-modal' : 'erp-modal' + n; document.body.appendChild(el); }
    el.innerHTML = '<div class="erp-head"><button class="erp-x" onclick="ERP.closeModal(' + n + ')"><i class="fa-solid fa-xmark"></i></button><div class="erp-title">' + title + '</div></div><div class="erp-body">' + body + '</div>';
    el.className = 'erp-open';
    el.scrollTop = 0;
  }
  function closeModal(n) { const el = layer(n || 1); if (el) { el.className = ''; el.innerHTML = ''; } }
  ERP.closeModal = n => closeModal(n);
  ERP.handleBack = function () {
    const m4 = $('erp-modal4'), m3 = $('erp-modal3'), m2 = $('erp-modal2'), m1 = $('erp-modal');
    if (m4 && m4.classList.contains('erp-open')) { closeModal(4); return true; }
    if (m3 && m3.classList.contains('erp-open')) { closeModal(3); return true; }
    if (m2 && m2.classList.contains('erp-open')) { closeModal(2); return true; }
    if (m1 && m1.classList.contains('erp-open')) { closeModal(1); return true; }
    return false;
  };
  function printHtml(html) {
    const z = $('print-zone'); if (!z) return;
    z.innerHTML = html;
    const pm = $('print-modal'); pm.classList.remove('hidden'); pm.classList.add('flex');
  }
  function waShare(text, phone) {
    let p = (phone || '').replace(/\D/g, '');
    if (p && !p.startsWith('967')) p = '967' + p;
    window.open('https://wa.me/' + p + '?text=' + encodeURIComponent(text), '_blank');
  }
  function download(name, text, type) {
    const blob = new Blob([text], { type: type || 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  const STORE = 'نجم الجملة للهواتف الذكية';
  const PHONES = () => (typeof STORE_PHONES !== 'undefined' ? STORE_PHONES : []);
  function docTable(lines, withImei, cur) {
    return '<table style="width:100%;border-collapse:collapse;font-size:11px"><tr style="border-bottom:1px solid #999"><th style="text-align:right">الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>' +
      lines.map(l => '<tr style="border-bottom:1px solid #ddd"><td>' + E(l.name) + (withImei && (l.imei || (l.imeis || []).length) ? '<div dir="ltr" style="font-size:9px">' + E(l.imei || l.imeis.join(', ')) + '</div>' : '') + '</td><td style="text-align:center">' + l.qty + '</td><td style="text-align:center">' + mc(l.price, cur) + '</td><td style="text-align:center">' + mc(l.qty * l.price, cur) + '</td></tr>').join('') + '</table>';
  }
  const hdrHtml = t => '<div style="text-align:center;border-bottom:1px solid #999;padding-bottom:6px"><div style="font-size:15px;font-weight:900">' + STORE + '</div><div style="font-size:11px">' + t + '</div><div dir="ltr" style="font-size:10px">' + PHONES().join(' • ') + '</div></div>';

  // ================= عملاء/موردون سريعون وصنف جديد =================
  let QCB = null;
  function quickCustomer(cb) {
    QCB = cb; QL = qlayer();
    openModal('عميل جديد', '<div class="space-y-3">' + fld('اسم العميل *', '<input id="qc-name" class="' + IN + '">') + fld('رقم الجوال', '<input id="qc-phone" inputmode="tel" class="' + IN + '">') + fld('ملاحظة', '<input id="qc-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.saveQuickCustomer()">حفظ العميل</button></div>', QL);
  }
  ERP.saveQuickCustomer = function () {
    const name = $('qc-name').value.trim(), phone = $('qc-phone').value.trim();
    if (!name) return showToast('اسم العميل مطلوب', 'error');
    if (phone && state.customers.some(c => c.phone === phone && c.name === name)) return showToast('العميل موجود مسبقاً', 'error');
    const c = { id: genId('c'), name, phone, debt: 0, note: $('qc-note').value.trim() };
    state.customers.unshift(c); saveState(); closeModal(QL);
    if (QCB) QCB(c.id);
    renderCustomers();
    showToast('تمت إضافة العميل');
  };
  function quickSupplier(cb) {
    QCB = cb; QL = qlayer();
    openModal('مورد جديد', '<div class="space-y-3">' + fld('اسم المورد *', '<input id="qs-name" class="' + IN + '">') + fld('رقم الجوال', '<input id="qs-phone" inputmode="tel" class="' + IN + '">') + fld('ملاحظة', '<input id="qs-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.saveQuickSupplier()">حفظ المورد</button></div>', QL);
  }
  ERP.saveQuickSupplier = function () {
    const name = $('qs-name').value.trim();
    if (!name) return showToast('اسم المورد مطلوب', 'error');
    if (state.suppliers.some(s => s.name === name)) return showToast('المورد موجود مسبقاً', 'error');
    const s = { id: genId('s'), name, phone: $('qs-phone').value.trim(), note: $('qs-note').value.trim(), balance: 0 };
    state.suppliers.unshift(s); saveState(); closeModal(QL);
    if (QCB) QCB(s.id);
    renderSuppliers();
    showToast('تمت إضافة المورد');
  };
  function quickItem(cb, preCat) {
    QCB = cb; QL = qlayer();
    const cats = [].map.call(($('inv-cat') || { options: [] }).options, o => [o.value, o.text]);
    if (!cats.length) cats.push([PHONE_CAT, PHONE_CAT]);
    openModal('صنف جديد', '<div class="space-y-3">' + fld('اسم الصنف / الموديل *', '<input id="qi-name" class="' + IN + '">') + fld('القسم', sel('qi-cat', cats, preCat || cats[0][0])) + fld('الباركود (اتركه فارغاً للتوليد)', '<input id="qi-code" class="' + IN + '">') +
      '<div class="grid grid-cols-3 gap-2">' + fld('جملة', '<input id="qi-wh" type="number" min="0" step="0.01" class="' + IN + '">') + fld('قطاعي', '<input id="qi-rt" type="number" min="0" step="0.01" class="' + IN + '">') + fld('حد إعادة الطلب', '<input id="qi-ro" type="number" min="0" value="2" class="' + IN + '">') + '</div>' +
      '<div class="text-[11px] text-slate-400">الجوالات تُضاف بالرقم التسلسلي (IMEI) عند الشراء.</div><button class="' + BG + ' w-full" onclick="ERP.saveQuickItem()">حفظ الصنف</button></div>', QL);
  }
  ERP.saveQuickItem = function () {
    const name = $('qi-name').value.trim();
    if (!name) return showToast('اسم الصنف مطلوب', 'error');
    const cat = $('qi-cat').value;
    let code = $('qi-code').value.trim() || ('NJM-' + Math.floor(100000 + Math.random() * 900000));
    if (state.inventory.some(i => (i.imei || '') === code)) return showToast('الباركود مستخدم لصنف آخر', 'error');
    const it = { id: genId('i'), name, category: cat, imei: code, qty: 0, cost: 0, wholesale: num($('qi-wh').value), retail: num($('qi-rt').value), installedCount: 0, profitEarned: 0, reorder: num($('qi-ro').value), tracked: cat === PHONE_CAT };
    state.inventory.unshift(it); saveState(); closeModal(QL);
    if (QCB) QCB(it.id);
    renderInventory();
    showToast('تمت إضافة الصنف');
  };

  // ================= المبيعات =================
  let SD = null, saving = false;
  const priceFor = (it, mode) => num(mode === 'wholesale' ? it.wholesale : it.retail);
  function custInfo(id) { const c = cust(id); return c ? 'الرصيد السابق: <b class="' + (c.debt > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + balHtml(c.bals, c.debt) + '</b>' : ''; }

  ERP.openSale = function () {
    SD = { cust: '', mode: 'retail', lines: [], discount: 0, pm: 'cash', paid: 0, acct: 'daily', notice: '', note: '', cur: BASE, rate: 1 };
    openModal('فاتورة مبيعات جديدة',
      '<div class="space-y-3">' +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">العميل</label><div class="flex gap-2"><div class="flex-1" id="se-cust-box">' + sel('se-cust', custOpts('عميل نقدي (بدون حساب)'), '', 'ERP.seCust(this.value)') + '</div><button class="' + BD + '" onclick="ERP.seNewCust()">+ جديد</button></div><div id="se-prev" class="text-[11px] text-slate-300"></div></div>' +
      '<div class="' + ROW + '">' + curRow('se', SD, 'seCur') + '</div>' +
      '<div class="' + ROW + ' space-y-2"><div class="grid grid-cols-2 gap-2">' + fld('التسعيرة', sel('se-mode', [['retail', 'قطاعي'], ['wholesale', 'جملة']], 'retail', 'ERP.seMode(this.value)')) + fld('بحث / باركود / IMEI', '<input id="se-q" autocomplete="off" oninput="ERP.seSearch(this.value)" onkeydown="if(event.key===\'Enter\')ERP.seEnter()" class="' + IN + '" placeholder="اكتب أو امسح الباركود">') + '</div><div id="se-sugg" class="space-y-1"></div></div>' +
      '<div id="se-lines" class="space-y-2"></div>' +
      '<div class="' + ROW + ' space-y-2">' + fld('الخصم', '<input id="se-disc" type="number" min="0" step="0.01" value="0" oninput="ERP.seDisc(this.value)" class="' + IN + '">') + '<div id="se-totals" class="text-xs space-y-1"></div></div>' +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الدفع</label>' + seg('se-pm', [['cash', 'نقد'], ['bank', 'بنكي'], ['partial', 'جزئي'], ['credit', 'آجل']], 'cash') +
      '<div id="se-acct-box"></div><div id="se-paid-box" class="hidden">' + fld('المبلغ المدفوع الآن', '<input id="se-paid" type="number" min="0" step="0.01" oninput="ERP.sePaid(this.value)" class="' + IN + '">') + '</div>' +
      '<div id="se-notice-box" class="hidden">' + fld('رقم الإشعار البنكي *', '<input id="se-notice" oninput="ERP.seNotice(this.value)" class="' + IN + '">') + '</div>' +
      '<div id="se-bal" class="text-[11px] text-slate-300"></div></div>' +
      fld('ملاحظة', '<input id="se-note" class="' + IN + '">') +
      '<button id="se-save" class="' + BG + ' w-full" onclick="ERP.seSave()"><i class="fa-solid fa-check ml-1"></i> حفظ الفاتورة</button></div>');
    sePayUi(); saleLines(); saleTotals();
  };
  const seConv = base => (SD.cur === BASE ? round(base) : (num(SD.rate) > 0 ? round(base / SD.rate) : 0));
  function seReprice() { SD.lines.forEach(l => { if (!l.manual) l.price = seConv(l.base); }); }
  ERP.seCust = v => { SD.cust = v; setTxt('se-prev', custInfo(v)); saleTotals(); };
  ERP.seNewCust = () => quickCustomer(id => { $('se-cust-box').innerHTML = sel('se-cust', custOpts('عميل نقدي (بدون حساب)'), id, 'ERP.seCust(this.value)'); ERP.seCust(id); });
  ERP.seMode = v => { SD.mode = v; };
  ERP.seCur = v => { SD.cur = v; SD.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('se', SD); seReprice(); sePayUi(); saleLines(); saleTotals(); };
  ERP.seCurRate = v => { SD.rate = num(v); seReprice(); saleLines(); saleTotals(); };
  function sePayUi() {
    const k = SD.pm === 'bank' ? 'bank' : SD.pm === 'cash' ? 'cash' : 'any';
    const opts = acctOptsK(k, SD.cur);
    if (!opts.some(o => o[0] === SD.acct)) SD.acct = opts.length ? opts[0][0] : '';
    setTxt('se-acct-box', SD.pm === 'credit' ? '' : (opts.length ? fld('الحساب المستلِم', sel('se-acct', opts, SD.acct, 'ERP.seAcct(this.value)')) : '<div class="text-[11px] text-rose-300">لا يوجد حساب بنكي، أضفه من قسم الحسابات ← البنوك</div>'));
    show('se-paid-box', SD.pm === 'partial');
    show('se-notice-box', SD.pm !== 'credit' && acctType(SD.acct) === 'bank');
  }
  ERP.seAcct = v => { SD.acct = v; show('se-notice-box', SD.pm !== 'credit' && acctType(v) === 'bank'); };
  ERP.seNotice = v => { SD.notice = v; };
  ERP.se_pm = v => { SD.pm = v; segOn('se-pm', v); sePayUi(); saleTotals(); };
  ERP.sePaid = v => { SD.paid = num(v); saleTotals(); };
  ERP.seDisc = v => { SD.discount = Math.max(0, num(v)); saleTotals(); };
  ERP.seSearch = function (v) {
    const q = v.trim().toLowerCase(), box = $('se-sugg');
    if (!q) { box.innerHTML = ''; return; }
    const rows = [];
    if (q.length >= 4) state.devices.filter(d => d.status === 'instock' && d.imei && d.imei.toLowerCase().includes(q)).slice(0, 4).forEach(d => {
      const it = item(d.itemId); if (it) rows.push('<button class="w-full text-right ' + ROW + ' text-xs" onclick="ERP.seAdd(\'' + it.id + '\',\'' + d.id + '\')"><b>' + E(it.name) + '</b> <span dir="ltr" class="text-amber-300">' + E(d.imei) + '</span> <span class="text-slate-400">' + E(d.condition) + '</span></button>');
    });
    state.inventory.filter(i => !i.tracked && num(i.qty) > 0 && ((i.name || '').toLowerCase().includes(q) || (i.imei || '').toLowerCase().includes(q))).slice(0, 6).forEach(it => rows.push('<button class="w-full text-right ' + ROW + ' text-xs flex justify-between" onclick="ERP.seAdd(\'' + it.id + '\')"><b>' + E(it.name) + '</b><span class="text-emerald-300">' + it.qty + ' • ' + mc(seConv(priceFor(it, SD.mode)), SD.cur) + '</span></button>'));
    state.inventory.filter(i => i.tracked && avail(i) > 0 && (i.name || '').toLowerCase().includes(q)).slice(0, 4).forEach(it => rows.push('<button class="w-full text-right ' + ROW + ' text-xs flex justify-between" onclick="ERP.seAdd(\'' + it.id + '\')"><b>' + E(it.name) + '</b><span class="text-emerald-300">' + avail(it) + ' جهاز • ' + mc(seConv(priceFor(it, SD.mode)), SD.cur) + '</span></button>'));
    box.innerHTML = rows.join('') || '<div class="text-[11px] text-slate-400 p-1">لا توجد نتائج متوفرة بالمخزون</div>';
  };
  ERP.seEnter = function () {
    const q = $('se-q').value.trim().toLowerCase(); if (!q) return;
    const d = state.devices.find(x => x.status === 'instock' && (x.imei || '').toLowerCase() === q);
    if (d) return ERP.seAdd(d.itemId, d.id);
    const it = state.inventory.find(i => (i.imei || '').toLowerCase() === q);
    if (it) return ERP.seAdd(it.id);
    const b = $('se-sugg').querySelector('button'); if (b) b.click();
  };
  ERP.seAdd = function (itemId, deviceId) {
    const it = item(itemId); if (!it) return;
    if (SD.cur !== BASE && !(num(SD.rate) > 0)) return showToast('أدخل سعر الصرف أولاً', 'error');
    const base = priceFor(it, SD.mode);
    if (it.tracked) {
      const used = SD.lines.map(l => l.deviceId); let id = deviceId;
      if (!id) { const f = devs(itemId, 'instock').find(d => used.indexOf(d.id) < 0); if (!f) return showToast('لا توجد أجهزة متاحة لهذا الموديل', 'error'); id = f.id; }
      else if (used.indexOf(id) >= 0) return showToast('الجهاز مضاف مسبقاً', 'error');
      SD.lines.push({ itemId, qty: 1, base, price: seConv(base), deviceId: id, manual: false });
    } else {
      const ex = SD.lines.find(l => l.itemId === itemId);
      if (ex) { if (ex.qty + 1 > num(it.qty)) return showToast('لا توجد كمية أكبر في المخزون', 'error'); ex.qty++; }
      else { if (num(it.qty) < 1) return showToast('الصنف غير متوفر', 'error'); SD.lines.push({ itemId, qty: 1, base, price: seConv(base), deviceId: '', manual: false }); }
    }
    $('se-q').value = ''; $('se-sugg').innerHTML = ''; saleLines(); saleTotals();
  };
  function saleLines() {
    const used = SD.lines.map(l => l.deviceId);
    setTxt('se-lines', SD.lines.length ? SD.lines.map((l, i) => {
      const it = item(l.itemId) || { name: '؟' };
      const body = it.tracked
        ? fld('رقم IMEI', '<select class="' + IN + '" dir="ltr" onchange="ERP.seDev(' + i + ',this.value)">' + devs(l.itemId, 'instock').filter(d => d.id === l.deviceId || used.indexOf(d.id) < 0).map(d => '<option value="' + d.id + '"' + (d.id === l.deviceId ? ' selected' : '') + '>' + E(d.imei || 'بدون رقم') + ' - ' + E(d.condition) + '</option>').join('') + '</select>', 'col-span-2')
        : fld('الكمية (المتوفر ' + num(it.qty) + ')', '<input type="number" min="1" max="' + num(it.qty) + '" value="' + l.qty + '" oninput="ERP.seQty(' + i + ',this.value)" class="' + IN + '">', 'col-span-2');
      return '<div class="' + ROW + ' space-y-2"><div class="flex justify-between items-start"><b class="text-sm text-white">' + E(it.name) + '</b><button class="' + BR + '" onclick="ERP.seDel(' + i + ')"><i class="fa-solid fa-trash"></i></button></div><div class="grid grid-cols-4 gap-2">' + body + fld('السعر (' + CURS[SD.cur].sym + ')', '<input type="number" min="0" step="0.01" value="' + l.price + '" oninput="ERP.sePrice(' + i + ',this.value)" class="' + IN + '">', 'col-span-2') + '</div><div class="text-left text-xs text-emerald-300 font-black">الإجمالي: <span id="se-lt-' + i + '">' + mc(l.qty * l.price, SD.cur) + '</span></div></div>';
    }).join('') : empty('أضف أصنافاً بالبحث أو بالباركود'));
  }
  ERP.seDev = (i, v) => { SD.lines[i].deviceId = v; };
  ERP.seQty = (i, v) => {
    const l = SD.lines[i], it = item(l.itemId); let q = Math.floor(num(v));
    if (q > num(it.qty)) { q = num(it.qty); showToast('الكمية المتوفرة ' + q + ' فقط', 'error'); }
    l.qty = q; setTxt('se-lt-' + i, mc(l.qty * l.price, SD.cur)); saleTotals();
  };
  ERP.sePrice = (i, v) => { const l = SD.lines[i]; l.price = num(v); l.manual = true; setTxt('se-lt-' + i, mc(l.qty * l.price, SD.cur)); saleTotals(); };
  ERP.seDel = i => { SD.lines.splice(i, 1); saleLines(); saleTotals(); };
  function saleTotals() {
    if (!SD) return;
    const sub = round(SD.lines.reduce((a, l) => a + l.qty * l.price, 0)), disc = Math.min(round(SD.discount), sub), total = round(sub - disc);
    if (SD.pm === 'cash' || SD.pm === 'bank') SD.paid = total; else if (SD.pm === 'credit') SD.paid = 0;
    const rem = round(total - SD.paid);
    setTxt('se-totals', '<div class="flex justify-between"><span>المجموع الفرعي</span><b>' + mc(sub, SD.cur) + '</b></div><div class="flex justify-between"><span>الخصم</span><b class="text-rose-300">' + mc(disc, SD.cur) + '</b></div><div class="flex justify-between text-base"><span>الإجمالي النهائي</span><b class="text-amber-300">' + mc(total, SD.cur) + '</b></div>' + (SD.cur !== BASE && num(SD.rate) > 0 ? '<div class="flex justify-between text-[11px] text-slate-400"><span>المعادل بالريال اليمني</span><b>' + m(round(total * SD.rate)) + '</b></div>' : ''));
    const c = cust(SD.cust);
    setTxt('se-bal', 'المتبقي على العميل: <b class="text-rose-300">' + mc(Math.max(0, rem), SD.cur) + '</b>' + (c ? ' • رصيده السابق: <b class="text-amber-300">' + balHtml(c.bals, c.debt) + '</b>' : ''));
  }
  ERP.seSave = function () {
    if (saving) return;
    SD.note = $('se-note').value;
    saving = true;
    try {
      const r = createSale({ customerId: SD.cust, lines: SD.lines, discount: SD.discount, payMethod: SD.pm, paid: SD.paid, acct: SD.acct, bankNotice: SD.notice, note: SD.note, cur: SD.cur, rate: SD.rate });
      if (!r.ok) return showToast(r.error, 'error');
      saveState(); closeModal(1); renderAll();
      showToast('تم حفظ الفاتورة #' + r.doc.no);
      ERP.showInvoice(r.doc.id);
    } finally { saving = false; }
  };

  const allInvoices = () => state.invoices.slice();
  function invCode(x) { return x.type === 'saleReturn' ? 'R-' + x.no : (x.type === 'service' ? 'S-' : '#') + x.no; }
  function invLines(x) {
    if (x.type !== 'service') return x.lines;
    if (x.lines.length === 1 && !x.lines[0].itemId) return x.lines;
    const t = state.tickets.find(v => v.id === x.ticketId);
    return [{ itemId: '', name: (t ? deptName(deptOf(t)) + ' - ' + t.device : 'خدمة صيانة / برمجة'), qty: 1, price: x.subtotal, cost: 0 }];
  }
  const invKind = x => (x.type === 'saleReturn' ? 'مرتجع مبيعات ' : x.type === 'service' ? 'فاتورة خدمة ' : 'فاتورة مبيعات ');
  function renderSales() {
    const el = $('sl-list'); if (!el) return;
    const q = ($('sl-q') || { value: '' }).value.trim().toLowerCase();
    const list = allInvoices().filter(x => !q || String(x.no).includes(q) || (x.customerName || '').toLowerCase().includes(q)).slice(0, 80);
    el.innerHTML = list.length ? list.map(x => '<button class="w-full text-right ' + ROW + ' flex items-center justify-between gap-2" onclick="ERP.showInvoice(\'' + x.id + '\')"><div><div class="text-xs font-black text-white">' + (x.type === 'saleReturn' ? 'مرتجع ' : x.type === 'service' ? 'فاتورة خدمة ' : 'فاتورة ') + invCode(x) + ' • ' + E(x.customerName) + '</div><div class="text-[11px] text-slate-400">' + x.date + ' ' + tstr(x.ts) + (x.type !== 'saleReturn' ? ' • ' + payLabel[x.payMethod] : ' • ' + (x.refund === 'cash' ? 'نقداً' : 'على الحساب')) + '</div></div><div class="text-left"><div class="text-sm font-black ' + (x.type !== 'saleReturn' ? 'text-emerald-300' : 'text-rose-300') + '">' + (x.type !== 'saleReturn' ? '' : '-') + mc(x.total, x.cur) + '</div>' + (x.type !== 'saleReturn' && x.remaining > 0 ? '<div class="text-[10px] text-rose-300">متبقي ' + mc(x.remaining, x.cur) + '</div>' : '') + '</div></button>').join('') : empty('لا توجد فواتير');
    const lg = $('sl-legacy');
    if (lg) lg.innerHTML = (state.sales || []).length ? (state.sales).slice(0, 60).map(s => '<div class="' + ROW + ' flex justify-between text-xs"><div><b class="text-white">#' + s.inv + ' • ' + E(s.itemName) + ' × ' + s.qty + '</b><div class="text-[11px] text-slate-400">' + E(s.customer) + ' • ' + E(s.payMethod) + ' • ' + E(s.date) + '</div></div><b class="text-emerald-300">' + m(s.total) + '</b></div>').join('') : empty('لا توجد فواتير قديمة');
  }
  ERP.renderSales = renderSales;

  function invText(x) {
    return STORE + '\n' + invKind(x) + invCode(x) + ' - ' + x.date + '\nالعميل: ' + x.customerName + '\n' +
      invLines(x).map(l => '- ' + l.name + (l.imei ? ' (IMEI ' + l.imei + ')' : '') + ' × ' + l.qty + ' = ' + mc(l.qty * l.price, x.cur)).join('\n') +
      '\nالإجمالي: ' + mc(x.total, x.cur) + (x.type !== 'saleReturn' ? '\nالمدفوع: ' + mc(x.paid, x.cur) + '\nالمتبقي: ' + mc(x.remaining, x.cur) : '') + '\n' + PHONES()[0];
  }
  ERP.showInvoice = function (id) {
    const x = state.invoices.find(v => v.id === id); if (!x) return;
    const c = cust(x.customerId);
    openModal((x.type === 'saleReturn' ? 'مرتجع ' : x.type === 'service' ? 'فاتورة خدمة ' : 'فاتورة ') + invCode(x),
      '<div class="space-y-3"><div class="' + ROW + ' text-xs space-y-1"><div>العميل: <b class="text-white">' + E(x.customerName) + '</b></div><div>التاريخ: ' + x.date + ' ' + tstr(x.ts) + ' • المستخدم: ' + E(x.user || '-') + '</div><div>العملة: <b class="text-white">' + CURS[x.cur || BASE].name + '</b>' + ((x.cur || BASE) !== BASE ? ' • سعر الصرف: <b class="text-amber-300">' + x.rate + '</b> (المعادل ' + m(bv(x.total, x)) + ' ر.ي)' : '') + '</div>' + (x.bankNotice ? '<div>الإشعار البنكي: <b class="text-amber-300">' + E(x.bankNotice) + '</b></div>' : '') + (x.refNo ? '<div>مرتبط بالفاتورة #' + x.refNo + '</div>' : '') + '</div>' +
      invLines(x).map(l => '<div class="' + ROW + ' flex justify-between text-xs"><div><b class="text-white">' + E(l.name) + '</b>' + (l.imei ? '<div dir="ltr" class="text-amber-300">' + E(l.imei) + '</div>' : '') + '<div class="text-slate-400">' + l.qty + ' × ' + mc(l.price, x.cur) + '</div></div><b class="text-emerald-300">' + mc(l.qty * l.price, x.cur) + '</b></div>').join('') +
      '<div class="' + ROW + ' text-xs space-y-1">' + (x.type !== 'saleReturn' ? '<div class="flex justify-between"><span>المجموع</span><b>' + mc(x.subtotal, x.cur) + '</b></div><div class="flex justify-between"><span>الخصم</span><b>' + mc(x.discount, x.cur) + '</b></div>' : '') + '<div class="flex justify-between text-base"><span>الإجمالي</span><b class="text-amber-300">' + mc(x.total, x.cur) + '</b></div>' +
      (x.type !== 'saleReturn' ? '<div class="flex justify-between"><span>المدفوع (' + payLabel[x.payMethod] + ' - ' + E(acctName(x.acct)) + ')</span><b class="text-emerald-300">' + mc(x.paid, x.cur) + '</b></div><div class="flex justify-between"><span>المتبقي</span><b class="text-rose-300">' + mc(x.remaining, x.cur) + '</b></div>' : '<div>طريقة الإرجاع: ' + (x.refund === 'cash' ? 'نقداً (' + E(acctName(x.acct)) + ')' : 'خصم من حساب العميل') + '</div>') + (c ? '<div class="pt-1 border-t border-white/10">رصيد العميل الحالي: <b class="text-amber-300">' + m(c.debt) + '</b></div>' : '') + '</div>' +
      '<div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.printInvoice(\'' + x.id + '\')"><i class="fa-solid fa-print ml-1"></i> طباعة</button><button class="bg-emerald-600 text-white font-bold py-2.5 rounded-xl text-xs" onclick="ERP.waInvoice(\'' + x.id + '\')"><i class="fa-brands fa-whatsapp ml-1"></i> واتساب</button>' +
      imgBtns('invoice', x.id, true) +
      (x.type === 'sale' ? '<button class="' + BD + ' col-span-2" onclick="ERP.openSaleReturn(\'' + x.id + '\')">↩ مرتجع على هذه الفاتورة</button>' : '') + '</div></div>');
  };
  ERP.waInvoice = id => { const x = state.invoices.find(v => v.id === id); if (x) waShare(invText(x), (cust(x.customerId) || {}).phone); };
  ERP.printInvoice = function (id) {
    const x = state.invoices.find(v => v.id === id); if (!x) return;
    printHtml(hdrHtml(invKind(x) + invCode(x)) + '<div style="font-size:11px;padding:6px 0">العميل: <b>' + E(x.customerName) + '</b> • ' + x.date + ' ' + tstr(x.ts) + '</div>' + docTable(invLines(x), true, x.cur) +
      '<div style="font-size:12px;padding-top:6px"><div>الإجمالي: <b>' + mc(x.total, x.cur) + '</b></div>' + (x.type !== 'saleReturn' ? '<div>المدفوع: ' + mc(x.paid, x.cur) + '</div><div>المتبقي: <b>' + mc(x.remaining, x.cur) + '</b></div>' : '') + '</div>');
  };

  // ---- مرتجع المبيعات ----
  let RD = null;
  ERP.openSaleReturn = function (invId) {
    const sales = state.invoices.filter(x => x.type === 'sale').slice(0, 150);
    if (!sales.length) return showToast('لا توجد فواتير مبيعات', 'error');
    RD = { inv: invId || sales[0].id, qty: {}, refund: 'cash', acct: 'cash' };
    openModal('مرتجع مبيعات', '<div class="space-y-3">' + fld('الفاتورة الأصلية', sel('rt-inv', sales.map(x => [x.id, '#' + x.no + ' - ' + x.customerName + ' - ' + mc(x.total, x.cur)]), RD.inv, 'ERP.rtPick(this.value)')) + '<div id="rt-lines" class="space-y-2"></div><div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الإرجاع</label><div id="rt-refund"></div><div id="rt-acct-box">' + fld('الصرف من', sel('rt-acct', acctOpts(), 'cash', 'ERP.rtAcct(this.value)')) + '</div></div><div id="rt-total" class="text-sm font-black text-amber-300"></div>' + fld('ملاحظة', '<input id="rt-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.rtSave()">حفظ المرتجع</button></div>');
    ERP.rtPick(RD.inv);
  };
  ERP.rtPick = function (id) {
    RD.inv = id; RD.qty = {};
    const inv = state.invoices.find(x => x.id === id), rm = returnedMap(id);
    const hasC = !!cust(inv.customerId);
    RD.refund = hasC && inv.remaining > 0 ? 'account' : 'cash';
    setTxt('rt-refund', seg('rt-ref', [['cash', 'نقداً'], ['account', 'على حساب العميل']], RD.refund));
    setTxt('rt-lines', inv.lines.map((l, i) => {
      const left = l.qty - (rm[i] || 0);
      return '<div class="' + ROW + ' flex items-center justify-between gap-2 text-xs"><div><b class="text-white">' + E(l.name) + '</b>' + (l.imei ? '<div dir="ltr" class="text-amber-300">' + E(l.imei) + '</div>' : '') + '<div class="text-slate-400">بيع ' + l.qty + ' • مُرجع ' + (rm[i] || 0) + ' • السعر ' + mc(l.price, inv.cur) + '</div></div>' +
        (left > 0 ? '<input type="number" min="0" max="' + left + '" value="0" oninput="ERP.rtQty(' + i + ',this.value,' + left + ')" class="w-20 bg-[#090a0d] border border-slate-700 rounded-xl px-2 py-2 text-xs font-bold text-white">' : '<span class="text-rose-300">تم إرجاعه</span>') + '</div>';
    }).join(''));
    show('rt-acct-box', RD.refund === 'cash'); rtTotal();
  };
  ERP.rt_ref = v => { RD.refund = v; segOn('rt-ref', v); show('rt-acct-box', v === 'cash'); };
  ERP.rtAcct = v => { RD.acct = v; };
  ERP.rtQty = (i, v, max) => { RD.qty[i] = Math.min(max, Math.max(0, Math.floor(num(v)))); rtTotal(); };
  function rtTotal() {
    const inv = state.invoices.find(x => x.id === RD.inv), f = inv.subtotal > 0 ? inv.total / inv.subtotal : 1;
    setTxt('rt-total', 'قيمة المرتجع: ' + m(round(Object.keys(RD.qty).reduce((a, i) => a + RD.qty[i] * inv.lines[i].price * f, 0))));
  }
  ERP.rtSave = function () {
    const inv = state.invoices.find(x => x.id === RD.inv);
    const items = Object.keys(RD.qty).map(i => ({ idx: Number(i), qty: RD.qty[i] })).filter(x => x.qty > 0);
    if (RD.refund === 'cash' && items.length) {
      const f = inv.subtotal > 0 ? inv.total / inv.subtotal : 1, amt = items.reduce((a, s) => a + s.qty * inv.lines[s.idx].price * f, 0);
      if (acctBalance(RD.acct) < amt && !confirm('رصيد ' + acctName(RD.acct) + ' (' + m(acctBalance(RD.acct)) + ') أقل من قيمة المرتجع. المتابعة؟')) return;
    }
    const r = createSaleReturn({ invoiceId: RD.inv, items, refund: RD.refund, acct: RD.acct, note: $('rt-note').value });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); closeModal(1); renderAll(); showToast('تم حفظ المرتجع R-' + r.doc.no); ERP.showInvoice(r.doc.id);
  };

  // ================= المشتريات =================
  let PD = null;
  const suppInfo = id => { const s = supp(id); return s ? 'المستحق للمورد حالياً: <b class="' + (s.balance > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + balHtml(s.bals, s.balance) + '</b>' : ''; };
  ERP.openPurchase = function () {
    PD = { supp: '', lines: [], discount: 0, pm: 'cash', paid: 0, acct: 'daily', notice: '', cur: BASE, rate: 1 };
    openModal('فاتورة مشتريات جديدة',
      '<div class="space-y-3"><div class="' + ROW + ' space-y-2"><label class="' + LB + '">المورد *</label><div class="flex gap-2"><div class="flex-1" id="pd-supp-box">' + sel('pd-supp', suppOpts(), '', 'ERP.pdSupp(this.value)') + '</div><button class="' + BD + '" onclick="ERP.pdNewSupp()">+ جديد</button></div><div id="pd-prev" class="text-[11px] text-slate-300"></div>' + fld('رقم فاتورة المورد (اختياري)', '<input id="pd-ref" class="' + IN + '">') + '</div>' +
      '<div class="' + ROW + '">' + curRow('pd', PD, 'pdCur') + '</div>' +
      '<div class="' + ROW + ' space-y-2"><div class="flex gap-2"><input id="pd-q" autocomplete="off" oninput="ERP.pdSearch(this.value)" class="' + IN + '" placeholder="بحث عن صنف أو باركود"><button class="' + BD + ' whitespace-nowrap" onclick="ERP.pdNewItem()">+ صنف</button></div><div id="pd-sugg" class="space-y-1"></div></div>' +
      '<div id="pd-lines" class="space-y-2"></div>' +
      '<div class="' + ROW + ' space-y-2">' + fld('الخصم', '<input id="pd-disc" type="number" min="0" step="0.01" value="0" oninput="ERP.pdDisc(this.value)" class="' + IN + '">') + '<div id="pd-totals" class="text-xs space-y-1"></div></div>' +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الدفع</label>' + seg('pd-pm', [['cash', 'نقد'], ['bank', 'بنكي'], ['partial', 'جزئي'], ['credit', 'آجل']], 'cash') +
      '<div id="pd-acct-box"></div><div id="pd-paid-box" class="hidden">' + fld('المبلغ المدفوع الآن', '<input id="pd-paid" type="number" min="0" step="0.01" oninput="ERP.pdPaid(this.value)" class="' + IN + '">') + '</div><div id="pd-notice-box" class="hidden">' + fld('رقم الإشعار البنكي *', '<input id="pd-notice" oninput="ERP.pdNotice(this.value)" class="' + IN + '">') + '</div><div id="pd-bal" class="text-[11px] text-slate-300"></div></div>' +
      fld('ملاحظة', '<input id="pd-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.pdSave()"><i class="fa-solid fa-check ml-1"></i> حفظ فاتورة الشراء</button></div>');
    pdPayUi(); purLines(); purTotals();
  };
  const pdConv = base => (PD.cur === BASE ? round(base) : (num(PD.rate) > 0 ? round(base / PD.rate) : ''));
  function pdReprice() { PD.lines.forEach(l => { if (!l.manual) l.price = l.base ? pdConv(l.base) : l.price; }); }
  ERP.pdCur = v => { PD.cur = v; PD.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('pd', PD); pdReprice(); pdPayUi(); purLines(); purTotals(); };
  ERP.pdCurRate = v => { PD.rate = num(v); pdReprice(); purLines(); purTotals(); };
  function pdPayUi() {
    const k = PD.pm === 'bank' ? 'bank' : PD.pm === 'cash' ? 'cash' : 'any';
    const opts = acctOptsK(k, PD.cur);
    if (!opts.some(o => o[0] === PD.acct)) PD.acct = opts.length ? opts[0][0] : '';
    setTxt('pd-acct-box', PD.pm === 'credit' ? '' : (opts.length ? fld('الدفع من حساب', sel('pd-acct', opts, PD.acct, 'ERP.pdAcct(this.value)')) : '<div class="text-[11px] text-rose-300">لا يوجد حساب بنكي، أضفه من قسم الحسابات ← البنوك</div>'));
    show('pd-paid-box', PD.pm === 'partial');
    show('pd-notice-box', PD.pm !== 'credit' && acctType(PD.acct) === 'bank');
  }
  ERP.pdSupp = v => { PD.supp = v; setTxt('pd-prev', suppInfo(v)); purTotals(); };
  ERP.pdNewSupp = () => quickSupplier(id => { $('pd-supp-box').innerHTML = sel('pd-supp', suppOpts(), id, 'ERP.pdSupp(this.value)'); ERP.pdSupp(id); });
  ERP.pdNewItem = () => quickItem(id => ERP.pdAdd(id));
  ERP.pdAcct = v => { PD.acct = v; show('pd-notice-box', PD.pm !== 'credit' && acctType(v) === 'bank'); };
  ERP.pdNotice = v => { PD.notice = v; };
  ERP.pd_pm = v => { PD.pm = v; segOn('pd-pm', v); pdPayUi(); purTotals(); };
  ERP.pdPaid = v => { PD.paid = num(v); purTotals(); };
  ERP.pdDisc = v => { PD.discount = Math.max(0, num(v)); purTotals(); };
  ERP.pdSearch = function (v) {
    const q = v.trim().toLowerCase(), box = $('pd-sugg');
    if (!q) { box.innerHTML = ''; return; }
    const rows = state.inventory.filter(i => (i.name || '').toLowerCase().includes(q) || (i.imei || '').toLowerCase().includes(q)).slice(0, 8).map(it => '<button class="w-full text-right ' + ROW + ' text-xs flex justify-between" onclick="ERP.pdAdd(\'' + it.id + '\')"><b>' + E(it.name) + '</b><span class="text-slate-400">' + (it.tracked ? 'جهاز' : 'مخزون ' + num(it.qty)) + '</span></button>');
    box.innerHTML = rows.join('') || '<div class="text-[11px] text-slate-400 p-1">لا توجد نتائج، استخدم زر + صنف</div>';
  };
  ERP.pdAdd = function (itemId) {
    const it = item(itemId); if (!it) return;
    const ex = PD.lines.find(l => l.itemId === itemId);
    if (ex && !it.tracked) ex.qty++;
    else PD.lines.push({ itemId, qty: 1, base: num(it.cost), price: num(it.cost) ? pdConv(num(it.cost)) : '', imeisText: '', cond: 'جديد', manual: false });
    const q = $('pd-q'); if (q) q.value = '';
    setTxt('pd-sugg', ''); purLines(); purTotals();
  };
  const imeiList = t => String(t || '').split(/[\s,;،]+/).map(x => x.trim()).filter(Boolean);
  const pdQty = l => (item(l.itemId).tracked ? imeiList(l.imeisText).length : Math.floor(num(l.qty)));
  function purLines() {
    setTxt('pd-lines', PD.lines.length ? PD.lines.map((l, i) => {
      const it = item(l.itemId);
      const top = it.tracked
        ? fld('أرقام IMEI / السيريال (واحد في كل سطر) - العدد: <b id="pd-cnt-' + i + '" class="text-amber-300">' + pdQty(l) + '</b>', '<textarea rows="3" dir="ltr" oninput="ERP.pdImei(' + i + ',this.value)" class="' + IN + '">' + E(l.imeisText) + '</textarea>') + fld('حالة الأجهزة', sel('pd-cond-' + i, CONDS.map(c => [c, c]), l.cond, 'ERP.pdCond(' + i + ',this.value)'))
        : fld('الكمية', '<input type="number" min="1" value="' + l.qty + '" oninput="ERP.pdQ(' + i + ',this.value)" class="' + IN + '">');
      return '<div class="' + ROW + ' space-y-2"><div class="flex justify-between"><b class="text-sm text-white">' + E(it.name) + '</b><button class="' + BR + '" onclick="ERP.pdDel(' + i + ')"><i class="fa-solid fa-trash"></i></button></div>' + top + fld('سعر الشراء للوحدة (' + CURS[PD.cur].sym + ')', '<input type="number" min="0" step="0.01" value="' + l.price + '" oninput="ERP.pdPrice(' + i + ',this.value)" class="' + IN + '">') + '<div class="text-left text-xs text-emerald-300 font-black">الإجمالي: <span id="pd-lt-' + i + '">' + mc(pdQty(l) * num(l.price), PD.cur) + '</span></div></div>';
    }).join('') : empty('أضف أصنافاً للفاتورة'));
  }
  const pdLt = i => { const l = PD.lines[i]; setTxt('pd-lt-' + i, mc(pdQty(l) * num(l.price), PD.cur)); purTotals(); };
  ERP.pdImei = (i, v) => { PD.lines[i].imeisText = v; setTxt('pd-cnt-' + i, pdQty(PD.lines[i])); pdLt(i); };
  ERP.pdCond = (i, v) => { PD.lines[i].cond = v; };
  ERP.pdQ = (i, v) => { PD.lines[i].qty = Math.max(0, Math.floor(num(v))); pdLt(i); };
  ERP.pdPrice = (i, v) => { PD.lines[i].price = v; PD.lines[i].manual = true; pdLt(i); };
  ERP.pdDel = i => { PD.lines.splice(i, 1); purLines(); purTotals(); };
  function purTotals() {
    if (!PD) return;
    const sub = round(PD.lines.reduce((a, l) => a + pdQty(l) * num(l.price), 0)), disc = Math.min(round(PD.discount), sub), total = round(sub - disc);
    if (PD.pm === 'cash' || PD.pm === 'bank') PD.paid = total; else if (PD.pm === 'credit') PD.paid = 0;
    const rem = round(total - PD.paid), s = supp(PD.supp);
    setTxt('pd-totals', '<div class="flex justify-between"><span>المجموع الفرعي</span><b>' + mc(sub, PD.cur) + '</b></div><div class="flex justify-between"><span>الخصم</span><b class="text-rose-300">' + mc(disc, PD.cur) + '</b></div><div class="flex justify-between text-base"><span>الإجمالي</span><b class="text-amber-300">' + mc(total, PD.cur) + '</b></div>' + (PD.cur !== BASE && num(PD.rate) > 0 ? '<div class="flex justify-between text-[11px] text-slate-400"><span>المعادل بالريال اليمني</span><b>' + m(round(total * PD.rate)) + '</b></div>' : ''));
    setTxt('pd-bal', 'المتبقي للمورد: <b class="text-rose-300">' + mc(Math.max(0, rem), PD.cur) + '</b>' + (s ? ' • رصيده الحالي: <b class="text-amber-300">' + balHtml(s.bals, s.balance) + '</b>' : ''));
  }
  ERP.pdSave = function () {
    if (saving) return;
    const lines = PD.lines.map(l => ({ itemId: l.itemId, qty: l.qty, price: l.price, imeis: imeiList(l.imeisText), cond: l.cond }));
    const total = round(lines.reduce((a, l) => a + (item(l.itemId).tracked ? l.imeis.length : Math.floor(num(l.qty))) * num(l.price), 0) - PD.discount);
    if (PD.pm !== 'credit' && PD.acct && PD.supp) {
      const paid = (PD.pm === 'cash' || PD.pm === 'bank') ? total : num(PD.paid);
      if (paid > acctBalance(PD.acct, PD.cur) && !confirm('رصيد ' + acctName(PD.acct) + ' (' + mc(acctBalance(PD.acct, PD.cur), PD.cur) + ') أقل من المبلغ المدفوع. المتابعة؟')) return;
    }
    saving = true;
    try {
      const r = createPurchase({ supplierId: PD.supp, lines, discount: PD.discount, payMethod: PD.pm, paid: PD.paid, acct: PD.acct, bankNotice: PD.notice, cur: PD.cur, rate: PD.rate, supplierRef: $('pd-ref').value, note: $('pd-note').value });
      if (!r.ok) return showToast(r.error, 'error');
      saveState(); closeModal(1); renderAll(); showToast('تم حفظ فاتورة الشراء P-' + r.doc.no); ERP.showPurchase(r.doc.id);
    } finally { saving = false; }
  };
  function renderPurchases() {
    const el = $('pu-list'); if (!el) return;
    const q = ($('pu-q') || { value: '' }).value.trim().toLowerCase();
    const list = state.purchases.filter(x => !q || String(x.no).includes(q) || (x.supplierName || '').toLowerCase().includes(q)).slice(0, 80);
    el.innerHTML = list.length ? list.map(x => '<button class="w-full text-right ' + ROW + ' flex items-center justify-between gap-2" onclick="ERP.showPurchase(\'' + x.id + '\')"><div><div class="text-xs font-black text-white">' + (x.type === 'purchase' ? 'شراء P-' : 'مرتجع PR-') + x.no + ' • ' + E(x.supplierName) + '</div><div class="text-[11px] text-slate-400">' + x.date + ' ' + tstr(x.ts) + (x.type === 'purchase' ? ' • ' + payLabel[x.payMethod] : '') + '</div></div><div class="text-left"><div class="text-sm font-black ' + (x.type === 'purchase' ? 'text-amber-300' : 'text-rose-300') + '">' + mc(x.total, x.cur) + '</div>' + (x.type === 'purchase' && x.remaining > 0 ? '<div class="text-[10px] text-rose-300">متبقي ' + mc(x.remaining, x.cur) + '</div>' : '') + '</div></button>').join('') : empty('لا توجد فواتير مشتريات');
  }
  ERP.renderPurchases = renderPurchases;
  ERP.showPurchase = function (id) {
    const x = state.purchases.find(v => v.id === id); if (!x) return;
    openModal((x.type === 'purchase' ? 'فاتورة شراء P-' : 'مرتجع مشتريات PR-') + x.no,
      '<div class="space-y-3"><div class="' + ROW + ' text-xs space-y-1"><div>المورد: <b class="text-white">' + E(x.supplierName) + '</b></div><div>' + x.date + ' ' + tstr(x.ts) + (x.supplierRef ? ' • فاتورة المورد: ' + E(x.supplierRef) : '') + '</div></div>' +
      x.lines.map(l => '<div class="' + ROW + ' flex justify-between text-xs"><div><b class="text-white">' + E(l.name) + '</b>' + (l.imeis ? '<div dir="ltr" class="text-amber-300 break-all">' + E(l.imeis.join(' ، ')) + '</div>' : '') + '<div class="text-slate-400">' + l.qty + ' × ' + mc(l.price, x.cur) + '</div></div><b class="text-amber-300">' + mc(l.qty * l.price, x.cur) + '</b></div>').join('') +
      '<div class="' + ROW + ' text-xs space-y-1"><div class="flex justify-between text-base"><span>الإجمالي</span><b class="text-amber-300">' + mc(x.total, x.cur) + '</b></div>' + (x.type === 'purchase' ? '<div class="flex justify-between"><span>المدفوع (' + payLabel[x.payMethod] + ')</span><b class="text-emerald-300">' + mc(x.paid, x.cur) + '</b></div><div class="flex justify-between"><span>المتبقي للمورد</span><b class="text-rose-300">' + mc(x.remaining, x.cur) + '</b></div>' : '<div>طريقة الإرجاع: ' + (x.refund === 'cash' ? 'استرداد نقدي' : 'خصم من حساب المورد') + '</div>') + '</div>' +
      (x.type === 'purchase' ? '<button class="' + BD + ' w-full" onclick="ERP.openPurchaseReturn(\'' + x.id + '\')">↩ مرتجع مشتريات على هذه الفاتورة</button>' : '') + '</div>');
  };

  // ---- مرتجع المشتريات ----
  let PRD = null;
  ERP.openPurchaseReturn = function (pid) {
    const list = state.purchases.filter(x => x.type === 'purchase').slice(0, 150);
    if (!list.length) return showToast('لا توجد فواتير مشتريات', 'error');
    PRD = { pur: pid || list[0].id, qty: {}, devs: {}, refund: 'account', acct: 'cash' };
    openModal('مرتجع مشتريات', '<div class="space-y-3">' + fld('فاتورة الشراء الأصلية', sel('pr-pur', list.map(x => [x.id, 'P-' + x.no + ' - ' + x.supplierName + ' - ' + mc(x.total, x.cur)]), PRD.pur, 'ERP.prPick(this.value)')) + '<div id="pr-lines" class="space-y-2"></div><div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الإرجاع</label>' + seg('pr-ref', [['account', 'خصم من حساب المورد'], ['cash', 'استرداد نقدي']], 'account') + '<div id="pr-acct-box" class="hidden">' + fld('استلام المبلغ في', sel('pr-acct', acctOpts(), 'cash', 'ERP.prAcct(this.value)')) + '</div></div>' + fld('ملاحظة', '<input id="pr-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.prSave()">حفظ المرتجع</button></div>');
    ERP.prPick(PRD.pur);
  };
  ERP.prPick = function (id) {
    PRD.pur = id; PRD.qty = {}; PRD.devs = {};
    const p = state.purchases.find(x => x.id === id), rm = purchaseReturnedMap(id);
    setTxt('pr-lines', p.lines.map((l, i) => {
      const it = item(l.itemId) || {};
      if (it.tracked) {
        const rows = (l.deviceIds || []).map(did => state.devices.find(d => d.id === did)).filter(Boolean).map(d => '<label class="flex items-center gap-2 text-[11px]"><input type="checkbox" ' + (d.status === 'instock' ? '' : 'disabled') + ' onchange="ERP.prDev(' + i + ',\'' + d.id + '\',this.checked)"><span dir="ltr">' + E(d.imei) + '</span><span class="text-slate-400">' + DEV_ST[d.status] + '</span></label>').join('');
        return '<div class="' + ROW + ' space-y-1 text-xs"><b class="text-white">' + E(l.name) + '</b><div class="text-slate-400">سعر الشراء ' + mc(l.price, p.cur) + '</div>' + rows + '</div>';
      }
      const left = l.qty - (rm[i] || 0);
      return '<div class="' + ROW + ' flex items-center justify-between gap-2 text-xs"><div><b class="text-white">' + E(l.name) + '</b><div class="text-slate-400">اشتريت ' + l.qty + ' • مُرجع ' + (rm[i] || 0) + ' • ' + mc(l.price, p.cur) + '</div></div>' + (left > 0 ? '<input type="number" min="0" max="' + left + '" value="0" oninput="ERP.prQty(' + i + ',this.value,' + left + ')" class="w-20 bg-[#090a0d] border border-slate-700 rounded-xl px-2 py-2 text-xs font-bold text-white">' : '<span class="text-rose-300">تم إرجاعه</span>') + '</div>';
    }).join(''));
  };
  ERP.pr_ref = v => { PRD.refund = v; segOn('pr-ref', v); show('pr-acct-box', v === 'cash'); };
  ERP.prAcct = v => { PRD.acct = v; };
  ERP.prQty = (i, v, max) => { PRD.qty[i] = Math.min(max, Math.max(0, Math.floor(num(v)))); };
  ERP.prDev = (i, id, on) => { const a = (PRD.devs[i] = PRD.devs[i] || []); const k = a.indexOf(id); if (on && k < 0) a.push(id); if (!on && k >= 0) a.splice(k, 1); };
  ERP.prSave = function () {
    const p = state.purchases.find(x => x.id === PRD.pur), items = [];
    p.lines.forEach((l, i) => { if (PRD.devs[i] && PRD.devs[i].length) items.push({ idx: i, deviceIds: PRD.devs[i] }); else if (PRD.qty[i] > 0) items.push({ idx: i, qty: PRD.qty[i] }); });
    const r = createPurchaseReturn({ purchaseId: PRD.pur, items, refund: PRD.refund, acct: PRD.acct, note: $('pr-note').value });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); closeModal(1); renderAll(); showToast('تم حفظ مرتجع المشتريات PR-' + r.doc.no); ERP.showPurchase(r.doc.id);
  };

  // ================= الموردون وكشوف الحساب =================
  ERP.addSupplier = function (e) {
    e.preventDefault();
    const name = $('sp-name').value.trim(); if (!name) return;
    if (state.suppliers.some(s => s.name === name)) return showToast('المورد موجود مسبقاً', 'error');
    const s = { id: genId('s'), name, phone: $('sp-phone').value.trim(), note: $('sp-note').value.trim(), balance: 0 };
    state.suppliers.unshift(s);
    const open = num($('sp-open').value);
    if (open > 0) addLedger('s', s.id, 'opening', '', 0, open, 'رصيد افتتاحي مستحق للمورد');
    saveState(); e.target.reset(); renderAll(); showToast('تمت إضافة المورد');
  };
  function renderSuppliers() {
    const el = $('sp-list'); if (!el) return;
    el.innerHTML = state.suppliers.length ? state.suppliers.slice().sort((a, b) => b.balance - a.balance).map(s => '<div class="' + ROW + ' space-y-2 text-xs"><div class="flex justify-between"><div><div class="font-black text-sm text-white">' + E(s.name) + '</div><div class="text-slate-400">' + E(s.phone || 'بدون رقم') + (s.note ? ' • ' + E(s.note) : '') + '</div></div><div class="text-left"><div class="text-[10px] text-slate-400">المستحق له</div><b class="text-sm ' + (s.balance > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + balHtml(s.bals, s.balance) + '</b></div></div><div class="flex flex-wrap gap-1.5 pt-2 border-t border-white/10"><button class="' + BD + '" onclick="ERP.showStatement(\'s\',\'' + s.id + '\')">كشف حساب</button><button class="' + BD + '" onclick="ERP.openVoucher(\'out\',{party:\'supplier\',partyId:\'' + s.id + '\'})">سند صرف</button>' + (s.phone ? '<button class="bg-emerald-600 text-white font-bold px-3 py-2 rounded-xl text-[11px]" onclick="ERP.waParty(\'s\',\'' + s.id + '\')"><i class="fa-brands fa-whatsapp"></i></button>' : '') + '</div></div>').join('') : empty('لا يوجد موردون');
  }
  ERP.waParty = function (party, id) {
    const p = party === 'c' ? cust(id) : party === 's' ? supp(id) : emp(id); if (!p) return;
    const bal = party === 'c' ? p.debt : party === 's' ? p.balance : p.owed;
    waShare(STORE + '\nكشف حساب: ' + p.name + '\n' + (party === 'c' ? 'الرصيد المستحق عليكم: ' : 'الرصيد المستحق لكم: ') + balText(p.bals, bal) + '\n' + PHONES()[0], p.phone);
  };
  ERP.showStatement = function (party, id) {
    const p = party === 'c' ? cust(id) : party === 's' ? supp(id) : emp(id); if (!p) return;
    const rows = statementRows(party, id), bal = party === 'c' ? p.debt : party === 's' ? p.balance : p.owed;
    const th = party === 'c' ? ['مدين', 'دائن'] : ['دفعنا/مرتجع', 'علينا'];
    const tr = rows.map(r => '<tr class="border-b border-white/10"><td class="py-1.5">' + dstr(r.ts) + '</td><td>' + E(r.label) + '</td><td class="text-center">' + (r.debit ? mc(r.debit, r.cur) : '') + '</td><td class="text-center">' + (r.credit ? mc(r.credit, r.cur) : '') + '</td><td class="text-center font-black text-amber-300">' + mc(r.bal, r.cur) + '</td></tr>').join('');
    openModal('كشف حساب: ' + E(p.name),
      '<div class="space-y-3"><div class="' + ROW + ' flex justify-between text-sm"><span>' + (party === 'c' ? 'المستحق على العميل' : party === 's' ? 'المستحق للمورد' : 'المستحق للموظف') + '</span><b class="' + (bal > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + balHtml(p.bals, bal) + '</b></div><div class="overflow-x-auto"><table class="w-full text-[11px] text-slate-200"><tr class="text-slate-400 border-b border-white/20"><th class="text-right">التاريخ</th><th class="text-right">البيان</th><th>' + th[0] + '</th><th>' + th[1] + '</th><th>الرصيد</th></tr>' + (tr || '<tr><td colspan="5">' + empty('لا توجد حركات') + '</td></tr>') + '</table></div>' +
      '<div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.printStatement(\'' + party + '\',\'' + id + '\')"><i class="fa-solid fa-print ml-1"></i> طباعة</button><button class="bg-emerald-600 text-white font-bold py-2.5 rounded-xl text-xs" onclick="ERP.waParty(\'' + party + '\',\'' + id + '\')"><i class="fa-brands fa-whatsapp ml-1"></i> واتساب</button></div>' + imgBtns('stmt-' + party, id, false) + '</div>');
  };
  ERP.printStatement = function (party, id) {
    const p = party === 'c' ? cust(id) : party === 's' ? supp(id) : emp(id); if (!p) return;
    const rows = statementRows(party, id);
    printHtml(hdrHtml('كشف حساب ' + (party === 'c' ? 'عميل' : party === 's' ? 'مورد' : 'موظف') + ': ' + E(p.name)) + '<table style="width:100%;border-collapse:collapse;font-size:10px"><tr style="border-bottom:1px solid #999"><th style="text-align:right">التاريخ</th><th style="text-align:right">البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr>' + rows.map(r => '<tr style="border-bottom:1px solid #ddd"><td>' + dstr(r.ts) + '</td><td>' + E(r.label) + '</td><td style="text-align:center">' + (r.debit ? mc(r.debit, r.cur) : '') + '</td><td style="text-align:center">' + (r.credit ? mc(r.credit, r.cur) : '') + '</td><td style="text-align:center"><b>' + mc(r.bal, r.cur) + '</b></td></tr>').join('') + '</table><div style="padding-top:6px;font-size:12px">الرصيد الحالي: <b>' + balHtml(p.bals, party === 'c' ? p.debt : party === 's' ? p.balance : p.owed) + '</b></div>');
  };

  // ================= السندات =================
  let VD = null;
  ERP.openVoucher = function (type, pre) {
    pre = pre || {};
    VD = { type, party: pre.party || (type === 'in' ? 'customer' : 'supplier'), partyId: pre.partyId || '', cur: pre.cur || BASE, rate: pre.cur && pre.cur !== BASE ? (num(state.rates[pre.cur]) || '') : 1, acct: pre.acct || 'daily', notice: '' };
    const parties = type === 'in' ? [['customer', 'من عميل'], ['other', 'مقبوضات أخرى']] : [['supplier', 'لمورد'], ['employee', 'لموظف'], ['expense', 'مصروفات']];
    openModal(type === 'in' ? 'سند قبض' : 'سند صرف',
      '<div class="space-y-3">' + seg('vc-party', parties, VD.party) + '<div id="vc-pbox" class="space-y-2"></div><div class="' + ROW + '">' + curRow('vc', VD, 'vcCur') + '</div>' + fld('المبلغ', '<input id="vc-amt" type="number" min="0" step="0.01" class="' + IN + '">') + '<div id="vc-acct-box"></div><div id="vc-notice-box" class="hidden">' + fld('رقم الإشعار البنكي *', '<input id="vc-notice" oninput="ERP.vcNotice(this.value)" class="' + IN + '">') + '</div>' + fld('ملاحظة', '<input id="vc-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.vcSave()">حفظ السند</button></div>');
    vcAcctUi(); vcParty();
  };
  function vcAcctUi() {
    const opts = acctOptsK('any', VD.cur);
    if (!opts.some(o => o[0] === VD.acct)) VD.acct = opts[0][0];
    setTxt('vc-acct-box', fld(VD.type === 'in' ? 'استلام في حساب' : 'الصرف من حساب', sel('vc-acct', opts, VD.acct, 'ERP.vcAcct(this.value)')));
    show('vc-notice-box', acctType(VD.acct) === 'bank');
  }
  ERP.vcAcct = v => { VD.acct = v; show('vc-notice-box', acctType(v) === 'bank'); };
  ERP.vcNotice = v => { VD.notice = v; };
  ERP.vcCur = v => { VD.cur = v; VD.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('vc', VD); vcAcctUi(); };
  ERP.vcCurRate = v => { VD.rate = num(v); };
  ERP.vc_party = v => { VD.party = v; VD.partyId = ''; segOn('vc-party', v); vcParty(); };
  function vcParty() {
    const p = VD.party;
    if (p === 'customer') setTxt('vc-pbox', '<div class="flex gap-2"><div class="flex-1" id="vc-sel-box">' + sel('vc-pid', custOpts(), VD.partyId, 'ERP.vcPick(this.value)') + '</div><button class="' + BD + '" onclick="ERP.vcNewCust()">+ جديد</button></div><div id="vc-info" class="text-[11px]"></div>');
    else if (p === 'supplier') setTxt('vc-pbox', '<div class="flex gap-2"><div class="flex-1" id="vc-sel-box">' + sel('vc-pid', suppOpts(), VD.partyId, 'ERP.vcPick(this.value)') + '</div><button class="' + BD + '" onclick="ERP.vcNewSupp()">+ جديد</button></div><div id="vc-info" class="text-[11px]"></div>');
    else if (p === 'employee') setTxt('vc-pbox', sel('vc-pid', [['', '— اختر موظفاً —']].concat(state.employees.map(e => [e.id, e.name])), VD.partyId, 'ERP.vcPick(this.value)') + '<div id="vc-info" class="text-[11px]"></div>' + fld('نوع الدفعة', '<input id="vc-cat" list="vc-cats" value="سلفة" class="' + IN + '"><datalist id="vc-cats"><option value="سلفة"><option value="راتب"><option value="تسوية"></datalist>'));
    else setTxt('vc-pbox', fld('البند', '<input id="vc-cat" list="vc-cats" class="' + IN + '" placeholder="' + (VD.type === 'out' ? 'إيجار، كهرباء، رواتب...' : 'رصيد افتتاحي، إيداع...') + '"><datalist id="vc-cats">' + (VD.type === 'out' ? EXP_CATS : ['رصيد افتتاحي', 'إيداع', 'أخرى']).map(c => '<option value="' + c + '">').join('') + '</datalist>'));
    if (VD.partyId) ERP.vcPick(VD.partyId);
  }
  ERP.vcPick = function (id) {
    VD.partyId = id;
    const el = $('vc-pid'); if (el) el.value = id;
    const set = (name, bals, eq) => setTxt('vc-info', name ? 'الرصيد الحالي: <b class="text-rose-300">' + balHtml(bals, eq) + '</b>' : '');
    if (VD.party === 'customer') { const c = cust(id); set(c, c && c.bals, c && c.debt); }
    else if (VD.party === 'supplier') { const s = supp(id); set(s, s && s.bals, s && s.balance); }
    else if (VD.party === 'employee') { const e = emp(id); set(e, e && e.bals, e && e.owed); }
  };
  ERP.vcNewCust = () => quickCustomer(id => { $('vc-sel-box').innerHTML = sel('vc-pid', custOpts(), id, 'ERP.vcPick(this.value)'); ERP.vcPick(id); });
  ERP.vcNewSupp = () => quickSupplier(id => { $('vc-sel-box').innerHTML = sel('vc-pid', suppOpts(), id, 'ERP.vcPick(this.value)'); ERP.vcPick(id); });
  ERP.vcSave = function () {
    if (saving) return;
    const amount = num($('vc-amt').value), acct = VD.acct;
    const d = { type: VD.type, party: VD.party, partyId: VD.partyId, category: $('vc-cat') ? $('vc-cat').value : '', amount, acct, cur: VD.cur, rate: VD.rate, bankNotice: VD.notice, note: $('vc-note').value };
    if (VD.type === 'out' && amount > acctBalance(acct, VD.cur) && !confirm('رصيد ' + acctName(acct) + ' (' + mc(acctBalance(acct, VD.cur), VD.cur) + ') أقل من المبلغ. المتابعة؟')) return;
    if (VD.party === 'customer') { const c = cust(VD.partyId); const owed = c && c.bals ? num(c.bals[VD.cur]) : 0; if (c && amount > Math.max(0, owed) && !confirm('المبلغ أكبر من رصيد العميل بهذه العملة (' + mc(owed, VD.cur) + ') وسيصبح له رصيد دائن. المتابعة؟')) return; }
    saving = true;
    try {
      const r = createVoucher(d);
      if (!r.ok) return showToast(r.error, 'error');
      saveState(); closeModal(1); renderAll(); showToast('تم حفظ السند'); ERP.showVoucher(r.doc.id);
    } finally { saving = false; }
  };
  const vCode = v => (v.type === 'in' ? 'RC-' : 'PV-') + v.no;
  function renderVouchers() {
    const el = $('vc-list'); if (!el) return;
    const f = ($('vc-filter') || { value: 'all' }).value;
    const list = state.vouchers.filter(v => f === 'all' || v.type === f).slice(0, 100);
    el.innerHTML = list.length ? list.map(v => '<button class="w-full text-right ' + ROW + ' flex items-center justify-between gap-2" onclick="ERP.showVoucher(\'' + v.id + '\')"><div><div class="text-xs font-black text-white">' + (v.type === 'in' ? 'سند قبض ' : 'سند صرف ') + vCode(v) + ' • ' + E(v.partyName) + '</div><div class="text-[11px] text-slate-400">' + v.date + ' ' + tstr(v.ts) + ' • ' + E(acctName(v.acct)) + '</div></div><b class="text-sm ' + (v.type === 'in' ? 'text-emerald-300' : 'text-rose-300') + '">' + (v.type === 'in' ? '+' : '-') + mc(v.amount, v.cur) + '</b></button>').join('') : empty('لا توجد سندات');
  }
  ERP.renderVouchers = renderVouchers;
  ERP.showVoucher = function (id) {
    const v = state.vouchers.find(x => x.id === id); if (!v) return;
    openModal((v.type === 'in' ? 'سند قبض ' : 'سند صرف ') + vCode(v), '<div class="space-y-3"><div class="' + ROW + ' text-xs space-y-1"><div>' + (v.type === 'in' ? 'استلمنا من: ' : 'صرفنا إلى: ') + '<b class="text-white">' + E(v.partyName) + '</b></div><div>المبلغ: <b class="text-amber-300 text-base">' + mc(v.amount, v.cur) + '</b></div><div>الحساب: ' + E(acctName(v.acct)) + '</div>' + ((v.cur || BASE) !== BASE ? '<div>سعر الصرف: ' + v.rate + ' (المعادل ' + m(bv(v.amount, v)) + ' ر.ي)</div>' : '') + (v.bankNotice ? '<div>الإشعار البنكي: <b class="text-amber-300">' + E(v.bankNotice) + '</b></div>' : '') + '<div>' + v.date + ' ' + tstr(v.ts) + ' • ' + E(v.user || '') + '</div>' + (v.note ? '<div>ملاحظة: ' + E(v.note) + '</div>' : '') + '</div><button class="' + BG + ' w-full" onclick="ERP.printVoucher(\'' + v.id + '\')"><i class="fa-solid fa-print ml-1"></i> طباعة</button>' + imgBtns('voucher', v.id, false) + '</div>');
  };
  ERP.printVoucher = function (id) {
    const v = state.vouchers.find(x => x.id === id); if (!v) return;
    printHtml(hdrHtml((v.type === 'in' ? 'سند قبض ' : 'سند صرف ') + vCode(v)) + '<div style="font-size:12px;line-height:2;padding-top:8px"><div>التاريخ: ' + v.date + ' ' + tstr(v.ts) + '</div><div>' + (v.type === 'in' ? 'استلمنا من' : 'صرفنا إلى') + ': <b>' + E(v.partyName) + '</b></div><div>المبلغ: <b>' + mc(v.amount, v.cur) + '</b></div><div>البيان: ' + E(v.note || v.category || '-') + '</div><div style="padding-top:16px">التوقيع: ____________</div></div>');
  };

  // ================= الصندوق واليومية =================
  function renderCash() {
    const el = $('cb-body'); if (!el) return;
    const iso = ($('cb-date') || {}).value || isoDay(Date.now());
    const s = daySummary(iso), closed = state.dayCloses.find(c => c.day === iso);
    const catRows = Object.keys(s.cats).map(k => '<div class="flex justify-between text-[11px]"><span>' + E(k) + '</span><b class="' + (k[0] === '+' ? 'text-emerald-300' : 'text-rose-300') + '">' + m(s.cats[k]) + '</b></div>').join('');
    const mv = s.rows.map(k => '<div class="' + ROW + ' flex justify-between text-[11px]"><div><b class="text-white">' + E(k.cat) + '</b> <span class="text-slate-400">' + E(k.note) + ' • ' + tstr(k.ts) + ' • ' + E(acctName(k.acct)) + '</span></div><b class="' + (k.dir === 'in' ? 'text-emerald-300' : 'text-rose-300') + '">' + (k.dir === 'in' ? '+' : '-') + mc(k.amount, k.cur) + '</b></div>').join('');
    el.innerHTML =
      '<div class="grid grid-cols-2 gap-2">' + [['رصيد أول اليوم', s.opening, 'text-white'], ['المقبوضات', s.in, 'text-emerald-300'], ['المدفوعات', s.out, 'text-rose-300'], ['الرصيد المتوقع', s.closing, 'text-amber-300']].map(c => '<div class="luxury-card rounded-2xl p-3"><div class="text-[11px] text-slate-400 font-bold">' + c[0] + '</div><div class="text-base font-black ' + c[2] + '">' + m(c[1]) + '</div></div>').join('') + '</div>' +
      (catRows ? '<div class="' + ROW + ' space-y-1"><div class="text-xs font-black text-white">ملخص حسب البند (الصندوق)</div>' + catRows + '</div>' : '') +
      '<div class="' + ROW + ' space-y-2"><div class="text-xs font-black text-white">إغلاق اليومية ' + (closed ? '<span class="text-emerald-300">(مُغلقة: عدّ ' + m(closed.counted) + ' • فرق ' + m(closed.diff) + ')</span>' : '') + '</div><div class="grid grid-cols-2 gap-2">' + fld('النقد المعدود فعلياً', '<input id="cb-counted" type="number" min="0" step="0.01" class="' + IN + '">') + fld('ملاحظة', '<input id="cb-cnote" class="' + IN + '">') + '</div><div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.closeDay()">إغلاق اليومية</button><button class="bg-emerald-600 text-white font-bold py-2.5 rounded-xl text-xs" onclick="ERP.waDay()"><i class="fa-brands fa-whatsapp ml-1"></i> إرسال الملخص</button></div></div>' +
      '<div class="text-xs font-black text-white pt-1">حركات اليوم (' + s.rows.length + ')</div><div class="space-y-1.5">' + (mv || empty('لا توجد حركات')) + '</div>';
    const w = $('cb-wallets');
    if (w) w.innerHTML = '<div class="' + ROW + ' flex justify-between text-xs"><b class="text-white">الصندوق (نقد)</b><b class="text-amber-300">' + m(acctBalance('cash')) + '</b></div>' + state.wallets.map(x => '<div class="' + ROW + ' flex justify-between text-xs"><b class="text-white">' + E(x.name) + '</b><b class="text-sky-300">' + m(x.balance) + '</b></div>').join('');
    const h = $('cb-hist');
    if (h) h.innerHTML = state.dayCloses.length ? state.dayCloses.slice().sort((a, b) => b.ts - a.ts).slice(0, 15).map(c => '<div class="' + ROW + ' flex justify-between text-[11px]"><span>' + c.day + '</span><span>متوقع ' + m(c.expected) + ' • معدود ' + m(c.counted) + '</span><b class="' + (c.diff === 0 ? 'text-emerald-300' : 'text-rose-300') + '">' + m(c.diff) + '</b></div>').join('') : empty('لا توجد يوميات مغلقة');
  }
  ERP.renderCash = renderCash;
  ERP.cbShift = function (d) { const el = $('cb-date'); const t = new Date(el.value + 'T00:00:00'); t.setDate(t.getDate() + d); el.value = isoDay(t.getTime()); renderCash(); };
  ERP.closeDay = function () {
    const iso = $('cb-date').value, s = daySummary(iso), v = $('cb-counted').value;
    if (v === '') return showToast('أدخل النقد المعدود فعلياً', 'error');
    const counted = round(num(v)), diff = round(counted - s.closing);
    if (!confirm('إغلاق يومية ' + iso + '\nالمتوقع: ' + m(s.closing) + '\nالمعدود: ' + m(counted) + '\nالفرق: ' + m(diff) + '\nتأكيد؟')) return;
    state.dayCloses = state.dayCloses.filter(c => c.day !== iso);
    state.dayCloses.push({ id: genId('dc'), day: iso, opening: s.opening, in: s.in, out: s.out, expected: s.closing, counted, diff, note: $('cb-cnote').value, ts: Date.now(), user: curUser() });
    saveState(); renderCash(); showToast('تم إغلاق اليومية');
  };
  ERP.waDay = function () {
    const iso = $('cb-date').value, s = daySummary(iso);
    waShare(STORE + '\nملخص يومية ' + iso + '\nرصيد أول اليوم: ' + m(s.opening) + '\nالمقبوضات: ' + m(s.in) + '\nالمدفوعات: ' + m(s.out) + '\nالرصيد المتوقع: ' + m(s.closing), '');
  };
  ERP.addWallet2 = function (e) {
    e.preventDefault();
    const name = $('wl-name').value.trim(); if (!name) return;
    if (state.wallets.some(w => w.name === name)) return showToast('المحفظة موجودة', 'error');
    state.wallets.push({ id: genId('w'), name, balance: num($('wl-bal').value) });
    saveState(); e.target.reset(); renderAll(); showToast('تمت إضافة المحفظة');
  };

  // ================= الأجهزة (IMEI) =================
  function renderDevices() {
    const el = $('dv-list'); if (!el) return;
    const q = ($('dv-q') || { value: '' }).value.trim().toLowerCase(), st = ($('dv-st') || { value: 'all' }).value;
    const all = state.devices.filter(d => st === 'all' || d.status === st);
    const list = all.filter(d => !q || (d.imei || '').toLowerCase().includes(q) || ((item(d.itemId) || {}).name || '').toLowerCase().includes(q)).slice(0, 100);
    const cnt = {}; state.devices.forEach(d => { cnt[d.status] = (cnt[d.status] || 0) + 1; });
    setTxt('dv-sum', Object.keys(DEV_ST).map(k => '<span class="px-2 py-1 rounded-xl bg-black/40 text-[11px]">' + DEV_ST[k] + ': <b class="text-amber-300">' + (cnt[k] || 0) + '</b></span>').join(' '));
    el.innerHTML = list.length ? list.map(d => {
      const it = item(d.itemId) || { name: '؟' }, sp = supp(d.supplierId);
      return '<div class="' + ROW + ' space-y-1.5 text-xs"><div class="flex justify-between"><b class="text-white text-sm">' + E(it.name) + '</b><span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ' + (d.status === 'instock' ? 'bg-emerald-500/15 text-emerald-300' : d.status === 'sold' ? 'bg-slate-600/40 text-slate-300' : 'bg-amber-500/15 text-amber-300') + '">' + DEV_ST[d.status] + '</span></div><div dir="ltr" class="text-amber-300 font-mono text-right">' + E(d.imei || '— بدون رقم —') + '</div><div class="text-slate-400">' + E(d.condition) + ' • شراء ' + dstr(d.buyDate) + (sp ? ' • ' + E(sp.name) : '') + (isAdmin() ? ' • تكلفة ' + m(d.cost) : '') + '</div>' + (d.note ? '<div class="text-[11px] text-amber-300">' + E(d.note) + '</div>' : '') + '<div class="flex gap-1.5 pt-1"><button class="' + BD + '" onclick="ERP.editDevice(\'' + d.id + '\')">تعديل</button><button class="' + BD + '" onclick="ERP.devHist(\'' + d.id + '\')">السجل</button></div></div>';
    }).join('') : empty('لا توجد أجهزة');
  }
  ERP.renderDevices = renderDevices;
  ERP.devHist = function (id) {
    const d = state.devices.find(x => x.id === id); if (!d) return;
    openModal('سجل الجهاز', '<div class="space-y-2"><div dir="ltr" class="text-amber-300 text-sm">' + E(d.imei) + '</div>' + (d.hist || []).slice().reverse().map(h => '<div class="' + ROW + ' text-xs">' + dstr(h.ts) + ' ' + tstr(h.ts) + ' — ' + E(h.text) + '</div>').join('') + '</div>', 2);
  };
  function devForm(d, items) {
    return '<div class="space-y-3">' + (items ? fld('الموديل', sel('dv-item', items.map(i => [i.id, i.name]), d.itemId)) : '') + fld('رقم IMEI / السيريال', '<input id="dv-imei" dir="ltr" value="' + E(d.imei) + '" class="' + IN + '">') + '<div class="grid grid-cols-2 gap-2">' + fld('الحالة', sel('dv-cond', CONDS.map(c => [c, c]), d.condition)) + fld('تاريخ الشراء', '<input id="dv-date" type="date" value="' + isoDay(d.buyDate) + '" class="' + IN + '">') + fld('المورد', sel('dv-supp', [['', '— بدون —']].concat(state.suppliers.map(s => [s.id, s.name])), d.supplierId)) + fld('التكلفة', '<input id="dv-cost" type="number" min="0" step="0.01" value="' + num(d.cost) + '" class="' + IN + '">') + '</div>' + (d.id && d.status !== 'sold' ? fld('الحالة الحالية', sel('dv-status', [['instock', 'في المخزون'], ['repair', 'في الصيانة'], ['returned', 'مرتجع']], d.status)) : '') + fld('ملاحظة', '<input id="dv-note" value="' + E(d.note || '') + '" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.saveDevice(\'' + (d.id || '') + '\')">حفظ</button></div>';
  }
  ERP.addDevice = function () {
    const items = state.inventory.filter(i => i.tracked);
    if (!items.length) return showToast('أضف موديل جوال أولاً من زر + صنف في المشتريات', 'error');
    openModal('إضافة جهاز', devForm({ itemId: items[0].id, imei: '', condition: 'جديد', buyDate: Date.now(), supplierId: '', cost: 0, note: '' }, items));
  };
  ERP.editDevice = function (id) { const d = state.devices.find(x => x.id === id); if (d) openModal('تعديل جهاز', devForm(d, null)); };
  ERP.saveDevice = function (id) {
    const imei = $('dv-imei').value.trim();
    if (imei && imei.length < 6) return showToast('رقم IMEI قصير جداً', 'error');
    if (imei && state.devices.some(x => x.imei === imei && x.id !== id && x.status !== 'returned')) return showToast('رقم IMEI موجود لجهاز آخر', 'error');
    const bd = new Date($('dv-date').value + 'T12:00:00').getTime();
    let d = state.devices.find(x => x.id === id);
    if (!d) {
      if (!imei) return showToast('أدخل رقم IMEI', 'error');
      d = { id: genId('d'), itemId: $('dv-item').value, status: 'instock', hist: [] }; hist(d, 'إضافة يدوية'); state.devices.push(d);
    } else hist(d, 'تعديل البيانات');
    d.imei = imei; d.condition = $('dv-cond').value; d.buyDate = isFinite(bd) ? bd : Date.now(); d.supplierId = $('dv-supp').value; d.cost = num($('dv-cost').value); d.note = $('dv-note').value.trim();
    if ($('dv-status')) { if ($('dv-status').value !== d.status) hist(d, 'تغيير الحالة إلى ' + DEV_ST[$('dv-status').value]); d.status = $('dv-status').value; }
    syncTracked(); saveState(); closeModal(1); renderAll(); showToast('تم الحفظ');
  };

  // ================= المخزون (عرض محسّن + إعادة الطلب) =================
  function renderInventoryNew() {
    normalize();
    const q = (($('inv-search') || {}).value || '').trim().toLowerCase();
    const el = $('inventory-list'); if (!el) return;
    let low = $('erp-low');
    if (!low) { low = document.createElement('div'); low.id = 'erp-low'; el.insertAdjacentElement('beforebegin', low); }
    const lows = state.inventory.filter(i => avail(i) <= num(i.reorder));
    low.innerHTML = lows.length ? '<div class="bg-rose-950/40 border border-rose-500/30 rounded-2xl p-3 mb-3 text-xs"><b class="text-rose-300"><i class="fa-solid fa-triangle-exclamation ml-1"></i> تنبيه إعادة الطلب (' + lows.length + ')</b><div class="text-slate-300 pt-1">' + lows.slice(0, 12).map(i => E(i.name) + ' (' + avail(i) + ')').join(' • ') + '</div></div>' : '';
    const list = state.inventory.filter(it => (invFilter === 'ALL' || it.category === invFilter) && (!q || it.name.toLowerCase().includes(q) || (it.imei || '').toLowerCase().includes(q)));
    if (!list.length) { el.innerHTML = '<div class="col-span-full text-center text-xs text-slate-400 py-6">لا توجد أصناف</div>'; return; }
    el.innerHTML = list.map(it => {
      const a = avail(it), isLow = a <= num(it.reorder);
      return '<div class="bg-black/35 border border-white/10 rounded-2xl p-3.5 space-y-2"><div class="flex items-start justify-between gap-2"><div><span class="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300">' + E(it.category) + (it.tracked ? ' • IMEI' : '') + '</span><h4 class="text-sm font-black text-white mt-1">' + E(it.name) + '</h4>' + (it.tracked ? '' : '<div class="text-[11px] text-slate-400 font-mono">' + E(it.imei) + '</div>') + '</div><span class="px-2.5 py-1 rounded-xl text-xs font-black ' + (isLow ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/15 text-emerald-300') + '">' + a + '</span></div>' +
        '<div class="grid grid-cols-3 gap-1.5 text-[11px] pt-1 border-t border-white/10"><div class="bg-black/40 rounded-xl p-1.5 text-center"><div class="text-slate-400">تكلفة</div><div class="font-extrabold text-rose-300">' + (isAdmin() ? m(it.cost) : '•••') + '</div></div><div class="bg-black/40 rounded-xl p-1.5 text-center"><div class="text-slate-400">جملة</div><div class="font-extrabold text-amber-300">' + m(it.wholesale) + '</div></div><div class="bg-black/40 rounded-xl p-1.5 text-center"><div class="text-slate-400">قطاعي</div><div class="font-extrabold text-emerald-300">' + m(it.retail) + '</div></div></div>' +
        '<div class="flex items-center justify-between pt-1"><div class="flex gap-3">' + (it.tracked ? '' : '<button onclick="sendItemToBarcode(\'' + it.id + '\')" class="text-xs font-extrabold text-amber-300 flex items-center gap-1"><i class="fa-solid fa-barcode"></i> باركود</button>') + '<button onclick="ERP.editItem(\'' + it.id + '\')" class="text-xs font-extrabold text-sky-300"><i class="fa-solid fa-pen"></i> تعديل</button></div>' + (it.tracked ? '<span class="text-[10px] text-slate-400">تُدار من قسم الأجهزة</span>' : '<div class="flex gap-1.5"><button onclick="adjustStock(\'' + it.id + '\', 1)" class="bg-slate-800 text-white px-2.5 py-1 rounded-lg text-xs font-bold">+</button><button onclick="adjustStock(\'' + it.id + '\', -1)" class="bg-slate-800 text-white px-2.5 py-1 rounded-lg text-xs font-bold">-</button></div>') + '</div></div>';
    }).join('');
  }
  ERP.editItem = function (id) {
    const it = item(id); if (!it) return;
    openModal('تعديل صنف', '<div class="space-y-3">' + fld('الاسم', '<input id="ei-name" value="' + E(it.name) + '" class="' + IN + '">') + (it.tracked ? '' : fld('الباركود', '<input id="ei-code" value="' + E(it.imei || '') + '" class="' + IN + '">')) + '<div class="grid grid-cols-2 gap-2">' + fld('جملة', '<input id="ei-wh" type="number" min="0" step="0.01" value="' + num(it.wholesale) + '" class="' + IN + '">') + fld('قطاعي', '<input id="ei-rt" type="number" min="0" step="0.01" value="' + num(it.retail) + '" class="' + IN + '">') + fld('التكلفة', '<input id="ei-cost" type="number" min="0" step="0.01" value="' + num(it.cost) + '" class="' + IN + '"' + (isAdmin() ? '' : ' disabled') + '>') + fld('حد إعادة الطلب', '<input id="ei-ro" type="number" min="0" value="' + num(it.reorder) + '" class="' + IN + '">') + '</div><button class="' + BG + ' w-full" onclick="ERP.saveItem(\'' + id + '\')">حفظ</button></div>');
  };
  ERP.saveItem = function (id) {
    const it = item(id); const name = $('ei-name').value.trim(); if (!name) return showToast('الاسم مطلوب', 'error');
    if ($('ei-code')) { const c = $('ei-code').value.trim(); if (c && state.inventory.some(i => i.id !== id && i.imei === c)) return showToast('الباركود مستخدم', 'error'); it.imei = c || it.imei; }
    it.name = name; it.wholesale = num($('ei-wh').value); it.retail = num($('ei-rt').value); it.reorder = num($('ei-ro').value);
    if (isAdmin()) it.cost = num($('ei-cost').value);
    saveState(); closeModal(1); renderAll(); showToast('تم الحفظ');
  };

  // ================= العملاء =================
  function renderCustomers() {
    const el = $('customers-list'); if (!el) return;
    el.innerHTML = state.customers.length ? state.customers.slice().sort((a, b) => b.debt - a.debt).map(c => '<div class="' + ROW + ' space-y-2 text-xs"><div class="flex items-center justify-between"><div><div class="font-black text-sm text-white">' + E(c.name) + '</div><div class="text-slate-400">' + E(c.phone || 'بدون رقم') + (c.note ? ' • ' + E(c.note) : '') + '</div></div><div class="text-left"><div class="text-[10px] text-slate-400">' + (c.debt < 0 ? 'رصيد دائن' : 'عليه') + '</div><b class="text-sm ' + (c.debt > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + balHtml(c.bals, Math.abs(c.debt)) + '</b></div></div><div class="flex flex-wrap gap-1.5 pt-2 border-t border-white/10"><button class="' + BD + '" onclick="ERP.showStatement(\'c\',\'' + c.id + '\')">كشف حساب</button><button class="' + BD + '" onclick="ERP.openVoucher(\'in\',{party:\'customer\',partyId:\'' + c.id + '\'})">سند قبض</button>' + (c.phone ? '<button onclick="sendCustomerMsg(\'' + c.id + '\', \'whatsapp\')" class="bg-emerald-600 text-white font-bold px-2.5 py-1 rounded-xl text-[11px]"><i class="fa-brands fa-whatsapp"></i></button><button onclick="sendCustomerMsg(\'' + c.id + '\', \'sms\')" class="bg-sky-600 text-white font-bold px-2.5 py-1 rounded-xl text-[11px]"><i class="fa-solid fa-comment-sms"></i></button>' : '') + '</div></div>').join('') : empty('لا يوجد عملاء');
  }
  function addCustomerDebt(e) {
    e.preventDefault();
    const name = $('cust-name').value.trim(), phone = $('cust-phone').value.trim(), debt = round(num($('cust-debt').value));
    if (!name) return;
    let c = state.customers.find(x => x.phone === phone && x.name === name);
    if (c && debt > 0 && !confirm('العميل موجود بدين ' + m(c.debt) + '. إضافة ' + m(debt) + '؟')) return;
    if (!c) { c = { id: genId('c'), name, phone, debt: 0, note: $('cust-note').value.trim() }; state.customers.unshift(c); }
    if (debt > 0) addLedger('c', c.id, 'opening', '', debt, 0, 'دين مسجّل' + ($('cust-note').value.trim() ? ' - ' + $('cust-note').value.trim() : ''));
    saveState(); e.target.reset(); renderAll(); showToast('تم حفظ العميل');
  }
  function payCustomerDebt(id) { ERP.openVoucher('in', { party: 'customer', partyId: id }); }

  // ================= النسخ الاحتياطي والاستعادة =================
  function hash(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0') + ':' + str.length; }
  const COLS = [['inventory', 'الأصناف'], ['devices', 'الأجهزة'], ['customers', 'العملاء'], ['suppliers', 'الموردون'], ['invoices', 'فواتير المبيعات'], ['purchases', 'فواتير المشتريات'], ['vouchers', 'السندات'], ['cash', 'حركات الصندوق'], ['tickets', 'تذاكر الصيانة والبرمجة'], ['employees', 'الموظفون'], ['rents', 'الإيجارات'], ['journal', 'القيود'], ['stocktakes', 'عمليات الجرد'], ['adjustments', 'التسويات']];
  const counts = d => COLS.map(c => c[1] + ': ' + (Array.isArray(d[c[0]]) ? d[c[0]].length : 0)).join(' • ');
  function nowStamp() { const d = new Date(); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + '_' + p2(d.getHours()) + '-' + p2(d.getMinutes()); }
  function exportBackup() {
    try {
      normalize();
      const data = JSON.parse(JSON.stringify(state)); delete data.__savedAt;
      const body = JSON.stringify(data), d = new Date();
      const pack = { app: 'najm-erp', schema: SCHEMA, exportedAt: d.toISOString(), exportedAtLocal: d.toLocaleDateString('en-GB') + ' ' + tstr(d.getTime()), counts: Object.fromEntries(COLS.map(c => [c[0], (data[c[0]] || []).length])), checksum: hash(body), data };
      download('najm-backup-' + nowStamp() + '.json', JSON.stringify(pack));
      state.lastBackup = Date.now(); saveState(); renderData();
      showToast('تم تصدير النسخة الاحتياطية');
    } catch (e) { console.error(e); showToast('فشل التصدير', 'error'); }
  }
  function validateBackup(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { error: 'الملف ليس نسخة احتياطية صالحة' };
    let data = obj, legacy = true, meta = null;
    if (obj.app === 'najm-erp') {
      if (!obj.data || typeof obj.data !== 'object') return { error: 'الملف تالف: لا توجد بيانات' };
      if (obj.checksum !== hash(JSON.stringify(obj.data))) return { error: 'فشل فحص السلامة: الملف تالف أو تم تعديله' };
      if (num(obj.schema) > SCHEMA) return { error: 'النسخة من إصدار أحدث من التطبيق، حدّث التطبيق أولاً' };
      data = obj.data; legacy = false; meta = obj;
    }
    for (const k of ['inventory', 'customers', 'users', 'wallets']) if (!Array.isArray(data[k])) return { error: 'بنية الملف غير صحيحة (ينقصه: ' + k + ')' };
    if (!data.users.some(u => u && u.role === 'admin' && u.username && u.password)) return { error: 'الملف لا يحتوي على حساب مدير صالح' };
    for (const k of ['sales', 'repairs', 'tickets', 'employees', 'rents', 'journal', 'stocktakes', 'adjustments', 'suppliers', 'devices', 'invoices', 'purchases', 'vouchers', 'ledger', 'cash']) if (data[k] != null && !Array.isArray(data[k])) return { error: 'بنية الملف غير صحيحة (' + k + ')' };
    if (data.inventory.some(i => !i || !i.id || typeof i.name !== 'string')) return { error: 'بيانات الأصناف تالفة' };
    return { ok: true, data, legacy, meta };
  }
  let RESTORE = null;
  function askRestore(text, label) {
    let obj; try { obj = JSON.parse(text); } catch (e) { return showToast('الملف ليس بصيغة JSON صحيحة', 'error'); }
    const v = validateBackup(obj);
    if (!v.ok) return showToast(v.error, 'error');
    RESTORE = v.data;
    openModal('استعادة نسخة احتياطية',
      '<div class="space-y-3"><div class="' + ROW + ' text-xs space-y-1"><div>المصدر: <b class="text-white">' + E(label) + '</b></div>' + (v.meta ? '<div>تاريخ النسخة: <b class="text-amber-300">' + E(v.meta.exportedAtLocal || v.meta.exportedAt) + '</b></div><div class="text-emerald-300">✔ تم التحقق من سلامة الملف</div>' : '<div class="text-amber-300">⚠ ملف قديم بدون بصمة سلامة (تم فحص بنيته فقط)</div>') + '<div class="text-slate-300 pt-1">محتوى النسخة: ' + counts(v.data) + '</div><div class="text-slate-400">البيانات الحالية: ' + counts(state) + '</div></div><div class="bg-rose-950/40 border border-rose-500/30 rounded-2xl p-3 text-xs text-rose-200">سيتم استبدال كل البيانات الحالية بمحتوى النسخة. يُحفظ تلقائياً لقطة من بياناتك الحالية قبل الاستبدال.</div><div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.doRestore()">استعادة الآن</button><button class="' + BD + '" onclick="ERP.closeModal(1)">إلغاء</button></div></div>');
  }
  ERP.doRestore = function () {
    if (!RESTORE) return;
    try {
      try { G.flutter_inappwebview.callHandler('snapshotDb', 'pre-restore', JSON.stringify(state)); } catch (e) { /* خارج التطبيق */ }
      state = { ...deepClone(defaultState), ...RESTORE }; RESTORE = null;
      normalize(); saveState(); nativeFlush(); closeModal(1); renderAll(); showToast('تمت استعادة البيانات بنجاح');
    } catch (e) { console.error(e); showToast('فشلت الاستعادة', 'error'); }
  };
  function importBackup(event) {
    const file = event.target.files && event.target.files[0]; if (!file) return;
    const r = new FileReader();
    r.onload = () => { askRestore(String(r.result), file.name); event.target.value = ''; };
    r.onerror = () => showToast('تعذرت قراءة الملف', 'error');
    r.readAsText(file);
  }
  ERP.restoreSnap = async function (name) {
    try { const t = await G.flutter_inappwebview.callHandler('readSnapshot', name); if (!t) return showToast('تعذرت قراءة اللقطة', 'error'); askRestore(t, 'لقطة تلقائية: ' + name); }
    catch (e) { showToast('تعذرت قراءة اللقطة', 'error'); }
  };
  ERP.resetData = function () {
    openModal('بدء بيانات جديدة', '<div class="space-y-3"><div class="bg-rose-950/40 border border-rose-500/30 rounded-2xl p-3 text-xs text-rose-200 leading-relaxed">سيتم مسح الأصناف والأجهزة والعملاء والموردين والفواتير والسندات والصيانة وغيرها (يبقى المستخدمون). تُحفظ لقطة قبل المسح.<br>اكتب كلمة <b>حذف</b> للتأكيد.</div><input id="rs-word" class="' + IN + '"><button class="' + BR + ' w-full py-2.5" onclick="ERP.doReset()">مسح كل البيانات</button></div>');
  };
  ERP.doReset = function () {
    if ($('rs-word').value.trim() !== 'حذف') return showToast('اكتب كلمة حذف للتأكيد', 'error');
    try { G.flutter_inappwebview.callHandler('snapshotDb', 'pre-reset', JSON.stringify(state)); } catch (e) { /* */ }
    ['inventory', 'devices', 'customers', 'suppliers', 'invoices', 'purchases', 'vouchers', 'ledger', 'cash', 'dayCloses', 'sales', 'repairs', 'tickets', 'techs', 'employees', 'rents', 'journal', 'stocktakes', 'adjustments', 'storeBulkRepairs', 'scrap', 'exchangeTx', 'wholesaleOrders', 'shortages', 'warranties', 'wallets'].forEach(k => { state[k] = []; });
    state.counters = {}; state.nextInvoice = 1001; state.ticketsMigrated = true; normalize(); saveState(); nativeFlush(); closeModal(1); renderAll(); showToast('تم مسح البيانات');
  };
  async function renderData() {
    const el = $('dt-info'); if (!el) return;
    let size = 0; try { size = (localStorage.getItem(STORAGE_KEY) || '').length; } catch (e) { /* */ }
    el.innerHTML = '<div>إصدار البيانات: <b class="text-white">' + SCHEMA + '</b> • حجم قاعدة البيانات: <b class="text-white">' + (size / 1024).toFixed(1) + ' ك.ب</b></div><div>آخر حفظ: <b class="text-white">' + (state.__savedAt ? dstr(state.__savedAt) + ' ' + tstr(state.__savedAt) : '-') + '</b></div><div>آخر نسخة مُصدَّرة: <b class="' + (state.lastBackup ? 'text-emerald-300' : 'text-rose-300') + '">' + (state.lastBackup ? dstr(state.lastBackup) + ' ' + tstr(state.lastBackup) : 'لم تُصدَّر بعد') + '</b></div><div class="text-slate-400">' + counts(state) + '</div>';
    const sn = $('dt-snaps'); if (!sn) return;
    try {
      const list = await G.flutter_inappwebview.callHandler('listSnapshots');
      sn.innerHTML = Array.isArray(list) && list.length ? list.map(s => '<div class="' + ROW + ' flex items-center justify-between text-[11px]"><div><b class="text-white">' + E(s.name) + '</b><div class="text-slate-400">' + (s.size / 1024).toFixed(1) + ' ك.ب</div></div><button class="' + BD + '" onclick="ERP.restoreSnap(\'' + E(s.name) + '\')">استعادة</button></div>').join('') : empty('لا توجد لقطات بعد (تُنشأ تلقائياً كل يوم)');
    } catch (e) { sn.innerHTML = empty('اللقطات التلقائية متاحة داخل التطبيق فقط'); }
  }
  ERP.renderData = renderData;
  ERP.exportBackup = exportBackup;

  // ================= تذاكر الصيانة والبرمجة (الواجهة) =================
  const TK_COLOR = { 'قيد الانتظار': 'bg-slate-600/40 text-slate-200', 'جاري الفحص': 'bg-sky-500/20 text-sky-300', 'بانتظار قطعة': 'bg-amber-500/20 text-amber-300', 'جاهز للتسليم': 'bg-emerald-500/20 text-emerald-300', 'تم التسليم': 'bg-slate-700/60 text-slate-300', 'ملغى': 'bg-rose-500/20 text-rose-300' };
  const stChip = s => '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ' + (TK_COLOR[s] || '') + '">' + s + '</span>';
  const tkRem = t => round(Math.max(0, tTotal(t) - tDeposits(t)));
  const overdue = t => !isClosed(t) && t.dueDate && new Date(t.dueDate).getTime() < Date.now();
  const tCode = t => 'T-' + t.no;
  const dueTxt = t => (t.dueDate ? new Date(t.dueDate).toLocaleDateString('en-GB') + ' ' + new Date(t.dueDate).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');

  function renderTickets() {
    const el = $('tk-list'); if (!el) return;
    const q = ($('tk-q') || { value: '' }).value.trim().toLowerCase(), st = ($('tk-st') || { value: 'open' }).value, sv = ($('tk-sv') || { value: 'all' }).value;
    const cnt = {}; state.tickets.forEach(t => { cnt[t.status] = (cnt[t.status] || 0) + 1; });
    setTxt('tk-sum', T_ST.map(s => '<span class="px-2 py-1 rounded-xl bg-black/40 text-[11px]">' + s + ': <b class="text-amber-300">' + (cnt[s] || 0) + '</b></span>').join(' '));
    const list = state.tickets.filter(t => (st === 'all' || (st === 'open' ? !isClosed(t) : t.status === st)) && (sv === 'all' || t.service === sv) &&
      (!q || String(t.no).includes(q.replace(/^t-?/, '')) || (t.customerName || '').toLowerCase().includes(q) || (t.phone || '').includes(q) || (t.device || '').toLowerCase().includes(q) || (t.imei || '').includes(q) || String(t.receiptNo || '').toLowerCase().includes(q))).slice(0, 80);
    el.innerHTML = list.length ? list.map(t => '<button class="w-full text-right ' + ROW + ' space-y-1.5 text-xs" onclick="ERP.showTicket(\'' + t.id + '\')"><div class="flex items-start justify-between gap-2"><div><span class="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300">' + E(t.service) + '</span> <span class="text-slate-400">' + tCode(t) + (t.receiptNo ? ' • سند ' + E(t.receiptNo) : '') + '</span><div class="font-black text-sm text-white mt-1">' + E(t.device) + ' — ' + E(t.customerName) + '</div><div class="text-slate-400">' + E(t.issue) + '</div></div>' + stChip(t.status) + '</div><div class="flex justify-between pt-1.5 border-t border-white/10 text-[11px]"><span class="text-slate-400">' + (t.tech ? 'الفني: ' + E(t.tech) : 'بدون فني') + (t.dueDate ? ' • <span class="' + (overdue(t) ? 'text-rose-300 font-black' : '') + '">' + dueTxt(t) + '</span>' : '') + '</span>' + (t.internal ? '<b class="text-sky-300">جهاز المحل</b>' : '<span>الإجمالي <b class="text-amber-300">' + mc(tTotal(t), t.cur) + '</b> • الباقي <b class="text-rose-300">' + mc(isClosed(t) ? (t.remaining || 0) : tkRem(t), t.cur) + '</b></span>') + '</div></button>').join('') : empty('لا توجد تذاكر');
  }
  ERP.renderTickets = renderTickets;

  // ---- فتح تذكرة ----
  let TKD = null;
  ERP.openTicket = function () {
    TKD = { pre: {}, acc: {}, cur: BASE, rate: 1, acct: 'daily', notice: '' };
    const intDevs = state.devices.filter(d => d.status === 'instock');
    openModal('تذكرة جديدة',
      '<div class="space-y-3">' + fld('نوع الخدمة', sel('tk-service', T_SERV.map(x => [x, x]), 'صيانة هاردوير')) + '<div id="tk-rcpt-box">' + fld('رقم السند من دفتر الصيانة *', '<input id="tk-rcpt" class="' + IN + '" placeholder="الرقم المطبوع على السند المُعطى للزبون">') + '</div>' +
      (intDevs.length ? '<label class="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" id="tk-internal" onchange="ERP.tkInternal(this.checked)"> جهاز من مخزون المحل (تجهيز / إصلاح داخلي)</label>' : '') +
      '<div id="tk-int-box" class="hidden">' + fld('الجهاز', sel('tk-dev', intDevs.map(d => [d.id, ((item(d.itemId) || {}).name || 'جهاز') + ' - ' + (d.imei || 'بدون رقم')]), '')) + '</div>' +
      '<div id="tk-cust-box" class="space-y-2">' + fld('عميل مسجل (اختياري)', sel('tk-cust', custOpts('— عميل جديد / غير مسجل —'), '', 'ERP.tkCust(this.value)')) + '<div class="grid grid-cols-2 gap-2">' + fld('اسم العميل *', '<input id="tk-name" class="' + IN + '">') + fld('رقم الجوال', '<input id="tk-phone" inputmode="tel" class="' + IN + '">') + '</div><label class="flex items-center gap-2 text-[11px] text-slate-300"><input type="checkbox" id="tk-savecust" checked> حفظ كعميل مسجل (لاحتساب الدين لاحقاً)</label></div>' +
      '<div class="' + ROW + '">' + curRow('tk', TKD, 'tkCur') + '</div>' +
      '<div id="tk-dev-box" class="grid grid-cols-2 gap-2">' + fld('نوع الجهاز *', '<input id="tk-device" placeholder="Samsung A54" class="' + IN + '">') + fld('IMEI', '<input id="tk-imei" dir="ltr" class="' + IN + '">') + '</div>' +
      '<div id="tk-bring-box" class="grid grid-cols-2 gap-2">' + fld('المُوصِل (من سلّم الجهاز)', '<input id="tk-bringer" class="' + IN + '" placeholder="نفس العميل أو شخص آخر">') + fld('جوال المُوصِل', '<input id="tk-bphone" inputmode="tel" class="' + IN + '">') + '</div>' +
      fld('نوع العطل', sel('tk-fault', [['', '— اختر —']].concat(FAULTS.map(x => [x, x])), '')) +
      fld('تفاصيل العطل / المطلوب *', '<textarea id="tk-issue" rows="2" class="' + IN + '"></textarea>') +
      '<div id="tk-acc-box"><label class="' + LB + '">الملحقات المستلمة مع الجهاز</label><div class="flex flex-wrap gap-1.5">' + ACCS.map((a, i) => '<button type="button" id="tk-acc-' + i + '" class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-slate-800 text-slate-300" onclick="ERP.tkAcc(' + i + ')">' + a[1] + '</button>').join('') + '</div>' + fld('ملحقات أخرى / ملاحظات', '<input id="tk-accnote" class="' + IN + '" placeholder="مثال: شريحة زين، كرت 32GB">') + '</div>' +
      fld('كلمة المرور / النمط', '<input id="tk-pass" class="' + IN + '" placeholder="تظهر للفني ولا تُطبع">') +
      '<div><label class="' + LB + '">فحص مبدئي (اضغط على العنصر المعطل)</label><div class="flex flex-wrap gap-1.5">' + PRECHECK.map((p, i) => '<button type="button" id="tk-pre-' + i + '" class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-slate-800 text-slate-300" onclick="ERP.tkPre(' + i + ')">' + p + '</button>').join('') + '</div></div>' +
      fld('ملاحظات الفحص (خدوش، كسر...)', '<input id="tk-pnote" class="' + IN + '">') +
      '<div class="grid grid-cols-2 gap-2">' + fld('الفني المستلِم', sel('tk-tech', techOpts(), '')) + fld('المبلغ المتفق عليه', '<input id="tk-labor" type="number" min="0" step="0.01" value="0" class="' + IN + '">') + '</div>' +
      '<div id="tk-dep-box" class="grid grid-cols-2 gap-2">' + fld('العربون', '<input id="tk-dep" type="number" min="0" step="0.01" value="0" class="' + IN + '">') + '<div id="tk-acct-box"></div><div id="tk-notice-box" class="hidden col-span-2">' + fld('رقم الإشعار البنكي *', '<input id="tk-notice" oninput="ERP.tkNotice(this.value)" class="' + IN + '">') + '</div></div>' +
      fld('موعد التسليم', '<input id="tk-due" type="datetime-local" class="' + IN + '">') +
      '<button class="' + BG + ' w-full" onclick="ERP.tkSave()"><i class="fa-solid fa-check ml-1"></i> فتح التذكرة</button></div>');
    tkAcctUi();
  };
  const techOpts = () => [['', '— بدون فني —']].concat(techList().map(e => [e.id, e.name + ' (' + (e.techType || 'فني') + ')']));
  const FAULTS = ['شاشة مكسورة', 'لا يشحن / منفذ الشحن', 'بطارية', 'ماء / رطوبة', 'لا يعمل / لا يفتح', 'لوحة أم', 'كاميرا', 'سماعة / مايك / سبيكر', 'تعليق / نظام', 'فك حساب أو حماية', 'أخرى'];
  const ACCS = [['tray', 'حامل الشريحة'], ['sim', 'الشريحة'], ['memory', 'كرت الذاكرة'], ['cover', 'الغطاء / الكفر'], ['charger', 'الشاحن'], ['box', 'العلبة']];
  function tkAcctUi() {
    const opts = acctOptsK('any', TKD.cur);
    if (!opts.some(o => o[0] === TKD.acct)) TKD.acct = opts[0][0];
    setTxt('tk-acct-box', fld('استلام العربون في', sel('tk-acct', opts, TKD.acct, 'ERP.tkAcctCh(this.value)')));
    show('tk-notice-box', acctType(TKD.acct) === 'bank');
  }
  ERP.tkAcctCh = v => { TKD.acct = v; show('tk-notice-box', acctType(v) === 'bank'); };
  ERP.tkNotice = v => { TKD.notice = v; };
  ERP.tkCur = v => { TKD.cur = v; TKD.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('tk', TKD); tkAcctUi(); };
  ERP.tkCurRate = v => { TKD.rate = num(v); };
  ERP.tkAcc = function (i) {
    const k = ACCS[i][0]; TKD.acc[k] = !TKD.acc[k];
    $('tk-acc-' + i).className = 'px-2.5 py-1.5 rounded-xl text-[11px] font-bold ' + (TKD.acc[k] ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300');
  };
  ERP.tkInternal = function (on) {
    show('tk-rcpt-box', !on); show('tk-int-box', on); show('tk-cust-box', !on); show('tk-dev-box', !on); show('tk-dep-box', !on); show('tk-bring-box', !on); show('tk-acc-box', !on);
  };
  ERP.tkCust = function (id) { const c = cust(id); if (c) { $('tk-name').value = c.name; $('tk-phone').value = c.phone || ''; } };
  ERP.tkPre = function (i) {
    const k = PRECHECK[i]; TKD.pre[k] = !TKD.pre[k];
    $('tk-pre-' + i).className = 'px-2.5 py-1.5 rounded-xl text-[11px] font-bold ' + (TKD.pre[k] ? 'bg-rose-600 text-white' : 'bg-slate-800 text-slate-300');
  };
  ERP.tkSave = function () {
    if (saving) return;
    const internal = !!($('tk-internal') && $('tk-internal').checked);
    const d = { service: $('tk-service').value, issue: $('tk-issue').value, passcode: $('tk-pass').value, precheck: TKD.pre, precheckNote: $('tk-pnote').value, techId: $('tk-tech').value, receiptNo: $('tk-rcpt').value, labor: $('tk-labor').value, dueDate: $('tk-due').value, cur: TKD.cur, rate: TKD.rate, faultType: $('tk-fault').value, accessories: TKD.acc, accNote: $('tk-accnote').value, bringer: $('tk-bringer').value, bringerPhone: $('tk-bphone').value };
    if (internal) d.deviceId = $('tk-dev').value;
    else { d.customerId = $('tk-cust').value; d.customerName = $('tk-name').value; d.phone = $('tk-phone').value; d.device = $('tk-device').value; d.imei = $('tk-imei').value; }
    saving = true;
    try {
      const r = createTicket(d);
      if (!r.ok) return showToast(r.error, 'error');
      const t = r.doc;
      if (!internal && !t.customerId && $('tk-savecust').checked && t.phone) {
        let c = state.customers.find(x => x.phone === t.phone && x.name === t.customerName);
        if (!c) { c = { id: genId('c'), name: t.customerName, phone: t.phone, debt: 0, note: '' }; state.customers.unshift(c); }
        t.customerId = c.id;
      }
      const dep = num($('tk-dep') && $('tk-dep').value);
      if (!internal && dep > 0) { const rr = ticketDeposit(t.id, { amount: dep, acct: TKD.acct, bankNotice: TKD.notice }); if (!rr.ok) showToast(rr.error, 'error'); }
      saveState(); closeModal(1); renderAll(); showToast('تم فتح التذكرة ' + tCode(t));
      ERP.showTicket(t.id);
    } finally { saving = false; }
  };

  // ---- تفاصيل التذكرة ----
  function reopenTicket(id) { const el = layer(1), y = el ? el.scrollTop : 0; ERP.showTicket(id); const e2 = layer(1); if (e2) e2.scrollTop = y; }
  ERP.showTicket = function (id) {
    const t = tk(id); if (!t) return;
    const m = n => mc(n, t.cur);
    const accList = ACCS.filter(a => t.accessories && t.accessories[a[0]]).map(a => a[1]).concat(t.accNote ? [t.accNote] : []);
    const closed = isClosed(t), total = tTotal(t), dep = tDeposits(t), bad = PRECHECK.filter(p => t.precheck && t.precheck[p]);
    const partsRows = t.parts.map(p => '<div class="flex items-center justify-between text-xs"><div><b class="text-white">' + E(p.name) + '</b> <span class="text-slate-400">× ' + p.qty + ' • ' + m(p.price) + '</span></div><div class="flex items-center gap-2"><b class="text-emerald-300">' + m(p.qty * p.price) + '</b>' + (closed ? '' : '<button class="' + BR + '" onclick="ERP.tkDelPart(\'' + id + '\',\'' + p.pid + '\')"><i class="fa-solid fa-trash"></i></button>') + '</div></div>').join('');
    const inspHtml = '<div class="' + ROW + ' text-xs space-y-1"><div class="flex justify-between items-center"><b class="text-white">نتيجة الفحص</b>' + (closed ? '' : '<button class="' + BD + '" onclick="ERP.tkInspectForm(\'' + id + '\')">' + (t.inspection ? 'تعديل النتيجة' : '+ تسجيل النتيجة') + '</button>') + '</div>' + (t.inspection ? '<div class="text-white">' + E(t.inspection.text) + '</div>' + (t.inspection.amount > 0 ? '<div class="text-amber-300">المبلغ: ' + m(t.inspection.amount) + ' — ' + E(MODE_TXT[t.inspection.mode] || '') + '</div>' : '') : '<div class="text-slate-400">لم تُسجَّل نتيجة بعد</div>') + '</div>' +
      (closed && t.receiver ? '<div class="' + ROW + ' text-xs space-y-1"><b class="text-white">تسليم الجهاز</b><div>المستلِم: <b>' + (t.receiver.self ? 'الزبون بنفسه' : E(t.receiver.name) + (t.receiver.phone ? ' • ' + E(t.receiver.phone) : '')) + '</b></div><div>السند الأصلي: <b class="' + (t.receiver.hasReceipt ? 'text-emerald-300' : 'text-rose-300') + '">' + (t.receiver.hasReceipt ? 'أُحضر' : 'لم يُحضر') + '</b></div></div>' : '') +
      (closed && t.techShare ? '<div class="' + ROW + ' text-xs space-y-1"><b class="text-white">نصيب الفني (' + E(t.tech) + ')</b><div>الصافي بعد خصم القطع والخصم: ' + m(t.techShare.net) + ' × ' + t.techShare.pct + '% = <b class="text-emerald-300">' + m(t.techShare.amount) + '</b></div></div>' : '');
    const body = '<div class="space-y-3">' +
      '<div class="' + ROW + ' text-xs space-y-1"><div class="flex justify-between items-center"><b class="text-sm text-white">' + tCode(t) + ' • ' + E(t.service) + '</b>' + stChip(t.status) + '</div>' + (t.receiptNo ? '<div>رقم السند: <b class="text-amber-300">' + E(t.receiptNo) + '</b></div>' : '') + '<div>الجهاز: <b class="text-white">' + E(t.device) + '</b>' + (t.imei ? ' <span dir="ltr" class="text-amber-300">' + E(t.imei) + '</span>' : '') + '</div><div>العميل: <b class="text-white">' + E(t.customerName) + '</b>' + (t.phone ? ' • ' + E(t.phone) : '') + '</div>' + (t.bringer ? '<div>المُوصِل: <b class="text-white">' + E(t.bringer) + '</b>' + (t.bringerPhone ? ' • ' + E(t.bringerPhone) : '') + '</div>' : '') + '<div>الملحقات المستلمة: <b class="text-amber-300">' + (accList.length ? E(accList.join('، ')) : 'لا يوجد') + '</b></div><div class="text-slate-400">' + t.date + (t.dueDate ? ' • موعد التسليم: <span class="' + (overdue(t) ? 'text-rose-300 font-black' : '') + '">' + dueTxt(t) + '</span>' : '') + '</div></div>' +
      '<div class="' + ROW + ' text-xs space-y-1"><div>نوع العطل: <b class="text-rose-300">' + E(t.faultType || '-') + '</b></div><div>التفاصيل: <b class="text-white">' + E(t.issue) + '</b></div>' + (t.passcode ? '<div>كلمة المرور / النمط: <b class="text-amber-300">' + E(t.passcode) + '</b></div>' : '') + '<div>الفحص المبدئي: ' + (bad.length ? '<b class="text-rose-300">' + bad.map(E).join('، ') + '</b>' : '<span class="text-emerald-300">لا أعطال مسجلة</span>') + '</div>' + (t.precheckNote ? '<div class="text-slate-300">' + E(t.precheckNote) + '</div>' : '') + '</div>' +
      (closed ? '' : '<div class="' + ROW + ' space-y-2"><div class="flex gap-2 items-end"><div class="flex-1">' + fld('الحالة', sel('tkd-status', T_ST.filter(s => s !== 'تم التسليم' && s !== 'ملغى').map(s => [s, s]), t.status)) + '</div><button class="' + BD + '" onclick="ERP.tkApplyStatus(\'' + id + '\')">تطبيق</button></div>' +
        '<div class="grid grid-cols-2 gap-2">' + fld('الفني', sel('tkd-tech', techOpts(), t.techId || '')) + (t.internal ? '' : fld('رقم السند', '<input id="tkd-rcpt" value="' + E(t.receiptNo || '') + '" class="' + IN + '">')) + fld('المبلغ المتفق عليه', '<input id="tkd-labor" type="number" min="0" step="0.01" value="' + num(t.labor) + '" class="' + IN + '">') + fld('الخصم', '<input id="tkd-disc" type="number" min="0" step="0.01" value="' + num(t.discount) + '" class="' + IN + '">') + fld('موعد التسليم', '<input id="tkd-due" type="datetime-local" value="' + E(t.dueDate || '') + '" class="' + IN + '">') + '</div><button class="' + BD + ' w-full" onclick="ERP.tkSaveEdit(\'' + id + '\')">حفظ التعديلات</button></div>') +
      inspHtml + '<div class="' + ROW + ' space-y-2"><div class="flex justify-between items-center"><b class="text-xs text-white">قطع الغيار المسحوبة</b>' + (closed ? '' : '<button class="' + BD + '" onclick="ERP.tkPartForm(\'' + id + '\')">+ سحب قطعة</button>') + '</div>' + (partsRows || '<div class="text-[11px] text-slate-400">لا توجد قطع</div>') + '</div>' +
      '<div class="' + ROW + ' text-xs space-y-1"><div class="flex justify-between"><span>المبلغ المتفق عليه</span><b>' + m(t.labor) + '</b></div><div class="flex justify-between"><span>القطع</span><b>' + m(partsPrice(t)) + '</b></div><div class="flex justify-between"><span>الخصم</span><b class="text-rose-300">' + m(closed ? t.discount : num(t.discount)) + '</b></div><div class="flex justify-between text-base"><span>الإجمالي</span><b class="text-amber-300">' + m(total) + '</b></div>' +
      (t.internal ? '<div class="text-sky-300">جهاز من مخزون المحل: تُضاف التكلفة (' + m(round(partsCost(t) + num(t.labor))) + ') إلى قيمة الجهاز عند الإنهاء.</div>' : '<div class="flex justify-between"><span>العربون المستلم</span><b class="text-emerald-300">' + m(dep) + '</b></div>' + (t.deposits.map(x => '<div class="text-[11px] text-slate-400">' + dstr(x.ts) + ' • ' + m(x.amount) + ' • ' + E(acctName(x.acct)) + (x.legacy ? ' (قديم)' : '') + '</div>').join('')) + '<div class="flex justify-between"><span>' + (closed ? 'المتبقي عند الإغلاق' : 'المتبقي') + '</span><b class="text-rose-300">' + m(closed ? (t.remaining || 0) : tkRem(t)) + '</b></div>') + '</div>' +
      '<div class="grid grid-cols-2 gap-2">' +
      (closed ? '' : (t.internal ? '' : '<button class="' + BD + '" onclick="ERP.tkDepositForm(\'' + id + '\')">+ عربون</button>') + '<button class="bg-emerald-600 text-white font-black py-2.5 rounded-xl text-xs" onclick="ERP.tkDeliverForm(\'' + id + '\')">' + (t.internal ? 'إنهاء الإصلاح' : 'تسليم وإغلاق') + '</button>') +
      (t.internal ? '' : '<button class="' + BD + '" onclick="ERP.tkWa(\'' + id + '\')"><i class="fa-brands fa-whatsapp ml-1"></i> إشعار العميل</button><button class="' + BD + '" onclick="ERP.tkPrint(\'' + id + '\')"><i class="fa-solid fa-print ml-1"></i> إيصال الاستلام</button>') +
      (t.invoiceId ? '<button class="' + BG + ' col-span-2" onclick="ERP.showInvoice(\'' + t.invoiceId + '\')">عرض الفاتورة</button>' : '') + (t.voucherId ? '<button class="' + BG + ' col-span-2" onclick="ERP.showVoucher(\'' + t.voucherId + '\')">عرض سند القبض</button>' : '') +
      (t.internal ? '' : imgBtns('ticket', id, true)) + (closed && !t.internal ? imgBtns('delivery', id, true) : '') +
      (closed ? '' : '<button class="' + BR + ' col-span-2" onclick="ERP.tkCancelForm(\'' + id + '\')">إلغاء التذكرة</button>') + '</div>' +
      '<details class="' + ROW + '"><summary class="text-xs font-black text-slate-300 cursor-pointer">سجل التذكرة</summary><div class="pt-2 space-y-1 text-[11px] text-slate-300">' + (t.log || []).slice().reverse().map(l => '<div>' + dstr(l.ts) + ' ' + tstr(l.ts) + ' — ' + E(l.text) + (l.user ? ' (' + E(l.user) + ')' : '') + '</div>').join('') + '</div></details></div>';
    openModal('تذكرة ' + tCode(t), body);
  };
  function tkApply(r, id, msg) {
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); renderAll(); if (msg) showToast(msg); reopenTicket(id);
  }
  ERP.tkApplyStatus = id => tkApply(updateTicket(id, { status: $('tkd-status').value }), id, 'تم تحديث الحالة');
  ERP.tkSaveEdit = id => tkApply(updateTicket(id, { techId: $('tkd-tech').value, receiptNo: $('tkd-rcpt') ? $('tkd-rcpt').value : undefined, labor: $('tkd-labor').value, discount: $('tkd-disc').value, dueDate: $('tkd-due').value }), id, 'تم الحفظ');
  ERP.tkDelPart = function (id, pid) { if (!confirm('إرجاع القطعة إلى المخزون وحذفها من التذكرة؟')) return; tkApply(ticketRemovePart(id, pid), id, 'أُعيدت القطعة للمخزون'); };

  // ---- سحب قطعة ----
  let TPS = null;
  ERP.tkPartForm = function (id) {
    TPS = { id, itemId: '' };
    openModal('سحب قطعة غيار', '<div class="space-y-3"><input id="tp-q" autocomplete="off" oninput="ERP.tpSearch(this.value)" class="' + IN + '" placeholder="ابحث عن القطعة أو الباركود"><div id="tp-sugg" class="space-y-1"></div><button class="' + BD + ' w-full" onclick="ERP.tkBuyForm(\'' + id + '\')"><i class="fa-solid fa-cart-plus ml-1"></i> القطعة غير موجودة بالمخزون؟ شراء من مورد</button><div id="tp-sel" class="hidden space-y-2"><div id="tp-name" class="text-sm font-black text-white"></div><div class="grid grid-cols-2 gap-2">' + fld('الكمية', '<input id="tp-qty" type="number" min="1" value="1" class="' + IN + '">') + fld('سعر القطعة على الزبون (اختياري)', '<input id="tp-price" type="number" min="0" step="0.01" value="0" class="' + IN + '">') + '</div><div class="text-[11px] text-slate-400">اتركه 0 إن كانت القطعة ضمن المبلغ المتفق عليه. قيمة القطع لا تظهر في إيصال الزبون.</div>' + fld('تعديل المبلغ المتفق عليه (اختياري) — الحالي: ' + m(num((tk(TPS.id) || {}).labor)), '<input id="tp-agreed" type="number" min="0" step="0.01" class="' + IN + '" placeholder="اتركه فارغاً بلا تغيير">') + '<button class="' + BG + ' w-full" onclick="ERP.tpSave()">إضافة للتذكرة وخصم من المخزون</button></div></div>', 2);
  };
  ERP.tpSearch = function (v) {
    const q = v.trim().toLowerCase(), box = $('tp-sugg');
    if (!q) { box.innerHTML = ''; return; }
    const rows = state.inventory.filter(i => !i.tracked && num(i.qty) > 0 && ((i.name || '').toLowerCase().includes(q) || (i.imei || '').toLowerCase().includes(q))).slice(0, 8).map(it => '<button class="w-full text-right ' + ROW + ' text-xs flex justify-between" onclick="ERP.tpPick(\'' + it.id + '\')"><b>' + E(it.name) + '</b><span class="text-emerald-300">' + it.qty + ' متوفر • ' + m(it.retail) + '</span></button>');
    box.innerHTML = rows.join('') || '<div class="text-[11px] text-amber-300 p-1">غير متوفرة بالمخزون — استخدم زر «شراء من مورد» أدناه</div>';
  };
  ERP.tpPick = function (itemId) {
    const it = item(itemId); TPS.itemId = itemId;
    show('tp-sel', true); setTxt('tp-name', E(it.name) + ' <span class="text-[11px] text-slate-400">(المتوفر ' + it.qty + ')</span>'); $('tp-price').value = 0; $('tp-qty').value = 1; setTxt('tp-sugg', '');
  };
  ERP.tpSave = function () {
    if (!TPS.itemId) return showToast('اختر قطعة', 'error');
    const r = ticketAddPart(TPS.id, { itemId: TPS.itemId, qty: $('tp-qty').value, price: $('tp-price').value });
    if (!r.ok) return showToast(r.error, 'error');
    const ptot = round(num($('tp-qty').value) * num($('tp-price').value)), agreed = ($('tp-agreed') || {}).value;
    const hasAgreed = agreed !== '' && agreed != null;
    if (hasAgreed) ticketPricePart(TPS.id, { mode: 'modify', newLabor: agreed });
    closeModal(2); tkApply(r, TPS.id, 'تم سحب القطعة من المخزون');
    if (!hasAgreed) pricePrompt(TPS.id, ptot, 'القطعة');
  };

  // ---- العربون ----
  ERP.tkDepositForm = function (id) {
    openModal('استلام عربون', '<div class="space-y-3">' + fld('المبلغ', '<input id="dp-amt" type="number" min="0" step="0.01" class="' + IN + '">') + fld('استلام في', sel('dp-acct', acctOptsK('any', (tk(id) || {}).cur), (acctOptsK('any', (tk(id) || {}).cur)[0] || [''])[0], 'ERP.dpAcct(this.value)')) + '<div id="dp-notice-box" class="hidden">' + fld('رقم الإشعار البنكي *', '<input id="dp-notice" class="' + IN + '">') + '</div><button class="' + BG + ' w-full" onclick="ERP.dpSave(\'' + id + '\')">حفظ العربون</button></div>', 2);
  };
  ERP.dpAcct = v => show('dp-notice-box', acctType(v) === 'bank');
  ERP.dpSave = function (id) {
    const r = ticketDeposit(id, { amount: $('dp-amt').value, acct: $('dp-acct').value, bankNotice: $('dp-notice').value });
    if (!r.ok) return showToast(r.error, 'error');
    closeModal(2); tkApply(r, id, 'تم تسجيل العربون');
  };

  // ---- التسليم والإغلاق ----
  let DV = null;
  ERP.tkDeliverForm = function (id) {
    const t = tk(id); if (!t) return;
    if (t.internal) {
      openModal('إنهاء إصلاح جهاز المحل', '<div class="space-y-3"><div class="' + ROW + ' text-xs">سيعود الجهاز إلى المخزون وتُضاف تكلفة الإصلاح (' + mc(round(partsCost(t) + num(t.labor)), BASE) + ') إلى تكلفته.</div><button class="' + BG + ' w-full" onclick="ERP.dvConfirm(\'' + id + '\')">إنهاء</button></div>', 2);
      DV = { id, internal: true }; return;
    }
    DV = { id, disc: num(t.discount), pm: 'cash', paid: 0, acct: 'daily', doc: 'invoice', cust: t.customerId || '', notice: '', rcv: 'self', rec: 'yes' };
    openModal('تسليم وإغلاق ' + tCode(t),
      '<div class="space-y-3"><div class="' + ROW + ' space-y-2 text-xs">' + fld('الخصم', '<input id="dv-disc" type="number" min="0" step="0.01" value="' + DV.disc + '" oninput="ERP.dvDisc(this.value)" class="' + IN + '">') + '<div id="dv-sum" class="space-y-1"></div></div>' +
      '<div id="dv-pay" class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة دفع المتبقي</label>' + seg('dv-pm', [['cash', 'نقد'], ['bank', 'بنكي'], ['partial', 'جزئي'], ['credit', 'آجل']], 'cash') + '<div id="dv-paid-box" class="hidden">' + fld('المدفوع الآن', '<input id="dv-paid" type="number" min="0" step="0.01" oninput="ERP.dvPaid(this.value)" class="' + IN + '">') + '</div><div id="dv-cust-box" class="hidden"><label class="' + LB + '">العميل (مطلوب للآجل / الجزئي)</label><div class="flex gap-2"><div class="flex-1" id="dv-cust-sel">' + sel('dv-cust', custOpts(), DV.cust, 'ERP.dvCust(this.value)') + '</div><button class="' + BD + '" onclick="ERP.dvNewCust()">+ جديد</button></div></div></div>' +
      '<div id="dv-acct-box" class="' + ROW + ' space-y-2"></div>' +
      '<div id="dv-doc" class="' + ROW + ' space-y-2"><label class="' + LB + '">المستند الذي يُنشأ عند الإغلاق</label>' + seg('dv-docs', [['invoice', 'فاتورة'], ['receipt', 'سند قبض']], 'invoice') + '</div>' +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">مَن استلم الجهاز؟</label>' + seg('dv-rcv', [['self', 'الزبون بنفسه'], ['other', 'شخص آخر']], 'self') + '<div id="dv-rcv-box" class="hidden grid grid-cols-2 gap-2">' + fld('اسم المستلِم *', '<input id="dv-rcv-name" class="' + IN + '">') + fld('رقم جواله', '<input id="dv-rcv-phone" inputmode="tel" class="' + IN + '">') + '</div><label class="' + LB + '">هل أحضر سند الاستلام الأصلي؟</label>' + seg('dv-rec', [['yes', 'نعم، أحضره'], ['no', 'لا']], 'yes') + '</div>' +
      '<button class="' + BG + ' w-full" onclick="ERP.dvConfirm(\'' + id + '\')">تأكيد التسليم</button></div>', 2);
    dvSum();
  };
  function dvCalc() {
    const t = tk(DV.id), gross = tGross(t), disc = Math.min(gross, round(DV.disc)), total = round(gross - disc), dep = tDeposits(t), due = round(total - dep);
    if (due > 0) { if (DV.pm === 'cash' || DV.pm === 'bank') DV.paid = due; else if (DV.pm === 'credit') DV.paid = 0; }
    return { gross, disc, total, dep, due };
  }
  function dvAcctUi(c) {
    const t = tk(DV.id), box = $('dv-acct-box'); if (!box) return;
    const needs = c.due < 0 || (c.due > 0 && DV.pm !== 'credit');
    if (!needs) { box.innerHTML = ''; box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const kind = c.due < 0 ? 'any' : DV.pm === 'bank' ? 'bank' : DV.pm === 'cash' ? 'cash' : 'any';
    const opts = acctOptsK(kind, t.cur);
    if (!opts.some(o => o[0] === DV.acct)) DV.acct = opts.length ? opts[0][0] : '';
    box.innerHTML = (opts.length ? fld(c.due < 0 ? 'الرد من حساب' : 'الاستلام في حساب', sel('dv-acct', opts, DV.acct, 'ERP.dvAcct(this.value)')) : '<div class="text-[11px] text-rose-300">لا يوجد حساب بنكي، أضفه من قسم الحسابات ← البنوك</div>') + '<div id="dv-notice-box" class="' + (acctType(DV.acct) === 'bank' ? '' : 'hidden') + '">' + fld('رقم الإشعار البنكي *', '<input id="dv-notice" value="' + E(DV.notice) + '" oninput="ERP.dvNotice(this.value)" class="' + IN + '">') + '</div>';
  }
  function dvSum() {
    const c = dvCalc(), t = tk(DV.id), m = n => mc(n, t.cur);
    setTxt('dv-sum', '<div class="flex justify-between"><span>المبلغ المتفق عليه + القطع</span><b>' + m(c.gross) + '</b></div><div class="flex justify-between"><span>الإجمالي بعد الخصم</span><b class="text-amber-300">' + m(c.total) + '</b></div><div class="flex justify-between"><span>العربون المستلم</span><b class="text-emerald-300">' + m(c.dep) + '</b></div><div class="flex justify-between text-sm"><span>' + (c.due >= 0 ? 'المتبقي على العميل' : 'يُرد للعميل') + '</span><b class="' + (c.due >= 0 ? 'text-rose-300' : 'text-sky-300') + '">' + m(Math.abs(c.due)) + '</b></div>');
    show('dv-pay', c.due > 0); show('dv-doc', c.total > 0);
    show('dv-paid-box', c.due > 0 && DV.pm === 'partial'); show('dv-cust-box', c.due > 0 && (DV.pm === 'partial' || DV.pm === 'credit'));
    dvAcctUi(c);
  }
  ERP.dvDisc = v => { DV.disc = Math.max(0, num(v)); dvSum(); };
  ERP.dv_pm = v => { DV.pm = v; segOn('dv-pm', v); dvSum(); };
  ERP.dvPaid = v => { DV.paid = num(v); };
  ERP.dvAcct = v => { DV.acct = v; show('dv-notice-box', acctType(v) === 'bank'); };
  ERP.dvNotice = v => { DV.notice = v; };
  ERP.dvCust = v => { DV.cust = v; };
  ERP.dvNewCust = () => { const t = tk(DV.id); quickCustomer(id => { DV.cust = id; $('dv-cust-sel').innerHTML = sel('dv-cust', custOpts(), id, 'ERP.dvCust(this.value)'); }); if ($('qc-name')) { $('qc-name').value = t.customerName; $('qc-phone').value = t.phone || ''; } };
  ERP.dv_docs = v => { DV.doc = v; segOn('dv-docs', v); };
  ERP.dv_rcv = v => { DV.rcv = v; segOn('dv-rcv', v); show('dv-rcv-box', v === 'other'); };
  ERP.dv_rec = v => { DV.rec = v; segOn('dv-rec', v); };
  ERP.dvConfirm = function (id) {
    if (saving) return;
    const t = tk(id);
    if (t.status !== 'جاهز للتسليم' && !confirm('حالة التذكرة "' + t.status + '" وليست "جاهز للتسليم". المتابعة بالتسليم؟')) return;
    let d = {};
    if (!DV.internal) {
      const rcv = { self: DV.rcv !== 'other', name: ($('dv-rcv-name') || {}).value || '', phone: ($('dv-rcv-phone') || {}).value || '', hasReceipt: DV.rec !== 'no' };
      if (!rcv.self && !rcv.name.trim()) return showToast('اكتب اسم الشخص المستلِم', 'error');
      if (!rcv.hasReceipt && !confirm('لم يُحضر المستلم سند الاستلام الأصلي. المتابعة بالتسليم؟')) return;
      const c = dvCalc();
      if (c.due < 0 && acctBalance(DV.acct, t.cur) < -c.due && !confirm('رصيد الحساب أقل من مبلغ الرد للعميل. المتابعة؟')) return;
      d = { discount: DV.disc, payMethod: c.due > 0 ? DV.pm : 'cash', paid: DV.paid, acct: DV.acct || 'cash', customerId: DV.cust, doc: DV.doc, bankNotice: DV.notice, receiver: rcv };
    }
    saving = true;
    try {
      const r = ticketDeliver(id, d);
      if (!r.ok) return showToast(r.error, 'error');
      saveState(); closeModal(2); renderAll();
      showToast(DV.internal ? 'تم إنهاء الإصلاح' : 'تم تسليم الجهاز وإغلاق التذكرة');
      const doc = r.doc && r.doc.doc;
      if (doc && doc.kind === 'invoice') ERP.showInvoice(doc.id);
      else if (doc && doc.kind === 'voucher') ERP.showVoucher(doc.id);
      else reopenTicket(id);
    } finally { saving = false; }
  };

  // ---- الإلغاء ----
  ERP.tkCancelForm = function (id) {
    const t = tk(id), dep = tDeposits(t);
    openModal('إلغاء التذكرة ' + tCode(t), '<div class="space-y-3"><div class="' + ROW + ' text-xs">ستُعاد القطع المسحوبة إلى المخزون.</div>' + fld('سبب الإلغاء', '<input id="cn-reason" class="' + IN + '">') +
      (dep > 0 && !t.internal ? '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">العربون (' + m(dep) + ')</label>' + seg('cn-ref', [['yes', 'رد العربون للعميل'], ['no', 'الاحتفاظ به كرسوم فحص']], 'yes') + '<div id="cn-acct">' + fld('الصرف من', sel('cn-acct-sel', acctOptsK('any', t.cur), (acctOptsK('any', t.cur)[0] || [''])[0])) + '</div></div>' : '') +
      '<button class="' + BR + ' w-full py-2.5" onclick="ERP.cnConfirm(\'' + id + '\')">تأكيد الإلغاء</button></div>', 2);
    CN = 'yes';
  };
  let CN = 'yes';
  ERP.cn_ref = v => { CN = v; segOn('cn-ref', v); show('cn-acct', v === 'yes'); };
  ERP.cnConfirm = function (id) {
    const t = tk(id), dep = tDeposits(t), refund = dep > 0 && !t.internal && CN === 'yes', acct = $('cn-acct-sel') ? $('cn-acct-sel').value : 'cash';
    if (refund && acct === 'cash' && acctBalance('cash') < dep && !confirm('رصيد الصندوق أقل من مبلغ العربون. المتابعة؟')) return;
    if (!confirm('تأكيد إلغاء التذكرة؟')) return;
    const r = ticketCancel(id, { reason: $('cn-reason').value, refundDeposit: refund, acct });
    if (!r.ok) return showToast(r.error, 'error');
    closeModal(2); tkApply(r, id, 'تم إلغاء التذكرة');
  };

  // ---- الطباعة والإشعار ----
  ERP.tkWa = function (id) {
    const t = tk(id); if (!t) return;
    const m = n => mc(n, t.cur);
    const rem = isClosed(t) ? (t.remaining || 0) : tkRem(t);
    waShare(STORE + '\nمرحباً ' + t.customerName + '\nتذكرة ' + tCode(t) + ' - ' + t.device + ' (' + t.service + ')\nالحالة: ' + t.status + '\nالإجمالي: ' + m(tTotal(t)) + ' | المدفوع: ' + m(tDeposits(t)) + ' | المتبقي: ' + m(rem) + '\n' + PHONES()[0], t.phone);
  };
  ERP.tkPrint = function (id) {
    const t = tk(id); if (!t) return;
    const m = n => mc(n, t.cur);
    const accList = ACCS.filter(a => t.accessories && t.accessories[a[0]]).map(a => a[1]).concat(t.accNote ? [t.accNote] : []);
    const bad = PRECHECK.filter(p => t.precheck && t.precheck[p]);
    printHtml(hdrHtml('إيصال استلام جهاز ' + tCode(t)) + '<div style="font-size:12px;line-height:1.9;padding-top:6px"><div>التاريخ: ' + t.date + ' ' + tstr(t.ts) + '</div><div>العميل: <b>' + E(t.customerName) + '</b> ' + E(t.phone) + '</div><div>الجهاز: <b>' + E(t.device) + '</b>' + (t.imei ? ' <span dir="ltr">' + E(t.imei) + '</span>' : '') + '</div><div>الخدمة: ' + E(t.service) + '</div><div>نوع العطل: ' + E(t.faultType || '-') + '</div><div>التفاصيل: ' + E(t.issue) + '</div>' + (t.bringer ? '<div>المُوصِل: ' + E(t.bringer) + ' ' + E(t.bringerPhone) + '</div>' : '') + '<div>الملحقات المستلمة: <b>' + (accList.length ? E(accList.join('، ')) : 'لا يوجد') + '</b></div><div>الفحص المبدئي: ' + (bad.length ? E(bad.join('، ')) + ' (معطل)' : 'لا أعطال مسجلة') + (t.precheckNote ? ' - ' + E(t.precheckNote) : '') + '</div>' + (t.dueDate ? '<div>موعد التسليم: ' + dueTxt(t) + '</div>' : '') + '<div>المبلغ المطلوب: ' + m(tTotal(t)) + ' • العربون: <b>' + m(tDeposits(t)) + '</b></div><div style="padding-top:10px">يُرجى إبراز هذا الإيصال عند الاستلام.</div><div style="padding-top:14px">توقيع العميل: ____________</div></div>');
  };

  // ================= التقارير (الواجهة) =================
  const bar = (label, v, max, cls) => '<div class="space-y-0.5"><div class="flex justify-between text-[11px]"><span>' + label + '</span><b>' + m(v) + '</b></div><div class="h-2 rounded-full bg-slate-800 overflow-hidden"><div class="h-2 rounded-full ' + cls + '" style="width:' + (max > 0 ? Math.max(2, Math.min(100, Math.abs(v) / max * 100)) : 0) + '%"></div></div></div>';
  function rpData() {
    const kind = ($('rp-range') || { value: 'month' }).value;
    const from = ($('rp-from') || {}).value || isoDay(Date.now()), to = ($('rp-to') || {}).value || isoDay(Date.now());
    const rg = rangeOf(kind, from, to);
    const labels = { today: 'اليوم', week: 'هذا الأسبوع', month: 'هذا الشهر', all: 'كل الفترات', custom: from + ' إلى ' + to };
    return { kind, label: labels[kind], r: report(rg), inv: inventoryReport(), debtors: state.customers.filter(c => c.debt > 0).sort((a, b) => b.debt - a.debt), creditors: state.suppliers.filter(s => s.balance > 0).sort((a, b) => b.balance - a.balance) };
  }
  function renderReports() {
    const el = $('rp-body'); if (!el) return;
    show('rp-custom', ($('rp-range') || { value: '' }).value === 'custom');
    const D = rpData(), r = D.r, I = D.inv, mx = Math.max(r.sales.rev, r.maint.rev, r.prog.rev, 1);
    const sumTotal = (a, f) => round(a.reduce((x, y) => x + f(y), 0));
    el.innerHTML =
      '<div class="grid grid-cols-2 gap-2">' + [['إجمالي الإيرادات', r.revenue, 'text-white'], ['الربح الإجمالي', r.grossProfit, 'text-emerald-300'], ['المصروفات', r.expenses.total, 'text-rose-300'], ['صافي الربح', r.net, r.net >= 0 ? 'text-amber-300' : 'text-rose-300']].map(c => '<div class="luxury-card rounded-2xl p-3"><div class="text-[11px] text-slate-400 font-bold">' + c[0] + '</div><div class="text-base font-black ' + c[2] + '">' + m(c[1]) + '</div></div>').join('') + '</div>' +
      '<div class="' + ROW + ' space-y-2"><div class="text-xs font-black text-white">الإيرادات حسب القسم (' + D.label + ')</div>' + bar('المبيعات (صافي المرتجعات)', r.sales.rev, mx, 'bg-emerald-500') + bar('الصيانة', r.maint.rev, mx, 'bg-sky-500') + bar('البرمجة', r.prog.rev, mx, 'bg-violet-500') + '</div>' +
      '<div class="' + ROW + ' overflow-x-auto"><table class="w-full text-[11px]"><tr class="text-slate-400 border-b border-white/20"><th class="text-right">القسم</th><th>العدد</th><th>الإيراد</th><th>التكلفة</th><th>الربح</th></tr>' +
      [['المبيعات', r.sales.count, r.sales.rev, r.sales.cost, r.sales.profit], ['الصيانة', r.maint.count, r.maint.rev, r.maint.cost, r.maint.profit], ['البرمجة', r.prog.count, r.prog.rev, r.prog.cost, r.prog.profit]].map(x => '<tr class="border-b border-white/10"><td class="py-1.5 font-bold text-white">' + x[0] + '</td><td class="text-center">' + x[1] + '</td><td class="text-center">' + m(x[2]) + '</td><td class="text-center text-rose-300">' + m(x[3]) + '</td><td class="text-center font-black text-emerald-300">' + m(x[4]) + '</td></tr>').join('') + '</table>' +
      '<div class="text-[10px] text-slate-400 pt-1">المبيعات: ' + r.sales.count + ' فاتورة، مرتجعات ' + m(r.sales.retTotal) + '. إيراد الصيانة والبرمجة يُحتسب عند تسليم التذكرة.' + ((state.sales || []).length ? ' مبيعات النظام القديم (' + state.sales.length + ' فاتورة) لا تدخل هذه التقارير.' : '') + '</div></div>' +
      '<div class="' + ROW + ' space-y-1.5"><div class="text-xs font-black text-white">المصروفات (' + m(r.expenses.total) + ')</div>' + (Object.keys(r.expenses.byCat).map(k => bar(E(k), r.expenses.byCat[k], r.expenses.total, 'bg-rose-500')).join('') || '<div class="text-[11px] text-slate-400">لا توجد مصروفات في الفترة</div>') + '</div>' +
      '<div class="' + ROW + ' text-xs space-y-1"><div class="font-black text-white">حركة النقد في الفترة</div><div class="flex justify-between"><span>سندات القبض</span><b class="text-emerald-300">' + m(r.receipts) + '</b></div><div class="flex justify-between"><span>سندات الصرف</span><b class="text-rose-300">' + m(r.payments) + '</b></div><div class="flex justify-between"><span>مشتريات الفترة (فواتير)</span><b>' + m(r.purchases) + '</b></div></div>' +
      '<div class="' + ROW + ' space-y-2"><div class="text-xs font-black text-white">جرد المخزون</div><div class="grid grid-cols-3 gap-2 text-center text-[11px]"><div class="bg-black/40 rounded-xl p-2"><div class="text-slate-400">الكمية</div><b class="text-white">' + I.totalQty + '</b></div><div class="bg-black/40 rounded-xl p-2"><div class="text-slate-400">بالتكلفة</div><b class="text-amber-300">' + (isAdmin() ? m(I.totalValue) : '•••') + '</b></div><div class="bg-black/40 rounded-xl p-2"><div class="text-slate-400">بالقطاعي</div><b class="text-emerald-300">' + m(I.totalRetail) + '</b></div></div>' +
      Object.keys(I.cats).map(k => '<div class="flex justify-between text-[11px]"><span>' + E(k) + ' (' + I.cats[k].qty + ')</span><b>' + (isAdmin() ? m(I.cats[k].value) : '•••') + '</b></div>').join('') +
      '<details><summary class="text-[11px] text-amber-300 cursor-pointer">تفاصيل الأصناف (' + I.rows.length + ')</summary><div class="pt-2 space-y-1">' + I.rows.map(x => '<div class="flex justify-between text-[11px] ' + (x.low ? 'text-rose-300' : 'text-slate-200') + '"><span>' + E(x.name) + (x.tracked ? ' (IMEI)' : '') + '</span><span>' + x.qty + ' × ' + (isAdmin() ? m(x.cost) : '•••') + '</span></div>').join('') + '</div></details></div>' +
      '<div class="' + ROW + ' space-y-1"><div class="text-xs font-black text-white">ذمم العملاء (' + m(sumTotal(D.debtors, c => c.debt)) + ')</div>' + (D.debtors.map(c => '<div class="flex justify-between text-[11px]"><span>' + E(c.name) + '</span><b class="text-rose-300">' + m(c.debt) + '</b></div>').join('') || '<div class="text-[11px] text-slate-400">لا توجد ذمم</div>') + '</div>' +
      '<div class="' + ROW + ' space-y-1"><div class="text-xs font-black text-white">مستحقات الموردين (' + m(sumTotal(D.creditors, s => s.balance)) + ')</div>' + (D.creditors.map(s => '<div class="flex justify-between text-[11px]"><span>' + E(s.name) + '</span><b class="text-rose-300">' + m(s.balance) + '</b></div>').join('') || '<div class="text-[11px] text-slate-400">لا توجد مستحقات</div>') + '</div>';
  }
  ERP.renderReports = renderReports;
  function rpText() {
    const D = rpData(), r = D.r;
    return STORE + '\nتقرير: ' + D.label + '\nالإيرادات: ' + m(r.revenue) + '\n- مبيعات: ' + m(r.sales.rev) + ' (ربح ' + m(r.sales.profit) + ')\n- صيانة: ' + m(r.maint.rev) + ' (ربح ' + m(r.maint.profit) + ')\n- برمجة: ' + m(r.prog.rev) + ' (ربح ' + m(r.prog.profit) + ')\nالمصروفات: ' + m(r.expenses.total) + '\nصافي الربح: ' + m(r.net) + '\nقيمة المخزون: ' + (isAdmin() ? m(D.inv.totalValue) : '-') + '\nذمم العملاء: ' + m(D.debtors.reduce((a, c) => a + c.debt, 0)) + '\nمستحقات الموردين: ' + m(D.creditors.reduce((a, s) => a + s.balance, 0));
  }
  ERP.rpShare = () => waShare(rpText(), '');
  ERP.rpPrint = function () {
    const D = rpData(), r = D.r, row = (a, b) => '<tr><td>' + a + '</td><td style="text-align:left"><b>' + b + '</b></td></tr>';
    printHtml(hdrHtml('تقرير: ' + D.label) + '<table style="width:100%;font-size:12px;line-height:1.9">' + row('مبيعات (صافي)', m(r.sales.rev)) + row('ربح المبيعات', m(r.sales.profit)) + row('إيراد الصيانة', m(r.maint.rev)) + row('ربح الصيانة', m(r.maint.profit)) + row('إيراد البرمجة', m(r.prog.rev)) + row('ربح البرمجة', m(r.prog.profit)) + row('الربح الإجمالي', m(r.grossProfit)) + row('المصروفات', m(r.expenses.total)) + row('صافي الربح', m(r.net)) + row('قيمة المخزون بالتكلفة', isAdmin() ? m(D.inv.totalValue) : '-') + row('ذمم العملاء', m(D.debtors.reduce((a, c) => a + c.debt, 0))) + row('مستحقات الموردين', m(D.creditors.reduce((a, s) => a + s.balance, 0))) + '</table>');
  };

  // ================= قسم الحسابات =================
  let HUB = null;
  const hubRedraw = () => { if (HUB) HUB(); renderAccounts(); };
  const TILES = [
    ['main', 'fa-vault', 'الصندوق الرئيسي'], ['daily', 'fa-cash-register', 'صندوق اليومية'], ['petty', 'fa-wallet', 'نثريات المحل'],
    ['banks', 'fa-building-columns', 'البنوك'], ['customers', 'fa-users', 'حسابات العملاء'], ['suppliers', 'fa-truck-field', 'حسابات الموردين'],
    ['employees', 'fa-user-tie', 'حسابات الموظفين'], ['rents', 'fa-house', 'الإيجارات'], ['expenses', 'fa-receipt', 'الخرج اليومي'],
    ['journal', 'fa-book', 'القيود اليومية'], ['vouchers', 'fa-file-invoice-dollar', 'سندات القبض والصرف'], ['reports', 'fa-chart-column', 'تقارير الحسابات']
  ];
  const curCards = fn => '<div class="grid grid-cols-3 gap-2">' + CUR_LIST.map(c => '<div class="bg-black/40 rounded-2xl p-2.5 text-center"><div class="text-[10px] text-slate-400 font-bold">' + CURS[c].name + '</div><div class="text-sm font-black ' + (fn(c) < 0 ? 'text-rose-300' : 'text-amber-300') + '">' + mc(fn(c), c) + '</div></div>').join('') + '</div>';
  function renderAccounts() {
    const ov = $('ac-over'); if (!ov) return;
    ov.innerHTML = '<div class="text-xs font-black text-white">إجمالي النقد والبنوك (كل الحسابات)</div>' + curCards(c => round(allAccts().reduce((a, x) => a + acctBalance(x.id, c), 0))) +
      '<div class="grid grid-cols-3 gap-2 text-center text-[11px]"><div class="bg-black/30 rounded-xl p-2"><div class="text-slate-400">ذمم العملاء</div><b class="text-rose-300">' + m(round(state.customers.reduce((a, c) => a + Math.max(0, c.debt), 0))) + '</b></div><div class="bg-black/30 rounded-xl p-2"><div class="text-slate-400">مستحقات الموردين</div><b class="text-rose-300">' + m(round(state.suppliers.reduce((a, s) => a + Math.max(0, s.balance), 0))) + '</b></div><div class="bg-black/30 rounded-xl p-2"><div class="text-slate-400">مستحقات الموظفين</div><b class="text-rose-300">' + m(round(state.employees.reduce((a, e) => a + Math.max(0, e.owed), 0))) + '</b></div></div><div class="text-[10px] text-slate-400">المبالغ المكافئة بالريال اليمني حسب أسعار الصرف الحالية</div>';
  }
  ERP.renderAccounts = renderAccounts;
  function ratesHtml() {
    return '<div class="text-xs font-black text-white">أسعار الصرف الحالية (مقابل الريال اليمني — العملة الأساسية)</div><div class="grid grid-cols-2 gap-2">' + ['USD', 'SAR'].map(c => fld('1 ' + CURS[c].name, '<input id="rt-' + c + '" type="number" min="0" step="any" value="' + (num(state.rates[c]) || '') + '" class="' + IN + '">')).join('') + '</div><button class="' + BD + ' w-full" onclick="ERP.saveRates()">حفظ أسعار الصرف</button><div class="text-[10px] text-slate-400">تُستخدم كقيم افتراضية في الفواتير والسندات ويمكن تغييرها في كل عملية.</div>';
  }
  ERP.saveRates = function () {
    ['USD', 'SAR'].forEach(c => { const v = num($('rt-' + c).value); if (v > 0) state.rates[c] = v; });
    state.customers.forEach(x => recalcParty('c', x.id)); state.suppliers.forEach(x => recalcParty('s', x.id)); state.employees.forEach(x => recalcParty('e', x.id));
    saveState(); renderAll(); showToast('تم حفظ أسعار الصرف');
  };
  ERP.accOpen = function (k) {
    if (k === 'main') return ERP.accScreen('cash');
    if (k === 'daily' || k === 'petty') return ERP.accScreen(k);
    if (k === 'banks') return ERP.banksScreen();
    if (k === 'employees') return ERP.empScreen();
    if (k === 'rents') return ERP.rentScreen();
    if (k === 'expenses') return ERP.expScreen();
    if (k === 'journal') return ERP.jrScreen();
    if (k === 'reports') return ERP.arScreen();
    openSection(k);
  };

  // ---- شاشة الصندوق (رئيسي / يومية / نثريات) ----
  let AS = { acct: 'cash', iso: '' };
  ERP.accScreen = function (acct) {
    AS = { acct, iso: isoDay(Date.now()) };
    HUB = drawAcct;
    openModal(E(acctName(acct)), '<div id="as-body" class="space-y-3"></div>');
    drawAcct();
  };
  ERP.asDate = v => { AS.iso = v || AS.iso; drawAcct(); };
  function drawAcct() {
    const el = $('as-body'); if (!el) return;
    const a = AS.acct, tp = acctType(a);
    const rows = state.cash.filter(k => k.acct === a && isoDay(k.ts) === AS.iso).sort((x, y) => x.ts - y.ts);
    const sums = CUR_LIST.map(c => daySummary(AS.iso, a, c)).filter(s => s.in || s.out || s.opening);
    el.innerHTML = '<div class="' + ROW + ' space-y-2"><div class="text-xs font-black text-white">الرصيد الحالي</div>' + curCards(c => acctBalance(a, c)) + '</div>' +
      '<div class="grid grid-cols-2 gap-2"><button class="bg-emerald-600 text-white font-black py-2.5 rounded-xl text-xs" onclick="ERP.openVoucher(\'in\',{acct:\'' + a + '\'})">+ سند قبض</button><button class="bg-rose-700 text-white font-black py-2.5 rounded-xl text-xs" onclick="ERP.openVoucher(\'out\',{acct:\'' + a + '\'})">+ سند صرف</button><button class="' + BD + '" onclick="ERP.trForm(\'' + a + '\')">⇄ تحويل / صرف عملة</button><button class="' + BD + '" onclick="ERP.stmtAcct(\'' + a + '\')">كشف حساب</button>' +
      (tp === 'daily' ? '<button class="' + BG + ' col-span-2" onclick="ERP.closeDayForm()">إغلاق اليومية وترحيل للرئيسي</button>' : '') + (tp === 'petty' ? '<button class="' + BG + ' col-span-2" onclick="ERP.expScreen(\'petty\')">صرف نثرية</button>' : '') + '</div>' +
      '<div class="flex gap-2 items-center"><button class="' + BD + '" onclick="ERP.asShift(-1)">›</button><input id="as-date" type="date" value="' + AS.iso + '" onchange="ERP.asDate(this.value)" class="' + IN + '"><button class="' + BD + '" onclick="ERP.asShift(1)">‹</button></div>' +
      (sums.length ? '<div class="' + ROW + ' space-y-1 text-[11px]">' + sums.map(s => '<div class="flex justify-between"><b class="text-white">' + CURS[s.cur].name + '</b><span>أول اليوم ' + mc(s.opening, s.cur) + ' • قبض ' + mc(s.in, s.cur) + ' • صرف ' + mc(s.out, s.cur) + ' • الرصيد <b class="text-amber-300">' + mc(s.closing, s.cur) + '</b></span></div>').join('') + '</div>' : '') +
      '<div class="text-xs font-black text-white">حركات اليوم (' + rows.length + ')</div><div class="space-y-1.5">' + (rows.map(k => '<div class="' + ROW + ' flex justify-between text-[11px]"><div><b class="text-white">' + E(k.cat) + '</b><div class="text-slate-400">' + E(k.note) + ' • ' + tstr(k.ts) + '</div></div><b class="' + (k.dir === 'in' ? 'text-emerald-300' : 'text-rose-300') + '">' + (k.dir === 'in' ? '+' : '-') + mc(k.amount, k.cur) + '</b></div>').join('') || empty('لا توجد حركات')) + '</div>' +
      (tp === 'daily' ? '<div class="text-xs font-black text-white pt-1">سجل إغلاق اليوميات</div><div class="space-y-1.5">' + (state.dayCloses.filter(c => c.acct === 'daily').sort((x, y) => y.ts - x.ts).slice(0, 10).map(c => '<div class="' + ROW + ' text-[11px]"><b class="text-white">' + c.day + '</b> ' + (c.moved ? '<span class="text-emerald-300">(رُحّلت للرئيسي)</span>' : '') + Object.keys(c.items).map(k => '<div>' + CURS[k].name + ': متوقع ' + mc(c.items[k].expected, k) + ' • معدود ' + mc(c.items[k].counted, k) + ' • فرق <b class="' + (c.items[k].diff === 0 ? 'text-emerald-300' : 'text-rose-300') + '">' + mc(c.items[k].diff, k) + '</b></div>').join('') + '</div>').join('') || empty('لا توجد يوميات مغلقة')) + '</div>' : '');
  }
  ERP.asShift = function (d) { const t = new Date(AS.iso + 'T00:00:00'); t.setDate(t.getDate() + d); AS.iso = isoDay(t.getTime()); drawAcct(); };

  // ---- إغلاق اليومية ----
  ERP.closeDayForm = function () {
    const iso = isoDay(Date.now());
    const sums = CUR_LIST.map(c => daySummary(iso, 'daily', c)).filter(s => s.closing !== 0 || s.in || s.out);
    if (!sums.length) return showToast('لا توجد حركات أو أرصدة في صندوق اليومية', 'error');
    openModal('إغلاق اليومية ' + iso, '<div class="space-y-3">' + sums.map(s => '<div class="' + ROW + ' space-y-1 text-xs"><div class="flex justify-between"><b class="text-white">' + CURS[s.cur].name + '</b><span>المتوقع <b class="text-amber-300">' + mc(s.closing, s.cur) + '</b></span></div>' + fld('المعدود فعلياً', '<input id="cd-' + s.cur + '" type="number" min="0" step="0.01" value="' + Math.max(0, s.closing) + '" class="' + IN + '">') + '</div>').join('') + '<label class="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" id="cd-move" checked> ترحيل المبالغ المعدودة إلى الصندوق الرئيسي</label>' + fld('ملاحظة', '<input id="cd-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.closeDay()">تأكيد الإغلاق</button></div>', 2);
  };
  ERP.closeDay = function () {
    const iso = isoDay(Date.now()), items = {}, move = $('cd-move').checked;
    const sums = CUR_LIST.map(c => daySummary(iso, 'daily', c)).filter(s => s.closing !== 0 || s.in || s.out);
    for (const s of sums) {
      const counted = round(num($('cd-' + s.cur).value));
      if (move && counted > 0 && s.cur !== BASE && !(rateNow(s.cur) > 0)) return showToast('حدّد سعر صرف ' + CURS[s.cur].name + ' من قسم الحسابات أولاً', 'error');
      items[s.cur] = { expected: s.closing, counted, diff: round(counted - s.closing) };
    }
    if (!confirm('تأكيد إغلاق اليومية؟' + (move ? '\nسيتم ترحيل المبالغ المعدودة إلى الصندوق الرئيسي.' : ''))) return;
    if (move) for (const c of Object.keys(items)) if (items[c].counted > 0) { const r = createTransfer({ from: 'daily', to: 'cash', amount: items[c].counted, cur: c, rate: c === BASE ? 1 : rateNow(c), note: 'ترحيل إغلاق يومية ' + iso }); if (!r.ok) return showToast(r.error, 'error'); }
    state.dayCloses = state.dayCloses.filter(x => !(x.acct === 'daily' && x.day === iso));
    state.dayCloses.push({ id: genId('dc'), day: iso, acct: 'daily', items, moved: move, note: $('cd-note').value, ts: Date.now(), user: curUser() });
    saveState(); closeModal(2); renderAll(); hubRedraw(); showToast('تم إغلاق اليومية');
  };

  // ---- تحويل بين الحسابات / صرف عملة ----
  ERP.trForm = function (from) {
    const T = { cur: BASE, rate: 1, toCur: BASE };
    window.__TR = T;
    const opts = allAccts().map(a => [a.id, a.name]);
    openModal('تحويل بين الحسابات', '<div class="space-y-3"><div class="grid grid-cols-2 gap-2">' + fld('من حساب', sel('tr-from', opts, from)) + fld('إلى حساب', sel('tr-to', opts, from === 'cash' ? 'daily' : 'cash')) + '</div><div class="' + ROW + '">' + curRow('tr', T, 'trCur') + '</div>' + fld('المبلغ المحوَّل', '<input id="tr-amt" type="number" min="0" step="0.01" class="' + IN + '">') +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">استلام بعملة مختلفة (صرف عملة)</label>' + sel('tr-tocur', CUR_LIST.map(c => [c, CURS[c].name]), BASE, 'ERP.trToCur(this.value)') + '<div id="tr-ex" class="hidden grid grid-cols-2 gap-2">' + fld('المبلغ المستلم', '<input id="tr-toamt" type="number" min="0" step="0.01" class="' + IN + '">') + fld('سعر صرف العملة المستلمة', '<input id="tr-torate" type="number" min="0" step="any" class="' + IN + '">') + '</div></div>' +
      fld('رقم الإشعار البنكي (إن وُجد)', '<input id="tr-notice" class="' + IN + '">') + fld('ملاحظة', '<input id="tr-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.trSave()">تنفيذ التحويل</button></div>', 2);
  };
  ERP.trCur = v => { const T = window.__TR; T.cur = v; T.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('tr', T); };
  ERP.trCurRate = v => { window.__TR.rate = num(v); };
  ERP.trToCur = v => { const T = window.__TR; T.toCur = v; show('tr-ex', v !== T.cur); if (v !== T.cur && v !== BASE) $('tr-torate').value = num(state.rates[v]) || ''; if (v === BASE) $('tr-torate').value = 1; };
  ERP.trSave = function () {
    const T = window.__TR, from = $('tr-from').value, amount = num($('tr-amt').value);
    if (acctBalance(from, T.cur) < amount && !confirm('رصيد ' + acctName(from) + ' (' + mc(acctBalance(from, T.cur), T.cur) + ') أقل من المبلغ. المتابعة؟')) return;
    const r = createTransfer({ from, to: $('tr-to').value, amount, cur: T.cur, rate: T.rate, toCur: $('tr-tocur').value, toAmount: $('tr-toamt').value, toRate: $('tr-torate').value, bankNotice: $('tr-notice').value, note: $('tr-note').value });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); closeModal(2); renderAll(); hubRedraw(); showToast('تم التحويل' + (r.doc.fxDiff ? ' • فرق الصرف ' + m(r.doc.fxDiff) + ' ر.ي' : ''));
  };

  // ---- كشف حساب نقدي ----
  let ST = null;
  ERP.stmtAcct = function (acct) { ST = { acct, cur: BASE, range: 'month' }; openModal('كشف حساب: ' + E(acctName(acct)), '<div id="st-body" class="space-y-3"></div>', 2); drawStmt(); };
  function drawStmt() {
    const rg = rangeOf(ST.range, ST.from || isoDay(Date.now()), ST.to || isoDay(Date.now()));
    const r = acctStatement(ST.acct, ST.cur, rg);
    $('st-body').innerHTML = '<div class="grid grid-cols-2 gap-2">' + sel('st-cur', CUR_LIST.map(c => [c, CURS[c].name]), ST.cur, 'ERP.stCur(this.value)') + sel('st-range', [['today', 'اليوم'], ['week', 'هذا الأسبوع'], ['month', 'هذا الشهر'], ['all', 'الكل']], ST.range, 'ERP.stRange(this.value)') + '</div><div class="' + ROW + ' grid grid-cols-4 gap-1 text-center text-[11px]"><div><div class="text-slate-400">افتتاحي</div><b>' + mc(r.opening, ST.cur) + '</b></div><div><div class="text-slate-400">قبض</div><b class="text-emerald-300">' + mc(r.totalIn, ST.cur) + '</b></div><div><div class="text-slate-400">صرف</div><b class="text-rose-300">' + mc(r.totalOut, ST.cur) + '</b></div><div><div class="text-slate-400">ختامي</div><b class="text-amber-300">' + mc(r.closing, ST.cur) + '</b></div></div><div class="overflow-x-auto"><table class="w-full text-[11px] text-slate-200"><tr class="text-slate-400 border-b border-white/20"><th class="text-right">التاريخ</th><th class="text-right">البيان</th><th>قبض</th><th>صرف</th><th>الرصيد</th></tr>' + (r.rows.map(x => '<tr class="border-b border-white/10"><td class="py-1.5">' + dstr(x.ts) + '</td><td>' + E(x.cat) + '<div class="text-[10px] text-slate-400">' + E(x.note) + '</div></td><td class="text-center text-emerald-300">' + (x.in ? fmt(x.in) : '') + '</td><td class="text-center text-rose-300">' + (x.out ? fmt(x.out) : '') + '</td><td class="text-center font-black text-amber-300">' + fmt(x.bal) + '</td></tr>').join('') || '<tr><td colspan="5">' + empty('لا توجد حركات') + '</td></tr>') + '</table></div>';
  }
  ERP.stCur = v => { ST.cur = v; drawStmt(); };
  ERP.stRange = v => { ST.range = v; drawStmt(); };

  // ---- البنوك والمحافظ ----
  let BKT = 'bank';
  ERP.banksScreen = function () { HUB = drawBanks; openModal('البنوك', '<div id="bk-body" class="space-y-3"></div>'); drawBanks(); };
  function drawBanks() {
    const el = $('bk-body'); if (!el) return;
    const list = state.wallets;
    el.innerHTML = '<div class="' + ROW + ' space-y-2"><div class="text-xs font-black text-white">إضافة حساب بنكي</div><div class="grid grid-cols-2 gap-2">' + fld('الاسم *', '<input id="bk-name" class="' + IN + '" placeholder="مثال: الكريمي - ريال يمني">') + fld('اسم البنك / الجهة', '<input id="bk-bank" class="' + IN + '">') + fld('رقم الحساب', '<input id="bk-no" class="' + IN + '">') + '<div class="flex items-end"><button class="' + BG + ' w-full" onclick="ERP.addBank()">إضافة</button></div></div></div>' +
      (list.length ? list.map(w => '<div class="' + ROW + ' space-y-2"><div class="flex justify-between"><div><b class="text-sm text-white">' + E(w.name) + '</b><div class="text-[11px] text-slate-400">' + ACCT_TYPE_NAME[w.type || 'bank'] + (w.bank ? ' • ' + E(w.bank) : '') + (w.no ? ' • ' + E(w.no) : '') + '</div></div></div>' + curCards(c => acctBalance(w.id, c)) + '<div class="grid grid-cols-3 gap-1.5"><button class="' + BD + '" onclick="ERP.stmtAcct(\'' + w.id + '\')">كشف</button><button class="' + BD + '" onclick="ERP.trForm(\'' + w.id + '\')">تحويل</button><button class="' + BD + '" onclick="ERP.editBank(\'' + w.id + '\')">تعديل</button></div></div>').join('') : empty('لا توجد حسابات بنكية. أضف حساباتك البنكية من الأعلى'));
  }
  ERP.bk_type = v => { BKT = v; segOn('bk-type', v); };
  ERP.addBank = function () {
    const name = $('bk-name').value.trim(); if (!name) return showToast('اسم الحساب مطلوب', 'error');
    if (state.wallets.some(w => w.name === name) || FIXED_ACCTS.some(w => w.name === name)) return showToast('الاسم مستخدم', 'error');
    state.wallets.push({ id: genId('w'), name, type: 'bank', bank: $('bk-bank').value.trim(), no: $('bk-no').value.trim(), balance: 0 });
    saveState(); renderAll(); hubRedraw(); showToast('تمت الإضافة. أضف الرصيد الافتتاحي بسند قبض');
  };
  ERP.editBank = function (id) {
    const w = state.wallets.find(x => x.id === id); if (!w) return;
    openModal('تعديل حساب', '<div class="space-y-3">' + fld('الاسم', '<input id="eb-name" value="' + E(w.name) + '" class="' + IN + '">') + fld('اسم البنك', '<input id="eb-bank" value="' + E(w.bank || '') + '" class="' + IN + '">') + fld('رقم الحساب', '<input id="eb-no" value="' + E(w.no || '') + '" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.saveBank(\'' + id + '\')">حفظ</button></div>', 2);
  };
  ERP.saveBank = function (id) {
    const w = state.wallets.find(x => x.id === id); const n = $('eb-name').value.trim(); if (!n) return showToast('الاسم مطلوب', 'error');
    w.name = n; w.bank = $('eb-bank').value.trim(); w.no = $('eb-no').value.trim(); saveState(); closeModal(2); renderAll(); hubRedraw();
  };

  // ---- الموظفون ----
  ERP.empScreen = function () { HUB = drawEmp; openModal('حسابات الموظفين', '<div id="em-body" class="space-y-3"></div>'); drawEmp(); };
  function drawEmp() {
    const el = $('em-body'); if (!el) return;
    el.innerHTML = '<div class="' + ROW + ' space-y-2"><div class="text-xs font-black text-white">إضافة موظف</div><div class="grid grid-cols-2 gap-2">' + fld('الاسم *', '<input id="em-name" class="' + IN + '">') + fld('الوظيفة', '<input id="em-job" class="' + IN + '">') + fld('الجوال', '<input id="em-phone" inputmode="tel" class="' + IN + '">') + fld('الراتب الشهري', '<input id="em-sal" type="number" min="0" step="0.01" class="' + IN + '">') + fld('عملة الراتب', sel('em-cur', CUR_LIST.map(c => [c, CURS[c].name]), BASE)) + '<div class="flex items-end"><button class="' + BG + ' w-full" onclick="ERP.addEmp()">إضافة</button></div></div></div>' +
      (state.employees.length ? state.employees.map(e => '<div class="' + ROW + ' space-y-2 text-xs"><div class="flex justify-between"><div><b class="text-sm text-white">' + E(e.name) + '</b><div class="text-slate-400">' + E(e.job || '') + ' • راتب ' + mc(e.salary, e.cur) + '</div></div><div class="text-left"><div class="text-[10px] text-slate-400">المستحق له</div><b class="' + (e.owed > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + balHtml(e.bals, e.owed) + '</b></div></div><div class="grid grid-cols-3 gap-1.5"><button class="' + BD + '" onclick="ERP.accrualForm(\'' + e.id + '\')">احتساب راتب</button><button class="' + BD + '" onclick="ERP.empPayForm(\'' + e.id + '\')">صرف / سلفة</button><button class="' + BD + '" onclick="ERP.showStatement(\'e\',\'' + e.id + '\')">كشف حساب</button></div></div>').join('') : empty('لا يوجد موظفون'));
  }
  ERP.addEmp = function () {
    const r = addEmployee({ name: $('em-name').value, job: $('em-job').value, phone: $('em-phone').value, salary: $('em-sal').value, cur: $('em-cur').value });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); renderAll(); hubRedraw(); showToast('تمت إضافة الموظف');
  };
  ERP.accrualForm = function (id) {
    const e = emp(id); const D = { cur: e.cur, rate: e.cur === BASE ? 1 : (num(state.rates[e.cur]) || '') }; window.__AC = D;
    openModal('احتساب راتب: ' + E(e.name), '<div class="space-y-3"><div class="' + ROW + '">' + curRow('ac', D, 'acCur') + '</div>' + fld('الشهر', '<input id="ac-month" type="month" value="' + isoDay(Date.now()).slice(0, 7) + '" class="' + IN + '">') + fld('المبلغ', '<input id="ac-amt" type="number" min="0" step="0.01" value="' + e.salary + '" class="' + IN + '">') + '<div class="text-[11px] text-slate-400">يُسجَّل مصروف رواتب ويُضاف المبلغ لحساب الموظف، ثم يُصرف لاحقاً بسند.</div><button class="' + BG + ' w-full" onclick="ERP.accrualSave(\'' + id + '\')">احتساب</button></div>', 2);
  };
  ERP.acCur = v => { const D = window.__AC; D.cur = v; D.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('ac', D); };
  ERP.acCurRate = v => { window.__AC.rate = num(v); };
  ERP.accrualSave = function (id) {
    const D = window.__AC; const r = accrueSalary({ empId: id, amount: $('ac-amt').value, month: $('ac-month').value, cur: D.cur, rate: D.rate });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); closeModal(2); renderAll(); hubRedraw(); showToast('تم احتساب الراتب');
  };
  ERP.empPayForm = function (id) {
    const e = emp(id); const D = { cur: e.cur, rate: e.cur === BASE ? 1 : (num(state.rates[e.cur]) || ''), acct: 'daily', kind: 'salary', notice: '' }; window.__EP = D;
    openModal('صرف لـ ' + E(e.name), '<div class="space-y-3">' + seg('ep-kind', [['salary', 'راتب'], ['advance', 'سلفة'], ['settle', 'تسوية مستحق']], 'salary') + '<div class="' + ROW + '">' + curRow('ep', D, 'epCur') + '</div>' + fld('المبلغ', '<input id="ep-amt" type="number" min="0" step="0.01" class="' + IN + '">') + '<div id="ep-acct-box"></div><div id="ep-notice-box" class="hidden">' + fld('رقم الإشعار البنكي *', '<input id="ep-notice" oninput="ERP.epNotice(this.value)" class="' + IN + '">') + '</div><div class="text-[11px] text-slate-400">«راتب»: يُسجَّل كمصروف ويُصرف فوراً. «سلفة»: تُخصم لاحقاً. «تسوية»: سداد مستحق محتسب سابقاً.</div><button class="' + BG + ' w-full" onclick="ERP.epSave(\'' + id + '\')">تنفيذ الصرف</button></div>', 2);
    epAcctUi();
  };
  function epAcctUi() { const D = window.__EP, opts = acctOptsK('any', D.cur); if (!opts.some(o => o[0] === D.acct)) D.acct = opts[0][0]; setTxt('ep-acct-box', fld('الصرف من حساب', sel('ep-acct', opts, D.acct, 'ERP.epAcct(this.value)'))); show('ep-notice-box', acctType(D.acct) === 'bank'); }
  ERP.ep_kind = v => { window.__EP.kind = v; segOn('ep-kind', v); };
  ERP.epAcct = v => { window.__EP.acct = v; show('ep-notice-box', acctType(v) === 'bank'); };
  ERP.epNotice = v => { window.__EP.notice = v; };
  ERP.epCur = v => { const D = window.__EP; D.cur = v; D.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('ep', D); epAcctUi(); };
  ERP.epCurRate = v => { window.__EP.rate = num(v); };
  ERP.epSave = function (id) {
    const D = window.__EP, amount = num($('ep-amt').value);
    if (amount > acctBalance(D.acct, D.cur) && !confirm('رصيد الحساب أقل من المبلغ. المتابعة؟')) return;
    const r = employeePay({ empId: id, kind: D.kind, amount, cur: D.cur, rate: D.rate, acct: D.acct, bankNotice: D.notice });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); closeModal(2); renderAll(); hubRedraw(); showToast('تم الصرف');
  };

  // ---- الإيجارات ----
  ERP.rentScreen = function () { HUB = drawRents; openModal('الإيجارات', '<div id="rn-body" class="space-y-3"></div>'); drawRents(); };
  function drawRents() {
    const el = $('rn-body'); if (!el) return;
    const month = isoDay(Date.now()).slice(0, 7), day = new Date().getDate();
    el.innerHTML = '<div class="' + ROW + ' space-y-2"><div class="text-xs font-black text-white">إضافة إيجار</div><div class="grid grid-cols-2 gap-2">' + fld('الاسم *', '<input id="rn-name" class="' + IN + '" placeholder="إيجار المحل">') + fld('المبلغ الشهري *', '<input id="rn-amt" type="number" min="0" step="0.01" class="' + IN + '">') + fld('العملة', sel('rn-cur', CUR_LIST.map(c => [c, CURS[c].name]), BASE)) + fld('يوم الاستحقاق', '<input id="rn-day" type="number" min="1" max="31" value="1" class="' + IN + '">') + '</div><button class="' + BG + ' w-full" onclick="ERP.addRentUi()">إضافة</button></div>' +
      (state.rents.length ? state.rents.map(r => { const paid = r.payments.some(p => p.month === month), late = !paid && day > r.dueDay; return '<div class="' + ROW + ' space-y-2 text-xs"><div class="flex justify-between"><div><b class="text-sm text-white">' + E(r.name) + '</b><div class="text-slate-400">' + mc(r.amount, r.cur) + ' • يستحق يوم ' + r.dueDay + '</div></div><span class="px-2 py-1 rounded-full text-[10px] font-extrabold ' + (paid ? 'bg-emerald-500/20 text-emerald-300' : late ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300') + '">' + (paid ? 'مسدد هذا الشهر' : late ? 'متأخر' : 'مستحق') + '</span></div><div class="text-[11px] text-slate-400">آخر سداد: ' + (r.payments.length ? r.payments[r.payments.length - 1].month : '—') + '</div><button class="' + BD + ' w-full" onclick="ERP.rentPayForm(\'' + r.id + '\')">سداد إيجار</button></div>'; }).join('') : empty('لا توجد إيجارات'));
  }
  ERP.addRentUi = function () {
    const r = addRent({ name: $('rn-name').value, amount: $('rn-amt').value, cur: $('rn-cur').value, dueDay: $('rn-day').value });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); hubRedraw(); showToast('تمت الإضافة');
  };
  ERP.rentPayForm = function (id) {
    const r = state.rents.find(x => x.id === id); const D = { cur: r.cur, rate: r.cur === BASE ? 1 : (num(state.rates[r.cur]) || ''), acct: 'cash', notice: '' }; window.__RP = D;
    openModal('سداد: ' + E(r.name), '<div class="space-y-3"><div class="' + ROW + '">' + curRow('rp', D, 'rpCur') + '</div>' + fld('الشهر', '<input id="rp-month" type="month" value="' + isoDay(Date.now()).slice(0, 7) + '" class="' + IN + '">') + fld('المبلغ', '<input id="rp-amt" type="number" min="0" step="0.01" value="' + r.amount + '" class="' + IN + '">') + '<div id="rp-acct-box"></div><div id="rp-notice-box" class="hidden">' + fld('رقم الإشعار البنكي *', '<input id="rp-notice" oninput="ERP.rpNoticeCh(this.value)" class="' + IN + '">') + '</div><button class="' + BG + ' w-full" onclick="ERP.rentPaySave(\'' + id + '\')">سداد</button></div>', 2);
    rpAcctUi();
  };
  function rpAcctUi() { const D = window.__RP, opts = acctOptsK('any', D.cur); if (!opts.some(o => o[0] === D.acct)) D.acct = opts[0][0]; setTxt('rp-acct-box', fld('الدفع من حساب', sel('rp-acct', opts, D.acct, 'ERP.rpAcctCh(this.value)'))); show('rp-notice-box', acctType(D.acct) === 'bank'); }
  ERP.rpAcctCh = v => { window.__RP.acct = v; show('rp-notice-box', acctType(v) === 'bank'); };
  ERP.rpNoticeCh = v => { window.__RP.notice = v; };
  ERP.rpCur = v => { const D = window.__RP; D.cur = v; D.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('rp', D); rpAcctUi(); };
  ERP.rpCurRate = v => { window.__RP.rate = num(v); };
  ERP.rentPaySave = function (id) {
    const D = window.__RP, amount = num($('rp-amt').value);
    if (amount > acctBalance(D.acct, D.cur) && !confirm('رصيد الحساب أقل من المبلغ. المتابعة؟')) return;
    const r = payRent({ rentId: id, month: $('rp-month').value, amount, cur: D.cur, rate: D.rate, acct: D.acct, bankNotice: D.notice });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); closeModal(2); renderAll(); hubRedraw(); showToast('تم سداد الإيجار');
  };

  // ---- الخرج اليومي ----
  let EX = null;
  ERP.expScreen = function (acct) {
    EX = { iso: isoDay(Date.now()), cur: BASE, rate: 1, acct: acct || 'daily', notice: '' };
    HUB = drawExp;
    openModal(acct === 'petty' ? 'صرف نثرية' : 'الخرج اليومي', '<div id="ex-body" class="space-y-3"></div>');
    drawExp();
  };
  function exAcctUi() {
    const opts = acctOptsK('any', EX.cur); if (!opts.some(o => o[0] === EX.acct)) EX.acct = opts[0][0];
    setTxt('ex-acct-box', fld('الصرف من حساب', sel('ex-acct', opts, EX.acct, 'ERP.exAcct(this.value)')));
    show('ex-notice-box', acctType(EX.acct) === 'bank');
  }
  ERP.exAcct = v => { EX.acct = v; show('ex-notice-box', acctType(v) === 'bank'); };
  ERP.exNotice = v => { EX.notice = v; };
  ERP.exCur = v => { EX.cur = v; EX.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('ex', EX); exAcctUi(); };
  ERP.exCurRate = v => { EX.rate = num(v); };
  ERP.exDate = v => { EX.iso = v || EX.iso; drawExpList(); };
  function drawExp() {
    const el = $('ex-body'); if (!el) return;
    el.innerHTML = '<div class="' + ROW + ' space-y-2">' + fld('بند المصروف *', '<input id="ex-cat" list="ex-cats" class="' + IN + '" placeholder="كهرباء، مواصلات، ضيافة..."><datalist id="ex-cats">' + EXP_CATS.map(c => '<option value="' + c + '">').join('') + '</datalist>') + '<div class="grid grid-cols-2 gap-2"><div class="col-span-2">' + curRow('ex', EX, 'exCur') + '</div>' + fld('المبلغ *', '<input id="ex-amt" type="number" min="0" step="0.01" class="' + IN + '">') + fld('ملاحظة', '<input id="ex-note" class="' + IN + '">') + '</div><div id="ex-acct-box"></div><div id="ex-notice-box" class="hidden">' + fld('رقم الإشعار البنكي *', '<input id="ex-notice" oninput="ERP.exNotice(this.value)" class="' + IN + '">') + '</div><button class="' + BG + ' w-full" onclick="ERP.exSave()">تسجيل المصروف</button></div>' +
      '<div class="flex gap-2 items-center"><input id="ex-date" type="date" value="' + EX.iso + '" onchange="ERP.exDate(this.value)" class="' + IN + '"></div><div id="ex-list" class="space-y-2"></div>';
    exAcctUi(); drawExpList();
  }
  function drawExpList() {
    const el = $('ex-list'); if (!el) return;
    const list = state.vouchers.filter(v => v.type === 'out' && v.party === 'expense' && isoDay(v.ts) === EX.iso);
    const tot = {}; list.forEach(v => { tot[v.cur || BASE] = round((tot[v.cur || BASE] || 0) + v.amount); });
    el.innerHTML = '<div class="' + ROW + ' text-xs flex flex-wrap gap-x-4 gap-y-1"><b class="text-white">إجمالي اليوم:</b>' + (Object.keys(tot).map(c => '<b class="text-rose-300">' + mc(tot[c], c) + '</b>').join('') || '<span class="text-slate-400">لا مصروفات</span>') + '</div>' + list.map(v => '<button class="w-full text-right ' + ROW + ' flex justify-between text-[11px]" onclick="ERP.showVoucher(\'' + v.id + '\')"><div><b class="text-white">' + E(v.category) + '</b><div class="text-slate-400">' + E(v.note) + ' • ' + E(acctName(v.acct)) + ' • ' + tstr(v.ts) + '</div></div><b class="text-rose-300">' + mc(v.amount, v.cur) + '</b></button>').join('');
  }
  ERP.exSave = function () {
    if (saving) return;
    const amount = num($('ex-amt').value);
    if (amount > acctBalance(EX.acct, EX.cur) && !confirm('رصيد ' + acctName(EX.acct) + ' (' + mc(acctBalance(EX.acct, EX.cur), EX.cur) + ') أقل من المبلغ. المتابعة؟')) return;
    const r = createVoucher({ type: 'out', party: 'expense', category: $('ex-cat').value, amount, cur: EX.cur, rate: EX.rate, acct: EX.acct, bankNotice: EX.notice, note: $('ex-note').value });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); renderAll(); showToast('تم تسجيل المصروف'); $('ex-amt').value = ''; $('ex-note').value = ''; $('ex-cat').value = ''; drawExpList();
  };

  // ---- القيود اليومية ----
  let JR = null;
  ERP.jrScreen = function () { JR = { iso: isoDay(Date.now()) }; HUB = drawJr; openModal('القيود اليومية', '<div id="jr-body" class="space-y-3"></div>'); drawJr(); };
  ERP.jrDate = v => { JR.iso = v || JR.iso; drawJr(); };
  function drawJr() {
    const el = $('jr-body'); if (!el) return;
    const rows = dailyJournal(JR.iso);
    el.innerHTML = '<div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.jlForm()">+ قيد يدوي</button><button class="' + BD + '" onclick="ERP.trForm(\'cash\')">⇄ قيد تحويل</button></div><input id="jr-date" type="date" value="' + JR.iso + '" onchange="ERP.jrDate(this.value)" class="' + IN + '">' +
      '<div class="text-xs text-slate-400">عدد القيود: ' + rows.length + ' — كل عملية في النظام تظهر هنا كقيد مدين/دائن</div>' +
      (rows.map((r, i) => '<div class="' + ROW + ' text-[11px] space-y-0.5"><div class="flex justify-between"><b class="text-white">' + (i + 1) + '. ' + E(r.desc) + '</b><b class="text-amber-300">' + mc(r.amount, r.cur) + '</b></div><div class="text-slate-300">من ح/ <b class="text-emerald-300">' + E(r.dr) + '</b> إلى ح/ <b class="text-rose-300">' + E(r.cr) + '</b></div><div class="text-slate-500">' + tstr(r.ts) + (r.ref ? ' • ' + E(r.ref) : '') + (r.extra ? ' • ' + E(r.extra) : '') + '</div></div>').join('') || empty('لا توجد قيود في هذا اليوم'));
  }
  function legHtml(p) {
    const types = Object.keys(LEG_T).filter(k => !(p === 'd' && k === 'income') && !(p === 'c' && k === 'expense')).map(k => [k, LEG_T[k]]);
    return '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">' + (p === 'd' ? 'الطرف المدين (مستلِم / يزداد)' : 'الطرف الدائن (دافع / ينقص)') + '</label>' + sel('jl-' + p + '-t', types, types[0][0], 'ERP.jlType(\'' + p + '\',this.value)') + '<div id="jl-' + p + '-box"></div></div>';
  }
  function legFill(p, t) {
    const id = 'jl-' + p + '-id';
    const html = t === 'acct' ? sel(id, allAccts().map(a => [a.id, a.name]), 'cash') : t === 'customer' ? sel(id, custOpts(), '') : t === 'supplier' ? sel(id, suppOpts(), '') : t === 'employee' ? sel(id, [['', '— اختر موظفاً —']].concat(state.employees.map(e => [e.id, e.name])), '') : '<input id="jl-' + p + '-cat" list="jl-cats" class="' + IN + '" placeholder="' + (t === 'expense' ? 'بند المصروف' : 'بند الإيراد') + '"><datalist id="jl-cats">' + (t === 'expense' ? EXP_CATS : ['رسوم خدمات', 'إيراد آخر', 'عمولات']).map(c => '<option value="' + c + '">').join('') + '</datalist>';
    setTxt('jl-' + p + '-box', html);
  }
  ERP.jlType = (p, v) => legFill(p, v);
  ERP.jlForm = function () {
    const D = { cur: BASE, rate: 1 }; window.__JL = D;
    openModal('قيد يومية يدوي', '<div class="space-y-3">' + legHtml('d') + legHtml('c') + '<div class="' + ROW + '">' + curRow('jl', D, 'jlCur') + '</div>' + fld('المبلغ', '<input id="jl-amt" type="number" min="0" step="0.01" class="' + IN + '">') + fld('البيان', '<input id="jl-note" class="' + IN + '">') + '<div class="text-[11px] text-slate-400">الصندوق/البنك المدين يزداد رصيده، والدائن ينقص. العميل المدين يزداد عليه، والمورد/الموظف المدين ينقص مستحقه.</div><button class="' + BG + ' w-full" onclick="ERP.jlSave()">حفظ القيد</button></div>', 2);
    legFill('d', 'acct'); legFill('c', 'acct'); $('jl-c-id').value = 'daily';
  };
  ERP.jlCur = v => { const D = window.__JL; D.cur = v; D.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi('jl', D); };
  ERP.jlCurRate = v => { window.__JL.rate = num(v); };
  function legRead(p) { const t = $('jl-' + p + '-t').value; return { t, id: $('jl-' + p + '-id') ? $('jl-' + p + '-id').value : '', cat: $('jl-' + p + '-cat') ? $('jl-' + p + '-cat').value : '' }; }
  ERP.jlSave = function () {
    const D = window.__JL;
    const r = createJournal({ debit: legRead('d'), credit: legRead('c'), amount: $('jl-amt').value, cur: D.cur, rate: D.rate, note: $('jl-note').value });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); closeModal(2); renderAll(); hubRedraw(); showToast('تم حفظ القيد J-' + r.doc.no);
  };

  // ---- تقارير الحسابات ----
  let AR = null;
  const tblScreen = d => '<div class="text-xs font-black text-white">' + E(d.title) + '</div><div class="overflow-x-auto"><table class="w-full text-[11px] text-slate-200"><tr class="text-slate-400 border-b border-white/20">' + d.head.map((h, i) => '<th class="' + (i === 0 ? 'text-right' : '') + ' py-1">' + h + '</th>').join('') + '</tr>' + d.rows.map(r => r.sec ? '<tr><td colspan="' + d.head.length + '" class="pt-3 pb-1 font-black text-amber-300">' + E(r.sec) + '</td></tr>' : '<tr class="border-b border-white/10">' + r.map((c, i) => '<td class="py-1.5 ' + (i ? 'text-center' : '') + '">' + c + '</td>').join('') + '</tr>').join('') + (d.foot ? '<tr class="font-black text-amber-300">' + d.foot.map((c, i) => '<td class="py-1.5 ' + (i ? 'text-center' : '') + '">' + c + '</td>').join('') + '</tr>' : '') + '</table></div>';
  const tblPrint = d => '<table style="width:100%;border-collapse:collapse;font-size:10px"><tr style="border-bottom:1px solid #999">' + d.head.map(h => '<th style="text-align:right">' + h + '</th>').join('') + '</tr>' + d.rows.map(r => r.sec ? '<tr><td colspan="' + d.head.length + '" style="padding-top:6px"><b>' + E(r.sec) + '</b></td></tr>' : '<tr style="border-bottom:1px solid #ddd">' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + (d.foot ? '<tr style="font-weight:900">' + d.foot.map(c => '<td>' + c + '</td>').join('') + '</tr>' : '') + '</table>';
  const tblText = d => d.title + '\n' + d.rows.map(r => r.sec ? '— ' + r.sec : r.join(' | ')).join('\n') + (d.foot ? '\n' + d.foot.join(' | ') : '');
  const strip = h => String(h).replace(/<[^>]*>/g, '');
  const rangeSel = (id, cur, fn) => sel(id, [['today', 'اليوم'], ['week', 'هذا الأسبوع'], ['month', 'هذا الشهر'], ['all', 'الكل'], ['custom', 'مخصص']], cur, fn);

  ERP.arScreen = function () {
    AR = { tab: 'stmt', range: 'month', from: isoDay(Date.now()), to: isoDay(Date.now()), party: 'acct', pid: 'cash', cur: BASE };
    HUB = drawAR;
    openModal('تقارير الحسابات', '<div class="space-y-3">' + seg('ar-tab', [['stmt', 'كشف حساب'], ['trial', 'ميزان الأرصدة'], ['exp', 'المصروفات'], ['cf', 'الصناديق'], ['cap', 'رأس المال']], 'stmt') + '<div class="grid grid-cols-2 gap-2">' + rangeSel('ar-range', 'month', 'ERP.arRange(this.value)') + '<div id="ar-custom" class="hidden grid grid-cols-2 gap-2"><input id="ar-from" type="date" value="' + AR.from + '" onchange="ERP.arDates()" class="' + IN + '"><input id="ar-to" type="date" value="' + AR.to + '" onchange="ERP.arDates()" class="' + IN + '"></div></div><div id="ar-opts"></div><div id="ar-body" class="space-y-2"></div><div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.arPrint()">طباعة</button><button class="bg-emerald-600 text-white font-bold rounded-xl text-xs" onclick="ERP.arShare()">واتساب</button></div></div>');
    drawAR();
  };
  ERP.ar_tab = v => { AR.tab = v; segOn('ar-tab', v); drawAR(); };
  ERP.arRange = v => { AR.range = v; show('ar-custom', v === 'custom'); drawAR(); };
  ERP.arDates = () => { AR.from = $('ar-from').value; AR.to = $('ar-to').value; drawAR(); };
  ERP.arParty = v => { AR.party = v; AR.pid = v === 'acct' ? 'cash' : ''; drawAR(); };
  ERP.arPid = v => { AR.pid = v; drawAR(); };
  ERP.arCur = v => { AR.cur = v; drawAR(); };
  function arData() {
    const rg = rangeOf(AR.range, AR.from, AR.to), lbl = AR.range === 'custom' ? AR.from + ' → ' + AR.to : { today: 'اليوم', week: 'الأسبوع', month: 'الشهر', all: 'الكل' }[AR.range];
    if (AR.tab === 'stmt') {
      if (!AR.pid) return { title: 'اختر الحساب', head: ['—'], rows: [] };
      const cur = AR.cur;
      if (AR.party === 'acct') {
        const r = acctStatement(AR.pid, cur, rg);
        return { title: 'كشف حساب ' + acctName(AR.pid) + ' (' + CURS[cur].name + ') — ' + lbl, head: ['التاريخ', 'البيان', 'قبض', 'صرف', 'الرصيد'], rows: [['', 'رصيد افتتاحي', '', '', fmt(r.opening)]].concat(r.rows.map(x => [dstr(x.ts), E(x.cat) + ' ' + E(x.note), x.in ? fmt(x.in) : '', x.out ? fmt(x.out) : '', fmt(x.bal)])), foot: ['', 'الختامي', fmt(r.totalIn), fmt(r.totalOut), fmt(r.closing)] };
      }
      const all = statementRows(AR.party, AR.pid, cur), before = all.filter(x => x.ts < rg[0]), inr = all.filter(x => x.ts >= rg[0] && x.ts < rg[1]);
      const opening = before.length ? before[before.length - 1].bal : 0, nm = (AR.party === 'c' ? cust(AR.pid) : AR.party === 's' ? supp(AR.pid) : emp(AR.pid)) || { name: '' };
      return { title: 'كشف حساب ' + nm.name + ' (' + CURS[cur].name + ') — ' + lbl, head: ['التاريخ', 'البيان', 'مدين', 'دائن', 'الرصيد'], rows: [['', 'رصيد سابق', '', '', fmt(opening)]].concat(inr.map(x => [dstr(x.ts), E(x.label), x.debit ? fmt(x.debit) : '', x.credit ? fmt(x.credit) : '', fmt(x.bal)])), foot: ['', 'الرصيد', fmt(round(inr.reduce((a, x) => a + x.debit, 0))), fmt(round(inr.reduce((a, x) => a + x.credit, 0))), fmt(inr.length ? inr[inr.length - 1].bal : opening)] };
    }
    if (AR.tab === 'trial') {
      const tb = trialBalance(), row = (n, b) => [E(n), fmt(b.YER || 0), fmt(b.SAR || 0), fmt(b.USD || 0)], rows = [{ sec: 'الصناديق والبنوك والمحافظ' }];
      tb.money.forEach(x => rows.push(row(x.name, x.bals))); rows.push({ sec: 'العملاء (مدين)' }); tb.customers.forEach(x => rows.push(row(x.name, x.bals)));
      rows.push({ sec: 'الموردون (دائن)' }); tb.suppliers.forEach(x => rows.push(row(x.name, x.bals))); rows.push({ sec: 'الموظفون (دائن)' }); tb.employees.forEach(x => rows.push(row(x.name, x.bals)));
      return { title: 'ميزان الأرصدة حسب العملة', head: ['الحساب', 'ريال يمني', 'ريال سعودي', 'دولار'], rows, foot: ['صافي النقد والبنوك', fmt(tb.totals.YER.money), fmt(tb.totals.SAR.money), fmt(tb.totals.USD.money)] };
    }
    if (AR.tab === 'cap') {
      if (!isAdmin()) return { title: 'رأس المال متاح للمدير فقط', head: ['—'], rows: [] };
      const inv = inventoryReport(), whole = round(state.inventory.reduce((a, i) => a + avail(i) * num(i.wholesale), 0));
      const cash = {}; CUR_LIST.forEach(c => { cash[c] = round(allAccts().reduce((a, x) => a + acctBalance(x.id, c), 0)); });
      const cashEq = round(CUR_LIST.reduce((a, c) => a + cash[c] * rateNow(c), 0));
      const recv = round(state.customers.reduce((a, c) => a + c.debt, 0)), pay = round(state.suppliers.reduce((a, x) => a + x.balance, 0)), empOwed = round(state.employees.reduce((a, x) => a + x.owed, 0));
      const net = round(inv.totalValue + cashEq + recv - pay - empOwed);
      const rows = [{ sec: 'الأصول' }, ['المخزون بسعر التكلفة', fmt(inv.totalValue)], ['المخزون بسعر الجملة', fmt(whole)], ['المخزون بسعر القطاعي', fmt(inv.totalRetail)]].concat(CUR_LIST.map(c => ['النقد والبنوك — ' + CURS[c].name, fmt(cash[c]) + ' ' + CURS[c].sym])).concat([['النقد والبنوك (المعادل بالريال اليمني)', fmt(cashEq)], ['ذمم العملاء (المعادل)', fmt(recv)], { sec: 'الالتزامات' }, ['مستحقات الموردين (المعادل)', fmt(pay)], ['مستحقات الموظفين (المعادل)', fmt(empOwed)]]);
      return { title: 'رأس المال التقديري بالريال اليمني', head: ['البند', 'القيمة'], rows, foot: ['صافي رأس المال (مخزون بالتكلفة + نقد + ذمم − التزامات)', fmt(net)] };
    }
    if (AR.tab === 'exp') {
      const r = report(rg), rows = Object.keys(r.expenses.byCat).map(k => [E(k), fmt(r.expenses.byCat[k])]);
      const raw = {}; state.vouchers.filter(v => v.type === 'out' && v.party === 'expense' && v.ts >= rg[0] && v.ts < rg[1]).forEach(v => { raw[v.cur || BASE] = round((raw[v.cur || BASE] || 0) + v.amount); });
      return { title: 'المصروفات بالريال اليمني (المعادل) — ' + lbl, head: ['البند', 'المبلغ (ر.ي)'], rows: rows.concat(Object.keys(raw).map(c => ['مدفوع بـ ' + CURS[c].name, fmt(raw[c]) + ' ' + CURS[c].sym])), foot: ['الإجمالي', fmt(r.expenses.total)] };
    }
    const rows = [];
    allAccts().forEach(a => CUR_LIST.forEach(c => { const r = acctStatement(a.id, c, rg); if (r.opening || r.totalIn || r.totalOut || r.closing) rows.push([E(a.name), CURS[c].sym, fmt(r.opening), fmt(r.totalIn), fmt(r.totalOut), fmt(r.closing)]); }));
    return { title: 'حركة الصناديق والبنوك — ' + lbl, head: ['الحساب', 'العملة', 'افتتاحي', 'قبض', 'صرف', 'ختامي'], rows };
  }
  function drawAR() {
    const o = $('ar-opts'), b = $('ar-body'); if (!o || !b) return;
    if (AR.tab === 'stmt') {
      const ents = AR.party === 'acct' ? allAccts().map(a => [a.id, a.name]) : AR.party === 'c' ? state.customers.map(c => [c.id, c.name]) : AR.party === 's' ? state.suppliers.map(s => [s.id, s.name]) : state.employees.map(e => [e.id, e.name]);
      if (!ents.some(e => e[0] === AR.pid)) AR.pid = ents.length ? ents[0][0] : '';
      o.innerHTML = '<div class="grid grid-cols-3 gap-2">' + sel('ar-party', [['acct', 'حساب نقدي/بنك'], ['c', 'عميل'], ['s', 'مورد'], ['e', 'موظف']], AR.party, 'ERP.arParty(this.value)') + sel('ar-pid', ents, AR.pid, 'ERP.arPid(this.value)') + sel('ar-cur', CUR_LIST.map(c => [c, CURS[c].name]), AR.cur, 'ERP.arCur(this.value)') + '</div>';
    } else o.innerHTML = '';
    b.innerHTML = tblScreen(arData());
  }
  ERP.arPrint = function () { const d = arData(); printHtml(hdrHtml(strip(d.title)) + tblPrint(d)); };
  ERP.arShare = function () { const d = arData(); waShare(STORE + '\n' + tblText({ title: strip(d.title), rows: d.rows.map(r => r.sec ? r : r.map(strip)), foot: d.foot && d.foot.map(strip) }), ''); };

  // ================= الجرد والتسوية وتقارير المخزون =================
  let SK = null;
  ERP.stkScreen = function () {
    HUB = drawStkList;
    openModal('الجرد', '<div id="sk-body" class="space-y-3"></div>');
    drawStkList();
  };
  function drawStkList() {
    const el = $('sk-body'); if (!el) return;
    el.innerHTML = '<button class="' + BG + ' w-full" onclick="ERP.stkOpen(\'\')">+ جرد جديد</button>' +
      (state.stocktakes.map(st => '<button class="w-full text-right ' + ROW + ' text-xs flex justify-between" onclick="ERP.stkOpen(\'' + st.id + '\')"><div><b class="text-white">جرد #' + st.no + '</b> <span class="text-slate-400">' + st.date + ' • ' + E(st.user || '') + '</span><div class="text-slate-400">' + st.lines.length + ' صنف مجرود' + ((st.missing || []).length ? ' • ' + st.missing.length + ' جهاز مفقود' : '') + (st.note ? ' • ' + E(st.note) : '') + '</div></div><div class="text-left"><span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ' + (st.status === 'settled' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300') + '">' + (st.status === 'settled' ? 'مُسوّى' : 'مسودة') + '</span>' + (st.status === 'settled' ? '<div class="text-[10px] text-rose-300">عجز ' + m(st.loss) + '</div><div class="text-[10px] text-emerald-300">زيادة ' + m(st.gain) + '</div>' : '') + '</div></button>').join('') || empty('لا توجد عمليات جرد'));
  }
  ERP.stkOpen = function (id) {
    const st = id ? state.stocktakes.find(x => x.id === id) : null;
    SK = { id: id || '', counts: {}, missing: {}, cat: 'ALL', q: '', note: st ? st.note : '', readonly: !!(st && st.status === 'settled'), sys: {} };
    if (st) { st.lines.forEach(l => { SK.counts[l.itemId] = l.counted; SK.sys[l.itemId] = l.sys; }); (st.missing || []).forEach(d => { SK.missing[d] = true; }); }
    const cats = ['ALL'].concat(Array.from(new Set(state.inventory.map(i => i.category))));
    openModal(st ? 'جرد #' + st.no : 'جرد جديد', '<div class="space-y-3">' + (SK.readonly ? '<div class="' + ROW + ' text-xs text-emerald-300">هذا الجرد مُسوّى ولا يمكن تعديله.</div>' : '<div class="text-[11px] text-slate-400">اكتب الكمية الفعلية الموجودة لكل صنف (اتركها فارغة لتجاهل الصنف). الجوالات: أزل علامة ✔ عن الجهاز غير الموجود.</div>') + '<div class="grid grid-cols-2 gap-2">' + sel('sk-cat', cats.map(c => [c, c === 'ALL' ? 'كل الأقسام' : c]), 'ALL', 'ERP.skFilter()') + '<input id="sk-q" oninput="ERP.skFilter()" class="' + IN + '" placeholder="بحث"></div><div id="sk-list" class="space-y-2"></div>' + fld('ملاحظة', '<input id="sk-note" value="' + E(SK.note) + '" class="' + IN + '">') + (SK.readonly ? '' : '<div class="grid grid-cols-2 gap-2"><button class="' + BD + '" onclick="ERP.skSave(false)">حفظ كمسودة</button><button class="' + BG + '" onclick="ERP.skSave(true)">اعتماد وتسوية</button></div>') + '</div>', 1);
    ERP.skFilter();
  };
  ERP.skFilter = function () {
    const cat = $('sk-cat').value, q = $('sk-q').value.trim().toLowerCase(), el = $('sk-list');
    const list = state.inventory.filter(i => (cat === 'ALL' || i.category === cat) && (!q || (i.name || '').toLowerCase().includes(q) || (i.imei || '').toLowerCase().includes(q)));
    el.innerHTML = list.map(it => {
      if (it.tracked) {
        const ds = devs(it.id, 'instock');
        return '<details class="' + ROW + '"><summary class="text-xs font-black text-white cursor-pointer">' + E(it.name) + ' <span class="text-slate-400 font-normal">(' + ds.length + ' جهاز)</span></summary><div class="pt-2 space-y-1">' + (ds.map(d => '<label class="flex items-center gap-2 text-[11px]"><input type="checkbox" ' + (SK.missing[d.id] ? '' : 'checked') + (SK.readonly ? ' disabled' : '') + ' onchange="ERP.skDev(\'' + d.id + '\',this.checked)"><span dir="ltr">' + E(d.imei || 'بدون رقم') + '</span><span class="text-slate-400">' + E(d.condition) + '</span></label>').join('') || '<div class="text-[11px] text-slate-400">لا أجهزة</div>') + '</div></details>';
      }
      const sys = SK.sys[it.id] != null ? SK.sys[it.id] : num(it.qty), val = SK.counts[it.id] != null ? SK.counts[it.id] : '';
      return '<div class="' + ROW + ' flex items-center justify-between gap-2 text-xs"><div><b class="text-white">' + E(it.name) + '</b><div class="text-slate-400">بالنظام: ' + sys + '</div></div><input type="number" min="0" value="' + val + '" ' + (SK.readonly ? 'disabled' : '') + ' oninput="ERP.skCount(\'' + it.id + '\',this.value)" class="w-24 bg-[#090a0d] border border-slate-700 rounded-xl px-2 py-2 text-xs font-bold text-white"></div>';
    }).join('') || empty('لا توجد أصناف');
  };
  ERP.skCount = (id, v) => { if (v === '') delete SK.counts[id]; else SK.counts[id] = Math.max(0, Math.floor(num(v))); };
  ERP.skDev = (id, on) => { if (on) delete SK.missing[id]; else SK.missing[id] = true; };
  ERP.skSave = function (settle) {
    const lines = Object.keys(SK.counts).filter(id => { const it = item(id); return it && !it.tracked; }).map(id => ({ itemId: id, sys: SK.sys[id] != null ? SK.sys[id] : num(item(id).qty), counted: SK.counts[id] }));
    const r = saveStocktake({ id: SK.id, note: $('sk-note').value, lines, missing: Object.keys(SK.missing) });
    if (!r.ok) return showToast(r.error, 'error');
    SK.id = r.doc.id;
    if (!settle) { saveState(); closeModal(1); renderAll(); drawStkList(); return showToast('تم حفظ مسودة الجرد'); }
    const diffs = r.doc.lines.filter(l => l.counted !== l.sys), miss = (r.doc.missing || []).length;
    const val = round(diffs.reduce((a, l) => a + (l.counted - l.sys) * l.cost, 0) - r.doc.missing.reduce((a, d) => a + num((state.devices.find(x => x.id === d) || {}).cost), 0));
    if (!diffs.length && !miss) { if (!confirm('لا توجد فروقات. اعتماد الجرد؟')) return; }
    else if (!confirm('فروقات الجرد: ' + diffs.length + ' صنف' + (miss ? ' + ' + miss + ' جهاز مفقود' : '') + '\nالأثر على قيمة المخزون: ' + m(val) + ' ر.ي\nسيتم تعديل الكميات في النظام. متابعة؟')) return;
    const s = settleStocktake(r.doc.id);
    if (!s.ok) return showToast(s.error, 'error');
    saveState(); closeModal(1); renderAll(); showToast('تمت تسوية الجرد #' + s.doc.no);
  };

  ERP.adjScreen = function () {
    openModal('تسوية المخزون', '<div class="space-y-3"><div class="' + ROW + ' space-y-2">' + fld('الصنف', sel('aj-item', [['', '— اختر الصنف —']].concat(state.inventory.map(i => [i.id, i.name + ' (' + avail(i) + ')'])), '', 'ERP.ajItem(this.value)')) + '<div id="aj-dev"></div><div id="aj-qty-box">' + fld('الكمية (موجب للزيادة، سالب للنقص)', '<input id="aj-qty" type="number" step="1" class="' + IN + '">') + '</div>' + fld('السبب', sel('aj-reason', ADJ_REASONS.map(x => [x, x]), ADJ_REASONS[0])) + '<button class="' + BG + ' w-full" onclick="ERP.ajSave()">تنفيذ التسوية</button></div><div class="text-xs font-black text-white">آخر التسويات</div><div id="aj-list" class="space-y-1.5"></div></div>');
    drawAdjList();
  };
  function drawAdjList() {
    setTxt('aj-list', state.adjustments.slice(0, 40).map(a => '<div class="' + ROW + ' flex justify-between text-[11px]"><div><b class="text-white">' + E(a.name) + '</b><div class="text-slate-400">' + a.date + ' • ' + E(a.reason) + '</div></div><div class="text-left"><b class="' + (a.qty > 0 ? 'text-emerald-300' : 'text-rose-300') + '">' + (a.qty > 0 ? '+' : '') + a.qty + '</b><div class="text-slate-400">' + m(a.value) + ' ر.ي</div></div></div>').join('') || empty('لا توجد تسويات'));
  }
  ERP.ajItem = function (id) {
    const it = item(id); if (!it) { setTxt('aj-dev', ''); show('aj-qty-box', true); return; }
    if (it.tracked) { show('aj-qty-box', false); setTxt('aj-dev', fld('الجهاز المراد تسويته (IMEI)', sel('aj-did', devs(id, 'instock').map(d => [d.id, (d.imei || 'بدون رقم') + ' - ' + d.condition]), ''))); }
    else { show('aj-qty-box', true); setTxt('aj-dev', ''); }
  };
  ERP.ajSave = function () {
    const id = $('aj-item').value, it = item(id);
    if (!it) return showToast('اختر الصنف', 'error');
    if (!confirm('تأكيد تنفيذ التسوية؟')) return;
    const r = createAdjustment({ itemId: id, qty: $('aj-qty').value, deviceId: $('aj-did') ? $('aj-did').value : '', reason: $('aj-reason').value });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); renderAll(); showToast('تمت التسوية'); ERP.adjScreen();
  };

  let IR = null;
  ERP.invRepScreen = function () {
    IR = { tab: 'val', item: '' };
    openModal('تقارير المخزون', '<div class="space-y-3">' + seg('ir-tab', [['val', 'التقييم'], ['mov', 'حركة صنف'], ['low', 'إعادة الطلب'], ['dif', 'الجرد والتسوية']], 'val') + '<div id="ir-opts"></div><div id="ir-body" class="space-y-2"></div><div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.irPrint()">طباعة</button><button class="bg-emerald-600 text-white font-bold rounded-xl text-xs" onclick="ERP.irShare()">واتساب</button></div></div>');
    drawIR();
  };
  ERP.ir_tab = v => { IR.tab = v; segOn('ir-tab', v); drawIR(); };
  ERP.irItem = v => { IR.item = v; drawIR(); };
  function irData() {
    if (IR.tab === 'val') {
      const r = inventoryReport();
      return { title: 'تقييم المخزون (ر.ي)', head: ['الصنف', 'الكمية', 'التكلفة', 'القيمة', 'القطاعي'], rows: r.rows.map(x => [E(x.name), x.qty, isAdmin() ? fmt(x.cost) : '•••', isAdmin() ? fmt(x.value) : '•••', fmt(x.retailValue)]), foot: ['الإجمالي', r.totalQty, '', isAdmin() ? fmt(r.totalValue) : '•••', fmt(r.totalRetail)] };
    }
    if (IR.tab === 'mov') {
      if (!IR.item) return { title: 'اختر صنفاً', head: ['—'], rows: [] };
      const r = itemMovements(IR.item);
      return { title: 'حركة الصنف: ' + (item(IR.item) || {}).name, head: ['التاريخ', 'العملية', 'وارد', 'صادر', 'ملاحظة'], rows: r.rows.map(x => [dstr(x.ts), E(x.type), x.in || '', x.out || '', E(x.note)]), foot: ['', 'الإجمالي', r.totalIn, r.totalOut, 'الفرق ' + (r.totalIn - r.totalOut)] };
    }
    if (IR.tab === 'low') {
      const r = inventoryReport().rows.filter(x => x.low);
      return { title: 'أصناف وصلت لحد إعادة الطلب (' + r.length + ')', head: ['الصنف', 'المتوفر', 'حد الطلب'], rows: r.map(x => [E(x.name), x.qty, num((item(x.id) || {}).reorder)]) };
    }
    const rows = state.stocktakes.map(st => ['جرد #' + st.no + ' (' + st.date + ')', st.status === 'settled' ? 'مُسوّى' : 'مسودة', st.status === 'settled' ? fmt(st.loss) : '', st.status === 'settled' ? fmt(st.gain) : '']).concat([{ sec: 'التسويات' }]).concat(state.adjustments.slice(0, 60).map(a => [E(a.name) + ' (' + E(a.reason) + ')', a.date, (a.qty > 0 ? '+' : '') + a.qty, fmt(a.value)]));
    return { title: 'فروقات الجرد والتسويات', head: ['البيان', 'الحالة / التاريخ', 'عجز / كمية', 'زيادة / قيمة'], rows, foot: ['صافي الأثر على المخزون', '', '', fmt(round(state.adjustments.reduce((a, x) => a + num(x.value), 0)))] };
  }
  function drawIR() {
    const o = $('ir-opts'), b = $('ir-body'); if (!o || !b) return;
    o.innerHTML = IR.tab === 'mov' ? sel('ir-item', [['', '— اختر الصنف —']].concat(state.inventory.map(i => [i.id, i.name])), IR.item, 'ERP.irItem(this.value)') : '';
    b.innerHTML = tblScreen(irData());
  }
  ERP.irPrint = function () { const d = irData(); printHtml(hdrHtml(strip(d.title)) + tblPrint(d)); };
  ERP.irShare = function () { const d = irData(); waShare(STORE + '\n' + tblText({ title: strip(d.title), rows: d.rows.map(r => r.sec ? r : r.map(strip)), foot: d.foot && d.foot.map(strip) }), ''); };

  // ================= أدوات دفع مشتركة =================
  function makeForm(p, getD, after, methods) {
    const ui = () => {
      const D = getD(), k = D.pm === 'bank' ? 'bank' : D.pm === 'cash' ? 'cash' : 'any', opts = acctOptsK(k, D.cur);
      if (!opts.some(o => o[0] === D.acct)) D.acct = opts.length ? opts[0][0] : '';
      setTxt(p + '-acct-box', D.pm === 'credit' ? '' : (opts.length ? fld('الحساب', sel(p + '-acct', opts, D.acct, 'ERP.' + p + 'Acct(this.value)')) : '<div class="text-[11px] text-rose-300">لا يوجد حساب بنكي، أضفه من قسم الحسابات ← البنوك</div>'));
      show(p + '-paid-box', D.pm === 'partial');
      show(p + '-notice-box', D.pm !== 'credit' && acctType(D.acct) === 'bank');
    };
    ERP[p + '_pm'] = v => { const D = getD(); D.pm = v; segOn(p + '-pm', v); ui(); if (after) after(); };
    ERP[p + 'Acct'] = v => { const D = getD(); D.acct = v; show(p + '-notice-box', D.pm !== 'credit' && acctType(v) === 'bank'); };
    ERP[p + 'Paid'] = v => { getD().paid = num(v); if (after) after(); };
    ERP[p + 'Notice'] = v => { getD().notice = v; };
    ERP[p + 'Cur'] = v => { const D = getD(); D.cur = v; D.rate = v === BASE ? 1 : (num(state.rates[v]) || ''); curUi(p, D); ui(); if (after) after(); };
    ERP[p + 'CurRate'] = v => { getD().rate = num(v); if (after) after(); };
    return ui;
  }
  const payHtml = (p, methods) => seg(p + '-pm', methods, 'cash') + '<div id="' + p + '-acct-box"></div><div id="' + p + '-paid-box" class="hidden">' + fld('المبلغ المدفوع الآن', '<input id="' + p + '-paid" type="number" min="0" step="0.01" oninput="ERP.' + p + 'Paid(this.value)" class="' + IN + '">') + '</div><div id="' + p + '-notice-box" class="hidden">' + fld('رقم الإشعار البنكي *', '<input id="' + p + '-notice" oninput="ERP.' + p + 'Notice(this.value)" class="' + IN + '">') + '</div>';
  const splitCost = (total, n) => { const base = Math.floor(total / n * 100) / 100, a = []; for (let i = 0; i < n - 1; i++) a.push(base); a.push(round(total - base * (n - 1))); return a; };
  const catOptions = () => { const c = [].map.call(($('inv-cat') || { options: [] }).options, o => [o.value, o.text]); return c.length ? c : [['شاشات وقطع غيار', 'شاشات وقطع غيار'], ['قطع تشليح', 'قطع تشليح']]; };
  const newItemObj = (name, cat, retail) => ({ id: genId('i'), name, category: cat, imei: 'NJM-' + Math.floor(100000 + Math.random() * 900000), qty: 0, cost: 0, wholesale: 0, retail: num(retail), installedCount: 0, profitEarned: 0, reorder: 1, tracked: cat === PHONE_CAT });

  // ================= مشتريات الخرائط والطافي وقطع التشليح =================
  let SC = null, scUi = null;
  ERP.scrapBuy = function () {
    SC = { supp: '', cur: BASE, rate: 1, pm: 'cash', paid: 0, acct: 'daily', notice: '', parts: [{ name: '', price: '' }] };
    scUi = makeForm('sc', () => SC, scTotals);
    openModal('شراء خريطة / طافي / قطع تشليح',
      '<div class="space-y-3">' + fld('الجهاز / الخريطة *', '<input id="sc-device" class="' + IN + '" placeholder="Redmi Note 12 طافي">') +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">البائع (المورد) *</label><div class="flex gap-2"><div class="flex-1" id="sc-supp-box">' + sel('sc-supp', suppOpts(), '', 'ERP.scSupp(this.value)') + '</div><button class="' + BD + '" onclick="ERP.scNewSupp()">+ جديد</button></div></div>' +
      '<div class="' + ROW + '">' + curRow('sc', SC, 'scCur') + '</div>' + fld('إجمالي مبلغ الشراء *', '<input id="sc-total" type="number" min="0" step="0.01" oninput="ERP.scTotal(this.value)" class="' + IN + '">') +
      '<div class="' + ROW + ' space-y-2"><div class="flex justify-between items-center"><b class="text-xs text-white">القطع السليمة التي ستدخل المخزون</b><button class="' + BD + '" onclick="ERP.scAddPart()">+ قطعة</button></div><div id="sc-parts" class="space-y-2"></div><div id="sc-note" class="text-[11px] text-slate-400"></div></div>' +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الدفع</label>' + payHtml('sc', [['cash', 'نقد'], ['bank', 'بنكي'], ['partial', 'جزئي'], ['credit', 'آجل']]) + '<div id="sc-bal" class="text-[11px] text-slate-300"></div></div>' +
      '<button class="' + BG + ' w-full" onclick="ERP.scSave()"><i class="fa-solid fa-check ml-1"></i> حفظ وإضافة للمخزون</button></div>');
    scUi(); scParts(); scTotals();
  };
  ERP.scSupp = v => { SC.supp = v; };
  ERP.scNewSupp = () => quickSupplier(id => { $('sc-supp-box').innerHTML = sel('sc-supp', suppOpts(), id, 'ERP.scSupp(this.value)'); SC.supp = id; });
  ERP.scTotal = v => { SC.total = num(v); scTotals(); };
  ERP.scAddPart = () => { SC.parts.push({ name: '', price: '' }); scParts(); scTotals(); };
  ERP.scDelPart = i => { SC.parts.splice(i, 1); if (!SC.parts.length) SC.parts.push({ name: '', price: '' }); scParts(); scTotals(); };
  ERP.scPartName = (i, v) => { SC.parts[i].name = v; };
  ERP.scPartPrice = (i, v) => { SC.parts[i].price = v; };
  function scParts() {
    setTxt('sc-parts', SC.parts.map((p, i) => '<div class="flex gap-2 items-center"><input value="' + E(p.name) + '" oninput="ERP.scPartName(' + i + ',this.value)" class="' + IN + '" placeholder="شاشة / كاميرا / بطارية / خريطة..."><input type="number" min="0" step="0.01" value="' + p.price + '" oninput="ERP.scPartPrice(' + i + ',this.value)" class="' + IN + ' !w-28" placeholder="سعر البيع (ر.ي)"><button class="' + BR + '" onclick="ERP.scDelPart(' + i + ')"><i class="fa-solid fa-xmark"></i></button></div>').join(''));
  }
  function scTotals() {
    if (!SC) return;
    const total = round(num(SC.total)); if (SC.pm === 'cash' || SC.pm === 'bank') SC.paid = total; else if (SC.pm === 'credit') SC.paid = 0;
    const n = SC.parts.filter(p => p.name.trim()).length || 1;
    setTxt('sc-note', 'تُوزَّع التكلفة بالتساوي على ' + n + ' قطعة (' + mc(round(total / n), SC.cur) + ' للقطعة).');
    setTxt('sc-bal', 'المتبقي للبائع: <b class="text-rose-300">' + mc(Math.max(0, round(total - SC.paid)), SC.cur) + '</b>');
  }
  ERP.scSave = function () {
    if (saving) return;
    const device = $('sc-device').value.trim(); if (!device) return showToast('أدخل اسم الجهاز / الخريطة', 'error');
    const total = round(num(SC.total)); if (!(total > 0)) return showToast('أدخل إجمالي مبلغ الشراء', 'error');
    const s = supp(SC.supp); if (!s) return showToast('اختر البائع أو أضفه كمورد', 'error');
    let names = SC.parts.map(p => ({ name: p.name.trim(), price: p.price })).filter(p => p.name);
    if (!names.length) names = [{ name: device, price: '' }];
    const prices = splitCost(total, names.length), created = [];
    names.forEach(p => { const it = newItemObj(p.name + ' (' + device + ')', 'قطع تشليح', p.price); state.inventory.unshift(it); created.push(it); });
    saving = true;
    try {
      const r = createPurchase({ supplierId: SC.supp, lines: created.map((it, i) => ({ itemId: it.id, qty: 1, price: prices[i] })), payMethod: SC.pm, paid: SC.paid, acct: SC.acct, bankNotice: SC.notice, cur: SC.cur, rate: SC.rate, note: 'شراء تشليح: ' + device });
      if (!r.ok) { state.inventory = state.inventory.filter(i => created.indexOf(i) < 0); return showToast(r.error, 'error'); }
      state.scrap.unshift({ id: genId('s'), device, seller: s.name, supplierId: s.id, parts: names.map(p => p.name).join('، '), cost: round(total * (r.doc.rate || 1)), cur: SC.cur, total, ts: Date.now(), date: dstr(Date.now()), purchaseId: r.doc.id, purchaseNo: r.doc.no, itemIds: created.map(i => i.id), migrated: true });
      saveState(); closeModal(1); renderAll(); showToast('أُضيفت ' + created.length + ' قطعة إلى المخزون');
    } finally { saving = false; }
  };
  function renderScrapLog() {
    const el = $('scrap-log'); if (!el) return;
    el.innerHTML = state.scrap.length ? state.scrap.slice(0, 40).map(s => '<div class="' + ROW + ' space-y-1 text-xs"><div class="flex justify-between"><b class="text-sm text-white">' + E(s.device) + '</b><b class="text-amber-300">' + (isAdmin() ? mc(s.total != null ? s.total : s.cost, s.cur || BASE) : '•••') + '</b></div><div class="text-slate-300">البائع: ' + E(s.seller) + (s.date ? ' • ' + E(s.date) : '') + (s.purchaseNo ? ' • فاتورة P-' + s.purchaseNo : '') + '</div><div class="text-emerald-300">القطع: ' + E(s.parts) + '</div></div>').join('') : empty('لا توجد مشتريات تشليح');
  }

  // ================= شراء قطعة من مورد أثناء الصيانة =================
  let BP = null, bpUi = null;
  ERP.tkBuyForm = function (tid) {
    const t = tk(tid); if (!t) return;
    BP = { tid, itemId: '', supp: '', cur: BASE, rate: 1, pm: 'cash', paid: 0, acct: 'daily', notice: '' };
    bpUi = makeForm('bp', () => BP, null);
    const q = ($('tp-q') || { value: '' }).value.trim();
    openModal('شراء قطعة من مورد', '<div class="space-y-3"><div class="' + ROW + ' space-y-2">' + fld('القطعة (ابحث عن صنف موجود أو اكتب اسماً جديداً) *', '<input id="bp-name" autocomplete="off" value="' + E(q) + '" oninput="ERP.bpSearch(this.value)" class="' + IN + '" placeholder="شاشة A54 أصلية">') + '<div id="bp-sugg" class="space-y-1"></div><div id="bp-cat-box">' + fld('القسم (للصنف الجديد)', sel('bp-cat', catOptions(), 'شاشات وقطع غيار')) + '</div></div>' +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">المورد *</label><div class="flex gap-2"><div class="flex-1" id="bp-supp-box">' + sel('bp-supp', suppOpts(), '', 'ERP.bpSupp(this.value)') + '</div><button class="' + BD + '" onclick="ERP.bpNewSupp()">+ جديد</button></div></div>' +
      '<div class="' + ROW + '">' + curRow('bp', BP, 'bpCur') + '</div>' +
      '<div class="grid grid-cols-3 gap-2">' + fld('الكمية', '<input id="bp-qty" type="number" min="1" value="1" class="' + IN + '">') + fld('سعر الشراء للوحدة *', '<input id="bp-cost" type="number" min="0" step="0.01" class="' + IN + '">') + fld('سعر القطعة على الزبون (' + CURS[t.cur || BASE].sym + ') اختياري', '<input id="bp-sell" type="number" min="0" step="0.01" value="0" class="' + IN + '">') + '</div>' + fld('تعديل المبلغ المتفق عليه (اختياري) — الحالي: ' + mc(num(t.labor), t.cur || BASE), '<input id="bp-agreed" type="number" min="0" step="0.01" class="' + IN + '" placeholder="اتركه فارغاً بلا تغيير">') +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الدفع للمورد</label>' + payHtml('bp', [['cash', 'نقد'], ['bank', 'بنكي'], ['credit', 'آجل']]) + '</div>' +
      '<button class="' + BG + ' w-full" onclick="ERP.bpSave()">شراء وسحب للتذكرة</button></div>', 3);
    bpUi(); if (q) ERP.bpSearch(q);
  };
  ERP.bpSupp = v => { BP.supp = v; };
  ERP.bpNewSupp = () => quickSupplier(id => { $('bp-supp-box').innerHTML = sel('bp-supp', suppOpts(), id, 'ERP.bpSupp(this.value)'); BP.supp = id; });
  ERP.bpSearch = function (v) {
    BP.itemId = '';
    const q = v.trim().toLowerCase(), box = $('bp-sugg'); show('bp-cat-box', true);
    if (!q) { box.innerHTML = ''; return; }
    box.innerHTML = state.inventory.filter(i => !i.tracked && ((i.name || '').toLowerCase().includes(q) || (i.imei || '').toLowerCase().includes(q))).slice(0, 6).map(it => '<button class="w-full text-right ' + ROW + ' text-xs flex justify-between" onclick="ERP.bpPick(\'' + it.id + '\')"><b>' + E(it.name) + '</b><span class="text-slate-400">مخزون ' + num(it.qty) + '</span></button>').join('');
  };
  ERP.bpPick = function (id) {
    const it = item(id), t = tk(BP.tid); BP.itemId = id;
    $('bp-name').value = it.name; setTxt('bp-sugg', '<div class="text-[11px] text-emerald-300">تم اختيار صنف موجود (المخزون ' + num(it.qty) + ')</div>'); show('bp-cat-box', false);
    $('bp-cost').value = num(it.cost) || ''; 
  };
  ERP.bpSave = function () {
    if (saving) return;
    const t = tk(BP.tid); if (!t) return;
    const name = $('bp-name').value.trim(), qty = Math.floor(num($('bp-qty').value)), cost = num($('bp-cost').value), sell = num($('bp-sell').value);
    if (!name) return showToast('أدخل اسم القطعة', 'error');
    if (qty < 1) return showToast('الكمية غير صحيحة', 'error');
    if (!(sell >= 0)) return showToast('سعر القطعة غير صحيح', 'error');
    let it = BP.itemId ? item(BP.itemId) : null, createdItem = false;
    if (!it) { it = newItemObj(name, $('bp-cat').value, 0); state.inventory.unshift(it); createdItem = true; }
    const total = round(qty * cost);
    if (BP.pm !== 'credit' && total > acctBalance(BP.acct, BP.cur) && !confirm('رصيد ' + acctName(BP.acct) + ' (' + mc(acctBalance(BP.acct, BP.cur), BP.cur) + ') أقل من المبلغ. المتابعة؟')) { if (createdItem) state.inventory = state.inventory.filter(i => i !== it); return; }
    saving = true;
    try {
      const r = createPurchase({ supplierId: BP.supp, lines: [{ itemId: it.id, qty, price: cost }], payMethod: BP.pm, paid: BP.paid, acct: BP.acct, bankNotice: BP.notice, cur: BP.cur, rate: BP.rate, note: 'قطعة لتذكرة ' + tCode(t) });
      if (!r.ok) { if (createdItem) state.inventory = state.inventory.filter(i => i !== it); return showToast(r.error, 'error'); }
      const a = ticketAddPart(BP.tid, { itemId: it.id, qty, price: sell });
      saveState(); closeModal(3); closeModal(2); renderAll();
      if (!a.ok) { showToast('تم الشراء وأُضيفت القطعة للمخزون، لكن تعذر سحبها: ' + a.error, 'error'); reopenTicket(BP.tid); return; }
      const agreedB = ($('bp-agreed') || {}).value;
      if (agreedB !== '' && agreedB != null) ticketPricePart(BP.tid, { mode: 'modify', newLabor: agreedB });
      saveState(); showToast('تم شراء القطعة وسحبها للتذكرة'); reopenTicket(BP.tid);
      if (agreedB === '' || agreedB == null) pricePrompt(BP.tid, round(qty * sell), 'القطعة المشتراة');
    } finally { saving = false; }
  };

  // ================= المستشار الذكي (إشعار علوي) =================
  function advisorList() {
    const out = [];
    const open = state.tickets.filter(t => !isClosed(t)), late = open.filter(t => overdue(t)), ready = open.filter(t => t.status === 'جاهز للتسليم');
    if (late.length) out.push({ icon: 'fa-clock', text: late.length + ' تذكرة متأخرة عن موعد التسليم.', go: 'workshop' });
    if (ready.length) out.push({ icon: 'fa-bell', text: ready.length + ' جهاز جاهز للتسليم — أبلغ العملاء.', go: 'workshop' });
    const low = state.inventory.filter(i => avail(i) <= num(i.reorder) && num(i.reorder) > 0).length;
    if (low) out.push({ icon: 'fa-box-open', text: low + ' صنف وصل لحد إعادة الطلب.', go: 'inventory' });
    const month = isoDay(Date.now()).slice(0, 7), day = new Date().getDate();
    const dueRents = state.rents.filter(r => r.active !== false && !r.payments.some(p => p.month === month) && day > r.dueDay);
    if (dueRents.length) out.push({ icon: 'fa-house', text: dueRents.length + ' إيجار متأخر هذا الشهر.', go: 'accounts' });
    const owe = round(state.suppliers.reduce((a, s) => a + Math.max(0, s.balance), 0));
    if (owe > 0) out.push({ icon: 'fa-truck-field', text: 'مستحقات للموردين: ' + m(owe) + ' ر.ي.', go: 'accounts' });
    const days = state.lastBackup ? Math.floor((Date.now() - state.lastBackup) / 86400000) : null;
    if (days == null || days >= 7) out.push({ icon: 'fa-cloud-arrow-down', text: days == null ? 'لم تُصدَّر نسخة احتياطية بعد.' : 'مرّ ' + days + ' يوماً على آخر نسخة احتياطية.', go: 'data' });
    return out;
  }
  ERP.updateAdvisor = function () {
    const list = advisorList(), n = list.filter(x => !x.stable).length;
    setTxt('ai-bar-count', String(n)); setTxt('ai-bar-text', n ? E(list.find(x => !x.stable).text) : 'جميع المؤشرات مستقرة');
    const b = $('ai-bar'); if (b) b.classList.toggle('ai-quiet', n === 0);
  };
  ERP.openAdvisor = function () {
    const list = advisorList();
    openModal('المستشار الذكي', '<div class="space-y-2">' + (list.map(x => '<' + (x.go ? 'button onclick="ERP.closeModal(1);openSection(\'' + x.go + '\')"' : 'div') + ' class="w-full text-right ' + ROW + ' flex items-start gap-2.5 text-xs font-bold text-slate-200"><span class="ai-bar-ico shrink-0"><i class="fa-solid ' + x.icon + '"></i></span><span class="pt-1">' + E(x.text) + '</span></' + (x.go ? 'button' : 'div') + '>').join('') || empty('لا توجد اقتراحات حالياً — كل شيء مستقر ✓')) + '<button class="' + BD + ' w-full" onclick="ERP.openAdvisor()"><i class="fa-solid fa-rotate ml-1"></i> تحديث</button></div>');
  };

  // ================= نتيجة الفحص وتسعير القطع =================
  let IP = null, PP = null;
  ERP.tkInspectForm = function (id, nextStatus) {
    const t = tk(id); if (!t) return;
    IP = { id, mode: 'add', next: nextStatus || '' };
    const m = n => mc(n, t.cur);
    openModal('نتيجة الفحص - ' + tCode(t), '<div class="space-y-3">' +
      (num(t.labor) > 0 ? '<div class="' + ROW + ' text-xs">المبلغ المتفق عليه حالياً: <b class="text-amber-300">' + m(t.labor) + '</b>' + (partsPrice(t) ? ' • قيمة القطع المسحوبة: <b class="text-emerald-300">' + m(partsPrice(t)) + '</b>' : '') + '</div>' : '') +
      fld('نتيجة الفحص *', '<textarea id="ip-text" rows="3" class="' + IN + '">' + E(t.inspection ? t.inspection.text : '') + '</textarea>') +
      fld('المبلغ المطلوب حسب الفحص (' + CURS[t.cur || BASE].sym + ')', '<input id="ip-amt" type="number" min="0" step="0.01" oninput="ERP.ipAmt()" class="' + IN + '">') +
      '<div id="ip-modebox" class="' + ROW + ' space-y-2 hidden"><label class="' + LB + '">ماذا نفعل بالمبلغ؟</label>' + seg('ip-mode', [['add', 'إضافة'], ['modify', 'تعديل'], ['deduct', 'خصم القطع']], 'add') + '<div id="ip-help" class="text-[11px] text-slate-300"></div></div>' +
      fld('الحالة بعد الفحص', sel('ip-status', T_ST.filter(x => x !== 'تم التسليم' && x !== 'ملغى').map(x => [x, x]), nextStatus || t.status)) +
      '<div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.ipSave()">حفظ النتيجة</button>' + (nextStatus ? '<button class="' + BD + '" onclick="ERP.ipSkip()">تخطي</button>' : '<button class="' + BD + '" onclick="ERP.closeModal(2)">إغلاق</button>') + '</div></div>', 2);
    ERP.ipAmt();
  };
  ERP.ipAmt = function () {
    const t = tk(IP.id), amt = num(($('ip-amt') || {}).value), m = n => mc(n, t.cur), lab = num(t.labor), pp = partsPrice(t);
    show('ip-modebox', lab > 0 && (amt > 0 || pp > 0));
    const h = { add: 'يصبح المبلغ المتفق عليه ' + m(round(lab + amt)), modify: 'يصبح المبلغ المتفق عليه ' + m(amt), deduct: 'تُخصم قيمة القطع (' + m(pp) + ') من المبلغ المتفق عليه فيصبح ' + m(Math.max(0, round(lab - pp))) };
    setTxt('ip-help', h[IP.mode]);
  };
  ERP.ip_mode = v => { IP.mode = v; segOn('ip-mode', v); ERP.ipAmt(); };
  ERP.ipSave = function () {
    const t = tk(IP.id);
    const r = ticketInspect(IP.id, { text: $('ip-text').value, amount: $('ip-amt').value, mode: IP.mode, status: $('ip-status').value });
    if (!r.ok) return showToast(r.error, 'error');
    closeModal(2); tkApply(r, IP.id, 'تم حفظ نتيجة الفحص');
  };
  ERP.ipSkip = function () { const r = updateTicket(IP.id, { status: IP.next }); closeModal(2); tkApply(r, IP.id, 'تم تحديث الحالة'); };
  ERP.tkApplyStatus = id => {
    const t = tk(id), ns = $('tkd-status').value;
    if (t && !t.internal && t.status === 'جاري الفحص' && ns !== 'جاري الفحص' && !t.inspection) return ERP.tkInspectForm(id, ns);
    tkApply(updateTicket(id, { status: ns }), id, 'تم تحديث الحالة');
  };
  function pricePrompt(tid, amount, what) {
    const t = tk(tid); if (!t || !(num(t.labor) > 0) || !(amount > 0)) return false;
    PP = { tid, amount };
    const m = n => mc(n, t.cur);
    openModal('تأثير ' + what + ' على المبلغ المتفق عليه', '<div class="space-y-3"><div class="' + ROW + ' text-xs space-y-1"><div>المبلغ المتفق عليه: <b class="text-amber-300">' + m(t.labor) + '</b></div><div>قيمة ' + what + ': <b class="text-emerald-300">' + m(amount) + '</b></div></div>' +
      '<button class="' + BG + ' w-full" onclick="ERP.ppApply(\'keep\')">إضافة على المبلغ المتفق عليه (الإجمالي ' + m(round(num(t.labor) + amount)) + ')</button>' +
      '<div class="' + ROW + ' space-y-2"><b class="text-xs text-white">تعديل المبلغ المتفق عليه</b><input id="pp-new" type="number" min="0" step="0.01" value="' + num(t.labor) + '" class="' + IN + '"><button class="' + BD + ' w-full" onclick="ERP.ppApply(\'modify\')">تعديل</button></div>' +
      '<button class="' + BD + ' w-full" onclick="ERP.ppApply(\'deduct\')">خصم قيمة القطع من المبلغ المتفق عليه (يبقى الإجمالي ' + m(num(t.labor)) + ')</button></div>', 2);
    return true;
  }
  ERP.ppApply = function (mode) {
    const r = ticketPricePart(PP.tid, { mode, amount: PP.amount, newLabor: $('pp-new') ? $('pp-new').value : 0 });
    if (!r.ok) return showToast(r.error, 'error');
    closeModal(2); tkApply(r, PP.tid, 'تم تحديث المبلغ');
  };

  // ================= الفنيون =================
  function renderTechs() {
    const el = $('tech-list'); if (!el) return;
    const list = state.employees.filter(e => e.tech);
    el.innerHTML = list.length ? list.map(e => {
      const open = state.tickets.filter(t => t.techId === e.id && !isClosed(t)).length, done = state.tickets.filter(t => t.techId === e.id && t.techShare).length;
      const total = round(state.tickets.filter(t => t.techId === e.id && t.techShare).reduce((a, t) => a + bv(t.techShare.amount, t.techShare), 0));
      return '<div class="' + ROW + ' space-y-2 text-xs"><div class="flex justify-between"><div><b class="text-sm text-white">' + E(e.name) + '</b> <span class="text-amber-300">(' + E(e.techType || 'فني') + ')</span><div class="text-slate-400">' + E(e.phone || 'بدون رقم') + ' • نسبته ' + num(e.pct) + '% • تذاكر مفتوحة ' + open + ' • منجزة ' + done + '</div></div><div class="text-left"><div class="text-[10px] text-slate-400">رصيده المستحق</div><b class="' + (e.owed > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + balHtml(e.bals, e.owed) + '</b></div></div><div class="text-[11px] text-slate-400">إجمالي نصيبه من التذاكر المنجزة: <b class="text-emerald-300">' + m(total) + ' ر.ي</b></div><div class="grid grid-cols-3 gap-1.5"><button class="' + BD + '" onclick="ERP.showStatement(\'e\',\'' + e.id + '\')">كشف حساب</button><button class="' + BD + '" onclick="ERP.empPayForm(\'' + e.id + '\')">صرف / سلفة</button><button class="' + BD + '" onclick="ERP.editTech(\'' + e.id + '\')">تعديل</button></div></div>';
    }).join('') : empty('لا يوجد فنيون. أضف فني صيانة أو برمجة من الأعلى');
  }
  ERP.renderTechs = renderTechs;
  ERP.addTechUi = function () {
    const r = addTechnician({ name: $('tc-name').value, phone: $('tc-phone').value, type: $('tc-type').value, pct: $('tc-pct').value });
    if (!r.ok) return showToast(r.error, 'error');
    saveState(); ['tc-name', 'tc-phone'].forEach(i => { $(i).value = ''; }); renderAll(); showToast('تمت إضافة الفني');
  };
  ERP.editTech = function (id) {
    const e = emp(id); if (!e) return;
    openModal('تعديل فني', '<div class="space-y-3">' + fld('الاسم', '<input id="et-name" value="' + E(e.name) + '" class="' + IN + '">') + fld('الجوال', '<input id="et-phone" value="' + E(e.phone || '') + '" class="' + IN + '">') + fld('التخصص', sel('et-type', ['صيانة', 'برمجة', 'صيانة وبرمجة'].map(x => [x, x]), e.techType || 'صيانة')) + fld('نسبة الفني من صافي التذكرة %', '<input id="et-pct" type="number" min="0" max="100" value="' + num(e.pct) + '" class="' + IN + '">') + '<label class="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" id="et-act" ' + (e.active !== false ? 'checked' : '') + '> فني فعّال</label><button class="' + BG + ' w-full" onclick="ERP.saveTech(\'' + id + '\')">حفظ</button></div>', 2);
  };
  ERP.saveTech = function (id) {
    const e = emp(id); const nm = $('et-name').value.trim(); if (!nm) return showToast('الاسم مطلوب', 'error');
    if (state.employees.some(x => x.id !== id && x.name === nm)) return showToast('الاسم مستخدم', 'error');
    const pct = num($('et-pct').value); if (pct < 0 || pct > 100) return showToast('النسبة بين 0 و 100', 'error');
    e.name = nm; e.phone = $('et-phone').value.trim(); e.techType = $('et-type').value; e.job = 'فني ' + e.techType; e.pct = pct; e.active = $('et-act').checked;
    state.tickets.forEach(t => { if (t.techId === id) t.tech = nm; });
    saveState(); closeModal(2); renderAll();
  };
  G.switchWorkshopTab = function (mode) {
    ['customers', 'store', 'techs'].forEach(k => {
      const pn = $('workshop-' + k + '-panel'), b = $('wtab-' + k);
      if (pn) pn.classList.toggle('hidden', k !== mode);
      if (b) b.className = 'px-3.5 py-2 rounded-xl text-xs font-black ' + (k === mode ? 'gold-gradient text-black' : 'bg-slate-800 text-slate-300');
    });
  };

  // ================= صور المستندات (واتساب / طباعة / حفظ) =================
  const MODE_TXT = { add: 'إضافة على المبلغ المتفق عليه', modify: 'تعديل المبلغ المتفق عليه', deduct: 'خصم قيمة القطع من المتفق عليه' };
  const FONT = 'Cairo, "Segoe UI", Tahoma, Arial, sans-serif';
  async function ensureFont() { try { if (document.fonts && document.fonts.load) { await document.fonts.load('800 24px Cairo'); await document.fonts.load('600 20px Cairo'); } } catch (e) { /* خط احتياطي */ } }
  function wrapLines(ctx, text, maxW) {
    const out = [];
    String(text == null ? '' : text).split('\n').forEach(seg => {
      const words = seg.split(/\s+/); let cur = '';
      words.forEach(w => { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; });
      out.push(cur);
    });
    return out;
  }
  async function renderDocImage(sp) {
    await ensureFont();
    const W = 820, P = 40, CW = W - 2 * P, sc = document.createElement('canvas').getContext('2d');
    sc.direction = 'rtl';
    const font = (c, w, z) => { c.font = w + ' ' + z + 'px ' + FONT; };
    // ---- قياس الارتفاع ----
    let y = 150 + 28;
    font(sc, 800, 30); y += 54;
    const meta = sp.meta || [], mh = Math.ceil(meta.length / 2) * 38; y += mh + (meta.length ? 16 : 0);
    const tb = sp.table, cw = tb ? tb.colW.map(r => r * CW) : [];
    const rowsInfo = [];
    if (tb) {
      font(sc, 700, 21);
      y += 46;
      tb.rows.forEach(r => { font(sc, 600, 21); const ls = wrapLines(sc, r[0], cw[0] - 18); rowsInfo.push(ls); y += Math.max(ls.length, 1) * 30 + 16; });
      y += 14;
    }
    const totals = sp.totals || []; y += totals.length * 44 + (totals.length ? 18 : 0);
    const notes = (sp.notes || []).filter(Boolean); font(sc, 600, 20);
    const noteLines = []; notes.forEach(n => wrapLines(sc, n, CW - 30).forEach(l => noteLines.push(l)));
    y += noteLines.length * 30 + (noteLines.length ? 24 : 0);
    if (sp.sign) y += 90;
    y += 92;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = Math.max(420, Math.ceil(y));
    const c = cv.getContext('2d'); c.direction = 'rtl'; c.textBaseline = 'middle';
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, cv.height);
    // ---- الترويسة ----
    const g = c.createLinearGradient(0, 0, W, 150); g.addColorStop(0, '#0b0c11'); g.addColorStop(1, '#1b1d27'); c.fillStyle = g; c.fillRect(0, 0, W, 150);
    c.fillStyle = '#e3bd55'; c.fillRect(0, 146, W, 4);
    c.textAlign = 'right'; c.fillStyle = '#f4d36b'; font(c, 800, 36); c.fillText(STORE, W - P, 62);
    c.fillStyle = '#cbd5e1'; font(c, 600, 20); c.fillText('نظام المحاسبة والصيانة', W - P, 106);
    c.textAlign = 'left'; c.direction = 'ltr'; c.fillStyle = '#e5e7eb'; font(c, 600, 20); c.fillText(PHONES().join('  •  '), P, 106); c.direction = 'rtl';
    // ---- العنوان ----
    let cy = 150 + 28 + 27;
    c.textAlign = 'right'; c.fillStyle = '#111827'; font(c, 800, 30); c.fillText(sp.title, W - P, cy);
    c.textAlign = 'left'; c.fillStyle = '#b8860b'; font(c, 800, 28); c.direction = 'ltr'; c.fillText(sp.code || '', P, cy); c.direction = 'rtl';
    cy += 27 + 27;
    // ---- البيانات ----
    if (meta.length) {
      const colW = CW / 2;
      meta.forEach((mm, i) => {
        const col = i % 2, row = Math.floor(i / 2), xr = W - P - col * colW, yy = cy + row * 38 + 19;
        c.textAlign = 'right'; c.fillStyle = '#6b7280'; font(c, 600, 19); const lbl = mm[0] + ': '; c.fillText(lbl, xr, yy);
        const lw = c.measureText(lbl).width; c.fillStyle = '#111827'; font(c, 800, 20);
        let v = String(mm[1] == null ? '' : mm[1]); while (v.length > 1 && c.measureText(v).width > colW - lw - 18) v = v.slice(0, -1);
        c.fillText(v, xr - lw, yy);
      });
      cy += mh + 16;
      c.strokeStyle = '#e5e7eb'; c.lineWidth = 2; c.beginPath(); c.moveTo(P, cy - 8); c.lineTo(W - P, cy - 8); c.stroke();
    }
    // ---- الجدول ----
    if (tb) {
      c.fillStyle = '#f3f4f6'; c.fillRect(P, cy, CW, 46);
      let xr = W - P;
      tb.head.forEach((h, i) => { font(c, 800, 20); c.fillStyle = '#374151'; if (i === 0) { c.textAlign = 'right'; c.fillText(h, xr - 12, cy + 23); } else { c.textAlign = 'center'; c.fillText(h, xr - cw[i] / 2, cy + 23); } xr -= cw[i]; });
      cy += 46;
      tb.rows.forEach((r, ri) => {
        const ls = rowsInfo[ri], rh = Math.max(ls.length, 1) * 30 + 16;
        if (ri % 2) { c.fillStyle = '#fafafa'; c.fillRect(P, cy, CW, rh); }
        let x2 = W - P;
        r.forEach((cell, i) => {
          if (i === 0) { c.textAlign = 'right'; ls.forEach((l, li) => { font(c, li === 0 ? 700 : 600, li === 0 ? 21 : 18); c.fillStyle = li === 0 ? '#111827' : '#6b7280'; c.fillText(l, x2 - 12, cy + 23 + li * 30); }); }
          else { c.textAlign = 'center'; font(c, 700, 21); c.fillStyle = '#111827'; c.fillText(String(cell), x2 - cw[i] / 2, cy + rh / 2); }
          x2 -= cw[i];
        });
        c.strokeStyle = '#eceff3'; c.lineWidth = 1; c.beginPath(); c.moveTo(P, cy + rh); c.lineTo(W - P, cy + rh); c.stroke();
        cy += rh;
      });
      cy += 14;
    }
    // ---- الإجماليات ----
    if (totals.length) {
      const bw = CW * 0.62;
      totals.forEach(tr => {
        if (tr[2]) { const gg = c.createLinearGradient(P, 0, P + bw, 0); gg.addColorStop(0, '#f6dc8a'); gg.addColorStop(1, '#d9ad3a'); c.fillStyle = gg; c.fillRect(P, cy, bw, 40); }
        else { c.fillStyle = '#f9fafb'; c.fillRect(P, cy, bw, 40); }
        c.textAlign = 'right'; c.fillStyle = tr[2] ? '#2a1d00' : '#4b5563'; font(c, tr[2] ? 800 : 600, tr[2] ? 23 : 20); c.fillText(tr[0], P + bw - 14, cy + 20);
        c.textAlign = 'left'; c.fillStyle = tr[2] ? '#2a1d00' : '#111827'; font(c, 800, tr[2] ? 24 : 21); c.fillText(String(tr[1]), P + 14, cy + 20);
        cy += 44;
      });
      cy += 18;
    }
    // ---- الملاحظات ----
    if (noteLines.length) {
      const nh = noteLines.length * 30 + 20; c.fillStyle = '#fffbeb'; c.fillRect(P, cy, CW, nh); c.fillStyle = '#e3bd55'; c.fillRect(W - P - 5, cy, 5, nh);
      c.textAlign = 'right'; c.fillStyle = '#3f3f46'; font(c, 600, 20); noteLines.forEach((l, i) => c.fillText(l, W - P - 20, cy + 25 + i * 30)); cy += nh + 4;
    }
    if (sp.sign) {
      cy += 30; c.strokeStyle = '#9ca3af'; c.lineWidth = 1.5; c.setLineDash([6, 5]);
      c.beginPath(); c.moveTo(W - P - 230, cy + 36); c.lineTo(W - P, cy + 36); c.stroke(); c.beginPath(); c.moveTo(P, cy + 36); c.lineTo(P + 230, cy + 36); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#6b7280'; font(c, 600, 18); c.textAlign = 'center'; c.fillText(sp.sign[0], W - P - 115, cy + 58); c.fillText(sp.sign[1] || '', P + 115, cy + 58);
    }
    // ---- التذييل ----
    c.fillStyle = '#e3bd55'; c.fillRect(0, cv.height - 70, W, 3);
    c.textAlign = 'center'; c.fillStyle = '#6b7280'; font(c, 700, 19); c.fillText(sp.footer || 'شكراً لتعاملكم معنا', W / 2, cv.height - 38);
    return cv.toDataURL('image/png');
  }
  const dt = ts => dstr(ts) + ' ' + tstr(ts);
  function specInvoice(x) {
    const cur = x.cur || BASE, M = n => mc(n, cur), c = cust(x.customerId);
    const meta = [['العميل', x.customerName], ['التاريخ', dt(x.ts)]];
    if (cur !== BASE) meta.push(['العملة', CURS[cur].name], ['سعر الصرف', x.rate]);
    if (x.bankNotice) meta.push(['الإشعار البنكي', x.bankNotice]);
    if (x.type !== 'saleReturn') meta.push(['طريقة الدفع', payLabel[x.payMethod] || '']);
    const totals = x.type === 'saleReturn' ? [['إجمالي المرتجع', M(x.total), true]] : [['المجموع', M(x.subtotal)], x.discount ? ['الخصم', M(x.discount)] : null, ['الإجمالي', M(x.total), true], ['المدفوع', M(x.paid)], ['المتبقي', M(x.remaining)]].filter(Boolean);
    return { title: invKind(x).trim(), code: invCode(x), meta, table: { head: ['الصنف', 'الكمية', 'السعر', 'الإجمالي'], colW: [.46, .12, .21, .21], rows: invLines(x).map(l => [l.name + (l.imei ? '\nIMEI: ' + l.imei : ''), l.qty, fmt(l.price), fmt(l.qty * l.price)]) }, totals, notes: [x.note], file: 'invoice-' + invCode(x).replace('#', ''), phone: c && c.phone, caption: STORE + ' - ' + invKind(x) + invCode(x) + ' - الإجمالي ' + M(x.total) };
  }
  function specVoucher(v) {
    const cur = v.cur || BASE, M = n => mc(n, cur), meta = [[v.type === 'in' ? 'استلمنا من' : 'صرفنا إلى', v.partyName], ['التاريخ', dt(v.ts)], ['الحساب', acctName(v.acct)]];
    if (cur !== BASE) meta.push(['العملة', CURS[cur].name], ['سعر الصرف', v.rate]);
    if (v.bankNotice) meta.push(['الإشعار البنكي', v.bankNotice]);
    const c = v.party === 'customer' ? cust(v.partyId) : null;
    return { title: v.type === 'in' ? 'سند قبض' : 'سند صرف', code: vCode(v), meta, totals: [['المبلغ', M(v.amount), true]], notes: [v.note ? 'البيان: ' + v.note : ''], sign: ['توقيع المستلم', 'توقيع المحاسب'], file: 'voucher-' + vCode(v), phone: c && c.phone, caption: STORE + ' - ' + (v.type === 'in' ? 'سند قبض ' : 'سند صرف ') + vCode(v) + ' - ' + M(v.amount) };
  }
  function ticketMeta(t) {
    const bad = PRECHECK.filter(p => t.precheck && t.precheck[p]), acc = ACCS.filter(a => t.accessories && t.accessories[a[0]]).map(a => a[1]).concat(t.accNote ? [t.accNote] : []);
    const meta = [['رقم السند', t.receiptNo || '-'], ['التاريخ', dt(t.ts)], ['العميل', t.customerName], ['الجوال', t.phone || '-'], ['الجهاز', t.device], ['IMEI', t.imei || '-'], ['الخدمة', t.service], ['نوع العطل', t.faultType || '-']];
    if (t.bringer) meta.push(['المُوصِل', t.bringer + (t.bringerPhone ? ' ' + t.bringerPhone : '')]);
    if (t.tech) meta.push(['الفني', t.tech]);
    if (t.dueDate) meta.push(['موعد التسليم', dueTxt(t)]);
    return { meta, notes: ['العطل: ' + t.issue, 'الفحص المبدئي: ' + (bad.length ? bad.join('، ') + ' (معطل)' : 'لا أعطال مسجلة') + (t.precheckNote ? ' - ' + t.precheckNote : ''), 'الملحقات المستلمة: ' + (acc.length ? acc.join('، ') : 'لا يوجد')] };
  }
  function specTicket(t) {
    const M = n => mc(n, t.cur), tm = ticketMeta(t);
    return { title: 'إيصال استلام جهاز', code: tCode(t), meta: tm.meta, totals: [['المبلغ المطلوب', M(tTotal(t)), true], ['العربون المستلم', M(tDeposits(t))], ['المتبقي', M(Math.max(0, round(tTotal(t) - tDeposits(t))))]], notes: tm.notes.concat(['يُرجى إبراز هذا السند عند الاستلام.']), sign: ['توقيع العميل', 'توقيع المحل'], file: 'ticket-' + tCode(t), phone: t.phone, caption: STORE + ' - إيصال استلام جهاز ' + tCode(t) + (t.receiptNo ? ' (سند ' + t.receiptNo + ')' : '') };
  }
  function specDelivery(t) {
    const M = n => mc(n, t.cur), tm = ticketMeta(t), r = t.receiver, gross = tGross(t), lines = [[deptName(deptOf(t)) + ' - ' + t.device, 1, fmt(gross), fmt(gross)]];
    const meta = tm.meta.concat([['تاريخ التسليم', t.deliveredTs ? dt(t.deliveredTs) : '-'], ['المستلِم', r ? (r.self ? 'الزبون بنفسه' : r.name + (r.phone ? ' ' + r.phone : '')) : 'الزبون'], ['السند الأصلي', r ? (r.hasReceipt ? 'أُحضر' : 'لم يُحضر') : '-']]);
    return { title: 'محضر تسليم جهاز', code: tCode(t), meta, table: { head: ['البيان', 'الكمية', 'السعر', 'الإجمالي'], colW: [.46, .12, .21, .21], rows: lines }, totals: [t.discount > 0 ? ['الخصم', M(t.discount)] : null, ['الإجمالي', M(t.total), true], ['المدفوع', M(round(tDeposits(t) + num(t.finalPaid) - num(t.refund)))], ['المتبقي', M(t.remaining || 0)]].filter(Boolean), notes: ['أقرّ المستلِم باستلام الجهاز بحالة مقبولة.'], sign: ['توقيع المستلِم', 'توقيع المحل'], file: 'delivery-' + tCode(t), phone: t.phone, caption: STORE + ' - تم تسليم الجهاز ' + tCode(t) };
  }
  function specStatement(party, id) {
    const p = party === 'c' ? cust(id) : party === 's' ? supp(id) : emp(id); if (!p) return null;
    const rows = statementRows(party, id);
    return { title: 'كشف حساب ' + (party === 'c' ? 'عميل' : party === 's' ? 'مورد' : 'موظف'), code: '', meta: [['الاسم', p.name], ['التاريخ', dt(Date.now())]], table: { head: ['البيان', 'مدين', 'دائن', 'الرصيد'], colW: [.4, .2, .2, .2], rows: rows.map(r => [dstr(r.ts) + ' ' + r.label, r.debit ? fmt(r.debit) + ' ' + CURS[r.cur].sym : '', r.credit ? fmt(r.credit) + ' ' + CURS[r.cur].sym : '', fmt(r.bal) + ' ' + CURS[r.cur].sym]) }, totals: [['الرصيد الحالي', balText(p.bals, party === 'c' ? p.debt : party === 's' ? p.balance : p.owed), true]], file: 'statement-' + p.name, phone: p.phone, caption: STORE + ' - كشف حساب ' + p.name };
  }
  function docSpec(kind, id) {
    if (kind === 'invoice') { const x = state.invoices.find(v => v.id === id); return x && specInvoice(x); }
    if (kind === 'voucher') { const v = state.vouchers.find(x => x.id === id); return v && specVoucher(v); }
    if (kind === 'ticket') { const t = tk(id); return t && specTicket(t); }
    if (kind === 'delivery') { const t = tk(id); return t && specDelivery(t); }
    if (kind.indexOf('stmt-') === 0) return specStatement(kind.slice(5), id);
    return null;
  }
  const dataUrlToBlob = u => { const b = atob(u.split(',')[1]), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return new Blob([a], { type: 'image/png' }); };
  async function docImage(kind, id) { const sp = docSpec(kind, id); if (!sp) { showToast('المستند غير موجود', 'error'); return null; } try { return { sp, url: await renderDocImage(sp) }; } catch (e) { console.error(e); showToast('تعذر إنشاء الصورة', 'error'); return null; } }
  ERP.__test = { renderDocImage, docSpec };
  ERP.docWa = async function (kind, id) {
    showToast('جارٍ تجهيز الصورة...');
    const r = await docImage(kind, id); if (!r) return;
    let p = String(r.sp.phone || '').replace(/\D/g, '').replace(/^0+/, ''); if (p && !p.startsWith('967')) p = '967' + p;
    try { await G.flutter_inappwebview.callHandler('shareImage', r.sp.file + '.png', r.url.split(',')[1], r.sp.caption || r.sp.title, p); }
    catch (e) { const u = URL.createObjectURL(dataUrlToBlob(r.url)); const a = document.createElement('a'); a.href = u; a.download = r.sp.file + '.png'; a.click(); }
  };
  ERP.docPrint = async function (kind, id) { const r = await docImage(kind, id); if (r) printHtml('<img src="' + r.url + '" style="width:100%;display:block">'); };
  ERP.docSave = async function (kind, id) {
    const r = await docImage(kind, id); if (!r) return;
    const u = URL.createObjectURL(dataUrlToBlob(r.url)), a = document.createElement('a'); a.href = u; a.download = r.sp.file + '.png'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1500);
  };
  const imgBtns = (kind, id, span) => '<div class="' + (span ? 'col-span-2 ' : '') + 'grid grid-cols-3 gap-1.5"><button class="bg-emerald-600 text-white font-black py-2.5 rounded-xl text-[11px]" onclick="ERP.docWa(\'' + kind + '\',\'' + id + '\')"><i class="fa-brands fa-whatsapp ml-1"></i> صورة واتساب</button><button class="' + BD + '" onclick="ERP.docPrint(\'' + kind + '\',\'' + id + '\')"><i class="fa-solid fa-image ml-1"></i> طباعة كصورة</button><button class="' + BD + '" onclick="ERP.docSave(\'' + kind + '\',\'' + id + '\')"><i class="fa-solid fa-download ml-1"></i> حفظ الصورة</button></div>';

  // ================= اللوحة الرئيسية =================
  function wrapDashboard(orig) {
    return function () {
      orig();
      const k = $('kpi-grid'); if (!k) return;
      const iso = isoDay(Date.now());
      const sold = state.invoices.filter(x => x.type !== 'saleReturn' && isoDay(x.ts) === iso).reduce((a, x) => a + bv(x.total, x), 0);
      const owe = state.suppliers.reduce((a, x) => a + Math.max(0, x.balance), 0);
      const cashTxt = CUR_LIST.map(c => mc(round(allAccts().reduce((a, x) => a + acctBalance(x.id, c), 0)), c)).join('<br>');
      const cards = [['النقد والبنوك', cashTxt, 'text-amber-300', true], ['مبيعات اليوم (ر.ي)', sold, 'text-emerald-300'], ['مستحق للموردين (ر.ي)', owe, 'text-rose-300']];
      k.insertAdjacentHTML('beforeend', cards.map(c => '<div class="luxury-card rounded-2xl p-3"><div class="text-[11px] text-slate-400 font-bold">' + c[0] + '</div><div class="' + (c[3] ? 'text-xs leading-5' : 'text-base') + ' font-black ' + c[2] + ' mt-1">' + (c[3] ? (isAdmin() ? c[1] : '•••') : (isAdmin() || c[0].indexOf('مبيعات') === 0 ? m(c[1]) : '•••')) + '</div></div>').join(''));
    };
  }

  // ================= الأقسام والتهيئة =================
  const NAV = [
    ['purchases', 'fa-cart-flatbed', 'المشتريات'], ['accounts', 'fa-scale-balanced', 'الحسابات'], ['suppliers', 'fa-handshake', 'الموردون'], ['vouchers', 'fa-file-invoice-dollar', 'السندات'],
    ['devices', 'fa-mobile-screen', 'الأجهزة'], ['reports', 'fa-chart-pie', 'التقارير'], ['data', 'fa-database', 'البيانات والنسخ']
  ];
  const head = (t, sub) => '<div><h2 class="text-base font-black text-white">' + t + '</h2>' + (sub ? '<p class="text-xs text-slate-400">' + sub + '</p>' : '') + '</div>';
  const SEARCH = (id, ph, fn) => '<input id="' + id + '" oninput="' + fn + '" placeholder="' + ph + '" class="' + IN + '">';
  function buildSections() {
    const host = $('sec-dashboard').parentElement;
    const mk = (id, html) => { let s = $('sec-' + id); if (!s) { s = document.createElement('section'); s.id = 'sec-' + id; s.className = 'app-section hidden space-y-4'; host.appendChild(s); } s.innerHTML = html; };
    const pos = $('sec-pos');
    pos.innerHTML = '<div class="' + CARD + '">' + head('المبيعات والفواتير', 'فواتير متعددة الأصناف، بيع آجل، مرتجعات') + '<div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.openSale()">+ فاتورة مبيعات</button><button class="' + BD + '" onclick="ERP.openSaleReturn()">↩ مرتجع مبيعات</button></div>' + SEARCH('sl-q', 'بحث برقم الفاتورة أو اسم العميل', 'ERP.renderSales()') + '<div id="sl-list" class="space-y-2"></div><details class="pt-2"><summary class="text-xs font-black text-slate-300 cursor-pointer">فواتير النظام القديم (للاطلاع فقط)</summary><div id="sl-legacy" class="space-y-2 pt-2"></div></details></div>';
    mk('purchases', '<div class="' + CARD + '">' + head('المشتريات', 'فواتير الشراء من الموردين ومرتجعاتها') + '<div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.openPurchase()">+ فاتورة شراء</button><button class="' + BD + '" onclick="ERP.openPurchaseReturn()">↩ مرتجع مشتريات</button></div>' + SEARCH('pu-q', 'بحث برقم الفاتورة أو المورد', 'ERP.renderPurchases()') + '<div id="pu-list" class="space-y-2"></div></div>');
    mk('suppliers', '<div class="' + CARD + '">' + head('الموردون', 'حسابات الموردين وكشوفها') + '<form onsubmit="ERP.addSupplier(event)" class="' + ROW + ' grid grid-cols-2 gap-2"><input id="sp-name" required placeholder="اسم المورد *" class="' + IN + '"><input id="sp-phone" placeholder="الجوال" inputmode="tel" class="' + IN + '"><input id="sp-note" placeholder="ملاحظة" class="' + IN + '"><input id="sp-open" type="number" min="0" step="0.01" placeholder="رصيد افتتاحي له" class="' + IN + '"><button class="' + BG + ' col-span-2">إضافة مورد</button></form><div id="sp-list" class="space-y-2"></div></div>');
    mk('vouchers', '<div class="' + CARD + '">' + head('سندات القبض والصرف', 'تحصيل العملاء، سداد الموردين، المصروفات') + '<div class="grid grid-cols-2 gap-2"><button class="bg-emerald-600 text-white font-black py-2.5 rounded-xl text-xs" onclick="ERP.openVoucher(\'in\')">+ سند قبض</button><button class="bg-rose-700 text-white font-black py-2.5 rounded-xl text-xs" onclick="ERP.openVoucher(\'out\')">+ سند صرف</button></div>' + sel('vc-filter', [['all', 'الكل'], ['in', 'سندات القبض'], ['out', 'سندات الصرف']], 'all', 'ERP.renderVouchers()') + '<div id="vc-list" class="space-y-2"></div></div>');
    mk('accounts', '<div id="ac-over" class="' + CARD + '"></div><div id="ac-rates" class="' + CARD + '">' + ratesHtml() + '</div><div class="' + CARD + '">' + head('الحسابات', 'الصناديق والبنوك والعملاء والموردون والموظفون والقيود والتقارير') + '<div class="grid grid-cols-2 gap-2">' + TILES.map(t => '<button class="' + ROW + ' flex flex-col items-center gap-1.5 py-4 active:scale-95" onclick="ERP.accOpen(\'' + t[0] + '\')"><i class="fa-solid ' + t[1] + ' text-2xl text-amber-300"></i><span class="text-xs font-black text-white">' + t[2] + '</span></button>').join('') + '</div></div>');
    mk('devices', '<div class="' + CARD + '">' + head('الأجهزة بالرقم التسلسلي', 'IMEI وحالة كل جهاز') + '<div id="dv-sum" class="flex flex-wrap gap-1.5"></div><button class="' + BG + ' w-full" onclick="ERP.addDevice()">+ إضافة جهاز</button><div class="grid grid-cols-2 gap-2">' + SEARCH('dv-q', 'بحث IMEI أو موديل', 'ERP.renderDevices()') + sel('dv-st', [['all', 'كل الحالات'], ['instock', 'في المخزون'], ['sold', 'مباع'], ['repair', 'في الصيانة'], ['returned', 'مرتجع']], 'all', 'ERP.renderDevices()') + '</div><div id="dv-list" class="grid grid-cols-1 md:grid-cols-2 gap-2"></div></div>');
    const invs = $('sec-inventory');
    if (invs && !$('inv-tools')) { const d = document.createElement('div'); d.id = 'inv-tools'; d.className = CARD; d.innerHTML = '<div class="grid grid-cols-3 gap-2"><button class="' + BG + '" onclick="ERP.stkScreen()">الجرد</button><button class="' + BG + '" onclick="ERP.adjScreen()">التسوية</button><button class="' + BG + '" onclick="ERP.invRepScreen()">التقارير</button></div>'; invs.insertBefore(d, invs.firstChild); }
    const pw = $('sec-parts-warranty');
    if (pw && !$('scrap-tools')) { const d = document.createElement('div'); d.id = 'scrap-tools'; d.className = CARD; d.innerHTML = '<div><h2 class="text-base font-black text-white">مشتريات الخرائط والطافي وقطع التشليح</h2><p class="text-xs text-slate-400">تُضاف القطع السليمة إلى المخزون ويمكن سحبها لتذاكر الصيانة</p></div><button class="' + BG + ' w-full" onclick="ERP.scrapBuy()"><i class="fa-solid fa-memory ml-1"></i> + شراء خريطة / طافي / قطع تشليح</button><details><summary class="text-xs font-black text-slate-300 cursor-pointer">سجل مشتريات التشليح</summary><div id="scrap-log" class="space-y-2 pt-2"></div></details>'; pw.insertBefore(d, pw.firstChild); }
    const wtab = $('wtab-store'), wsp = $('workshop-store-panel');
    if (wtab && wsp && !$('workshop-techs-panel')) {
      const tabs = wtab.parentElement;
      if (tabs && tabs.insertAdjacentHTML) tabs.insertAdjacentHTML('beforeend', '<button onclick="switchWorkshopTab(\'techs\')" id="wtab-techs" class="px-3.5 py-2 rounded-xl text-xs font-black bg-slate-800 text-slate-300">الفنيون</button>');
      const tp = document.createElement('div'); tp.id = 'workshop-techs-panel'; tp.className = 'hidden space-y-3';
      tp.innerHTML = '<div class="' + ROW + ' space-y-2"><div class="text-xs font-black text-white">إضافة فني صيانة / برمجة</div><div class="grid grid-cols-2 gap-2">' + fld('الاسم *', '<input id="tc-name" class="' + IN + '">') + fld('الجوال', '<input id="tc-phone" inputmode="tel" class="' + IN + '">') + fld('التخصص', sel('tc-type', ['صيانة', 'برمجة', 'صيانة وبرمجة'].map(x => [x, x]), 'صيانة')) + fld('نسبة الفني من صافي التذكرة %', '<input id="tc-pct" type="number" min="0" max="100" value="100" class="' + IN + '">') + '</div><button class="' + BG + ' w-full" onclick="ERP.addTechUi()">إضافة الفني</button><div class="text-[10px] text-slate-400">عند تسليم التذكرة يُضاف إلى حساب الفني: (الإجمالي بعد خصم الزبون − تكلفة القطع المسحوبة والمشتراة) × نسبته.</div></div><div id="tech-list" class="space-y-2"></div>';
      wsp.insertAdjacentElement('afterend', tp);
    }
    const wp = $('workshop-customers-panel');
    if (wp) wp.innerHTML = '<div class="' + CARD + '"><button class="' + BG + ' w-full" onclick="ERP.openTicket()">+ تذكرة جديدة (صيانة / برمجة)</button><div id="tk-sum" class="flex flex-wrap gap-1.5"></div><div class="grid grid-cols-3 gap-2">' + SEARCH('tk-q', 'بحث رقم/عميل/IMEI', 'ERP.renderTickets()') + sel('tk-st', [['open', 'المفتوحة'], ['all', 'الكل']].concat(T_ST.map(x => [x, x])), 'open', 'ERP.renderTickets()') + sel('tk-sv', [['all', 'كل الخدمات']].concat(T_SERV.map(x => [x, x])), 'all', 'ERP.renderTickets()') + '</div><div id="tk-list" class="grid grid-cols-1 md:grid-cols-2 gap-2"></div></div>';
    mk('reports', '<div class="' + CARD + '">' + head('التقارير', 'الإيرادات حسب القسم، الأرباح، الجرد، الذمم') + '<div class="grid grid-cols-2 gap-2">' + sel('rp-range', [['today', 'اليوم'], ['week', 'هذا الأسبوع'], ['month', 'هذا الشهر'], ['all', 'كل الفترات'], ['custom', 'فترة مخصصة']], 'month', 'ERP.renderReports()') + '<div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.rpPrint()">طباعة</button><button class="bg-emerald-600 text-white font-bold rounded-xl text-xs" onclick="ERP.rpShare()">واتساب</button></div><div id="rp-custom" class="hidden grid grid-cols-2 gap-2 col-span-2"><input id="rp-from" type="date" value="' + isoDay(Date.now()) + '" onchange="ERP.renderReports()" class="' + IN + '"><input id="rp-to" type="date" value="' + isoDay(Date.now()) + '" onchange="ERP.renderReports()" class="' + IN + '"></div></div><div id="rp-body" class="space-y-3"></div></div>');
    mk('data', '<div class="' + CARD + '">' + head('البيانات والنسخ الاحتياطي', 'بياناتك محفوظة في التطبيق ونسخة ثانية على ذاكرة الجهاز') + '<div id="dt-info" class="' + ROW + ' text-xs space-y-1 text-slate-300"></div><div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.exportBackup()"><i class="fa-solid fa-download ml-1"></i> تصدير نسخة كاملة</button><label class="' + BD + ' text-center cursor-pointer flex items-center justify-center"><i class="fa-solid fa-upload ml-1"></i> استعادة نسخة<input type="file" accept=".json,application/json" class="hidden" onchange="importBackup(event)"></label></div></div><div class="' + CARD + '">' + head('اللقطات التلقائية', 'تُحفظ يومياً (آخر 14 يوماً) وقبل أي استعادة') + '<div id="dt-snaps" class="space-y-2"></div></div><div class="' + CARD + '">' + head('منطقة الخطر') + '<button class="' + BR + ' w-full py-2.5" onclick="ERP.resetData()">بدء بيانات جديدة (مسح الأمثلة والبيانات)</button></div>');
  }
  function buildNav() {
    const nav = $('main-nav'); if (!nav) return;
    const posBtn = nav.querySelector('.nav-btn[data-tab="pos"]');
    if (posBtn) posBtn.innerHTML = '<i class="fa-solid fa-receipt"></i> المبيعات';
    let after = posBtn;
    NAV.forEach(n => {
      if (nav.querySelector('.nav-btn[data-tab="' + n[0] + '"]')) return;
      const b = document.createElement('button');
      b.className = 'nav-btn'; b.dataset.tab = n[0]; b.setAttribute('onclick', "openSection('" + n[0] + "')");
      b.innerHTML = '<i class="fa-solid ' + n[1] + '"></i> ' + n[2];
      if (n[0] === 'suppliers' || n[0] === 'vouchers') b.style.display = 'none';
      if (after && after.nextSibling) nav.insertBefore(b, after.nextSibling); else nav.appendChild(b);
      after = b;
    });
  }
  function renderNew() {
    renderSales(); renderPurchases(); renderSuppliers(); renderVouchers(); renderCash(); renderDevices(); renderTickets(); renderReports(); renderAccounts(); renderScrapLog(); renderTechs();
    if ($('sec-data') && !$('sec-data').classList.contains('hidden')) renderData();
  }

  function init() {
    pickNewest(); normalize(); installSave();
    G.adjustStock = (orig => function (id, d) { const it = item(id); if (it && it.tracked) return showToast('الجوالات تُدار من قسم الأجهزة', 'error'); return orig(id, d); })(G.adjustStock);
    G.renderScrap = renderScrapLog;
    G.renderInventory = renderInventoryNew; G.renderCustomers = renderCustomers; G.addCustomerDebt = addCustomerDebt; G.payCustomerDebt = payCustomerDebt;
    G.exportBackup = exportBackup; G.importBackup = importBackup;
    G.renderDashboard = wrapDashboard(G.renderDashboard);
    const ra = G.renderAll;
    G.renderAll = function () { normalize(); ra(); try { renderNew(); } catch (e) { console.error('ERP render', e); } };
    if ($('sec-dashboard')) { buildSections(); buildNav(); }
    saveState();
  }
  ERP.init = init;
  ERP.flush = nativeFlush;
  if (typeof document !== 'undefined' && document.getElementById && document.getElementById('sec-dashboard')) init();
})();
