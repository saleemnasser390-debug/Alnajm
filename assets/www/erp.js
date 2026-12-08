/* نجم الجملة - وحدة المحاسبة والمخزون (المرحلة 1) */
(function () {
  'use strict';
  const G = window;
  const SCHEMA = 3;
  const PHONE_CAT = 'هواتف ذكية';
  const CONDS = ['جديد', 'مستعمل', 'مجدد'];
  const DEV_ST = { instock: 'في المخزون', sold: 'مباع', repair: 'في الصيانة', returned: 'مرتجع' };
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
    ['suppliers', 'devices', 'invoices', 'purchases', 'vouchers', 'ledger', 'cash', 'dayCloses'].forEach(k => { if (!Array.isArray(state[k])) state[k] = []; });
    if (!state.counters || typeof state.counters !== 'object') state.counters = {};
    ['purchase', 'receipt', 'payment', 'saleReturn', 'purchaseReturn'].forEach(k => { if (!state.counters[k]) state.counters[k] = 1; });
    if (!state.nextInvoice) state.nextInvoice = 1001;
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
  function normalize() { ensureCollections(); convertPhones(); syncTracked(); reconcileCustomers(); }

  // ================= قيود الحسابات والصندوق =================
  function recalcParty(party, id) {
    const p = party === 'c' ? cust(id) : supp(id);
    if (!p) return;
    const sum = state.ledger.filter(l => l.party === party && l.partyId === id).reduce((a, l) => a + l.debit - l.credit, 0);
    if (party === 'c') p.debt = round(sum); else p.balance = round(-sum);
  }
  function addLedger(party, partyId, kind, ref, debit, credit, label, ts) {
    state.ledger.push({ id: genId('l'), ts: ts || Date.now(), party, partyId, kind, ref, debit: round(debit), credit: round(credit), label });
    recalcParty(party, partyId);
  }
  function addCash(dir, amount, acct, cat, refType, refId, note, ts) {
    amount = round(amount);
    if (!(amount > 0)) return;
    acct = acct || 'cash';
    state.cash.push({ id: genId('k'), ts: ts || Date.now(), dir, amount, acct, cat, refType, refId, note: note || '' });
    if (acct !== 'cash') {
      const w = state.wallets.find(x => x.id === acct);
      if (w) w.balance = round(num(w.balance) + (dir === 'in' ? amount : -amount));
    }
  }
  function acctBalance(acct) {
    if (acct === 'cash') return round(state.cash.filter(k => k.acct === 'cash').reduce((a, k) => a + (k.dir === 'in' ? k.amount : -k.amount), 0));
    const w = state.wallets.find(x => x.id === acct);
    return w ? round(num(w.balance)) : 0;
  }
  const acctName = a => (a === 'cash' ? 'الصندوق (نقد)' : ((state.wallets.find(w => w.id === a) || {}).name || 'محفظة'));
  const payLabel = { cash: 'نقدي', credit: 'آجل', partial: 'دفع جزئي' };

  // ================= العمليات (المنطق المحاسبي) =================
  function resolvePay(pm, total, paidIn, hasParty, acct) {
    let paid;
    if (pm === 'cash') paid = total;
    else if (pm === 'credit') paid = 0;
    else if (pm === 'partial') {
      paid = round(num(paidIn));
      if (!(paid > 0 && paid < total)) return { error: 'المبلغ المدفوع يجب أن يكون أكبر من صفر وأقل من الإجمالي' };
    } else return { error: 'اختر طريقة الدفع' };
    if (pm !== 'cash' && !hasParty) return { error: 'اختر الطرف (عميل / مورد) للدفع الآجل أو الجزئي' };
    if (paid > 0 && acct !== 'cash' && !state.wallets.find(w => w.id === acct)) return { error: 'حساب الدفع غير صالح' };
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
    const pay = resolvePay(d.payMethod, total, d.paid, !!c, acct);
    if (pay.error) return fail(pay.error);
    const paid = pay.paid, ts = Date.now(), no = state.nextInvoice++;
    out.forEach(l => {
      if (l.deviceId) {
        const dv = state.devices.find(x => x.id === l.deviceId);
        dv.status = 'sold'; dv.soldInv = no; dv.soldTo = c ? c.name : ''; hist(dv, 'بيع بالفاتورة #' + no);
      } else { const it = item(l.itemId); it.qty = num(it.qty) - l.qty; }
    });
    const inv = { id: genId('inv'), type: 'sale', no, ts, date: dstr(ts), customerId: c ? c.id : '', customerName: c ? c.name : (d.customerName || 'عميل نقدي'), lines: out, subtotal, discount, total, paid, remaining: round(total - paid), payMethod: d.payMethod, acct, note: d.note || '', user: curUser() };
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
    if (refund === 'cash' && acct !== 'cash' && !state.wallets.find(w => w.id === acct)) return fail('حساب الصرف غير صالح');
    const ts = Date.now(), no = state.counters.saleReturn++;
    out.forEach(l => {
      if (l.deviceId) { const dv = state.devices.find(x => x.id === l.deviceId); if (dv) { dv.status = 'instock'; hist(dv, 'مرتجع من الفاتورة #' + inv.no); } }
      else { const it = item(l.itemId); if (it) it.qty = num(it.qty) + l.qty; }
    });
    const ret = { id: genId('ret'), type: 'saleReturn', no, refId: inv.id, refNo: inv.no, ts, date: dstr(ts), customerId: inv.customerId, customerName: inv.customerName, lines: out, total, refund, acct, note: d.note || '', user: curUser() };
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
    const pay = resolvePay(d.payMethod, total, d.paid, true, acct);
    if (pay.error) return fail(pay.error);
    const paid = pay.paid, ts = Date.now(), no = state.counters.purchase++;
    out.forEach(l => {
      const it = item(l.itemId);
      if (it.tracked) {
        l.deviceIds = [];
        l.imeis.forEach(im => {
          const dv = { id: genId('d'), itemId: it.id, imei: im, condition: l.cond, buyDate: ts, supplierId: s.id, cost: l.price, status: 'instock', note: '', hist: [], purchaseNo: no };
          hist(dv, 'شراء بالفاتورة P-' + no + ' من ' + s.name);
          state.devices.push(dv); l.deviceIds.push(dv.id);
        });
        it.cost = l.price;
      } else {
        const oldQ = Math.max(0, num(it.qty));
        it.cost = oldQ > 0 ? round((oldQ * num(it.cost) + l.qty * l.price) / (oldQ + l.qty)) : l.price;
        it.qty = oldQ + l.qty;
      }
    });
    const pur = { id: genId('pur'), type: 'purchase', no, ts, date: dstr(ts), supplierId: s.id, supplierName: s.name, supplierRef: d.supplierRef || '', lines: out, subtotal, discount, total, paid, remaining: round(total - paid), payMethod: d.payMethod, acct, note: d.note || '', user: curUser() };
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
    if (refund === 'cash' && acct !== 'cash' && !state.wallets.find(w => w.id === acct)) return fail('حساب الاستلام غير صالح');
    const ts = Date.now(), no = state.counters.purchaseReturn++;
    out.forEach(l => {
      if (l.deviceIds) l.deviceIds.forEach(id => { const dv = state.devices.find(x => x.id === id); dv.status = 'returned'; hist(dv, 'مرتجع للمورد (P-' + pur.no + ')'); });
      else { const it = item(l.itemId); it.qty = num(it.qty) - l.qty; }
    });
    const ret = { id: genId('pret'), type: 'purchaseReturn', no, refId: pur.id, refNo: pur.no, ts, date: dstr(ts), supplierId: s.id, supplierName: s.name, lines: out, total, refund, acct, note: d.note || '', user: curUser() };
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
    if (acct !== 'cash' && !state.wallets.find(w => w.id === acct)) return fail('الحساب غير صالح');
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
    } else if (party === 'other' || party === 'expense') {
      if (!category) return fail('اختر / اكتب البند');
      partyName = category;
    } else return fail('اختر نوع السند');
    const ts = Date.now(), no = type === 'in' ? state.counters.receipt++ : state.counters.payment++;
    const v = { id: genId('v'), type, no, ts, date: dstr(ts), party, partyId, partyName, category, amount, acct, note: d.note || '', user: curUser() };
    state.vouchers.unshift(v);
    const code = (type === 'in' ? 'RC' : 'PV') + no;
    if (party === 'customer') addLedger('c', partyId, 'receipt', code, 0, amount, 'سند قبض ' + code + (v.note ? ' - ' + v.note : ''), ts);
    if (party === 'supplier') addLedger('s', partyId, 'payment', code, amount, 0, 'سند صرف ' + code + (v.note ? ' - ' + v.note : ''), ts);
    addCash(type, amount, acct, party === 'customer' ? 'تحصيل من عميل' : party === 'supplier' ? 'سداد مورد' : (type === 'in' ? 'مقبوضات: ' : 'مصروف: ') + category, 'voucher', v.id, code, ts);
    return ok(v);
  }

  function daySummary(iso) {
    const start = new Date(iso + 'T00:00:00').getTime(), end = start + 86400000;
    const cashAll = state.cash.filter(k => k.acct === 'cash');
    const opening = round(cashAll.filter(k => k.ts < start).reduce((a, k) => a + (k.dir === 'in' ? k.amount : -k.amount), 0));
    const rows = state.cash.filter(k => k.ts >= start && k.ts < end).sort((a, b) => a.ts - b.ts);
    const cr = rows.filter(k => k.acct === 'cash');
    const tin = round(cr.filter(k => k.dir === 'in').reduce((a, k) => a + k.amount, 0));
    const tout = round(cr.filter(k => k.dir === 'out').reduce((a, k) => a + k.amount, 0));
    const cats = {};
    cr.forEach(k => { const key = (k.dir === 'in' ? '+ ' : '- ') + k.cat; cats[key] = round((cats[key] || 0) + k.amount); });
    return { iso, opening, in: tin, out: tout, closing: round(opening + tin - tout), rows, cats };
  }

  function statementRows(party, id) {
    let bal = 0;
    return state.ledger.filter(l => l.party === party && l.partyId === id).sort((a, b) => a.ts - b.ts).map(l => {
      bal = round(bal + (party === 'c' ? l.debit - l.credit : l.credit - l.debit));
      return { ts: l.ts, label: l.label, debit: l.debit, credit: l.credit, bal };
    });
  }

  ERP.engine = { createSale, createSaleReturn, createPurchase, createPurchaseReturn, createVoucher, daySummary, statementRows, acctBalance, returnedMap, purchaseReturnedMap, normalize, syncTracked, addLedger, addCash, recalcParty, round, num };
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
  const acctOpts = () => [['cash', 'الصندوق (نقد)']].concat(state.wallets.map(w => [w.id, 'محفظة: ' + w.name + ' (' + m(w.balance) + ')']));
  const custOpts = (first) => [['', first || '— اختر عميلاً —']].concat(state.customers.map(c => [c.id, c.name + (c.phone ? ' - ' + c.phone : '')]));
  const suppOpts = () => [['', '— اختر مورداً —']].concat(state.suppliers.map(s => [s.id, s.name]));
  const seg = (name, items, cur) => '<div class="erp-seg" id="' + name + '">' + items.map(i => '<button type="button" data-v="' + i[0] + '" class="' + (i[0] === cur ? 'on' : '') + '" onclick="ERP.' + name.replace(/-/g, '_') + '(\'' + i[0] + '\')">' + i[1] + '</button>').join('') + '</div>';
  const segOn = (name, v) => { const el = $(name); if (el) [].forEach.call(el.children, b => b.classList.toggle('on', b.dataset.v === v)); };
  const setTxt = (id, t) => { const el = $(id); if (el) el.innerHTML = t; };
  const show = (id, on) => { const el = $(id); if (el) el.classList.toggle('hidden', !on); };

  const layer = n => $(n === 2 ? 'erp-modal2' : 'erp-modal');
  function openModal(title, body, n) {
    n = n || 1;
    let el = layer(n);
    if (!el) { el = document.createElement('div'); el.id = n === 2 ? 'erp-modal2' : 'erp-modal'; document.body.appendChild(el); }
    el.innerHTML = '<div class="erp-head"><button class="erp-x" onclick="ERP.closeModal(' + n + ')"><i class="fa-solid fa-xmark"></i></button><div class="erp-title">' + title + '</div></div><div class="erp-body">' + body + '</div>';
    el.className = 'erp-open';
    el.scrollTop = 0;
  }
  function closeModal(n) { const el = layer(n || 1); if (el) { el.className = ''; el.innerHTML = ''; } }
  ERP.closeModal = n => closeModal(n);
  ERP.handleBack = function () {
    const m2 = $('erp-modal2'), m1 = $('erp-modal');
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
  function docTable(lines, withImei) {
    return '<table style="width:100%;border-collapse:collapse;font-size:11px"><tr style="border-bottom:1px solid #999"><th style="text-align:right">الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>' +
      lines.map(l => '<tr style="border-bottom:1px solid #ddd"><td>' + E(l.name) + (withImei && (l.imei || (l.imeis || []).length) ? '<div dir="ltr" style="font-size:9px">' + E(l.imei || l.imeis.join(', ')) + '</div>' : '') + '</td><td style="text-align:center">' + l.qty + '</td><td style="text-align:center">' + m(l.price) + '</td><td style="text-align:center">' + m(l.qty * l.price) + '</td></tr>').join('') + '</table>';
  }
  const hdrHtml = t => '<div style="text-align:center;border-bottom:1px solid #999;padding-bottom:6px"><div style="font-size:15px;font-weight:900">' + STORE + '</div><div style="font-size:11px">' + t + '</div><div dir="ltr" style="font-size:10px">' + PHONES().join(' • ') + '</div></div>';

  // ================= عملاء/موردون سريعون وصنف جديد =================
  let QCB = null;
  function quickCustomer(cb) {
    QCB = cb;
    openModal('عميل جديد', '<div class="space-y-3">' + fld('اسم العميل *', '<input id="qc-name" class="' + IN + '">') + fld('رقم الجوال', '<input id="qc-phone" inputmode="tel" class="' + IN + '">') + fld('ملاحظة', '<input id="qc-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.saveQuickCustomer()">حفظ العميل</button></div>', 2);
  }
  ERP.saveQuickCustomer = function () {
    const name = $('qc-name').value.trim(), phone = $('qc-phone').value.trim();
    if (!name) return showToast('اسم العميل مطلوب', 'error');
    if (phone && state.customers.some(c => c.phone === phone && c.name === name)) return showToast('العميل موجود مسبقاً', 'error');
    const c = { id: genId('c'), name, phone, debt: 0, note: $('qc-note').value.trim() };
    state.customers.unshift(c); saveState(); closeModal(2);
    if (QCB) QCB(c.id);
    renderCustomers();
    showToast('تمت إضافة العميل');
  };
  function quickSupplier(cb) {
    QCB = cb;
    openModal('مورد جديد', '<div class="space-y-3">' + fld('اسم المورد *', '<input id="qs-name" class="' + IN + '">') + fld('رقم الجوال', '<input id="qs-phone" inputmode="tel" class="' + IN + '">') + fld('ملاحظة', '<input id="qs-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.saveQuickSupplier()">حفظ المورد</button></div>', 2);
  }
  ERP.saveQuickSupplier = function () {
    const name = $('qs-name').value.trim();
    if (!name) return showToast('اسم المورد مطلوب', 'error');
    if (state.suppliers.some(s => s.name === name)) return showToast('المورد موجود مسبقاً', 'error');
    const s = { id: genId('s'), name, phone: $('qs-phone').value.trim(), note: $('qs-note').value.trim(), balance: 0 };
    state.suppliers.unshift(s); saveState(); closeModal(2);
    if (QCB) QCB(s.id);
    renderSuppliers();
    showToast('تمت إضافة المورد');
  };
  function quickItem(cb, preCat) {
    QCB = cb;
    const cats = [].map.call(($('inv-cat') || { options: [] }).options, o => [o.value, o.text]);
    if (!cats.length) cats.push([PHONE_CAT, PHONE_CAT]);
    openModal('صنف جديد', '<div class="space-y-3">' + fld('اسم الصنف / الموديل *', '<input id="qi-name" class="' + IN + '">') + fld('القسم', sel('qi-cat', cats, preCat || cats[0][0])) + fld('الباركود (اتركه فارغاً للتوليد)', '<input id="qi-code" class="' + IN + '">') +
      '<div class="grid grid-cols-3 gap-2">' + fld('جملة', '<input id="qi-wh" type="number" min="0" step="0.01" class="' + IN + '">') + fld('قطاعي', '<input id="qi-rt" type="number" min="0" step="0.01" class="' + IN + '">') + fld('حد إعادة الطلب', '<input id="qi-ro" type="number" min="0" value="2" class="' + IN + '">') + '</div>' +
      '<div class="text-[11px] text-slate-400">الجوالات تُضاف بالرقم التسلسلي (IMEI) عند الشراء.</div><button class="' + BG + ' w-full" onclick="ERP.saveQuickItem()">حفظ الصنف</button></div>', 2);
  }
  ERP.saveQuickItem = function () {
    const name = $('qi-name').value.trim();
    if (!name) return showToast('اسم الصنف مطلوب', 'error');
    const cat = $('qi-cat').value;
    let code = $('qi-code').value.trim() || ('NJM-' + Math.floor(100000 + Math.random() * 900000));
    if (state.inventory.some(i => (i.imei || '') === code)) return showToast('الباركود مستخدم لصنف آخر', 'error');
    const it = { id: genId('i'), name, category: cat, imei: code, qty: 0, cost: 0, wholesale: num($('qi-wh').value), retail: num($('qi-rt').value), installedCount: 0, profitEarned: 0, reorder: num($('qi-ro').value), tracked: cat === PHONE_CAT };
    state.inventory.unshift(it); saveState(); closeModal(2);
    if (QCB) QCB(it.id);
    renderInventory();
    showToast('تمت إضافة الصنف');
  };

  // ================= المبيعات =================
  let SD = null, saving = false;
  const priceFor = (it, mode) => num(mode === 'wholesale' ? it.wholesale : it.retail);
  function custInfo(id) { const c = cust(id); return c ? 'الرصيد السابق: <b class="' + (c.debt > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + m(c.debt) + '</b>' : ''; }

  ERP.openSale = function () {
    SD = { cust: '', mode: 'retail', lines: [], discount: 0, pm: 'cash', paid: 0, acct: 'cash', note: '' };
    openModal('فاتورة مبيعات جديدة',
      '<div class="space-y-3">' +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">العميل</label><div class="flex gap-2"><div class="flex-1" id="se-cust-box">' + sel('se-cust', custOpts('عميل نقدي (بدون حساب)'), '', 'ERP.seCust(this.value)') + '</div><button class="' + BD + '" onclick="ERP.seNewCust()">+ جديد</button></div><div id="se-prev" class="text-[11px] text-slate-300"></div></div>' +
      '<div class="' + ROW + ' space-y-2"><div class="grid grid-cols-2 gap-2">' + fld('التسعيرة', sel('se-mode', [['retail', 'قطاعي'], ['wholesale', 'جملة']], 'retail', 'ERP.seMode(this.value)')) + fld('بحث / باركود / IMEI', '<input id="se-q" autocomplete="off" oninput="ERP.seSearch(this.value)" onkeydown="if(event.key===\'Enter\')ERP.seEnter()" class="' + IN + '" placeholder="اكتب أو امسح الباركود">') + '</div><div id="se-sugg" class="space-y-1"></div></div>' +
      '<div id="se-lines" class="space-y-2"></div>' +
      '<div class="' + ROW + ' space-y-2">' + fld('الخصم', '<input id="se-disc" type="number" min="0" step="0.01" value="0" oninput="ERP.seDisc(this.value)" class="' + IN + '">') + '<div id="se-totals" class="text-xs space-y-1"></div></div>' +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الدفع</label>' + seg('se-pm', [['cash', 'نقدي'], ['partial', 'جزئي'], ['credit', 'آجل']], 'cash') +
      '<div id="se-acct-box">' + fld('الدفع إلى', sel('se-acct', acctOpts(), 'cash', 'ERP.seAcct(this.value)')) + '</div>' +
      '<div id="se-paid-box" class="hidden">' + fld('المبلغ المدفوع الآن', '<input id="se-paid" type="number" min="0" step="0.01" oninput="ERP.sePaid(this.value)" class="' + IN + '">') + '</div>' +
      '<div id="se-bal" class="text-[11px] text-slate-300"></div></div>' +
      fld('ملاحظة', '<input id="se-note" class="' + IN + '">') +
      '<button id="se-save" class="' + BG + ' w-full" onclick="ERP.seSave()"><i class="fa-solid fa-check ml-1"></i> حفظ الفاتورة</button></div>');
    saleLines(); saleTotals();
  };
  ERP.seCust = v => { SD.cust = v; setTxt('se-prev', custInfo(v)); saleTotals(); };
  ERP.seNewCust = () => quickCustomer(id => { $('se-cust-box').innerHTML = sel('se-cust', custOpts('عميل نقدي (بدون حساب)'), id, 'ERP.seCust(this.value)'); ERP.seCust(id); });
  ERP.seMode = v => { SD.mode = v; };
  ERP.seAcct = v => { SD.acct = v; };
  ERP.se_pm = v => {
    SD.pm = v; segOn('se-pm', v);
    show('se-paid-box', v === 'partial'); show('se-acct-box', v !== 'credit');
    saleTotals();
  };
  ERP.sePaid = v => { SD.paid = num(v); saleTotals(); };
  ERP.seDisc = v => { SD.discount = Math.max(0, num(v)); saleTotals(); };
  ERP.seSearch = function (v) {
    const q = v.trim().toLowerCase(), box = $('se-sugg');
    if (!q) { box.innerHTML = ''; return; }
    const rows = [];
    if (q.length >= 4) devs(null, 'instock').concat(state.devices.filter(d => d.status === 'instock' && d.imei && d.imei.toLowerCase().includes(q))).filter((d, i, a) => d.imei && d.imei.toLowerCase().includes(q) && a.indexOf(d) === i).slice(0, 4).forEach(d => {
      const it = item(d.itemId); if (it) rows.push('<button class="w-full text-right ' + ROW + ' text-xs" onclick="ERP.seAdd(\'' + it.id + '\',\'' + d.id + '\')"><b>' + E(it.name) + '</b> <span dir="ltr" class="text-amber-300">' + E(d.imei) + '</span> <span class="text-slate-400">' + E(d.condition) + '</span></button>');
    });
    state.inventory.filter(i => !i.tracked && num(i.qty) > 0 && ((i.name || '').toLowerCase().includes(q) || (i.imei || '').toLowerCase().includes(q))).slice(0, 6).forEach(it => rows.push('<button class="w-full text-right ' + ROW + ' text-xs flex justify-between" onclick="ERP.seAdd(\'' + it.id + '\')"><b>' + E(it.name) + '</b><span class="text-emerald-300">' + it.qty + ' • ' + m(priceFor(it, SD.mode)) + '</span></button>'));
    state.inventory.filter(i => i.tracked && avail(i) > 0 && (i.name || '').toLowerCase().includes(q)).slice(0, 4).forEach(it => rows.push('<button class="w-full text-right ' + ROW + ' text-xs flex justify-between" onclick="ERP.seAdd(\'' + it.id + '\')"><b>' + E(it.name) + '</b><span class="text-emerald-300">' + avail(it) + ' جهاز • ' + m(priceFor(it, SD.mode)) + '</span></button>'));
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
    if (it.tracked) {
      const used = SD.lines.map(l => l.deviceId); let id = deviceId;
      if (!id) { const f = devs(itemId, 'instock').find(d => used.indexOf(d.id) < 0); if (!f) return showToast('لا توجد أجهزة متاحة لهذا الموديل', 'error'); id = f.id; }
      else if (used.indexOf(id) >= 0) return showToast('الجهاز مضاف مسبقاً', 'error');
      SD.lines.push({ itemId, qty: 1, price: priceFor(it, SD.mode), deviceId: id });
    } else {
      const ex = SD.lines.find(l => l.itemId === itemId);
      if (ex) { if (ex.qty + 1 > num(it.qty)) return showToast('لا توجد كمية أكبر في المخزون', 'error'); ex.qty++; }
      else { if (num(it.qty) < 1) return showToast('الصنف غير متوفر', 'error'); SD.lines.push({ itemId, qty: 1, price: priceFor(it, SD.mode), deviceId: '' }); }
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
      return '<div class="' + ROW + ' space-y-2"><div class="flex justify-between items-start"><b class="text-sm text-white">' + E(it.name) + '</b><button class="' + BR + '" onclick="ERP.seDel(' + i + ')"><i class="fa-solid fa-trash"></i></button></div><div class="grid grid-cols-4 gap-2">' + body + fld('السعر', '<input type="number" min="0" step="0.01" value="' + l.price + '" oninput="ERP.sePrice(' + i + ',this.value)" class="' + IN + '">', 'col-span-2') + '</div><div class="text-left text-xs text-emerald-300 font-black">الإجمالي: <span id="se-lt-' + i + '">' + m(l.qty * l.price) + '</span></div></div>';
    }).join('') : empty('أضف أصنافاً بالبحث أو بالباركود'));
  }
  ERP.seDev = (i, v) => { SD.lines[i].deviceId = v; };
  ERP.seQty = (i, v) => {
    const l = SD.lines[i], it = item(l.itemId); let q = Math.floor(num(v));
    if (q > num(it.qty)) { q = num(it.qty); showToast('الكمية المتوفرة ' + q + ' فقط', 'error'); }
    l.qty = q; setTxt('se-lt-' + i, m(l.qty * l.price)); saleTotals();
  };
  ERP.sePrice = (i, v) => { const l = SD.lines[i]; l.price = num(v); setTxt('se-lt-' + i, m(l.qty * l.price)); saleTotals(); };
  ERP.seDel = i => { SD.lines.splice(i, 1); saleLines(); saleTotals(); };
  function saleTotals() {
    if (!SD) return;
    const sub = round(SD.lines.reduce((a, l) => a + l.qty * l.price, 0)), disc = Math.min(round(SD.discount), sub), total = round(sub - disc);
    if (SD.pm === 'cash') SD.paid = total; else if (SD.pm === 'credit') SD.paid = 0;
    const rem = round(total - SD.paid);
    setTxt('se-totals', '<div class="flex justify-between"><span>المجموع الفرعي</span><b>' + m(sub) + '</b></div><div class="flex justify-between"><span>الخصم</span><b class="text-rose-300">' + m(disc) + '</b></div><div class="flex justify-between text-base"><span>الإجمالي النهائي</span><b class="text-amber-300">' + m(total) + '</b></div>');
    const c = cust(SD.cust);
    setTxt('se-bal', 'المتبقي على العميل: <b class="text-rose-300">' + m(Math.max(0, rem)) + '</b>' + (c ? ' • الرصيد بعد الفاتورة: <b class="text-amber-300">' + m(c.debt + Math.max(0, rem)) + '</b>' : ''));
  }
  ERP.seSave = function () {
    if (saving) return;
    SD.note = $('se-note').value;
    saving = true;
    try {
      const r = createSale({ customerId: SD.cust, lines: SD.lines, discount: SD.discount, payMethod: SD.pm, paid: SD.paid, acct: SD.acct, note: SD.note });
      if (!r.ok) return showToast(r.error, 'error');
      saveState(); closeModal(1); renderAll();
      showToast('تم حفظ الفاتورة #' + r.doc.no);
      ERP.showInvoice(r.doc.id);
    } finally { saving = false; }
  };

  const allInvoices = () => state.invoices.slice();
  function invCode(x) { return x.type === 'sale' ? '#' + x.no : 'R-' + x.no; }
  function renderSales() {
    const el = $('sl-list'); if (!el) return;
    const q = ($('sl-q') || { value: '' }).value.trim().toLowerCase();
    const list = allInvoices().filter(x => !q || String(x.no).includes(q) || (x.customerName || '').toLowerCase().includes(q)).slice(0, 80);
    el.innerHTML = list.length ? list.map(x => '<button class="w-full text-right ' + ROW + ' flex items-center justify-between gap-2" onclick="ERP.showInvoice(\'' + x.id + '\')"><div><div class="text-xs font-black text-white">' + (x.type === 'sale' ? 'فاتورة ' : 'مرتجع ') + invCode(x) + ' • ' + E(x.customerName) + '</div><div class="text-[11px] text-slate-400">' + x.date + ' ' + tstr(x.ts) + (x.type === 'sale' ? ' • ' + payLabel[x.payMethod] : ' • ' + (x.refund === 'cash' ? 'نقداً' : 'على الحساب')) + '</div></div><div class="text-left"><div class="text-sm font-black ' + (x.type === 'sale' ? 'text-emerald-300' : 'text-rose-300') + '">' + (x.type === 'sale' ? '' : '-') + m(x.total) + '</div>' + (x.type === 'sale' && x.remaining > 0 ? '<div class="text-[10px] text-rose-300">متبقي ' + m(x.remaining) + '</div>' : '') + '</div></button>').join('') : empty('لا توجد فواتير');
    const lg = $('sl-legacy');
    if (lg) lg.innerHTML = (state.sales || []).length ? (state.sales).slice(0, 60).map(s => '<div class="' + ROW + ' flex justify-between text-xs"><div><b class="text-white">#' + s.inv + ' • ' + E(s.itemName) + ' × ' + s.qty + '</b><div class="text-[11px] text-slate-400">' + E(s.customer) + ' • ' + E(s.payMethod) + ' • ' + E(s.date) + '</div></div><b class="text-emerald-300">' + m(s.total) + '</b></div>').join('') : empty('لا توجد فواتير قديمة');
  }
  ERP.renderSales = renderSales;

  function invText(x) {
    return STORE + '\n' + (x.type === 'sale' ? 'فاتورة مبيعات ' : 'مرتجع مبيعات ') + invCode(x) + ' - ' + x.date + '\nالعميل: ' + x.customerName + '\n' +
      x.lines.map(l => '- ' + l.name + (l.imei ? ' (IMEI ' + l.imei + ')' : '') + ' × ' + l.qty + ' = ' + m(l.qty * l.price)).join('\n') +
      '\nالإجمالي: ' + m(x.total) + (x.type === 'sale' ? '\nالمدفوع: ' + m(x.paid) + '\nالمتبقي: ' + m(x.remaining) : '') + '\n' + PHONES()[0];
  }
  ERP.showInvoice = function (id) {
    const x = state.invoices.find(v => v.id === id); if (!x) return;
    const c = cust(x.customerId);
    openModal((x.type === 'sale' ? 'فاتورة ' : 'مرتجع ') + invCode(x),
      '<div class="space-y-3"><div class="' + ROW + ' text-xs space-y-1"><div>العميل: <b class="text-white">' + E(x.customerName) + '</b></div><div>التاريخ: ' + x.date + ' ' + tstr(x.ts) + ' • المستخدم: ' + E(x.user || '-') + '</div>' + (x.refNo ? '<div>مرتبط بالفاتورة #' + x.refNo + '</div>' : '') + '</div>' +
      x.lines.map(l => '<div class="' + ROW + ' flex justify-between text-xs"><div><b class="text-white">' + E(l.name) + '</b>' + (l.imei ? '<div dir="ltr" class="text-amber-300">' + E(l.imei) + '</div>' : '') + '<div class="text-slate-400">' + l.qty + ' × ' + m(l.price) + '</div></div><b class="text-emerald-300">' + m(l.qty * l.price) + '</b></div>').join('') +
      '<div class="' + ROW + ' text-xs space-y-1">' + (x.type === 'sale' ? '<div class="flex justify-between"><span>المجموع</span><b>' + m(x.subtotal) + '</b></div><div class="flex justify-between"><span>الخصم</span><b>' + m(x.discount) + '</b></div>' : '') + '<div class="flex justify-between text-base"><span>الإجمالي</span><b class="text-amber-300">' + m(x.total) + '</b></div>' +
      (x.type === 'sale' ? '<div class="flex justify-between"><span>المدفوع (' + payLabel[x.payMethod] + ' - ' + E(acctName(x.acct)) + ')</span><b class="text-emerald-300">' + m(x.paid) + '</b></div><div class="flex justify-between"><span>المتبقي</span><b class="text-rose-300">' + m(x.remaining) + '</b></div>' : '<div>طريقة الإرجاع: ' + (x.refund === 'cash' ? 'نقداً (' + E(acctName(x.acct)) + ')' : 'خصم من حساب العميل') + '</div>') + (c ? '<div class="pt-1 border-t border-white/10">رصيد العميل الحالي: <b class="text-amber-300">' + m(c.debt) + '</b></div>' : '') + '</div>' +
      '<div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.printInvoice(\'' + x.id + '\')"><i class="fa-solid fa-print ml-1"></i> طباعة</button><button class="bg-emerald-600 text-white font-bold py-2.5 rounded-xl text-xs" onclick="ERP.waInvoice(\'' + x.id + '\')"><i class="fa-brands fa-whatsapp ml-1"></i> واتساب</button>' +
      (x.type === 'sale' ? '<button class="' + BD + ' col-span-2" onclick="ERP.openSaleReturn(\'' + x.id + '\')">↩ مرتجع على هذه الفاتورة</button>' : '') + '</div></div>');
  };
  ERP.waInvoice = id => { const x = state.invoices.find(v => v.id === id); if (x) waShare(invText(x), (cust(x.customerId) || {}).phone); };
  ERP.printInvoice = function (id) {
    const x = state.invoices.find(v => v.id === id); if (!x) return;
    printHtml(hdrHtml((x.type === 'sale' ? 'فاتورة مبيعات ' : 'مرتجع مبيعات ') + invCode(x)) + '<div style="font-size:11px;padding:6px 0">العميل: <b>' + E(x.customerName) + '</b> • ' + x.date + ' ' + tstr(x.ts) + '</div>' + docTable(x.lines, true) +
      '<div style="font-size:12px;padding-top:6px"><div>الإجمالي: <b>' + m(x.total) + '</b></div>' + (x.type === 'sale' ? '<div>المدفوع: ' + m(x.paid) + '</div><div>المتبقي: <b>' + m(x.remaining) + '</b></div>' : '') + '</div>');
  };

  // ---- مرتجع المبيعات ----
  let RD = null;
  ERP.openSaleReturn = function (invId) {
    const sales = state.invoices.filter(x => x.type === 'sale').slice(0, 150);
    if (!sales.length) return showToast('لا توجد فواتير مبيعات', 'error');
    RD = { inv: invId || sales[0].id, qty: {}, refund: 'cash', acct: 'cash' };
    openModal('مرتجع مبيعات', '<div class="space-y-3">' + fld('الفاتورة الأصلية', sel('rt-inv', sales.map(x => [x.id, '#' + x.no + ' - ' + x.customerName + ' - ' + m(x.total)]), RD.inv, 'ERP.rtPick(this.value)')) + '<div id="rt-lines" class="space-y-2"></div><div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الإرجاع</label><div id="rt-refund"></div><div id="rt-acct-box">' + fld('الصرف من', sel('rt-acct', acctOpts(), 'cash', 'ERP.rtAcct(this.value)')) + '</div></div><div id="rt-total" class="text-sm font-black text-amber-300"></div>' + fld('ملاحظة', '<input id="rt-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.rtSave()">حفظ المرتجع</button></div>');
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
      return '<div class="' + ROW + ' flex items-center justify-between gap-2 text-xs"><div><b class="text-white">' + E(l.name) + '</b>' + (l.imei ? '<div dir="ltr" class="text-amber-300">' + E(l.imei) + '</div>' : '') + '<div class="text-slate-400">بيع ' + l.qty + ' • مُرجع ' + (rm[i] || 0) + ' • السعر ' + m(l.price) + '</div></div>' +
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
  const suppInfo = id => { const s = supp(id); return s ? 'المستحق للمورد حالياً: <b class="' + (s.balance > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + m(s.balance) + '</b>' : ''; };
  ERP.openPurchase = function () {
    PD = { supp: '', lines: [], discount: 0, pm: 'cash', paid: 0, acct: 'cash' };
    openModal('فاتورة مشتريات جديدة',
      '<div class="space-y-3"><div class="' + ROW + ' space-y-2"><label class="' + LB + '">المورد *</label><div class="flex gap-2"><div class="flex-1" id="pd-supp-box">' + sel('pd-supp', suppOpts(), '', 'ERP.pdSupp(this.value)') + '</div><button class="' + BD + '" onclick="ERP.pdNewSupp()">+ جديد</button></div><div id="pd-prev" class="text-[11px] text-slate-300"></div>' + fld('رقم فاتورة المورد (اختياري)', '<input id="pd-ref" class="' + IN + '">') + '</div>' +
      '<div class="' + ROW + ' space-y-2"><div class="flex gap-2"><input id="pd-q" autocomplete="off" oninput="ERP.pdSearch(this.value)" class="' + IN + '" placeholder="بحث عن صنف أو باركود"><button class="' + BD + ' whitespace-nowrap" onclick="ERP.pdNewItem()">+ صنف</button></div><div id="pd-sugg" class="space-y-1"></div></div>' +
      '<div id="pd-lines" class="space-y-2"></div>' +
      '<div class="' + ROW + ' space-y-2">' + fld('الخصم', '<input id="pd-disc" type="number" min="0" step="0.01" value="0" oninput="ERP.pdDisc(this.value)" class="' + IN + '">') + '<div id="pd-totals" class="text-xs space-y-1"></div></div>' +
      '<div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الدفع</label>' + seg('pd-pm', [['cash', 'نقدي'], ['partial', 'جزئي'], ['credit', 'آجل']], 'cash') +
      '<div id="pd-acct-box">' + fld('الدفع من', sel('pd-acct', acctOpts(), 'cash', 'ERP.pdAcct(this.value)')) + '</div><div id="pd-paid-box" class="hidden">' + fld('المبلغ المدفوع الآن', '<input id="pd-paid" type="number" min="0" step="0.01" oninput="ERP.pdPaid(this.value)" class="' + IN + '">') + '</div><div id="pd-bal" class="text-[11px] text-slate-300"></div></div>' +
      fld('ملاحظة', '<input id="pd-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.pdSave()"><i class="fa-solid fa-check ml-1"></i> حفظ فاتورة الشراء</button></div>');
    purLines(); purTotals();
  };
  ERP.pdSupp = v => { PD.supp = v; setTxt('pd-prev', suppInfo(v)); purTotals(); };
  ERP.pdNewSupp = () => quickSupplier(id => { $('pd-supp-box').innerHTML = sel('pd-supp', suppOpts(), id, 'ERP.pdSupp(this.value)'); ERP.pdSupp(id); });
  ERP.pdNewItem = () => quickItem(id => ERP.pdAdd(id));
  ERP.pdAcct = v => { PD.acct = v; };
  ERP.pd_pm = v => { PD.pm = v; segOn('pd-pm', v); show('pd-paid-box', v === 'partial'); show('pd-acct-box', v !== 'credit'); purTotals(); };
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
    else PD.lines.push({ itemId, qty: 1, price: num(it.cost) || '', imeisText: '', cond: 'جديد' });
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
      return '<div class="' + ROW + ' space-y-2"><div class="flex justify-between"><b class="text-sm text-white">' + E(it.name) + '</b><button class="' + BR + '" onclick="ERP.pdDel(' + i + ')"><i class="fa-solid fa-trash"></i></button></div>' + top + fld('سعر الشراء (للوحدة)', '<input type="number" min="0" step="0.01" value="' + l.price + '" oninput="ERP.pdPrice(' + i + ',this.value)" class="' + IN + '">') + '<div class="text-left text-xs text-emerald-300 font-black">الإجمالي: <span id="pd-lt-' + i + '">' + m(pdQty(l) * num(l.price)) + '</span></div></div>';
    }).join('') : empty('أضف أصنافاً للفاتورة'));
  }
  const pdLt = i => { const l = PD.lines[i]; setTxt('pd-lt-' + i, m(pdQty(l) * num(l.price))); purTotals(); };
  ERP.pdImei = (i, v) => { PD.lines[i].imeisText = v; setTxt('pd-cnt-' + i, pdQty(PD.lines[i])); pdLt(i); };
  ERP.pdCond = (i, v) => { PD.lines[i].cond = v; };
  ERP.pdQ = (i, v) => { PD.lines[i].qty = Math.max(0, Math.floor(num(v))); pdLt(i); };
  ERP.pdPrice = (i, v) => { PD.lines[i].price = v; pdLt(i); };
  ERP.pdDel = i => { PD.lines.splice(i, 1); purLines(); purTotals(); };
  function purTotals() {
    if (!PD) return;
    const sub = round(PD.lines.reduce((a, l) => a + pdQty(l) * num(l.price), 0)), disc = Math.min(round(PD.discount), sub), total = round(sub - disc);
    if (PD.pm === 'cash') PD.paid = total; else if (PD.pm === 'credit') PD.paid = 0;
    const rem = round(total - PD.paid), s = supp(PD.supp);
    setTxt('pd-totals', '<div class="flex justify-between"><span>المجموع الفرعي</span><b>' + m(sub) + '</b></div><div class="flex justify-between"><span>الخصم</span><b class="text-rose-300">' + m(disc) + '</b></div><div class="flex justify-between text-base"><span>الإجمالي</span><b class="text-amber-300">' + m(total) + '</b></div>');
    setTxt('pd-bal', 'المتبقي للمورد: <b class="text-rose-300">' + m(Math.max(0, rem)) + '</b>' + (s ? ' • الرصيد بعد الفاتورة: <b class="text-amber-300">' + m(s.balance + Math.max(0, rem)) + '</b>' : ''));
  }
  ERP.pdSave = function () {
    if (saving) return;
    const lines = PD.lines.map(l => ({ itemId: l.itemId, qty: l.qty, price: l.price, imeis: imeiList(l.imeisText), cond: l.cond }));
    const total = round(lines.reduce((a, l) => a + (item(l.itemId).tracked ? l.imeis.length : Math.floor(num(l.qty))) * num(l.price), 0) - PD.discount);
    if (PD.pm !== 'credit' && PD.acct && PD.supp) {
      const paid = PD.pm === 'cash' ? total : num(PD.paid);
      if (paid > acctBalance(PD.acct) && !confirm('رصيد ' + acctName(PD.acct) + ' (' + m(acctBalance(PD.acct)) + ') أقل من المبلغ المدفوع. المتابعة؟')) return;
    }
    saving = true;
    try {
      const r = createPurchase({ supplierId: PD.supp, lines, discount: PD.discount, payMethod: PD.pm, paid: PD.paid, acct: PD.acct, supplierRef: $('pd-ref').value, note: $('pd-note').value });
      if (!r.ok) return showToast(r.error, 'error');
      saveState(); closeModal(1); renderAll(); showToast('تم حفظ فاتورة الشراء P-' + r.doc.no); ERP.showPurchase(r.doc.id);
    } finally { saving = false; }
  };
  function renderPurchases() {
    const el = $('pu-list'); if (!el) return;
    const q = ($('pu-q') || { value: '' }).value.trim().toLowerCase();
    const list = state.purchases.filter(x => !q || String(x.no).includes(q) || (x.supplierName || '').toLowerCase().includes(q)).slice(0, 80);
    el.innerHTML = list.length ? list.map(x => '<button class="w-full text-right ' + ROW + ' flex items-center justify-between gap-2" onclick="ERP.showPurchase(\'' + x.id + '\')"><div><div class="text-xs font-black text-white">' + (x.type === 'purchase' ? 'شراء P-' : 'مرتجع PR-') + x.no + ' • ' + E(x.supplierName) + '</div><div class="text-[11px] text-slate-400">' + x.date + ' ' + tstr(x.ts) + (x.type === 'purchase' ? ' • ' + payLabel[x.payMethod] : '') + '</div></div><div class="text-left"><div class="text-sm font-black ' + (x.type === 'purchase' ? 'text-amber-300' : 'text-rose-300') + '">' + m(x.total) + '</div>' + (x.type === 'purchase' && x.remaining > 0 ? '<div class="text-[10px] text-rose-300">متبقي ' + m(x.remaining) + '</div>' : '') + '</div></button>').join('') : empty('لا توجد فواتير مشتريات');
  }
  ERP.renderPurchases = renderPurchases;
  ERP.showPurchase = function (id) {
    const x = state.purchases.find(v => v.id === id); if (!x) return;
    openModal((x.type === 'purchase' ? 'فاتورة شراء P-' : 'مرتجع مشتريات PR-') + x.no,
      '<div class="space-y-3"><div class="' + ROW + ' text-xs space-y-1"><div>المورد: <b class="text-white">' + E(x.supplierName) + '</b></div><div>' + x.date + ' ' + tstr(x.ts) + (x.supplierRef ? ' • فاتورة المورد: ' + E(x.supplierRef) : '') + '</div></div>' +
      x.lines.map(l => '<div class="' + ROW + ' flex justify-between text-xs"><div><b class="text-white">' + E(l.name) + '</b>' + (l.imeis ? '<div dir="ltr" class="text-amber-300 break-all">' + E(l.imeis.join(' ، ')) + '</div>' : '') + '<div class="text-slate-400">' + l.qty + ' × ' + m(l.price) + '</div></div><b class="text-amber-300">' + m(l.qty * l.price) + '</b></div>').join('') +
      '<div class="' + ROW + ' text-xs space-y-1"><div class="flex justify-between text-base"><span>الإجمالي</span><b class="text-amber-300">' + m(x.total) + '</b></div>' + (x.type === 'purchase' ? '<div class="flex justify-between"><span>المدفوع (' + payLabel[x.payMethod] + ')</span><b class="text-emerald-300">' + m(x.paid) + '</b></div><div class="flex justify-between"><span>المتبقي للمورد</span><b class="text-rose-300">' + m(x.remaining) + '</b></div>' : '<div>طريقة الإرجاع: ' + (x.refund === 'cash' ? 'استرداد نقدي' : 'خصم من حساب المورد') + '</div>') + '</div>' +
      (x.type === 'purchase' ? '<button class="' + BD + ' w-full" onclick="ERP.openPurchaseReturn(\'' + x.id + '\')">↩ مرتجع مشتريات على هذه الفاتورة</button>' : '') + '</div>');
  };

  // ---- مرتجع المشتريات ----
  let PRD = null;
  ERP.openPurchaseReturn = function (pid) {
    const list = state.purchases.filter(x => x.type === 'purchase').slice(0, 150);
    if (!list.length) return showToast('لا توجد فواتير مشتريات', 'error');
    PRD = { pur: pid || list[0].id, qty: {}, devs: {}, refund: 'account', acct: 'cash' };
    openModal('مرتجع مشتريات', '<div class="space-y-3">' + fld('فاتورة الشراء الأصلية', sel('pr-pur', list.map(x => [x.id, 'P-' + x.no + ' - ' + x.supplierName + ' - ' + m(x.total)]), PRD.pur, 'ERP.prPick(this.value)')) + '<div id="pr-lines" class="space-y-2"></div><div class="' + ROW + ' space-y-2"><label class="' + LB + '">طريقة الإرجاع</label>' + seg('pr-ref', [['account', 'خصم من حساب المورد'], ['cash', 'استرداد نقدي']], 'account') + '<div id="pr-acct-box" class="hidden">' + fld('استلام المبلغ في', sel('pr-acct', acctOpts(), 'cash', 'ERP.prAcct(this.value)')) + '</div></div>' + fld('ملاحظة', '<input id="pr-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.prSave()">حفظ المرتجع</button></div>');
    ERP.prPick(PRD.pur);
  };
  ERP.prPick = function (id) {
    PRD.pur = id; PRD.qty = {}; PRD.devs = {};
    const p = state.purchases.find(x => x.id === id), rm = purchaseReturnedMap(id);
    setTxt('pr-lines', p.lines.map((l, i) => {
      const it = item(l.itemId) || {};
      if (it.tracked) {
        const rows = (l.deviceIds || []).map(did => state.devices.find(d => d.id === did)).filter(Boolean).map(d => '<label class="flex items-center gap-2 text-[11px]"><input type="checkbox" ' + (d.status === 'instock' ? '' : 'disabled') + ' onchange="ERP.prDev(' + i + ',\'' + d.id + '\',this.checked)"><span dir="ltr">' + E(d.imei) + '</span><span class="text-slate-400">' + DEV_ST[d.status] + '</span></label>').join('');
        return '<div class="' + ROW + ' space-y-1 text-xs"><b class="text-white">' + E(l.name) + '</b><div class="text-slate-400">سعر الشراء ' + m(l.price) + '</div>' + rows + '</div>';
      }
      const left = l.qty - (rm[i] || 0);
      return '<div class="' + ROW + ' flex items-center justify-between gap-2 text-xs"><div><b class="text-white">' + E(l.name) + '</b><div class="text-slate-400">اشتريت ' + l.qty + ' • مُرجع ' + (rm[i] || 0) + ' • ' + m(l.price) + '</div></div>' + (left > 0 ? '<input type="number" min="0" max="' + left + '" value="0" oninput="ERP.prQty(' + i + ',this.value,' + left + ')" class="w-20 bg-[#090a0d] border border-slate-700 rounded-xl px-2 py-2 text-xs font-bold text-white">' : '<span class="text-rose-300">تم إرجاعه</span>') + '</div>';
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
    el.innerHTML = state.suppliers.length ? state.suppliers.slice().sort((a, b) => b.balance - a.balance).map(s => '<div class="' + ROW + ' space-y-2 text-xs"><div class="flex justify-between"><div><div class="font-black text-sm text-white">' + E(s.name) + '</div><div class="text-slate-400">' + E(s.phone || 'بدون رقم') + (s.note ? ' • ' + E(s.note) : '') + '</div></div><div class="text-left"><div class="text-[10px] text-slate-400">المستحق له</div><b class="text-sm ' + (s.balance > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + m(s.balance) + '</b></div></div><div class="flex flex-wrap gap-1.5 pt-2 border-t border-white/10"><button class="' + BD + '" onclick="ERP.showStatement(\'s\',\'' + s.id + '\')">كشف حساب</button><button class="' + BD + '" onclick="ERP.openVoucher(\'out\',{party:\'supplier\',partyId:\'' + s.id + '\'})">سند صرف</button>' + (s.phone ? '<button class="bg-emerald-600 text-white font-bold px-3 py-2 rounded-xl text-[11px]" onclick="ERP.waParty(\'s\',\'' + s.id + '\')"><i class="fa-brands fa-whatsapp"></i></button>' : '') + '</div></div>').join('') : empty('لا يوجد موردون');
  }
  ERP.waParty = function (party, id) {
    const p = party === 'c' ? cust(id) : supp(id); if (!p) return;
    const bal = party === 'c' ? p.debt : p.balance;
    waShare(STORE + '\nكشف حساب: ' + p.name + '\n' + (party === 'c' ? 'الرصيد المستحق عليكم: ' : 'الرصيد المستحق لكم: ') + m(bal) + '\n' + PHONES()[0], p.phone);
  };
  ERP.showStatement = function (party, id) {
    const p = party === 'c' ? cust(id) : supp(id); if (!p) return;
    const rows = statementRows(party, id), bal = party === 'c' ? p.debt : p.balance;
    const th = party === 'c' ? ['مدين', 'دائن'] : ['دفعنا/مرتجع', 'علينا'];
    const tr = rows.map(r => '<tr class="border-b border-white/10"><td class="py-1.5">' + dstr(r.ts) + '</td><td>' + E(r.label) + '</td><td class="text-center">' + (party === 'c' ? (r.debit ? m(r.debit) : '') : (r.debit ? m(r.debit) : '')) + '</td><td class="text-center">' + (r.credit ? m(r.credit) : '') + '</td><td class="text-center font-black text-amber-300">' + m(r.bal) + '</td></tr>').join('');
    openModal('كشف حساب: ' + E(p.name),
      '<div class="space-y-3"><div class="' + ROW + ' flex justify-between text-sm"><span>' + (party === 'c' ? 'المستحق على العميل' : 'المستحق للمورد') + '</span><b class="' + (bal > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + m(bal) + '</b></div><div class="overflow-x-auto"><table class="w-full text-[11px] text-slate-200"><tr class="text-slate-400 border-b border-white/20"><th class="text-right">التاريخ</th><th class="text-right">البيان</th><th>' + th[0] + '</th><th>' + th[1] + '</th><th>الرصيد</th></tr>' + (tr || '<tr><td colspan="5">' + empty('لا توجد حركات') + '</td></tr>') + '</table></div>' +
      '<div class="grid grid-cols-2 gap-2"><button class="' + BG + '" onclick="ERP.printStatement(\'' + party + '\',\'' + id + '\')"><i class="fa-solid fa-print ml-1"></i> طباعة</button><button class="bg-emerald-600 text-white font-bold py-2.5 rounded-xl text-xs" onclick="ERP.waParty(\'' + party + '\',\'' + id + '\')"><i class="fa-brands fa-whatsapp ml-1"></i> واتساب</button></div></div>');
  };
  ERP.printStatement = function (party, id) {
    const p = party === 'c' ? cust(id) : supp(id); if (!p) return;
    const rows = statementRows(party, id);
    printHtml(hdrHtml('كشف حساب ' + (party === 'c' ? 'عميل' : 'مورد') + ': ' + E(p.name)) + '<table style="width:100%;border-collapse:collapse;font-size:10px"><tr style="border-bottom:1px solid #999"><th style="text-align:right">التاريخ</th><th style="text-align:right">البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr>' + rows.map(r => '<tr style="border-bottom:1px solid #ddd"><td>' + dstr(r.ts) + '</td><td>' + E(r.label) + '</td><td style="text-align:center">' + (r.debit ? m(r.debit) : '') + '</td><td style="text-align:center">' + (r.credit ? m(r.credit) : '') + '</td><td style="text-align:center"><b>' + m(r.bal) + '</b></td></tr>').join('') + '</table><div style="padding-top:6px;font-size:12px">الرصيد الحالي: <b>' + m(party === 'c' ? p.debt : p.balance) + '</b></div>');
  };

  // ================= السندات =================
  let VD = null;
  ERP.openVoucher = function (type, pre) {
    pre = pre || {};
    VD = { type, party: pre.party || (type === 'in' ? 'customer' : 'supplier'), partyId: pre.partyId || '' };
    const parties = type === 'in' ? [['customer', 'من عميل'], ['other', 'مقبوضات أخرى']] : [['supplier', 'لمورد'], ['expense', 'مصروفات المحل']];
    openModal(type === 'in' ? 'سند قبض' : 'سند صرف',
      '<div class="space-y-3">' + seg('vc-party', parties, VD.party) + '<div id="vc-pbox" class="space-y-2"></div>' + fld('المبلغ', '<input id="vc-amt" type="number" min="0" step="0.01" class="' + IN + '">') + fld(type === 'in' ? 'استلام في' : 'الصرف من', sel('vc-acct', acctOpts(), 'cash')) + fld('ملاحظة', '<input id="vc-note" class="' + IN + '">') + '<button class="' + BG + ' w-full" onclick="ERP.vcSave()">حفظ السند</button></div>');
    vcParty();
  };
  ERP.vc_party = v => { VD.party = v; VD.partyId = ''; segOn('vc-party', v); vcParty(); };
  function vcParty() {
    const p = VD.party;
    if (p === 'customer') setTxt('vc-pbox', '<div class="flex gap-2"><div class="flex-1" id="vc-sel-box">' + sel('vc-pid', custOpts(), VD.partyId, 'ERP.vcPick(this.value)') + '</div><button class="' + BD + '" onclick="ERP.vcNewCust()">+ جديد</button></div><div id="vc-info" class="text-[11px]"></div>');
    else if (p === 'supplier') setTxt('vc-pbox', '<div class="flex gap-2"><div class="flex-1" id="vc-sel-box">' + sel('vc-pid', suppOpts(), VD.partyId, 'ERP.vcPick(this.value)') + '</div><button class="' + BD + '" onclick="ERP.vcNewSupp()">+ جديد</button></div><div id="vc-info" class="text-[11px]"></div>');
    else setTxt('vc-pbox', fld('البند', '<input id="vc-cat" list="vc-cats" class="' + IN + '" placeholder="' + (VD.type === 'out' ? 'إيجار، كهرباء، رواتب...' : 'رصيد افتتاحي، إيداع...') + '"><datalist id="vc-cats">' + (VD.type === 'out' ? EXP_CATS : ['رصيد افتتاحي', 'إيداع', 'أخرى']).map(c => '<option value="' + c + '">').join('') + '</datalist>'));
    if (VD.partyId) ERP.vcPick(VD.partyId);
  }
  ERP.vcPick = function (id) {
    VD.partyId = id;
    const el = $('vc-pid'); if (el) el.value = id;
    if (VD.party === 'customer') { const c = cust(id); setTxt('vc-info', c ? 'المستحق على العميل: <b class="text-rose-300">' + m(c.debt) + '</b> <button class="text-amber-300 underline mr-2" onclick="document.getElementById(\'vc-amt\').value=' + Math.max(0, c.debt) + '">سداد كامل</button>' : ''); }
    else { const s = supp(id); setTxt('vc-info', s ? 'المستحق للمورد: <b class="text-rose-300">' + m(s.balance) + '</b> <button class="text-amber-300 underline mr-2" onclick="document.getElementById(\'vc-amt\').value=' + Math.max(0, s.balance) + '">سداد كامل</button>' : ''); }
  };
  ERP.vcNewCust = () => quickCustomer(id => { $('vc-sel-box').innerHTML = sel('vc-pid', custOpts(), id, 'ERP.vcPick(this.value)'); ERP.vcPick(id); });
  ERP.vcNewSupp = () => quickSupplier(id => { $('vc-sel-box').innerHTML = sel('vc-pid', suppOpts(), id, 'ERP.vcPick(this.value)'); ERP.vcPick(id); });
  ERP.vcSave = function () {
    if (saving) return;
    const amount = num($('vc-amt').value), acct = $('vc-acct').value;
    const d = { type: VD.type, party: VD.party, partyId: VD.partyId, category: $('vc-cat') ? $('vc-cat').value : '', amount, acct, note: $('vc-note').value };
    if (VD.type === 'out' && amount > acctBalance(acct) && !confirm('رصيد ' + acctName(acct) + ' (' + m(acctBalance(acct)) + ') أقل من المبلغ. المتابعة؟')) return;
    if (VD.party === 'customer') { const c = cust(VD.partyId); if (c && amount > Math.max(0, c.debt) && !confirm('المبلغ أكبر من رصيد العميل (' + m(c.debt) + ') وسيصبح له رصيد دائن. المتابعة؟')) return; }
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
    el.innerHTML = list.length ? list.map(v => '<button class="w-full text-right ' + ROW + ' flex items-center justify-between gap-2" onclick="ERP.showVoucher(\'' + v.id + '\')"><div><div class="text-xs font-black text-white">' + (v.type === 'in' ? 'سند قبض ' : 'سند صرف ') + vCode(v) + ' • ' + E(v.partyName) + '</div><div class="text-[11px] text-slate-400">' + v.date + ' ' + tstr(v.ts) + ' • ' + E(acctName(v.acct)) + '</div></div><b class="text-sm ' + (v.type === 'in' ? 'text-emerald-300' : 'text-rose-300') + '">' + (v.type === 'in' ? '+' : '-') + m(v.amount) + '</b></button>').join('') : empty('لا توجد سندات');
  }
  ERP.renderVouchers = renderVouchers;
  ERP.showVoucher = function (id) {
    const v = state.vouchers.find(x => x.id === id); if (!v) return;
    openModal((v.type === 'in' ? 'سند قبض ' : 'سند صرف ') + vCode(v), '<div class="space-y-3"><div class="' + ROW + ' text-xs space-y-1"><div>' + (v.type === 'in' ? 'استلمنا من: ' : 'صرفنا إلى: ') + '<b class="text-white">' + E(v.partyName) + '</b></div><div>المبلغ: <b class="text-amber-300 text-base">' + m(v.amount) + '</b></div><div>الحساب: ' + E(acctName(v.acct)) + '</div><div>' + v.date + ' ' + tstr(v.ts) + ' • ' + E(v.user || '') + '</div>' + (v.note ? '<div>ملاحظة: ' + E(v.note) + '</div>' : '') + '</div><button class="' + BG + ' w-full" onclick="ERP.printVoucher(\'' + v.id + '\')"><i class="fa-solid fa-print ml-1"></i> طباعة</button></div>');
  };
  ERP.printVoucher = function (id) {
    const v = state.vouchers.find(x => x.id === id); if (!v) return;
    printHtml(hdrHtml((v.type === 'in' ? 'سند قبض ' : 'سند صرف ') + vCode(v)) + '<div style="font-size:12px;line-height:2;padding-top:8px"><div>التاريخ: ' + v.date + ' ' + tstr(v.ts) + '</div><div>' + (v.type === 'in' ? 'استلمنا من' : 'صرفنا إلى') + ': <b>' + E(v.partyName) + '</b></div><div>المبلغ: <b>' + m(v.amount) + '</b></div><div>البيان: ' + E(v.note || v.category || '-') + '</div><div style="padding-top:16px">التوقيع: ____________</div></div>');
  };

  // ================= الصندوق واليومية =================
  function renderCash() {
    const el = $('cb-body'); if (!el) return;
    const iso = ($('cb-date') || {}).value || isoDay(Date.now());
    const s = daySummary(iso), closed = state.dayCloses.find(c => c.day === iso);
    const catRows = Object.keys(s.cats).map(k => '<div class="flex justify-between text-[11px]"><span>' + E(k) + '</span><b class="' + (k[0] === '+' ? 'text-emerald-300' : 'text-rose-300') + '">' + m(s.cats[k]) + '</b></div>').join('');
    const mv = s.rows.map(k => '<div class="' + ROW + ' flex justify-between text-[11px]"><div><b class="text-white">' + E(k.cat) + '</b> <span class="text-slate-400">' + E(k.note) + ' • ' + tstr(k.ts) + ' • ' + E(acctName(k.acct)) + '</span></div><b class="' + (k.dir === 'in' ? 'text-emerald-300' : 'text-rose-300') + '">' + (k.dir === 'in' ? '+' : '-') + m(k.amount) + '</b></div>').join('');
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
    el.innerHTML = state.customers.length ? state.customers.slice().sort((a, b) => b.debt - a.debt).map(c => '<div class="' + ROW + ' space-y-2 text-xs"><div class="flex items-center justify-between"><div><div class="font-black text-sm text-white">' + E(c.name) + '</div><div class="text-slate-400">' + E(c.phone || 'بدون رقم') + (c.note ? ' • ' + E(c.note) : '') + '</div></div><div class="text-left"><div class="text-[10px] text-slate-400">' + (c.debt < 0 ? 'رصيد دائن' : 'عليه') + '</div><b class="text-sm ' + (c.debt > 0 ? 'text-rose-300' : 'text-emerald-300') + '">' + m(Math.abs(c.debt)) + '</b></div></div><div class="flex flex-wrap gap-1.5 pt-2 border-t border-white/10"><button class="' + BD + '" onclick="ERP.showStatement(\'c\',\'' + c.id + '\')">كشف حساب</button><button class="' + BD + '" onclick="ERP.openVoucher(\'in\',{party:\'customer\',partyId:\'' + c.id + '\'})">سند قبض</button>' + (c.phone ? '<button onclick="sendCustomerMsg(\'' + c.id + '\', \'whatsapp\')" class="bg-emerald-600 text-white font-bold px-2.5 py-1 rounded-xl text-[11px]"><i class="fa-brands fa-whatsapp"></i></button><button onclick="sendCustomerMsg(\'' + c.id + '\', \'sms\')" class="bg-sky-600 text-white font-bold px-2.5 py-1 rounded-xl text-[11px]"><i class="fa-solid fa-comment-sms"></i></button>' : '') + '</div></div>').join('') : empty('لا يوجد عملاء');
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
  const COLS = [['inventory', 'الأصناف'], ['devices', 'الأجهزة'], ['customers', 'العملاء'], ['suppliers', 'الموردون'], ['invoices', 'فواتير المبيعات'], ['purchases', 'فواتير المشتريات'], ['vouchers', 'السندات'], ['cash', 'حركات الصندوق'], ['repairs', 'تذاكر الصيانة']];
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
    for (const k of ['sales', 'repairs', 'suppliers', 'devices', 'invoices', 'purchases', 'vouchers', 'ledger', 'cash']) if (data[k] != null && !Array.isArray(data[k])) return { error: 'بنية الملف غير صحيحة (' + k + ')' };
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
    ['inventory', 'devices', 'customers', 'suppliers', 'invoices', 'purchases', 'vouchers', 'ledger', 'cash', 'dayCloses', 'sales', 'repairs', 'storeBulkRepairs', 'scrap', 'exchangeTx', 'wholesaleOrders', 'shortages', 'warranties', 'wallets'].forEach(k => { state[k] = []; });
    state.counters = {}; state.nextInvoice = 1001; normalize(); saveState(); nativeFlush(); closeModal(1); renderAll(); showToast('تم مسح البيانات');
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

  // ================= اللوحة الرئيسية =================
  function wrapDashboard(orig) {
    return function () {
      orig();
      const k = $('kpi-grid'); if (!k) return;
      const iso = isoDay(Date.now()), s = daySummary(iso);
      const sold = state.invoices.filter(x => x.type === 'sale' && isoDay(x.ts) === iso).reduce((a, x) => a + x.total, 0);
      const owe = state.suppliers.reduce((a, x) => a + Math.max(0, x.balance), 0);
      k.insertAdjacentHTML('beforeend', [['رصيد الصندوق', acctBalance('cash'), 'text-amber-300'], ['مبيعات اليوم', sold, 'text-emerald-300'], ['مستحق للموردين', owe, 'text-rose-300']].map(c => '<div class="luxury-card rounded-2xl p-3"><div class="text-[11px] text-slate-400 font-bold">' + c[0] + '</div><div class="text-base font-black ' + c[2] + ' mt-1">' + (isAdmin() || c[0] === 'مبيعات اليوم' ? m(c[1]) : '•••') + '</div></div>').join(''));
    };
  }

  // ================= الأقسام والتهيئة =================
  const NAV = [
    ['purchases', 'fa-cart-flatbed', 'المشتريات'], ['suppliers', 'fa-handshake', 'الموردون'], ['vouchers', 'fa-file-invoice-dollar', 'السندات'],
    ['cashbox', 'fa-vault', 'الصندوق'], ['devices', 'fa-mobile-screen', 'الأجهزة'], ['data', 'fa-database', 'البيانات والنسخ']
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
    mk('cashbox', '<div class="' + CARD + '">' + head('الصندوق واليومية', 'حركة النقد وإغلاق اليومية') + '<div class="flex gap-2 items-center"><button class="' + BD + '" onclick="ERP.cbShift(-1)">›</button><input id="cb-date" type="date" value="' + isoDay(Date.now()) + '" onchange="ERP.renderCash()" class="' + IN + '"><button class="' + BD + '" onclick="ERP.cbShift(1)">‹</button></div><div id="cb-body" class="space-y-3"></div></div><div class="' + CARD + '">' + head('الحسابات والمحافظ') + '<div id="cb-wallets" class="space-y-2"></div><form onsubmit="ERP.addWallet2(event)" class="grid grid-cols-3 gap-2"><input id="wl-name" required placeholder="اسم المحفظة" class="' + IN + ' col-span-2"><input id="wl-bal" type="number" step="0.01" placeholder="الرصيد" class="' + IN + '"><button class="' + BG + ' col-span-3">+ محفظة</button></form></div><div class="' + CARD + '">' + head('سجل إغلاق اليوميات') + '<div id="cb-hist" class="space-y-2"></div></div>');
    mk('devices', '<div class="' + CARD + '">' + head('الأجهزة بالرقم التسلسلي', 'IMEI وحالة كل جهاز') + '<div id="dv-sum" class="flex flex-wrap gap-1.5"></div><button class="' + BG + ' w-full" onclick="ERP.addDevice()">+ إضافة جهاز</button><div class="grid grid-cols-2 gap-2">' + SEARCH('dv-q', 'بحث IMEI أو موديل', 'ERP.renderDevices()') + sel('dv-st', [['all', 'كل الحالات'], ['instock', 'في المخزون'], ['sold', 'مباع'], ['repair', 'في الصيانة'], ['returned', 'مرتجع']], 'all', 'ERP.renderDevices()') + '</div><div id="dv-list" class="grid grid-cols-1 md:grid-cols-2 gap-2"></div></div>');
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
      if (after && after.nextSibling) nav.insertBefore(b, after.nextSibling); else nav.appendChild(b);
      after = b;
    });
  }
  function renderNew() {
    renderSales(); renderPurchases(); renderSuppliers(); renderVouchers(); renderCash(); renderDevices();
    if ($('sec-data') && !$('sec-data').classList.contains('hidden')) renderData();
  }

  function init() {
    pickNewest(); normalize(); installSave();
    G.adjustStock = (orig => function (id, d) { const it = item(id); if (it && it.tracked) return showToast('الجوالات تُدار من قسم الأجهزة', 'error'); return orig(id, d); })(G.adjustStock);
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
