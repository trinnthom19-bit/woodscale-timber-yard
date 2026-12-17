(function () {
  'use strict';

  var state = {
    db: null,
    reading: null,
    ports: [],
    standalone: false,
    wMode: 'two_in', // 'two_in' | 'two_out' | 'quick'
    selectedOpenTicketId: '',
    printingTicketId: '',
    held: false,
    heldKg: 0,
    rawPaused: false,
    lastToastTimer: null,
    sse: null,
    lastSseAt: 0
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtNum(val, dec) {
    var n = Number(val) || 0;
    return n.toLocaleString('th-TH', {
      minimumFractionDigits: dec || 0,
      maximumFractionDigits: dec || 0
    });
  }

  function fmtDateTime(iso) {
    if (!iso) return '-';
    var s = String(iso).replace('T', ' ');
    return s.substring(0, 16);
  }

  function todayStr() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  function showToast(msg, isError) {
    var box = $('toastBox');
    box.textContent = msg;
    box.style.borderLeftColor = isError ? '#ef4444' : '#d97706';
    box.classList.add('show');
    if (state.lastToastTimer) clearTimeout(state.lastToastTimer);
    state.lastToastTimer = setTimeout(function () {
      box.classList.remove('show');
    }, 3600);
  }

  var SYNC_MUTATION_URLS = [
    '/api/config/yard', '/api/yards/save', '/api/yards/activate', '/api/yards/delete',
    '/api/wood-types/save', '/api/wood-types/delete', '/api/vehicles/save', '/api/vehicles/delete',
    '/api/customers/save', '/api/customers/delete', '/api/tickets/weigh-in', '/api/tickets/weigh-out',
    '/api/tickets/quick', '/api/tickets/update-header', '/api/tickets/void'
  ];

  async function api(method, url, body) {
    var result;
    if (state.standalone && window.WoodScaleBrowserEngine) {
      result = await window.WoodScaleBrowserEngine.handle(method, url, body);
    } else {
      var opts = {
        method: method,
        headers: { 'Content-Type': 'application/json' }
      };
      if (body !== undefined) {
        opts.body = JSON.stringify(body);
      }
      var res = await fetch(url, opts);
      var data = await res.json();
      if (!res.ok || (data && data.ok === false)) {
        throw new Error((data && data.error) || ('HTTP ' + res.status));
      }
      result = data;
    }

    if (method === 'POST' && SYNC_MUTATION_URLS.indexOf(url) >= 0 && window.WoodScaleCloudSync) {
      window.WoodScaleCloudSync.queuePush();
    }
    return result;
  }

  function initCloudSync() {
    if (!window.WoodScaleCloudSync) return;
    window.WoodScaleCloudSync.configure({
      getDb: function () { return state.db; },
      saveSyncCfg: async function (syncCfg) {
        var r = await api('POST', '/api/config/sync', syncCfg);
        state.db.Sync = r.data;
        renderSyncSettings();
        return r.data;
      },
      applyMerged: async function (remoteObj) {
        var r = await api('POST', '/api/sync/apply', remoteObj);
        state.db = r.data;
        renderAll();
        return state.db;
      },
      onStatus: function (st) {
        var btn = $('syncStatusBtn');
        var badge = $('syncCardBadge');
        var det = $('syncDetailStatus');
        if (btn) {
          btn.className = 'sync-pill ' + (st.state || 'off');
          btn.textContent = st.text || 'ซิงก์ออนไลน์';
        }
        if (badge) {
          badge.textContent = st.text || '-';
          if (st.state === 'ok') { badge.style.background = '#dcfce7'; badge.style.color = '#166534'; }
          else if (st.state === 'error') { badge.style.background = '#fee2e2'; badge.style.color = '#991b1b'; }
          else if (st.state === 'syncing') { badge.style.background = '#dbeafe'; badge.style.color = '#1e40af'; }
          else { badge.style.background = '#e2e8f0'; badge.style.color = '#475569'; }
        }
        if (det) det.textContent = st.detail || '';
      }
    });
  }

  // ================= INITIALIZATION & LIVE STREAM =================
  async function loadInitialState() {
    var usedBackend = false;
    var skipBackendProbe = (location.hostname.indexOf('github.io') !== -1 || location.protocol === 'file:');
    if (!skipBackendProbe) {
      try {
        var probe = await fetch('api/state');
        var ct = (probe.headers.get('content-type') || '').toLowerCase();
        if (probe.ok && ct.indexOf('application/json') >= 0) {
          var res = await probe.json();
          if (res && res.ok) {
            state.db = res.db;
            state.ports = res.ports || [];
            state.reading = res.reading;
            usedBackend = true;
          }
        }
      } catch (e) {}
    }

    if (!usedBackend && window.WoodScaleBrowserEngine) {
      state.standalone = true;
      window.WoodScaleBrowserEngine.init();
      var sres = await window.WoodScaleBrowserEngine.handle('GET', '/api/state');
      state.db = sres.db;
      state.ports = [];
      state.reading = sres.reading;
      $('nativeSerialRow').style.display = 'none';
      $('webSerialRow').style.display = 'block';
      window.WoodScaleBrowserEngine.onReading(onNewReading);
      renderAll();
      applyDefaultWeighInputs();
      initCloudSync();
      return;
    }

    if (!usedBackend) {
      throw new Error('ไม่พบเซิร์ฟเวอร์โปรแกรมหลัก');
    }

    renderAll();
    applyDefaultWeighInputs();
    startStream();
    initCloudSync();
  }

  function startStream() {
    if (state.sse) {
      try { state.sse.close(); } catch (e) {}
    }
    try {
      var es = new EventSource('/api/stream');
      es.onmessage = function (ev) {
        state.lastSseAt = Date.now();
        try {
          var reading = JSON.parse(ev.data);
          onNewReading(reading);
        } catch (e) {}
      };
      es.onerror = function () {
        // Fallback polling will cover until SSE reconnects
      };
      state.sse = es;
    } catch (e) {}

    // Safety fallback poll if SSE quiet > 2s
    setInterval(async function () {
      if (Date.now() - state.lastSseAt > 2000) {
        try {
          var r = await api('GET', '/api/weight');
          onNewReading(r);
        } catch (e) {}
      }
    }, 800);
  }

  function onNewReading(r) {
    state.reading = r;
    renderHeaderReading();
    if (!state.rawPaused) {
      renderRawConsole();
    }
    if (!state.held) {
      $('wCapturedKg').value = Math.round((Number(r.DisplayedKg) || 0) * 100) / 100;
      recalcWeighSummary();
    }
  }

  // ================= RENDER HEADER & READING =================
  function renderHeaderReading() {
    var r = state.reading;
    if (!r) return;

    var shownKg = state.held ? state.heldKg : (Number(r.DisplayedKg) || 0);
    $('liveWeightKg').textContent = fmtNum(shownKg, shownKg % 1 === 0 ? 0 : 2);
    $('liveWeightTon').textContent = (shownKg / 1000).toFixed(3) + ' ตัน';

    var dot = $('connDot');
    dot.className = 'conn-dot ' + (r.ConnectionState || 'disconnected');
    $('connMsg').textContent = r.StatusMessage || '-';
    $('rxCounter').textContent = '(RX: ' + (r.RxCount || 0) + ')';

    var pill = $('stablePill');
    var digits = $('liveWeightKg');
    if (state.held) {
      pill.textContent = 'ล็อกค่า (HOLD)';
      pill.className = 'stable-pill ok';
      digits.classList.remove('unstable');
      $('readoutBox').classList.add('held');
    } else if (r.IsStable) {
      pill.textContent = 'นิ่ง (STABLE)';
      pill.className = 'stable-pill ok';
      digits.classList.remove('unstable');
      $('readoutBox').classList.remove('held');
    } else {
      pill.textContent = 'กำลังแกว่ง...';
      pill.className = 'stable-pill moving';
      digits.classList.add('unstable');
      $('readoutBox').classList.remove('held');
    }

    var tareBadge = $('liveTareBadge');
    var tareAmt = (Number(r.SoftwareTareKg) || 0) + (Number(r.SoftwareZeroKg) || 0);
    if (Math.abs(tareAmt) > 0.01) {
      tareBadge.style.display = 'inline';
      tareBadge.textContent = 'หักศูนย์/ภาชนะ: ' + fmtNum(tareAmt, 1) + ' กก.';
    } else {
      tareBadge.style.display = 'none';
    }

    if (state.db && state.db.Scale) {
      var sc = state.db.Scale;
      var hasCal = Math.abs((sc.CalibrationMultiplier || 1) - 1) > 0.0001 || Math.abs(sc.OffsetKg || 0) > 0.01;
      $('calBadge').style.display = hasCal ? 'inline-block' : 'none';
    }

    $('simStrip').style.display = (r.Mode === 'simulator') ? 'block' : 'none';
    $('manualStrip').style.display = (r.Mode === 'manual') ? 'block' : 'none';
  }

  // ================= RENDER ALL SECTIONS =================
  function renderAll() {
    if (!state.db) return;
    var yName = (state.db.Yard.YardName || '').trim();
    $('hdrYardName').textContent = yName;
    $('hdrYardName').style.display = yName ? 'inline' : 'none';
    $('lblDeductionTitle').textContent = state.db.Yard.DeductionLabel || 'หักความชื้น/สิ่งเจือปน';

    renderHeaderReading();
    renderWeighSelects();
    renderOpenQueue();
    renderRecentToday();
    renderHistory();
    renderMasterData();
    renderScaleSettings();
    renderYardSettings();
    renderYardLocations();
    renderSyncSettings();
  }

  function renderWeighSelects() {
    var db = state.db;
    var prevCust = $('wCustomerId').value;
    var prevWood = $('wWoodTypeId').value;

    var custOpts = db.Customers.map(function (c) {
      return '<option value="' + esc(c.Id) + '">' + esc(c.Name) + '</option>';
    }).join('');
    $('wCustomerId').innerHTML = custOpts;
    if (prevCust && db.Customers.some(function (c) { return c.Id === prevCust; })) $('wCustomerId').value = prevCust;
    $('mVehCustId').innerHTML = '<option value="">-- ไม่ระบุ --</option>' + custOpts;

    var activeWoods = db.WoodTypes.filter(function (w) { return w.Active !== false; });
    var woodOpts = activeWoods.map(function (w) {
      return '<option value="' + esc(w.Id) + '">' + esc(w.Name) + ' (ซื้อ ' + fmtNum(w.BuyPricePerKg, 2) + ' / ขาย ' + fmtNum(w.SellPricePerKg, 2) + ' ฿)</option>';
    }).join('');
    $('wWoodTypeId').innerHTML = woodOpts;
    if (prevWood && activeWoods.some(function (w) { return w.Id === prevWood; })) $('wWoodTypeId').value = prevWood;
    $('mVehWoodId').innerHTML = '<option value="">-- ไม่ระบุ --</option>' + woodOpts;

    var prevFltWood = $('fltWood').value || 'all';
    var fltWoodOpts = '<option value="all">ทุกประเภทไม้</option>' + db.WoodTypes.map(function (w) {
      return '<option value="' + esc(w.Id) + '">' + esc(w.Name) + '</option>';
    }).join('');
    $('fltWood').innerHTML = fltWoodOpts;
    $('fltWood').value = prevFltWood;
    if ($('fltWood').value !== prevFltWood) $('fltWood').value = 'all';

    $('plateList').innerHTML = db.Vehicles.map(function (v) {
      return '<option value="' + esc(v.Plate) + '">' + esc(v.VehicleType) + (v.DriverName ? ' - ' + esc(v.DriverName) : '') + '</option>';
    }).join('');
  }

  function applyDefaultWeighInputs() {
    if (!state.db) return;
    var wId = $('wWoodTypeId').value;
    var w = state.db.WoodTypes.find(function (x) { return x.Id === wId; });
    if (w) {
      var flow = $('wFlowType').value;
      var price = flow === 'sell' ? w.SellPricePerKg : (flow === 'service' ? 0 : w.BuyPricePerKg);
      $('wPricePerKg').value = Number(price).toFixed(2);
      $('wPricePerTon').value = Math.round(Number(price) * 1000);
      if ($('wDedMode').value === 'percent') {
        $('wDedValue').value = w.DefaultDeductionPct || 0;
      }
    }
    recalcWeighSummary();
  }

  function setWeighMode(mode) {
    state.wMode = mode;
    var btns = document.querySelectorAll('.mode-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-wmode') === mode);
    }

    if (mode === 'two_in') {
      state.selectedOpenTicketId = '';
      $('activeTicketBadge').style.display = 'none';
      $('wQuickTareWrap').style.display = 'none';
      $('wQuickFirstInfo').style.display = 'none';
      $('btnSubmitWeigh').textContent = 'บันทึกชั่งเข้า (เข้าคิวรอชั่งออก)';
      $('btnSubmitWeigh').className = 'btn btn-lg btn-primary';
      $('btnSubmitPrint').style.display = 'none';
    } else if (mode === 'two_out') {
      $('wQuickTareWrap').style.display = 'none';
      $('wQuickFirstInfo').style.display = 'flex';
      $('btnSubmitWeigh').textContent = 'บันทึกปิดบิล (ไม่พิมพ์)';
      $('btnSubmitWeigh').className = 'btn btn-lg btn-outline';
      $('btnSubmitPrint').style.display = 'inline-flex';
      $('btnSubmitPrint').textContent = 'บันทึกปิดบิล & พิมพ์ใบชั่ง';
    } else {
      state.selectedOpenTicketId = '';
      $('activeTicketBadge').style.display = 'none';
      $('wQuickTareWrap').style.display = 'flex';
      $('wQuickFirstInfo').style.display = 'none';
      $('btnSubmitWeigh').textContent = 'บันทึกชั่งด่วน (ไม่พิมพ์)';
      $('btnSubmitWeigh').className = 'btn btn-lg btn-outline';
      $('btnSubmitPrint').style.display = 'inline-flex';
      $('btnSubmitPrint').textContent = 'บันทึกชั่งด่วน & พิมพ์ใบชั่ง';
    }
    renderOpenQueue();
    recalcWeighSummary();
  }

  function selectOpenTicket(ticketId) {
    var t = state.db.Tickets.find(function (x) { return x.Id === ticketId && x.Status === 'open'; });
    if (!t) return;
    setWeighMode('two_out');
    state.selectedOpenTicketId = t.Id;
    $('activeTicketBadge').style.display = 'inline-block';
    $('activeTicketBadge').textContent = 'กำลังปิดบิล: ' + t.TicketNo;

    $('wFlowType').value = t.FlowType || 'buy';
    $('wPlate').value = t.Plate || '';
    $('wVehicleType').value = t.VehicleType || 'รถ 10 ล้อ';
    $('wDriver').value = t.DriverName || '';
    if (t.CustomerId) $('wCustomerId').value = t.CustomerId;
    if (t.WoodTypeId) $('wWoodTypeId').value = t.WoodTypeId;
    $('wOrigin').value = t.OriginSource || '';
    $('wNotes').value = t.Notes || '';
    $('wDedMode').value = t.DeductionMode || 'percent';
    $('wDedValue').value = t.DeductionValue || 0;
    $('wPricePerKg').value = Number(t.UnitPricePerKg || 0).toFixed(2);
    $('wPricePerTon').value = Math.round((Number(t.UnitPricePerKg) || 0) * 1000);
    $('wOutFirstDisplay').value = fmtNum(t.FirstWeightKg, 0) + ' กก. (' + fmtDateTime(t.FirstWeighAt) + ')';

    renderOpenQueue();
    recalcWeighSummary();
    showToast('เรียกรถทะเบียน ' + t.Plate + ' เข้าสู่หน้าจอชั่งออกแล้ว');
  }

  function recalcWeighSummary() {
    var captured = Math.max(0, Number($('wCapturedKg').value) || 0);
    var gross = 0;
    var tare = 0;
    var net = 0;

    if (state.wMode === 'two_in') {
      gross = captured;
      tare = 0;
      net = 0;
    } else if (state.wMode === 'two_out') {
      var t = state.db && state.selectedOpenTicketId
        ? state.db.Tickets.find(function (x) { return x.Id === state.selectedOpenTicketId; })
        : null;
      if (t) {
        gross = Math.max(t.FirstWeightKg, captured);
        tare = Math.min(t.FirstWeightKg, captured);
        net = Math.max(0, gross - tare);
      }
    } else {
      var qTare = Math.max(0, Number($('wQuickTareKg').value) || 0);
      gross = Math.max(captured, qTare);
      tare = Math.min(captured, qTare);
      net = Math.max(0, gross - tare);
    }

    var dedMode = $('wDedMode').value;
    var dedVal = Math.max(0, Number($('wDedValue').value) || 0);
    var dedKg = dedMode === 'kg' ? dedVal : (net * dedVal / 100);
    if (dedKg > net) dedKg = net;
    var payable = Math.max(0, net - dedKg);

    var unitPrice = Math.max(0, Number($('wPricePerKg').value) || 0);
    var rawAmt = payable * unitPrice;
    var amt = (state.db && state.db.Yard.AmountRounding === 'satang')
      ? Math.round(rawAmt * 100) / 100
      : Math.round(rawAmt);

    $('sumGrossTare').textContent = fmtNum(gross, 0) + ' / ' + fmtNum(tare, 0);
    $('sumNetKg').textContent = fmtNum(net, 0);
    $('sumPayableKg').textContent = fmtNum(payable, 1);
    $('sumTotalBaht').textContent = fmtNum(amt, (state.db && state.db.Yard.AmountRounding === 'satang') ? 2 : 0);
  }

  function renderOpenQueue() {
    var open = state.db.Tickets.filter(function (t) { return t.Status === 'open'; });
    $('badgeOpenCount').textContent = open.length;
    $('badgeTotalTickets').textContent = state.db.Tickets.filter(function (t) { return t.Status !== 'void'; }).length;

    if (open.length === 0) {
      $('openQueueList').innerHTML = '<div style="text-align:center;color:var(--ink-muted);padding:24px;">ยังไม่มีรถรอชั่งออก</div>';
      return;
    }

    $('openQueueList').innerHTML = open.map(function (t) {
      var sel = (state.wMode === 'two_out' && state.selectedOpenTicketId === t.Id) ? ' selected' : '';
      return '<div class="queue-item' + sel + '" data-open-id="' + esc(t.Id) + '">' +
        '<div>' +
          '<div class="queue-plate">' + esc(t.Plate) + ' <span class="pill ' + (t.FlowType === 'sell' ? 'pill-sell' : 'pill-buy') + '">' + (t.FlowType === 'sell' ? 'ขายออก' : 'รับซื้อ') + '</span></div>' +
          '<div class="queue-meta">' + esc(t.TicketNo) + ' • ' + esc(t.WoodTypeName || '-') + ' • ' + esc(t.CustomerName || '-') + '</div>' +
          '<div class="queue-meta">ชั่งเข้าเมื่อ ' + esc(fmtDateTime(t.FirstWeighAt)) + '</div>' +
        '</div>' +
        '<div class="queue-weight">' +
          '<strong>' + fmtNum(t.FirstWeightKg, 0) + ' กก.</strong>' +
          '<button type="button" class="btn btn-sm btn-primary">เรียกชั่งออก</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderRecentToday() {
    var today = todayStr();
    var completedToday = state.db.Tickets.filter(function (t) {
      return t.Status === 'completed' && (t.CompletedAt || '').indexOf(today) === 0;
    });
    var totalKg = completedToday.reduce(function (s, t) { return s + (Number(t.PayableWeightKg) || 0); }, 0);
    $('todayCount').textContent = completedToday.length + ' เที่ยว';
    $('todayWeight').textContent = fmtNum(totalKg, 0) + ' กก. (' + (totalKg / 1000).toFixed(2) + ' ตัน)';

    var recent = state.db.Tickets.filter(function (t) { return t.Status === 'completed'; }).slice(0, 5);
    if (recent.length === 0) {
      $('recentTicketsBody').innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--ink-muted);">ยังไม่มีรายการชั่งเสร็จ</td></tr>';
      return;
    }
    $('recentTicketsBody').innerHTML = recent.map(function (t) {
      return '<tr>' +
        '<td><strong>' + esc(t.TicketNo) + '</strong></td>' +
        '<td>' + esc(t.Plate) + '</td>' +
        '<td>' + esc(t.WoodTypeName) + '</td>' +
        '<td class="num"><strong>' + fmtNum(t.PayableWeightKg, 0) + '</strong></td>' +
        '<td><button type="button" class="btn btn-sm btn-outline" data-print-id="' + esc(t.Id) + '">พิมพ์</button></td>' +
      '</tr>';
    }).join('');
  }

  async function submitWeighForm(andPrint) {
    try {
      var sc = state.db.Scale;
      var r = state.reading || {};
      if (sc.RequireStableToSave && !state.held && !r.IsStable && r.Mode !== 'manual') {
        throw new Error('กรุณารอให้ไฟ "นิ่ง (STABLE)" ติดก่อน หรือกดล็อกค่าน้ำหนัก (Hold)');
      }

      var plate = $('wPlate').value.trim();
      if (!plate) {
        $('wPlate').focus();
        throw new Error('กรุณาระบุทะเบียนรถ');
      }

      var captured = Number($('wCapturedKg').value) || 0;
      if (captured < (sc.MinValidWeightKg || 0) && state.wMode !== 'two_out') {
        if (!confirm('ค่าน้ำหนักตอนนี้น้อยกว่าเกณฑ์ขั้นต่ำ (' + captured + ' กก.) ต้องการบันทึกหรือไม่?')) {
          return;
        }
      }

      var custId = $('wCustomerId').value;
      var cust = state.db.Customers.find(function (c) { return c.Id === custId; });
      var woodId = $('wWoodTypeId').value;
      var wood = state.db.WoodTypes.find(function (w) { return w.Id === woodId; });

      var isSim = (r.Mode === 'simulator');

      if (state.wMode === 'two_in') {
        var payloadIn = {
          FlowType: $('wFlowType').value,
          Plate: plate,
          VehicleType: $('wVehicleType').value,
          DriverName: $('wDriver').value.trim(),
          CustomerId: custId,
          CustomerName: cust ? cust.Name : '',
          WoodTypeId: woodId,
          WoodTypeName: wood ? wood.Name : '',
          OriginSource: $('wOrigin').value.trim(),
          FirstWeightKg: captured,
          FirstIsSimulated: isSim,
          DeductionMode: $('wDedMode').value,
          DeductionValue: Number($('wDedValue').value) || 0,
          UnitPricePerKg: Number($('wPricePerKg').value) || 0,
          Notes: $('wNotes').value.trim()
        };
        var resIn = await api('POST', '/api/tickets/weigh-in', payloadIn);
        state.db.Tickets.unshift(resIn.data);
        showToast('บันทึกชั่งเข้าสำเร็จ: ' + resIn.data.TicketNo + ' (' + fmtNum(captured, 0) + ' กก.)');
        resetWeighForm();
        renderAll();
      } else if (state.wMode === 'two_out') {
        if (!state.selectedOpenTicketId) {
          throw new Error('กรุณาคลิกเลือกรถจาก "คิวรถรอชั่งออก" ทางด้านขวาก่อน');
        }
        var payloadOut = {
          ticketId: state.selectedOpenTicketId,
          secondWeightKg: captured,
          secondIsSimulated: isSim,
          deductionMode: $('wDedMode').value,
          deductionValue: Number($('wDedValue').value) || 0,
          unitPricePerKg: Number($('wPricePerKg').value) || 0,
          notes: $('wNotes').value.trim(),
          woodTypeId: woodId,
          woodTypeName: wood ? wood.Name : '',
          customerId: custId,
          customerName: cust ? cust.Name : '',
          driverName: $('wDriver').value.trim()
        };
        var resOut = await api('POST', '/api/tickets/weigh-out', payloadOut);
        var idx = state.db.Tickets.findIndex(function (x) { return x.Id === resOut.data.Id; });
        if (idx >= 0) state.db.Tickets[idx] = resOut.data;
        showToast('ปิดบิลชั่งออกสำเร็จ: ' + resOut.data.TicketNo);
        resetWeighForm();
        setWeighMode('two_in');
        renderAll();
        if (andPrint) openPrintModal(resOut.data.Id);
      } else {
        var qTare = Math.max(0, Number($('wQuickTareKg').value) || 0);
        var payloadQuick = {
          FlowType: $('wFlowType').value,
          Plate: plate,
          VehicleType: $('wVehicleType').value,
          DriverName: $('wDriver').value.trim(),
          CustomerId: custId,
          CustomerName: cust ? cust.Name : '',
          WoodTypeId: woodId,
          WoodTypeName: wood ? wood.Name : '',
          OriginSource: $('wOrigin').value.trim(),
          FirstWeightKg: captured,
          SecondWeightKg: qTare,
          FirstIsSimulated: isSim,
          SecondIsSimulated: isSim,
          DeductionMode: $('wDedMode').value,
          DeductionValue: Number($('wDedValue').value) || 0,
          UnitPricePerKg: Number($('wPricePerKg').value) || 0,
          Notes: $('wNotes').value.trim()
        };
        var resQ = await api('POST', '/api/tickets/quick', payloadQuick);
        state.db.Tickets.unshift(resQ.data);
        showToast('บันทึกชั่งด่วนสำเร็จ: ' + resQ.data.TicketNo);
        resetWeighForm();
        renderAll();
        if (andPrint) openPrintModal(resQ.data.Id);
      }
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function resetWeighForm() {
    $('wPlate').value = '';
    $('wDriver').value = '';
    $('wOrigin').value = '';
    $('wNotes').value = '';
    $('wQuickTareKg').value = '0';
    state.selectedOpenTicketId = '';
    $('activeTicketBadge').style.display = 'none';
    if (state.held) toggleHoldWeight(false);
    applyDefaultWeighInputs();
  }

  // ================= HISTORY & REPORTS =================
  function getFilteredTickets() {
    var from = $('fltFrom').value;
    var to = $('fltTo').value;
    var wood = $('fltWood').value;
    var q = ($('fltSearch').value || '').trim().toLowerCase();
    var flow = $('fltFlow').value;
    var st = $('fltStatus').value;

    return state.db.Tickets.filter(function (t) {
      var d = (t.CreatedAt || '').substring(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (wood && wood !== 'all' && t.WoodTypeId !== wood) return false;
      if (flow !== 'all' && t.FlowType !== flow) return false;
      if (st !== 'all' && t.Status !== st) return false;
      if (q) {
        var hay = [t.TicketNo, t.Plate, t.CustomerName, t.WoodTypeName, t.DriverName, t.OriginSource].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function buildWoodBreakdown(completedTickets) {
    var map = {};
    var grand = { Count: 0, BuyCount: 0, SellCount: 0, GrossKg: 0, TareKg: 0, NetKg: 0, DedKg: 0, PayableKg: 0, BuyBaht: 0, SellBaht: 0 };

    completedTickets.forEach(function (t) {
      var wId = t.WoodTypeId || ('name:' + (t.WoodTypeName || 'none'));
      var wName = t.WoodTypeName || '(ไม่ระบุชนิดไม้)';
      if (!map[wId]) {
        map[wId] = { Id: t.WoodTypeId || '', Name: wName, BuyCount: 0, SellCount: 0, ServiceCount: 0, GrossKg: 0, TareKg: 0, NetKg: 0, DedKg: 0, PayableKg: 0, BuyBaht: 0, SellBaht: 0 };
      }
      var r = map[wId];
      if (t.FlowType === 'buy') { r.BuyCount++; r.BuyBaht += Number(t.TotalAmount) || 0; grand.BuyCount++; grand.BuyBaht += Number(t.TotalAmount) || 0; }
      else if (t.FlowType === 'sell') { r.SellCount++; r.SellBaht += Number(t.TotalAmount) || 0; grand.SellCount++; grand.SellBaht += Number(t.TotalAmount) || 0; }
      else { r.ServiceCount++; }

      r.GrossKg += Number(t.GrossWeightKg) || 0;
      r.TareKg += Number(t.TareWeightKg) || 0;
      r.NetKg += Number(t.NetWeightKg) || 0;
      r.DedKg += Number(t.DeductionKg) || 0;
      r.PayableKg += Number(t.PayableWeightKg) || 0;

      grand.Count++;
      grand.GrossKg += Number(t.GrossWeightKg) || 0;
      grand.TareKg += Number(t.TareWeightKg) || 0;
      grand.NetKg += Number(t.NetWeightKg) || 0;
      grand.DedKg += Number(t.DeductionKg) || 0;
      grand.PayableKg += Number(t.PayableWeightKg) || 0;
    });

    var list = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) {
      return b.PayableKg - a.PayableKg;
    });
    return { list: list, grand: grand };
  }

  function renderHistory() {
    var rows = getFilteredTickets();
    var activeRows = rows.filter(function (t) { return t.Status === 'completed'; });

    var totalKg = 0, buyBaht = 0, sellBaht = 0;
    activeRows.forEach(function (t) {
      totalKg += Number(t.PayableWeightKg) || 0;
      if (t.FlowType === 'buy') buyBaht += Number(t.TotalAmount) || 0;
      if (t.FlowType === 'sell') sellBaht += Number(t.TotalAmount) || 0;
    });

    $('kpiCount').textContent = rows.filter(function (t) { return t.Status !== 'void'; }).length + ' บิล';
    $('kpiWeight').textContent = fmtNum(totalKg, 0) + ' กก. (' + (totalKg / 1000).toFixed(2) + ' ตัน)';
    $('kpiBuyBaht').textContent = fmtNum(buyBaht, 0) + ' ฿';
    $('kpiSellBaht').textContent = fmtNum(sellBaht, 0) + ' ฿';

    // Render Wood-Type Summary Report
    var selWood = $('fltWood').value;
    if (selWood && selWood !== 'all') {
      var wObj = state.db.WoodTypes.find(function (w) { return w.Id === selWood; });
      $('woodFilterBadge').style.display = 'inline-block';
      $('woodFilterBadge').textContent = 'กำลังกรอง: ' + (wObj ? wObj.Name : selWood);
    } else {
      $('woodFilterBadge').style.display = 'none';
    }

    var bd = buildWoodBreakdown(activeRows);
    if (bd.list.length === 0) {
      $('woodReportBody').innerHTML = '<tr><td colspan="10" style="text-align:center;color:var(--ink-muted);padding:18px;">ยังไม่มีรายการชั่งเสร็จในช่วงเวลานี้</td></tr>';
      $('woodReportFoot').innerHTML = '';
    } else {
      var g = bd.grand;
      $('woodReportBody').innerHTML = bd.list.map(function (r) {
        var totalCnt = r.BuyCount + r.SellCount + r.ServiceCount;
        var pct = g.PayableKg > 0 ? Math.round((r.PayableKg / g.PayableKg) * 1000) / 10 : 0;
        var avgPrice = r.PayableKg > 0 ? ((r.BuyBaht + r.SellBaht) / r.PayableKg) : 0;
        var isSel = selWood !== 'all' && r.Id && r.Id === selWood;
        return '<tr class="wood-row-click' + (isSel ? ' active' : '') + '" data-filter-wood="' + esc(r.Id) + '">' +
          '<td><strong>' + esc(r.Name) + '</strong></td>' +
          '<td class="num">' + r.BuyCount + ' / ' + r.SellCount + ' / <strong>' + totalCnt + '</strong></td>' +
          '<td class="num">' + fmtNum(r.GrossKg, 0) + '</td>' +
          '<td class="num">' + fmtNum(r.TareKg, 0) + '</td>' +
          '<td class="num">' + fmtNum(r.DedKg, 0) + '</td>' +
          '<td class="num"><strong>' + fmtNum(r.PayableKg, 0) + '</strong> <small style="color:var(--ink-muted);">(' + (r.PayableKg / 1000).toFixed(2) + ' ตัน)</small></td>' +
          '<td><span class="wood-bar-wrap"><span class="wood-bar" style="width:' + Math.min(100, pct) + '%;"></span></span>' + pct.toFixed(1) + '%</td>' +
          '<td class="num" style="color:var(--blue);font-weight:700;">' + fmtNum(r.BuyBaht, 0) + '</td>' +
          '<td class="num" style="color:var(--green);font-weight:700;">' + fmtNum(r.SellBaht, 0) + '</td>' +
          '<td class="num">' + fmtNum(avgPrice, 2) + '</td>' +
        '</tr>';
      }).join('');

      var gAvg = g.PayableKg > 0 ? ((g.BuyBaht + g.SellBaht) / g.PayableKg) : 0;
      $('woodReportFoot').innerHTML = '<tr>' +
        '<td>รวมทั้งหมด (' + bd.list.length + ' ชนิด)</td>' +
        '<td class="num">' + g.BuyCount + ' / ' + g.SellCount + ' / ' + g.Count + '</td>' +
        '<td class="num">' + fmtNum(g.GrossKg, 0) + '</td>' +
        '<td class="num">' + fmtNum(g.TareKg, 0) + '</td>' +
        '<td class="num">' + fmtNum(g.DedKg, 0) + '</td>' +
        '<td class="num">' + fmtNum(g.PayableKg, 0) + ' (' + (g.PayableKg / 1000).toFixed(2) + ' ตัน)</td>' +
        '<td>100.0%</td>' +
        '<td class="num" style="color:var(--blue);">' + fmtNum(g.BuyBaht, 0) + '</td>' +
        '<td class="num" style="color:var(--green);">' + fmtNum(g.SellBaht, 0) + '</td>' +
        '<td class="num">' + fmtNum(gAvg, 2) + '</td>' +
      '</tr>';
    }

    if (rows.length === 0) {
      $('historyTableBody').innerHTML = '<tr><td colspan="13" style="text-align:center;color:var(--ink-muted);padding:24px;">ไม่พบรายการชั่งที่ตรงกับเงื่อนไข</td></tr>';
      return;
    }

    $('historyTableBody').innerHTML = rows.map(function (t) {
      var flowBadge = t.FlowType === 'buy'
        ? '<span class="pill pill-buy">รับซื้อ</span>'
        : (t.FlowType === 'sell' ? '<span class="pill pill-sell">ขายออก</span>' : '<span class="pill pill-service">บริการ</span>');
      var statusBadge = t.Status === 'completed'
        ? '<span class="pill pill-done">เสร็จสิ้น</span>'
        : (t.Status === 'open' ? '<span class="pill pill-open">รอชั่งออก</span>' : '<span class="pill pill-void">ยกเลิก</span>');

      var btns = '<button type="button" class="btn btn-sm btn-outline" data-print-id="' + esc(t.Id) + '">พิมพ์</button>';
      if (t.Status !== 'void') {
        btns += ' <button type="button" class="btn btn-sm btn-danger" data-void-id="' + esc(t.Id) + '">ยกเลิก</button>';
      }

      return '<tr>' +
        '<td><strong>' + esc(t.TicketNo) + '</strong></td>' +
        '<td>' + esc(fmtDateTime(t.CompletedAt || t.CreatedAt)) + '</td>' +
        '<td>' + flowBadge + '</td>' +
        '<td><strong>' + esc(t.Plate) + '</strong></td>' +
        '<td>' + esc(t.CustomerName || '-') + '</td>' +
        '<td>' + esc(t.WoodTypeName || '-') + '</td>' +
        '<td class="num">' + fmtNum(t.GrossWeightKg, 0) + '</td>' +
        '<td class="num">' + fmtNum(t.TareWeightKg, 0) + '</td>' +
        '<td class="num">' + fmtNum(t.DeductionKg, 0) + '</td>' +
        '<td class="num"><strong>' + fmtNum(t.PayableWeightKg, 0) + '</strong></td>' +
        '<td class="num"><strong>' + fmtNum(t.TotalAmount, 0) + '</strong></td>' +
        '<td>' + statusBadge + '</td>' +
        '<td style="white-space:nowrap;">' + btns + '</td>' +
      '</tr>';
    }).join('');
  }

  // ================= MASTER DATA =================
  function renderMasterData() {
    var db = state.db;
    $('masterWoodBody').innerHTML = db.WoodTypes.map(function (w) {
      return '<tr>' +
        '<td><strong>' + esc(w.Name) + '</strong><br><small style="color:var(--ink-muted)">' + esc(w.Category) + '</small></td>' +
        '<td class="num">' + fmtNum(w.BuyPricePerKg, 2) + '</td>' +
        '<td class="num">' + fmtNum(w.BuyPricePerKg * 1000, 0) + '</td>' +
        '<td class="num">' + fmtNum(w.SellPricePerKg, 2) + '</td>' +
        '<td class="num">' + fmtNum(w.DefaultDeductionPct, 1) + '%</td>' +
        '<td style="white-space:nowrap;">' +
          '<button class="btn btn-sm btn-outline" data-edit-wood="' + esc(w.Id) + '">แก้</button> ' +
          '<button class="btn btn-sm btn-danger" data-del-wood="' + esc(w.Id) + '">ลบ</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    $('masterVehicleBody').innerHTML = db.Vehicles.map(function (v) {
      return '<tr>' +
        '<td><strong>' + esc(v.Plate) + '</strong></td>' +
        '<td>' + esc(v.VehicleType) + '</td>' +
        '<td class="num">' + fmtNum(v.DefaultTareKg, 0) + '</td>' +
        '<td>' + esc(v.DriverName || '-') + '</td>' +
        '<td style="white-space:nowrap;">' +
          '<button class="btn btn-sm btn-outline" data-edit-veh="' + esc(v.Id) + '">แก้</button> ' +
          '<button class="btn btn-sm btn-danger" data-del-veh="' + esc(v.Id) + '">ลบ</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    $('masterCustomerBody').innerHTML = db.Customers.map(function (c) {
      var roleName = c.Role === 'supplier' ? 'ผู้ขายไม้' : (c.Role === 'buyer' ? 'ผู้ซื้อไม้' : 'ทั้งคู่');
      return '<tr>' +
        '<td><strong>' + esc(c.Name) + '</strong></td>' +
        '<td>' + esc(roleName) + '</td>' +
        '<td>' + esc(c.Phone || '-') + '</td>' +
        '<td>' + esc(c.Address || '-') + '</td>' +
        '<td>' + esc(c.Notes || '-') + '</td>' +
        '<td style="white-space:nowrap;">' +
          '<button class="btn btn-sm btn-outline" data-edit-cust="' + esc(c.Id) + '">แก้</button> ' +
          '<button class="btn btn-sm btn-danger" data-del-cust="' + esc(c.Id) + '">ลบ</button>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  // ================= SCALE SETTINGS & MONITOR =================
  function renderScaleSettings() {
    var sc = state.db.Scale;
    $('sMode').value = sc.Mode || 'simulator';
    $('sBaudRate').value = String(sc.BaudRate || 9600);
    $('sDataBits').value = String(sc.DataBits || 8);
    $('sParity').value = sc.Parity || 'None';
    $('sStopBits').value = sc.StopBits || 'One';
    $('sTcpHost').value = sc.TcpHost || '192.168.1.100';
    $('sTcpPort').value = sc.TcpPort || 4001;
    $('sPreset').value = sc.ProtocolPreset || 'auto';
    $('sCustomRegex').value = sc.CustomRegex || '';
    $('sPollCmd').value = sc.PollCommand || '';
    $('sPollMs').value = sc.PollIntervalMs || 500;
    $('sZeroCmd').value = sc.ZeroCommand || 'Z\\r\\n';
    $('sTareCmd').value = sc.TareCommand || 'T\\r\\n';
    $('sReverseDigits').checked = !!sc.ReverseDigits;
    $('sDtr').checked = sc.DtrEnable !== false;
    $('sRts').checked = sc.RtsEnable !== false;
    $('sAutoReconnect').checked = sc.AutoReconnect !== false;

    $('sInputUnit').value = sc.InputUnit || 'kg';
    $('sMult').value = sc.CalibrationMultiplier || 1.0;
    $('sOffsetKg').value = sc.OffsetKg || 0;
    $('sRoundStep').value = String(sc.RoundingStepKg || 5);
    $('sRoundMode').value = sc.RoundingMode || 'nearest';
    $('sMinValidKg').value = sc.MinValidWeightKg || 20;
    $('sStabTol').value = sc.StabilityToleranceKg || 5;
    $('sStabDur').value = sc.StabilityDurationMs || 1200;
    $('sInvertSign').checked = !!sc.InvertSign;
    $('sRequireStable').checked = !!sc.RequireStableToSave;

    renderPortDropdown(sc.PortName);
    toggleScaleModeFields();
  }

  function renderPortDropdown(selectedPort) {
    var ports = state.ports || [];
    var html = '<option value="">-- เลือกพอร์ต COM --</option>';
    var hasSelected = false;
    ports.forEach(function (p) {
      if (p.PortName === selectedPort) hasSelected = true;
      html += '<option value="' + esc(p.PortName) + '">' + esc(p.Description || p.PortName) + '</option>';
    });
    if (selectedPort && !hasSelected) {
      html += '<option value="' + esc(selectedPort) + '">' + esc(selectedPort) + ' (ยังไม่พบสาย)</option>';
    }
    $('sPortName').innerHTML = html;
    $('sPortName').value = selectedPort || '';
  }

  function toggleScaleModeFields() {
    var mode = $('sMode').value;
    var serialEls = document.querySelectorAll('.serial-only');
    for (var i = 0; i < serialEls.length; i++) {
      serialEls[i].style.display = (mode === 'serial') ? 'flex' : 'none';
    }
    var tcpEls = document.querySelectorAll('.tcp-only');
    for (var j = 0; j < tcpEls.length; j++) {
      tcpEls[j].style.display = (mode === 'tcp') ? 'flex' : 'none';
    }
    $('customRegexWrap').style.display = ($('sPreset').value === 'custom') ? 'flex' : 'none';
  }

  function collectScaleConfigFromUI() {
    return {
      Mode: $('sMode').value,
      PortName: $('sPortName').value,
      BaudRate: Number($('sBaudRate').value) || 9600,
      DataBits: Number($('sDataBits').value) || 8,
      Parity: $('sParity').value,
      StopBits: $('sStopBits').value,
      DtrEnable: $('sDtr').checked,
      RtsEnable: $('sRts').checked,
      TcpHost: $('sTcpHost').value.trim(),
      TcpPort: Number($('sTcpPort').value) || 4001,
      AutoReconnect: $('sAutoReconnect').checked,
      ProtocolPreset: $('sPreset').value,
      CustomRegex: $('sCustomRegex').value,
      LineDelimiter: '\\r\\n',
      ReverseDigits: $('sReverseDigits').checked,
      PollCommand: $('sPollCmd').value,
      PollIntervalMs: Number($('sPollMs').value) || 500,
      ZeroCommand: $('sZeroCmd').value,
      TareCommand: $('sTareCmd').value,
      InputUnit: $('sInputUnit').value,
      CalibrationMultiplier: Number($('sMult').value) || 1.0,
      OffsetKg: Number($('sOffsetKg').value) || 0,
      InvertSign: $('sInvertSign').checked,
      RoundingStepKg: Number($('sRoundStep').value) || 1,
      RoundingMode: $('sRoundMode').value,
      StabilityToleranceKg: Number($('sStabTol').value) || 5,
      StabilityDurationMs: Number($('sStabDur').value) || 1200,
      RequireStableToSave: $('sRequireStable').checked,
      MinValidWeightKg: Number($('sMinValidKg').value) || 0
    };
  }

  function renderRawConsole() {
    var r = state.reading;
    if (!r || !r.RecentLines) return;
    $('rawConsole').innerHTML = r.RecentLines.map(function (ln) {
      return '<div class="raw-line' + (ln.Parsed ? '' : ' fail') + '" data-raw-text="' + esc(ln.Text) + '" style="cursor:pointer;" title="คลิกเพื่อนำไปทดสอบอ่านค่า">' +
        '<span style="color:#64748b;">[' + esc(ln.Time) + ']</span>' +
        '<span style="min-width:190px;">' + esc(ln.Text) + '</span>' +
        '<span style="color:#94a3b8;">HEX: ' + esc(ln.Hex) + '</span>' +
        '<span style="margin-left:auto;color:' + (ln.Parsed ? '#4ade80' : '#f87171') + ';">' + (ln.Parsed ? ('=> ' + fmtNum(ln.Value, 1) + ' กก.') : 'อ่านไม่ได้') + '</span>' +
      '</div>';
    }).join('');
  }

  function toggleSyncProviderFields() {
    var prov = $('syncProvider').value;
    var ghEls = document.querySelectorAll('.sync-gh-only');
    for (var i = 0; i < ghEls.length; i++) ghEls[i].style.display = (prov === 'github_gist') ? 'flex' : 'none';
    var fbEls = document.querySelectorAll('.sync-fb-only');
    for (var j = 0; j < fbEls.length; j++) fbEls[j].style.display = (prov === 'firebase') ? 'flex' : 'none';
  }

  function renderSyncSettings() {
    var syncCard = $('syncCard');
    if (syncCard && document.activeElement && syncCard.contains(document.activeElement)) return;
    var s = (state.db && state.db.Sync) || {};
    $('syncProvider').value = s.Provider || 'github_gist';
    $('syncDeviceName').value = s.DeviceName || '';
    $('syncAutoSec').value = String(s.AutoSyncSec || 10);
    $('syncGithubToken').value = s.GithubToken || '';
    $('syncGistId').value = s.GistId || '';
    $('syncFirebaseUrl').value = s.FirebaseUrl || '';
    $('syncFirebaseSecret').value = s.FirebaseSecret || '';
    toggleSyncProviderFields();
  }

  // ================= YARD SETTINGS & PRINT =================
  function renderYardLocations() {
    var db = state.db;
    var locs = db.YardLocations || [];
    var y = db.Yard || {};
    var activeId = y.ActiveYardId || '';

    var opts = '<option value="">-- กำหนดเอง / หัวบิลปัจจุบัน --</option>' + locs.map(function (loc) {
      var title = loc.Label || loc.YardName || loc.BranchName || '(ไม่ระบุชื่อ)';
      return '<option value="' + esc(loc.Id) + '">' + esc(title) + (loc.Phone ? ' (' + esc(loc.Phone) + ')' : '') + '</option>';
    }).join('');
    $('wYardSelect').innerHTML = opts;
    $('wYardSelect').value = activeId;
    $('pmYardSelect').innerHTML = opts;

    var parts = [];
    if (y.YardName) parts.push('<strong>' + esc(y.YardName) + '</strong>');
    if (y.BranchName) parts.push(esc(y.BranchName));
    if (y.Phone) parts.push('โทร. ' + esc(y.Phone));
    if (y.Address) parts.push(esc(y.Address));
    $('wYardPreview').innerHTML = parts.length > 0
      ? parts.join(' &nbsp;|&nbsp; ')
      : '<span style="color:var(--ink-muted);">ยังไม่ได้ระบุหัวบิล (กด "แก้ไขหัวบิลตรงนี้" เพื่อใส่ชื่อ ที่อยู่ และเบอร์โทร)</span>';

    $('qhName').value = y.YardName || '';
    $('qhBranch').value = y.BranchName || '';
    $('qhPhone').value = y.Phone || '';
    $('qhAddress').value = y.Address || '';
    $('qhTaxId').value = y.TaxId || '';

    if (locs.length === 0) {
      $('yardLocationsBody').innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--ink-muted);padding:16px;">ยังไม่มีรายการลานไม้ที่บันทึกไว้ (กรอกด้านบนเพื่อเพิ่มลานแต่ละที่ได้ทันที)</td></tr>';
      return;
    }

    $('yardLocationsBody').innerHTML = locs.map(function (loc) {
      var isAct = loc.Id === activeId;
      return '<tr>' +
        '<td><strong>' + esc(loc.Label || loc.YardName || '-') + '</strong>' + (loc.Label && loc.YardName ? '<br><small style="color:var(--ink-muted);">' + esc(loc.YardName) + '</small>' : '') + '</td>' +
        '<td>' + esc(loc.BranchName || '-') + '</td>' +
        '<td>' + esc(loc.Address || '-') + '</td>' +
        '<td>' + esc(loc.Phone || '-') + '</td>' +
        '<td>' + (isAct ? '<span class="pill pill-done">กำลังใช้งาน</span>' : '<span class="pill" style="background:#e2e8f0;color:#475569;">สำรอง</span>') + '</td>' +
        '<td style="white-space:nowrap;">' +
          (isAct ? '' : '<button type="button" class="btn btn-sm btn-primary" data-use-yard="' + esc(loc.Id) + '">เลือกใช้</button> ') +
          '<button type="button" class="btn btn-sm btn-outline" data-edit-yard="' + esc(loc.Id) + '">แก้</button> ' +
          '<button type="button" class="btn btn-sm btn-danger" data-del-yard="' + esc(loc.Id) + '">ลบ</button>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  function renderYardSettings() {
    var y = state.db.Yard;
    $('yName').value = y.YardName || '';
    $('yBranch').value = y.BranchName || '';
    $('yAddress').value = y.Address || '';
    $('yPhone').value = y.Phone || '';
    $('yTaxId').value = y.TaxId || '';
    $('yPrefix').value = y.TicketPrefix || 'TW';
    $('yNextSeq').value = y.NextTicketSeq || 1;
    $('yDedLabel').value = y.DeductionLabel || 'หักความชื้น/สิ่งเจือปน';
    $('yAmtRound').value = y.AmountRounding || 'baht';
    $('yOperator').value = y.OperatorName || '';

    $('yPrintFormat').value = y.PrintFormat || 'a5';
    $('yPrintShowPrice').checked = y.PrintShowPrice !== false;
    $('yPrintTwoCopies').checked = !!y.PrintTwoCopies;
    $('yPrintHeader').value = y.PrintHeaderNote || '';
    $('yPrintFooter').value = y.PrintFooterNote || '';
    $('ySignLeft').value = y.SignLeftLabel || '';
    $('ySignCenter').value = y.SignCenterLabel || '';
    $('ySignRight').value = y.SignRightLabel || '';
  }

  async function saveYardSettings() {
    var y = Object.assign({}, state.db.Yard, {
      YardName: $('yName').value.trim(),
      BranchName: $('yBranch').value.trim(),
      Address: $('yAddress').value.trim(),
      Phone: $('yPhone').value.trim(),
      TaxId: $('yTaxId').value.trim(),
      TicketPrefix: $('yPrefix').value.trim() || 'TW',
      NextTicketSeq: Number($('yNextSeq').value) || 1,
      DeductionLabel: $('yDedLabel').value.trim() || 'หักความชื้น/สิ่งเจือปน',
      AmountRounding: $('yAmtRound').value,
      OperatorName: $('yOperator').value.trim(),
      PrintFormat: $('yPrintFormat').value,
      PrintShowPrice: $('yPrintShowPrice').checked,
      PrintTwoCopies: $('yPrintTwoCopies').checked,
      PrintHeaderNote: $('yPrintHeader').value.trim(),
      PrintFooterNote: $('yPrintFooter').value.trim(),
      SignLeftLabel: $('ySignLeft').value.trim(),
      SignCenterLabel: $('ySignCenter').value.trim(),
      SignRightLabel: $('ySignRight').value.trim()
    });
    var res = await api('POST', '/api/config/yard', y);
    state.db.Yard = res.data;
    renderAll();
    showToast('บันทึกข้อมูลลานไม้และตั้งค่าใบชั่งเรียบร้อยแล้ว');
  }

  function buildTicketHeaderObj(t) {
    var y = state.db.Yard || {};
    var hasOwn = !!(t.YardName || t.YardBranch || t.YardAddress || t.YardPhone || t.YardTaxId);
    return {
      YardName: hasOwn ? (t.YardName || '') : (y.YardName || ''),
      BranchName: hasOwn ? (t.YardBranch || '') : (y.BranchName || ''),
      Address: hasOwn ? (t.YardAddress || '') : (y.Address || ''),
      Phone: hasOwn ? (t.YardPhone || '') : (y.Phone || ''),
      TaxId: hasOwn ? (t.YardTaxId || '') : (y.TaxId || '')
    };
  }

  function renderPrintSlipContent(t, hdr) {
    var y = state.db.Yard;
    var copies = y.PrintTwoCopies ? ['ต้นฉบับ (Original)', 'สำเนา (Copy)'] : [''];
    var cls = y.PrintFormat === 'thermal80' ? 'thermal80' : 'a5';
    var flowLabel = t.FlowType === 'buy' ? 'รับซื้อไม้เข้าลาน' : (t.FlowType === 'sell' ? 'ขายไม้ออกลาน' : 'ชั่งตรวจสอบ/บริการ');
    var addrLine = [hdr.Address ? hdr.Address : '', hdr.Phone ? ('โทร. ' + hdr.Phone) : ''].filter(Boolean).join(' ');

    var html = copies.map(function (copyLabel) {
      var priceHtml = y.PrintShowPrice ? (
        '<div class="slip-row"><span>ราคาต่อหน่วย:</span><span>' + fmtNum(t.UnitPricePerKg, 2) + ' บาท/กก. (' + fmtNum(t.UnitPricePerKg * 1000, 0) + ' บ./ตัน)</span></div>' +
        '<div class="slip-row big"><span>ยอดเงินสุทธิ:</span><span>' + fmtNum(t.TotalAmount, y.AmountRounding === 'satang' ? 2 : 0) + ' บาท</span></div>'
      ) : '';

      return '<div class="slip-sheet ' + cls + '">' +
        '<div class="slip-head">' +
          (copyLabel ? '<div style="text-align:right;font-size:11px;font-weight:700;">' + esc(copyLabel) + '</div>' : '') +
          (hdr.YardName ? '<h2>' + esc(hdr.YardName) + '</h2>' : '') +
          (hdr.BranchName ? '<div>' + esc(hdr.BranchName) + '</div>' : '') +
          (addrLine ? '<div style="font-size:12px;">' + esc(addrLine) + '</div>' : '') +
          (hdr.TaxId ? '<div style="font-size:11.5px;">เลขประจำตัวผู้เสียภาษี: ' + esc(hdr.TaxId) + '</div>' : '') +
          '<div style="margin-top:4px;font-weight:700;">' + esc(y.PrintHeaderNote || 'ใบชั่งน้ำหนัก') + '</div>' +
        '</div>' +
        '<div class="slip-grid">' +
          '<div><strong>เลขที่บิล:</strong> ' + esc(t.TicketNo) + '</div>' +
          '<div><strong>ประเภท:</strong> ' + esc(flowLabel) + '</div>' +
          '<div><strong>ทะเบียนรถ:</strong> ' + esc(t.Plate) + ' (' + esc(t.VehicleType) + ')</div>' +
          '<div><strong>คนขับ:</strong> ' + esc(t.DriverName || '-') + '</div>' +
          '<div><strong>ลูกค้า/สายส่ง:</strong> ' + esc(t.CustomerName || '-') + '</div>' +
          '<div><strong>ชนิดไม้:</strong> ' + esc(t.WoodTypeName || '-') + '</div>' +
          '<div><strong>ชั่งรอบ 1:</strong> ' + esc(fmtDateTime(t.FirstWeighAt)) + '</div>' +
          '<div><strong>ชั่งรอบ 2:</strong> ' + esc(fmtDateTime(t.SecondWeighAt)) + '</div>' +
          (t.OriginSource ? '<div style="grid-column:1/-1;"><strong>ที่มา/แปลงไม้:</strong> ' + esc(t.OriginSource) + '</div>' : '') +
        '</div>' +
        '<div class="slip-weights">' +
          '<div class="slip-row"><span>น้ำหนักรถหนัก (Gross):</span><strong>' + fmtNum(t.GrossWeightKg, 0) + ' กก.</strong></div>' +
          '<div class="slip-row"><span>น้ำหนักรถเปล่า (Tare):</span><strong>' + fmtNum(t.TareWeightKg, 0) + ' กก.</strong></div>' +
          '<div class="slip-row"><span>น้ำหนักสุทธิ (Net):</span><strong>' + fmtNum(t.NetWeightKg, 0) + ' กก.</strong></div>' +
          '<div class="slip-row"><span>' + esc(y.DeductionLabel || 'หักความชื้น/สิ่งเจือปน') + ' (' + (t.DeductionMode === 'kg' ? fmtNum(t.DeductionValue, 1) + ' กก.' : fmtNum(t.DeductionValue, 1) + '%') + '):</span><span>-' + fmtNum(t.DeductionKg, 1) + ' กก.</span></div>' +
          '<div class="slip-row big"><span>น้ำหนักสุทธิคิดเงิน:</span><span>' + fmtNum(t.PayableWeightKg, 1) + ' กก. (' + (t.PayableWeightKg / 1000).toFixed(3) + ' ตัน)</span></div>' +
          priceHtml +
        '</div>' +
        (t.Notes ? '<div style="font-size:12px;"><strong>หมายเหตุ:</strong> ' + esc(t.Notes) + '</div>' : '') +
        (y.PrintFooterNote ? '<div style="font-size:11.5px;margin-top:6px;text-align:center;">' + esc(y.PrintFooterNote) + '</div>' : '') +
        '<div class="slip-sigs">' +
          '<div>.................................<br>' + esc(y.SignLeftLabel || 'ผู้ส่ง/ผู้ขับรถ') + '</div>' +
          '<div>.................................<br>' + esc(y.SignCenterLabel || 'ผู้ชั่งน้ำหนัก') + '</div>' +
          '<div>.................................<br>' + esc(y.SignRightLabel || 'ผู้รับเงิน') + '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    $('printArea').innerHTML = html;
  }

  function openPrintModal(ticketId) {
    var t = state.db.Tickets.find(function (x) { return x.Id === ticketId; });
    if (!t) return;
    state.printingTicketId = t.Id;
    $('pmHeaderBox').style.display = 'block';
    var hdr = buildTicketHeaderObj(t);
    $('pmYardSelect').value = t.YardId || state.db.Yard.ActiveYardId || '';
    $('pmYardName').value = hdr.YardName;
    $('pmYardBranch').value = hdr.BranchName;
    $('pmYardPhone').value = hdr.Phone;
    $('pmYardAddress').value = hdr.Address;
    $('pmYardTaxId').value = hdr.TaxId;
    renderPrintSlipContent(t, hdr);
    $('printModal').classList.add('open');
  }

  function openPrintWoodReport() {
    var rows = getFilteredTickets().filter(function (t) { return t.Status === 'completed'; });
    var bd = buildWoodBreakdown(rows);
    var y = state.db.Yard || {};
    var from = $('fltFrom').value || 'เริ่มต้น';
    var to = $('fltTo').value || 'ปัจจุบัน';
    var addrLine = [y.Address ? y.Address : '', y.Phone ? ('โทร. ' + y.Phone) : ''].filter(Boolean).join(' ');

    var tableRows = bd.list.map(function (r, idx) {
      var cnt = r.BuyCount + r.SellCount + r.ServiceCount;
      var pct = bd.grand.PayableKg > 0 ? ((r.PayableKg / bd.grand.PayableKg) * 100).toFixed(1) : '0.0';
      return '<tr>' +
        '<td>' + (idx + 1) + '. ' + esc(r.Name) + '</td>' +
        '<td class="num">' + r.BuyCount + '/' + r.SellCount + '/' + cnt + '</td>' +
        '<td class="num">' + fmtNum(r.NetKg, 0) + '</td>' +
        '<td class="num">' + fmtNum(r.DedKg, 0) + '</td>' +
        '<td class="num"><strong>' + fmtNum(r.PayableKg, 0) + '</strong> (' + (r.PayableKg / 1000).toFixed(2) + ' ตัน)</td>' +
        '<td class="num">' + pct + '%</td>' +
        '<td class="num">' + fmtNum(r.BuyBaht, 0) + '</td>' +
        '<td class="num">' + fmtNum(r.SellBaht, 0) + '</td>' +
      '</tr>';
    }).join('');

    if (!tableRows) {
      tableRows = '<tr><td colspan="8" style="text-align:center;padding:18px;">ไม่มีรายการชั่งเสร็จในช่วงเวลานี้</td></tr>';
    }

    var g = bd.grand;
    var html = '<div class="slip-sheet a5" style="max-width:780px;">' +
      '<div class="slip-head">' +
        (y.YardName ? '<h2>' + esc(y.YardName) + '</h2>' : '') +
        (y.BranchName ? '<div>' + esc(y.BranchName) + '</div>' : '') +
        (addrLine ? '<div style="font-size:12px;">' + esc(addrLine) + '</div>' : '') +
        '<div style="margin-top:6px;font-size:16px;font-weight:800;">รายงานสรุปการชั่งน้ำหนักแยกตามประเภทไม้</div>' +
        '<div style="font-size:12.5px;">ช่วงวันที่: ' + esc(from) + ' ถึง ' + esc(to) + ' &nbsp;|&nbsp; พิมพ์เมื่อ: ' + esc(fmtDateTime(new Date().toISOString())) + '</div>' +
      '</div>' +
      '<table style="width:100%;border-collapse:collapse;font-size:12.5px;margin-top:8px;">' +
        '<thead><tr>' +
          '<th>ชนิดไม้</th><th class="num">ซื้อ/ขาย/รวม</th><th class="num">Net (กก.)</th><th class="num">หัก (กก.)</th><th class="num">สุทธิคิดเงิน</th><th class="num">%</th><th class="num">ยอดซื้อ (฿)</th><th class="num">ยอดขาย (฿)</th>' +
        '</tr></thead>' +
        '<tbody>' + tableRows + '</tbody>' +
        '<tfoot><tr>' +
          '<td>รวมทั้งหมด</td>' +
          '<td class="num">' + g.BuyCount + '/' + g.SellCount + '/' + g.Count + '</td>' +
          '<td class="num">' + fmtNum(g.NetKg, 0) + '</td>' +
          '<td class="num">' + fmtNum(g.DedKg, 0) + '</td>' +
          '<td class="num">' + fmtNum(g.PayableKg, 0) + ' (' + (g.PayableKg / 1000).toFixed(2) + ' ตัน)</td>' +
          '<td class="num">100%</td>' +
          '<td class="num">' + fmtNum(g.BuyBaht, 0) + '</td>' +
          '<td class="num">' + fmtNum(g.SellBaht, 0) + '</td>' +
        '</tr></tfoot>' +
      '</table>' +
      '<div class="slip-sigs" style="margin-top:32px;">' +
        '<div>.................................<br>ผู้จัดทำรายงาน</div>' +
        '<div>.................................<br>ผู้ตรวจสอบ</div>' +
        '<div>.................................<br>ผู้อนุมัติ</div>' +
      '</div>' +
    '</div>';

    state.printingTicketId = '';
    $('pmHeaderBox').style.display = 'none';
    $('printArea').innerHTML = html;
    $('printModal').classList.add('open');
  }

  function toggleHoldWeight(forceState) {
    state.held = (forceState !== undefined) ? forceState : !state.held;
    if (state.held && state.reading) {
      state.heldKg = Number(state.reading.DisplayedKg) || 0;
      $('wCapturedKg').value = state.heldKg;
    }
    $('btnHoldWeight').classList.toggle('active', state.held);
    $('btnHoldWeight').textContent = state.held ? 'ปลดล็อก (Release)' : 'ล็อกค่า (Hold)';
    renderHeaderReading();
    recalcWeighSummary();
  }

  // ================= EVENT WIRING =================
  function switchTab(tabName) {
    var tabs = document.querySelectorAll('.nav-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === tabName);
    }
    var panels = document.querySelectorAll('.tab-panel');
    for (var j = 0; j < panels.length; j++) {
      panels[j].classList.toggle('active', panels[j].id === 'tab-' + tabName);
    }
  }

  function bindEvents() {
    // Tabs
    document.querySelector('.nav-bar-inner').addEventListener('click', function (e) {
      var btn = e.target.closest('.nav-tab');
      if (btn) switchTab(btn.getAttribute('data-tab'));
    });

    $('btnJumpScaleTab').addEventListener('click', function () {
      switchTab('scale');
    });

    // Header actions
    $('btnHoldWeight').addEventListener('click', function () { toggleHoldWeight(); });
    $('btnZeroScale').addEventListener('click', async function () {
      try {
        var r = await api('POST', '/api/scale/zero', { clear: false });
        onNewReading(r.data);
        showToast('ตั้งศูนย์ (Zero) เรียบร้อยแล้ว');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnTareScale').addEventListener('click', async function () {
      try {
        var r = await api('POST', '/api/scale/tare', {});
        onNewReading(r.data);
        showToast('สลับโหมดหักภาชนะ (Tare) แล้ว');
      } catch (e) { showToast(e.message, true); }
    });

    // Simulator controls
    $('simRange').addEventListener('input', function () {
      $('simInputKg').value = this.value;
    });
    $('btnSimSet').addEventListener('click', async function () {
      var kg = Number($('simInputKg').value) || 0;
      $('simRange').value = kg;
      await api('POST', '/api/scale/sim', { kg: kg, bounce: kg > 0 });
    });
    $('simStrip').addEventListener('click', async function (e) {
      var b = e.target.closest('[data-sim]');
      if (!b) return;
      var kg = Number(b.getAttribute('data-sim'));
      var bounce = b.getAttribute('data-bounce') === '1';
      $('simInputKg').value = kg;
      $('simRange').value = kg;
      await api('POST', '/api/scale/sim', { kg: kg, bounce: bounce });
    });

    // Manual weight apply
    $('btnManualApply').addEventListener('click', async function () {
      var kg = Number($('manualInputKg').value) || 0;
      var res = await api('POST', '/api/scale/manual', { kg: kg });
      onNewReading(res.data);
      showToast('อัปเดตค่าน้ำหนัก ' + fmtNum(kg, 0) + ' กก.');
    });

    // Weighing mode buttons
    document.querySelector('.mode-switch').addEventListener('click', function (e) {
      var b = e.target.closest('.mode-btn');
      if (b) setWeighMode(b.getAttribute('data-wmode'));
    });

    $('btnSnapWeight').addEventListener('click', function () {
      if (state.reading) {
        $('wCapturedKg').value = Number(state.reading.DisplayedKg) || 0;
        recalcWeighSummary();
        showToast('ดึงค่าน้ำหนักล่าสุด: ' + $('wCapturedKg').value + ' กก.');
      }
    });

    // Vehicle plate autocomplete autofill
    $('wPlate').addEventListener('change', function () {
      var val = this.value.trim().toLowerCase();
      var v = state.db.Vehicles.find(function (x) { return (x.Plate || '').toLowerCase() === val; });
      if (v) {
        $('wVehicleType').value = v.VehicleType || 'รถ 10 ล้อ';
        $('wDriver').value = v.DriverName || '';
        if (v.DefaultCustomerId) $('wCustomerId').value = v.DefaultCustomerId;
        if (v.DefaultWoodTypeId) {
          $('wWoodTypeId').value = v.DefaultWoodTypeId;
          applyDefaultWeighInputs();
        }
        if (state.wMode === 'quick' && v.DefaultTareKg > 0) {
          $('wQuickTareKg').value = v.DefaultTareKg;
        }
        recalcWeighSummary();
        showToast('ดึงข้อมูลรถประจำ ' + v.Plate + ' แล้ว');
      }
    });

    $('wFlowType').addEventListener('change', applyDefaultWeighInputs);
    $('wWoodTypeId').addEventListener('change', applyDefaultWeighInputs);
    $('wPricePerKg').addEventListener('input', function () {
      $('wPricePerTon').value = Math.round((Number(this.value) || 0) * 1000);
      recalcWeighSummary();
    });
    $('wPricePerTon').addEventListener('input', function () {
      $('wPricePerKg').value = ((Number(this.value) || 0) / 1000).toFixed(2);
      recalcWeighSummary();
    });
    $('wDedMode').addEventListener('change', recalcWeighSummary);
    $('wDedValue').addEventListener('input', recalcWeighSummary);
    $('wQuickTareKg').addEventListener('input', recalcWeighSummary);

    $('btnSubmitWeigh').addEventListener('click', function () { submitWeighForm(false); });
    $('btnSubmitPrint').addEventListener('click', function () { submitWeighForm(true); });
    $('btnResetWeighForm').addEventListener('click', resetWeighForm);

    // Open Queue click
    $('openQueueList').addEventListener('click', function (e) {
      var item = e.target.closest('[data-open-id]');
      if (item) selectOpenTicket(item.getAttribute('data-open-id'));
    });

    // Recent & History actions
    document.body.addEventListener('click', async function (e) {
      var pBtn = e.target.closest('[data-print-id]');
      if (pBtn) {
        openPrintModal(pBtn.getAttribute('data-print-id'));
        return;
      }
      var vBtn = e.target.closest('[data-void-id]');
      if (vBtn) {
        var id = vBtn.getAttribute('data-void-id');
        var reason = prompt('ระบุเหตุผลที่ยกเลิกบิลนี้:', 'บันทึกผิดพลาด');
        if (reason === null) return;
        try {
          var res = await api('POST', '/api/tickets/void', { ticketId: id, reason: reason });
          var idx = state.db.Tickets.findIndex(function (x) { return x.Id === id; });
          if (idx >= 0) state.db.Tickets[idx] = res.data;
          renderAll();
          showToast('ยกเลิกบิลเรียบร้อยแล้ว');
        } catch (err) { showToast(err.message, true); }
      }
    });

    // History Filters & Wood-Type Report
    ['fltFrom', 'fltTo', 'fltWood', 'fltSearch', 'fltFlow', 'fltStatus'].forEach(function (id) {
      $(id).addEventListener('input', renderHistory);
      $(id).addEventListener('change', renderHistory);
    });
    document.querySelector('#tab-history').addEventListener('click', function (e) {
      var pBtn = e.target.closest('[data-date-preset]');
      if (pBtn) {
        var preset = pBtn.getAttribute('data-date-preset');
        var now = new Date();
        var fmtD = function (d) {
          return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        };
        if (preset === 'today') {
          var t = fmtD(now);
          $('fltFrom').value = t;
          $('fltTo').value = t;
        } else if (preset === 'yesterday') {
          var yest = new Date(now.getTime() - 86400000);
          var ys = fmtD(yest);
          $('fltFrom').value = ys;
          $('fltTo').value = ys;
        } else if (preset === 'month') {
          var first = new Date(now.getFullYear(), now.getMonth(), 1);
          $('fltFrom').value = fmtD(first);
          $('fltTo').value = fmtD(now);
        } else {
          $('fltFrom').value = '';
          $('fltTo').value = '';
        }
        renderHistory();
      }
    });
    $('woodReportBody').addEventListener('click', function (e) {
      var row = e.target.closest('[data-filter-wood]');
      if (!row) return;
      var wId = row.getAttribute('data-filter-wood');
      if (!wId) return;
      $('fltWood').value = ($('fltWood').value === wId) ? 'all' : wId;
      renderHistory();
    });
    $('btnResetFilters').addEventListener('click', function () {
      $('fltFrom').value = '';
      $('fltTo').value = '';
      $('fltWood').value = 'all';
      $('fltSearch').value = '';
      $('fltFlow').value = 'all';
      $('fltStatus').value = 'all';
      renderHistory();
    });
    $('btnPrintWoodReport').addEventListener('click', openPrintWoodReport);
    $('btnExportWoodCsv').addEventListener('click', function () {
      if (state.standalone && window.WoodScaleBrowserEngine) {
        window.WoodScaleBrowserEngine.downloadWoodSummaryCsv($('fltFrom').value, $('fltTo').value, $('fltFlow').value, $('fltWood').value);
        return;
      }
      var url = '/api/export/wood-csv?from=' + encodeURIComponent($('fltFrom').value) +
                '&to=' + encodeURIComponent($('fltTo').value) +
                '&flow=' + encodeURIComponent($('fltFlow').value) +
                '&wood=' + encodeURIComponent($('fltWood').value);
      window.location.href = url;
    });
    $('btnExportCsv').addEventListener('click', function () {
      if (state.standalone && window.WoodScaleBrowserEngine) {
        window.WoodScaleBrowserEngine.downloadCsv($('fltFrom').value, $('fltTo').value, $('fltFlow').value, $('fltWood').value, $('fltStatus').value);
        return;
      }
      var url = '/api/export/csv?from=' + encodeURIComponent($('fltFrom').value) +
                '&to=' + encodeURIComponent($('fltTo').value) +
                '&flow=' + encodeURIComponent($('fltFlow').value) +
                '&wood=' + encodeURIComponent($('fltWood').value) +
                '&status=' + encodeURIComponent($('fltStatus').value);
      window.location.href = url;
    });

    // Master Data: Wood Types
    $('mWoodBuyKg').addEventListener('input', function () {
      $('mWoodBuyTon').value = Math.round((Number(this.value) || 0) * 1000);
    });
    $('mWoodBuyTon').addEventListener('input', function () {
      $('mWoodBuyKg').value = ((Number(this.value) || 0) / 1000).toFixed(2);
    });
    $('btnSaveWood').addEventListener('click', async function () {
      try {
        var name = $('mWoodName').value.trim();
        if (!name) throw new Error('กรุณากรอกชื่อชนิดไม้');
        var res = await api('POST', '/api/wood-types/save', {
          Id: $('mWoodId').value,
          Name: name,
          Category: $('mWoodCat').value.trim() || 'ไม้ท่อน',
          BuyPricePerKg: Number($('mWoodBuyKg').value) || 0,
          SellPricePerKg: Number($('mWoodSellKg').value) || 0,
          DefaultDeductionPct: Number($('mWoodDedPct').value) || 0,
          Active: true
        });
        state.db.WoodTypes = res.data;
        $('btnClearWood').click();
        renderAll();
        showToast('บันทึกชนิดไม้เรียบร้อย');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnClearWood').addEventListener('click', function () {
      $('mWoodId').value = '';
      $('mWoodName').value = '';
      $('mWoodCat').value = 'ไม้ท่อน';
      $('mWoodBuyKg').value = '1.50';
      $('mWoodBuyTon').value = '1500';
      $('mWoodSellKg').value = '1.80';
      $('mWoodDedPct').value = '0';
    });
    $('masterWoodBody').addEventListener('click', async function (e) {
      var ed = e.target.closest('[data-edit-wood]');
      if (ed) {
        var w = state.db.WoodTypes.find(function (x) { return x.Id === ed.getAttribute('data-edit-wood'); });
        if (w) {
          $('mWoodId').value = w.Id;
          $('mWoodName').value = w.Name;
          $('mWoodCat').value = w.Category;
          $('mWoodBuyKg').value = w.BuyPricePerKg;
          $('mWoodBuyTon').value = Math.round(w.BuyPricePerKg * 1000);
          $('mWoodSellKg').value = w.SellPricePerKg;
          $('mWoodDedPct').value = w.DefaultDeductionPct;
        }
        return;
      }
      var del = e.target.closest('[data-del-wood]');
      if (del && confirm('ลบชนิดไม้นี้?')) {
        var res = await api('POST', '/api/wood-types/delete', { id: del.getAttribute('data-del-wood') });
        state.db.WoodTypes = res.data;
        renderAll();
        showToast('ลบชนิดไม้แล้ว');
      }
    });

    // Master Data: Vehicles
    $('btnGrabTare').addEventListener('click', function () {
      if (state.reading) $('mVehTare').value = Math.round(Number(state.reading.DisplayedKg) || 0);
    });
    $('btnSaveVehicle').addEventListener('click', async function () {
      try {
        var plate = $('mVehPlate').value.trim();
        if (!plate) throw new Error('กรุณากรอกทะเบียนรถ');
        var res = await api('POST', '/api/vehicles/save', {
          Id: $('mVehId').value,
          Plate: plate,
          VehicleType: $('mVehType').value.trim() || 'รถ 10 ล้อ',
          DefaultTareKg: Number($('mVehTare').value) || 0,
          DriverName: $('mVehDriver').value.trim(),
          DefaultCustomerId: $('mVehCustId').value,
          DefaultWoodTypeId: $('mVehWoodId').value
        });
        state.db.Vehicles = res.data;
        $('btnClearVehicle').click();
        renderAll();
        showToast('บันทึกข้อมูลรถประจำเรียบร้อย');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnClearVehicle').addEventListener('click', function () {
      $('mVehId').value = '';
      $('mVehPlate').value = '';
      $('mVehType').value = 'รถ 10 ล้อ';
      $('mVehTare').value = '0';
      $('mVehDriver').value = '';
    });
    $('masterVehicleBody').addEventListener('click', async function (e) {
      var ed = e.target.closest('[data-edit-veh]');
      if (ed) {
        var v = state.db.Vehicles.find(function (x) { return x.Id === ed.getAttribute('data-edit-veh'); });
        if (v) {
          $('mVehId').value = v.Id;
          $('mVehPlate').value = v.Plate;
          $('mVehType').value = v.VehicleType;
          $('mVehTare').value = v.DefaultTareKg;
          $('mVehDriver').value = v.DriverName;
          $('mVehCustId').value = v.DefaultCustomerId || '';
          $('mVehWoodId').value = v.DefaultWoodTypeId || '';
        }
        return;
      }
      var del = e.target.closest('[data-del-veh]');
      if (del && confirm('ลบข้อมูลรถนี้?')) {
        var res = await api('POST', '/api/vehicles/delete', { id: del.getAttribute('data-del-veh') });
        state.db.Vehicles = res.data;
        renderAll();
        showToast('ลบข้อมูลรถแล้ว');
      }
    });

    // Master Data: Customers
    $('btnSaveCustomer').addEventListener('click', async function () {
      try {
        var name = $('mCustName').value.trim();
        if (!name) throw new Error('กรุณากรอกชื่อลูกค้า/สายส่ง');
        var res = await api('POST', '/api/customers/save', {
          Id: $('mCustId').value,
          Name: name,
          Role: $('mCustRole').value,
          Phone: $('mCustPhone').value.trim(),
          Address: $('mCustAddr').value.trim(),
          Notes: $('mCustNotes').value.trim()
        });
        state.db.Customers = res.data;
        $('btnClearCustomer').click();
        renderAll();
        showToast('บันทึกรายชื่อเรียบร้อย');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnClearCustomer').addEventListener('click', function () {
      $('mCustId').value = '';
      $('mCustName').value = '';
      $('mCustRole').value = 'supplier';
      $('mCustPhone').value = '';
      $('mCustAddr').value = '';
      $('mCustNotes').value = '';
    });
    $('masterCustomerBody').addEventListener('click', async function (e) {
      var ed = e.target.closest('[data-edit-cust]');
      if (ed) {
        var c = state.db.Customers.find(function (x) { return x.Id === ed.getAttribute('data-edit-cust'); });
        if (c) {
          $('mCustId').value = c.Id;
          $('mCustName').value = c.Name;
          $('mCustRole').value = c.Role;
          $('mCustPhone').value = c.Phone;
          $('mCustAddr').value = c.Address;
          $('mCustNotes').value = c.Notes;
        }
        return;
      }
      var del = e.target.closest('[data-del-cust]');
      if (del && confirm('ลบรายชื่อนี้?')) {
        var res = await api('POST', '/api/customers/delete', { id: del.getAttribute('data-del-cust') });
        state.db.Customers = res.data;
        renderAll();
        showToast('ลบรายชื่อแล้ว');
      }
    });

    // Scale Settings & Monitor
    $('sMode').addEventListener('change', toggleScaleModeFields);
    $('sPreset').addEventListener('change', function () {
      if (this.value === 'yaohua_rev') $('sReverseDigits').checked = true;
      toggleScaleModeFields();
    });
    async function refreshPorts() {
      var res = await api('GET', '/api/ports');
      state.ports = res.ports || [];
      renderPortDropdown($('sPortName').value);
      return state.ports;
    }
    $('btnRefreshPorts').addEventListener('click', async function () {
      var ports = await refreshPorts();
      showToast('พบพอร์ต COM จำนวน ' + ports.length + ' พอร์ต');
    });
    $('btnAutoScan').addEventListener('click', async function () {
      showToast('กำลังสแกนพอร์ต COM และอัตราบอดอัตโนมัติ...');
      try {
        var res = await api('GET', '/api/ports/autoscan');
        if (res.found) {
          $('sMode').value = 'serial';
          toggleScaleModeFields();
          await refreshPorts();
          $('sPortName').value = res.portName;
          $('sBaudRate').value = String(res.baudRate);
          showToast('พบตราชั่งที่ ' + res.portName + ' (' + res.baudRate + ' bps) ตัวอย่าง: ' + res.sample);
        } else {
          showToast(res.message || 'ไม่พบสัญญาณตราชั่งอัตโนมัติ', true);
        }
      } catch (e) { showToast(e.message, true); }
    });
    $('btnPickWebSerial').addEventListener('click', async function () {
      try {
        var cfg = collectScaleConfigFromUI();
        cfg.Mode = 'serial';
        $('sMode').value = 'serial';
        toggleScaleModeFields();
        await window.WoodScaleBrowserEngine.pickAndConnectSerial(cfg);
        state.db.Scale = Object.assign({}, cfg, { PortName: 'WEB-SERIAL' });
        showToast('เชื่อมต่อตราชั่งผ่านเบราว์เซอร์สำเร็จ');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnSaveConnectScale').addEventListener('click', async function () {
      try {
        var cfg = collectScaleConfigFromUI();
        if (state.standalone && cfg.Mode === 'serial') {
          await window.WoodScaleBrowserEngine.pickAndConnectSerial(cfg);
          state.db.Scale = Object.assign({}, cfg, { PortName: 'WEB-SERIAL' });
          renderHeaderReading();
          showToast('เชื่อมต่อตราชั่งผ่านเบราว์เซอร์สำเร็จ');
          return;
        }
        await api('POST', '/api/scale/connect', cfg);
        state.db.Scale = cfg;
        renderHeaderReading();
        showToast('บันทึกและเริ่มเชื่อมต่อตราชั่งแล้ว');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnDisconnectScale').addEventListener('click', async function () {
      await api('POST', '/api/scale/disconnect', {});
      state.db.Scale.Mode = 'manual';
      $('sMode').value = 'manual';
      toggleScaleModeFields();
      showToast('ตัดการเชื่อมต่อสายสัญญาณแล้ว (เข้าสู่โหมด Manual)');
    });
    $('btnSaveCalibration').addEventListener('click', async function () {
      try {
        var cfg = collectScaleConfigFromUI();
        var res = await api('POST', '/api/config/scale', cfg);
        state.db.Scale = res.data;
        renderHeaderReading();
        showToast('บันทึกค่าปรับเทียบและความละเอียดเรียบร้อย');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnUseCurrentRaw').addEventListener('click', function () {
      if (state.reading) $('calReadKg').value = state.reading.UnitConvertedKg;
    });
    $('btnCalcMult').addEventListener('click', function () {
      var trueKg = Number($('calTrueKg').value) || 0;
      var readKg = Number($('calReadKg').value) || 0;
      if (trueKg <= 0 || readKg <= 0) {
        showToast('กรุณากรอกน้ำหนักมาตรฐานและค่าที่อ่านได้มากกว่า 0', true);
        return;
      }
      var mult = trueKg / readKg;
      $('sMult').value = mult.toFixed(4);
      showToast('คำนวณตัวคูณใหม่ = ' + mult.toFixed(4) + ' (กดบันทึกค่าปรับเทียบเพื่อใช้งาน)');
    });

    $('btnToggleRawPause').addEventListener('click', function () {
      state.rawPaused = !state.rawPaused;
      this.textContent = state.rawPaused ? 'แสดงภาพต่อ' : 'หยุดภาพชั่วคราว';
    });
    $('btnClearRaw').addEventListener('click', function () {
      $('rawConsole').innerHTML = '';
    });
    $('rawConsole').addEventListener('click', function (e) {
      var row = e.target.closest('[data-raw-text]');
      if (row) {
        $('testRawInput').value = row.getAttribute('data-raw-text');
        $('btnTestParse').click();
      }
    });
    $('btnTestParse').addEventListener('click', async function () {
      try {
        var cfg = collectScaleConfigFromUI();
        var res = await api('POST', '/api/scale/test-parse', {
          rawLine: $('testRawInput').value,
          scaleConfig: cfg
        });
        if (res.success) {
          $('testParseResult').innerHTML =
            '<span style="color:#15803d;font-weight:700;">อ่านค่าสำเร็จ:</span> ' +
            'เลขดิบ = <b>' + res.rawNumeric + '</b> | ' +
            'หลังแปลงหน่วย = <b>' + res.unitKg + ' กก.</b> | ' +
            'หลังปรับเทียบ = <b>' + res.calibratedKg + ' กก.</b> | ' +
            'ค่าที่แสดงจริง = <b style="font-size:16px;color:#b45309;">' + res.displayedKg + ' กก.</b>';
        } else {
          $('testParseResult').innerHTML = '<span style="color:#dc2626;font-weight:700;">อ่านไม่ได้:</span> ' + esc(res.errorMessage);
        }
      } catch (e) { showToast(e.message, true); }
    });

    // Yard Locations & Direct Header Editing
    $('wYardSelect').addEventListener('change', async function () {
      try {
        var res = await api('POST', '/api/yards/activate', { id: this.value });
        state.db.Yard = res.data.Yard;
        state.db.YardLocations = res.data.YardLocations;
        renderAll();
        showToast(this.value ? 'สลับหัวบิลเป็นลานที่เลือกแล้ว' : 'เปลี่ยนเป็นหัวบิลกำหนดเองแล้ว');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnToggleQuickHeader').addEventListener('click', function () {
      var el = $('quickHeaderEditor');
      var open = el.style.display !== 'none';
      el.style.display = open ? 'none' : 'block';
      this.textContent = open ? 'แก้ไขหัวบิลตรงนี้' : 'ซ่อนช่องแก้ไข';
    });
    $('btnSaveQuickHeader').addEventListener('click', async function () {
      try {
        var y = Object.assign({}, state.db.Yard, {
          YardName: $('qhName').value.trim(),
          BranchName: $('qhBranch').value.trim(),
          Phone: $('qhPhone').value.trim(),
          Address: $('qhAddress').value.trim(),
          TaxId: $('qhTaxId').value.trim()
        });
        var res = await api('POST', '/api/config/yard', y);
        state.db.Yard = res.data;
        if (y.ActiveYardId && state.db.YardLocations) {
          var loc = state.db.YardLocations.find(function (x) { return x.Id === y.ActiveYardId; });
          if (loc) {
            loc.YardName = y.YardName;
            loc.BranchName = y.BranchName;
            loc.Phone = y.Phone;
            loc.Address = y.Address;
            loc.TaxId = y.TaxId;
          }
        }
        renderAll();
        $('quickHeaderEditor').style.display = 'none';
        $('btnToggleQuickHeader').textContent = 'แก้ไขหัวบิลตรงนี้';
        showToast('บันทึกหัวบิลเรียบร้อยแล้ว');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnSaveAsNewYard').addEventListener('click', async function () {
      try {
        var name = $('qhName').value.trim();
        var addr = $('qhAddress').value.trim();
        var phone = $('qhPhone').value.trim();
        if (!name && !addr && !phone) throw new Error('กรุณากรอกชื่อลาน ที่อยู่ หรือเบอร์โทรอย่างน้อย 1 ช่อง');
        var res = await api('POST', '/api/yards/save', {
          setActive: true,
          location: {
            Id: '',
            Label: name || $('qhBranch').value.trim() || addr,
            YardName: name,
            BranchName: $('qhBranch').value.trim(),
            Phone: phone,
            Address: addr,
            TaxId: $('qhTaxId').value.trim(),
            TicketPrefix: ''
          }
        });
        state.db.Yard = res.data.Yard;
        state.db.YardLocations = res.data.YardLocations;
        renderAll();
        $('quickHeaderEditor').style.display = 'none';
        $('btnToggleQuickHeader').textContent = 'แก้ไขหัวบิลตรงนี้';
        showToast('บันทึกเป็นลานใหม่และเลือกใช้งานแล้ว');
      } catch (e) { showToast(e.message, true); }
    });

    async function saveYardLocFromTab(setActive) {
      var yName = $('ylYardName').value.trim();
      var label = $('ylLabel').value.trim() || yName || $('ylBranch').value.trim() || $('ylAddress').value.trim();
      if (!label) throw new Error('กรุณาระบุชื่อเรียกลาน หรือชื่อหัวบิล');
      var res = await api('POST', '/api/yards/save', {
        setActive: !!setActive,
        location: {
          Id: $('ylId').value,
          Label: label,
          YardName: yName,
          BranchName: $('ylBranch').value.trim(),
          Phone: $('ylPhone').value.trim(),
          Address: $('ylAddress').value.trim(),
          TaxId: $('ylTaxId').value.trim(),
          TicketPrefix: $('ylPrefix').value.trim()
        }
      });
      state.db.Yard = res.data.Yard;
      state.db.YardLocations = res.data.YardLocations;
      $('btnClearYardLoc').click();
      renderAll();
      showToast(setActive ? 'บันทึกลานและสลับใช้งานทันทีแล้ว' : 'บันทึกรายการลานไม้เรียบร้อย');
    }
    $('btnSaveYardLocActive').addEventListener('click', function () {
      saveYardLocFromTab(true).catch(function (e) { showToast(e.message, true); });
    });
    $('btnSaveYardLoc').addEventListener('click', function () {
      saveYardLocFromTab(false).catch(function (e) { showToast(e.message, true); });
    });
    $('btnClearYardLoc').addEventListener('click', function () {
      $('ylId').value = '';
      $('ylLabel').value = '';
      $('ylYardName').value = '';
      $('ylBranch').value = '';
      $('ylPhone').value = '';
      $('ylAddress').value = '';
      $('ylTaxId').value = '';
      $('ylPrefix').value = '';
    });
    $('yardLocationsBody').addEventListener('click', async function (e) {
      var useBtn = e.target.closest('[data-use-yard]');
      if (useBtn) {
        var res = await api('POST', '/api/yards/activate', { id: useBtn.getAttribute('data-use-yard') });
        state.db.Yard = res.data.Yard;
        state.db.YardLocations = res.data.YardLocations;
        renderAll();
        showToast('สลับใช้หัวบิลของลานที่เลือกแล้ว');
        return;
      }
      var edBtn = e.target.closest('[data-edit-yard]');
      if (edBtn) {
        var loc = (state.db.YardLocations || []).find(function (x) { return x.Id === edBtn.getAttribute('data-edit-yard'); });
        if (loc) {
          $('ylId').value = loc.Id;
          $('ylLabel').value = loc.Label || '';
          $('ylYardName').value = loc.YardName || '';
          $('ylBranch').value = loc.BranchName || '';
          $('ylPhone').value = loc.Phone || '';
          $('ylAddress').value = loc.Address || '';
          $('ylTaxId').value = loc.TaxId || '';
          $('ylPrefix').value = loc.TicketPrefix || '';
        }
        return;
      }
      var delBtn = e.target.closest('[data-del-yard]');
      if (delBtn && confirm('ลบที่อยู่ลานนี้?')) {
        var res2 = await api('POST', '/api/yards/delete', { id: delBtn.getAttribute('data-del-yard') });
        state.db.Yard = res2.data.Yard;
        state.db.YardLocations = res2.data.YardLocations;
        renderAll();
        showToast('ลบข้อมูลลานแล้ว');
      }
    });

    $('syncStatusBtn').addEventListener('click', function () {
      switchTab('settings');
      var card = $('syncCard');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('syncProvider').addEventListener('change', toggleSyncProviderFields);
    $('btnToggleTokenVis').addEventListener('click', function () {
      var inp = $('syncGithubToken');
      inp.type = (inp.type === 'password') ? 'text' : 'password';
    });
    $('btnCopyGistId').addEventListener('click', async function () {
      var val = $('syncGistId').value.trim();
      if (!val) { showToast('ยังไม่มี Gist ID ให้คัดลอก', true); return; }
      try { await navigator.clipboard.writeText(val); showToast('คัดลอก Gist ID แล้ว: ' + val); }
      catch (e) { showToast('Gist ID: ' + val); }
    });
    $('btnSyncConnect').addEventListener('click', async function () {
      try {
        var cfg = {
          Enabled: true,
          Provider: $('syncProvider').value,
          GithubToken: $('syncGithubToken').value.trim(),
          GistId: $('syncGistId').value.trim(),
          FirebaseUrl: $('syncFirebaseUrl').value.trim(),
          FirebaseSecret: $('syncFirebaseSecret').value.trim(),
          DeviceName: $('syncDeviceName').value.trim() || 'จุดชั่งหลัก',
          AutoSyncSec: Number($('syncAutoSec').value) || 10,
          LastSyncAt: (state.db.Sync && state.db.Sync.LastSyncAt) || 0
        };
        if (cfg.Provider === 'github_gist' && !cfg.GithubToken) {
          throw new Error('กรุณาวาง GitHub Token ก่อนกดเชื่อมต่อ');
        }
        if (cfg.Provider === 'firebase' && !cfg.FirebaseUrl) {
          throw new Error('กรุณากรอก Firebase Realtime Database URL');
        }
        var res = await api('POST', '/api/config/sync', cfg);
        state.db.Sync = res.data;
        if (window.WoodScaleCloudSync) {
          window.WoodScaleCloudSync.resetEtag();
          window.WoodScaleCloudSync.restartTimer();
          await window.WoodScaleCloudSync.syncNow(false);
        }
        renderSyncSettings();
        showToast('เชื่อมต่อและซิงก์ข้อมูลออนไลน์เรียบร้อยแล้ว');
      } catch (e) {
        showToast(e.message, true);
      }
    });
    $('btnSyncNow').addEventListener('click', async function () {
      try {
        if (!state.db.Sync || !state.db.Sync.Enabled) {
          $('btnSyncConnect').click();
          return;
        }
        if (window.WoodScaleCloudSync) {
          window.WoodScaleCloudSync.resetEtag();
          await window.WoodScaleCloudSync.syncNow(true);
          showToast('ซิงก์ข้อมูลล่าสุดกับออนไลน์แล้ว');
        }
      } catch (e) { showToast(e.message, true); }
    });
    $('btnSyncDisable').addEventListener('click', async function () {
      var cfg = Object.assign({}, state.db.Sync || {}, { Enabled: false });
      var res = await api('POST', '/api/config/sync', cfg);
      state.db.Sync = res.data;
      if (window.WoodScaleCloudSync) {
        window.WoodScaleCloudSync.configure({ getDb: function () { return state.db; } });
      }
      showToast('ปิดการซิงก์ออนไลน์แล้ว');
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.db && state.db.Sync && state.db.Sync.Enabled && window.WoodScaleCloudSync) {
        window.WoodScaleCloudSync.syncNow(false).catch(function () {});
      }
    });

    // Yard Settings & Backup
    $('btnSaveYard1').addEventListener('click', saveYardSettings);
    $('btnSaveYard2').addEventListener('click', saveYardSettings);
    $('btnDownloadBackup').addEventListener('click', function () {
      if (state.standalone && window.WoodScaleBrowserEngine) {
        window.WoodScaleBrowserEngine.downloadBackup();
        return;
      }
      window.location.href = '/api/backup/export';
    });
    $('fileRestoreBackup').addEventListener('change', async function () {
      var file = this.files[0];
      if (!file) return;
      if (!confirm('การกู้คืนจะเขียนทับข้อมูลปัจจุบันทั้งหมด ยืนยันหรือไม่?')) {
        this.value = '';
        return;
      }
      try {
        var text = await file.text();
        if (state.standalone && window.WoodScaleBrowserEngine) {
          state.db = window.WoodScaleBrowserEngine.importBackup(text);
          renderAll();
          showToast('กู้คืนข้อมูลทั้งหมดสำเร็จแล้ว');
          return;
        }
        var res = await fetch('/api/backup/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: text
        });
        var data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'กู้คืนล้มเหลว');
        state.db = data.data;
        renderAll();
        showToast('กู้คืนข้อมูลทั้งหมดสำเร็จแล้ว');
      } catch (e) {
        showToast(e.message, true);
      } finally {
        this.value = '';
      }
    });

    // Print Modal & Live Header Edit
    function refreshLivePrintPreview() {
      if (!state.printingTicketId) return;
      var t = state.db.Tickets.find(function (x) { return x.Id === state.printingTicketId; });
      if (!t) return;
      renderPrintSlipContent(t, {
        YardName: $('pmYardName').value,
        BranchName: $('pmYardBranch').value,
        Phone: $('pmYardPhone').value,
        Address: $('pmYardAddress').value,
        TaxId: $('pmYardTaxId').value
      });
    }
    ['pmYardName', 'pmYardBranch', 'pmYardPhone', 'pmYardAddress', 'pmYardTaxId'].forEach(function (id) {
      $(id).addEventListener('input', refreshLivePrintPreview);
    });
    $('pmYardSelect').addEventListener('change', function () {
      var id = this.value;
      if (!id) {
        $('pmYardName').value = state.db.Yard.YardName || '';
        $('pmYardBranch').value = state.db.Yard.BranchName || '';
        $('pmYardPhone').value = state.db.Yard.Phone || '';
        $('pmYardAddress').value = state.db.Yard.Address || '';
        $('pmYardTaxId').value = state.db.Yard.TaxId || '';
      } else {
        var loc = (state.db.YardLocations || []).find(function (x) { return x.Id === id; });
        if (loc) {
          $('pmYardName').value = loc.YardName || '';
          $('pmYardBranch').value = loc.BranchName || '';
          $('pmYardPhone').value = loc.Phone || '';
          $('pmYardAddress').value = loc.Address || '';
          $('pmYardTaxId').value = loc.TaxId || '';
        }
      }
      refreshLivePrintPreview();
    });
    $('btnPmSaveTicket').addEventListener('click', async function () {
      try {
        if (!state.printingTicketId) return;
        var res = await api('POST', '/api/tickets/update-header', {
          ticketId: state.printingTicketId,
          yardName: $('pmYardName').value.trim(),
          yardBranch: $('pmYardBranch').value.trim(),
          yardPhone: $('pmYardPhone').value.trim(),
          yardAddress: $('pmYardAddress').value.trim(),
          yardTaxId: $('pmYardTaxId').value.trim()
        });
        var idx = state.db.Tickets.findIndex(function (x) { return x.Id === res.data.Id; });
        if (idx >= 0) state.db.Tickets[idx] = res.data;
        showToast('บันทึกหัวบิลลงในบิล ' + res.data.TicketNo + ' เรียบร้อย');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnPmSaveAsYard').addEventListener('click', async function () {
      try {
        var name = $('pmYardName').value.trim();
        var phone = $('pmYardPhone').value.trim();
        var addr = $('pmYardAddress').value.trim();
        if (!name && !phone && !addr) throw new Error('กรุณากรอกชื่อ เบอร์โทร หรือที่อยู่ก่อนบันทึก');
        var res = await api('POST', '/api/yards/save', {
          setActive: true,
          location: {
            Id: '',
            Label: name || $('pmYardBranch').value.trim() || addr,
            YardName: name,
            BranchName: $('pmYardBranch').value.trim(),
            Phone: phone,
            Address: addr,
            TaxId: $('pmYardTaxId').value.trim(),
            TicketPrefix: ''
          }
        });
        state.db.Yard = res.data.Yard;
        state.db.YardLocations = res.data.YardLocations;
        renderAll();
        $('pmYardSelect').value = state.db.Yard.ActiveYardId || '';
        showToast('บันทึกเก็บเป็นลานใหม่และตั้งเป็นค่าเริ่มต้นแล้ว');
      } catch (e) { showToast(e.message, true); }
    });
    $('btnClosePrint').addEventListener('click', function () { $('printModal').classList.remove('open'); });
    $('btnClosePrint2').addEventListener('click', function () { $('printModal').classList.remove('open'); });
    $('btnDoPrint').addEventListener('click', function () { window.print(); });
  }

  // Boot
  bindEvents();
  loadInitialState().catch(function (err) {
    showToast('ไม่สามารถเชื่อมต่อโปรแกรมหลักได้: ' + err.message, true);
  });
})();
