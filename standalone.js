(function (global) {
  'use strict';

  var STORAGE_KEY = 'woodscale_standalone_db_v1';

  function defaultDb() {
    return {
      Scale: {
        Mode: 'simulator',
        PortName: '',
        BaudRate: 9600,
        DataBits: 8,
        Parity: 'None',
        StopBits: 'One',
        DtrEnable: true,
        RtsEnable: true,
        TcpHost: '192.168.1.100',
        TcpPort: 4001,
        AutoReconnect: true,
        ProtocolPreset: 'auto',
        CustomRegex: '([+-]?\\s*\\d+(?:\\.\\d+)?)',
        LineDelimiter: '\\r\\n',
        ReverseDigits: false,
        PollCommand: '',
        PollIntervalMs: 500,
        ZeroCommand: 'Z\\r\\n',
        TareCommand: 'T\\r\\n',
        InputUnit: 'kg',
        CalibrationMultiplier: 1.0,
        OffsetKg: 0.0,
        InvertSign: false,
        RoundingStepKg: 5,
        RoundingMode: 'nearest',
        StabilityToleranceKg: 5.0,
        StabilityDurationMs: 1200,
        RequireStableToSave: false,
        MinValidWeightKg: 20.0
      },
      Sync: {
        Enabled: false,
        Provider: 'github_gist',
        GithubToken: '',
        GistId: '',
        FirebaseUrl: '',
        FirebaseSecret: '',
        DeviceName: 'เว็บออนไลน์',
        AutoSyncSec: 10,
        LastSyncAt: 0
      },
      Yard: {
        ActiveYardId: '',
        YardName: '',
        BranchName: '',
        Address: '',
        Phone: '',
        TaxId: '',
        TicketPrefix: 'TW',
        NextTicketSeq: 1,
        LastSeqDate: '',
        DeductionLabel: 'หักความชื้น/สิ่งเจือปน',
        AmountRounding: 'baht',
        PrintFormat: 'a5',
        PrintShowPrice: true,
        PrintTwoCopies: false,
        PrintHeaderNote: 'ใบรับรองการชั่งน้ำหนักไม้',
        PrintFooterNote: 'กรุณาตรวจสอบน้ำหนัก รายการ และยอดเงินให้ถูกต้องก่อนออกจากลาน',
        OperatorName: 'เจ้าหน้าที่ชั่งน้ำหนัก',
        SignLeftLabel: 'ผู้ขับรถ / ผู้ส่งไม้',
        SignCenterLabel: 'พนักงานชั่งน้ำหนัก',
        SignRightLabel: 'ผู้รับเงิน / ผู้ตรวจรับ'
      },
      YardLocations: [],
      WoodTypes: [
        { Id: 'wood-rubber', Name: 'ไม้ยางพารา (ท่อน)', Category: 'ไม้ท่อน', BuyPricePerKg: 1.65, SellPricePerKg: 1.95, DefaultDeductionPct: 2.0, ColorHex: '#B45309', Active: true },
        { Id: 'wood-euca', Name: 'ไม้ยูคาลิปตัส', Category: 'ไม้ท่อน', BuyPricePerKg: 1.35, SellPricePerKg: 1.60, DefaultDeductionPct: 1.5, ColorHex: '#15803D', Active: true },
        { Id: 'wood-mixed', Name: 'ไม้เบญจพรรณ / ไม้ฟืน', Category: 'ไม้รวม', BuyPricePerKg: 1.10, SellPricePerKg: 1.35, DefaultDeductionPct: 0.0, ColorHex: '#78350F', Active: true },
        { Id: 'wood-slab', Name: 'ปีกไม้ / เศษไม้', Category: 'ไม้แปรรูป', BuyPricePerKg: 0.90, SellPricePerKg: 1.15, DefaultDeductionPct: 0.0, ColorHex: '#A16207', Active: true },
        { Id: 'wood-chip', Name: 'ไม้สับ / ขี้เลื่อย', Category: 'ชีวมวล', BuyPricePerKg: 0.85, SellPricePerKg: 1.05, DefaultDeductionPct: 3.0, ColorHex: '#4D7C0F', Active: true },
        { Id: 'wood-hard', Name: 'ไม้เนื้อแข็ง / ไม้สัก', Category: 'ไม้มีค่า', BuyPricePerKg: 4.50, SellPricePerKg: 5.50, DefaultDeductionPct: 0.0, ColorHex: '#9A3412', Active: true }
      ],
      Customers: [
        { Id: 'cust-walkin', Name: 'ลูกค้าทั่วไป / ชาวสวน', Role: 'both', Phone: '-', Address: '-', Notes: 'ค่าเริ่มต้นสำหรับลูกค้าขาจร' },
        { Id: 'cust-sample-1', Name: 'สายส่งไม้สมบูรณ์', Role: 'supplier', Phone: '089-555-0101', Address: 'อ.เมือง', Notes: 'ส่งไม้ยางพาราประจำ' }
      ],
      Vehicles: [
        { Id: 'veh-sample-1', Plate: '81-4520', VehicleType: 'รถ 10 ล้อ', DefaultTareKg: 9450, DriverName: 'สมชาย', Phone: '081-111-2233', DefaultCustomerId: 'cust-sample-1', DefaultWoodTypeId: 'wood-rubber', Notes: 'รถประจำลาน (ตัวอย่าง แก้ไข/ลบได้)' }
      ],
      Tickets: [],
      DeletedRecords: {}
    };
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function uid(prefix) {
    return prefix + '-' + Math.random().toString(36).substring(2, 10);
  }

  function nowIsoLocal() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function todayCompact() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
  }

  function reverseNum(s) {
    if (!s) return s;
    if (s.endsWith('+') || s.endsWith('-')) {
      return s.split('').reverse().join('');
    }
    var sign = '';
    var body = s;
    if (s[0] === '+' || s[0] === '-') {
      sign = s[0];
      body = s.slice(1);
    }
    return sign + body.split('').reverse().join('');
  }

  function parseLine(rawLine, cfg) {
    var res = { Success: false, RawNumeric: 0, ProtocolStable: true, HasStabilityFlag: false, DetectedUnit: '', ErrorMessage: '' };
    if (!rawLine) { res.ErrorMessage = 'ไม่มีข้อมูล'; return res; }
    var clean = String(rawLine).replace(/[\0\r\n]/g, '').trim();
    if (!clean) { res.ErrorMessage = 'บรรทัดว่าง'; return res; }

    var up = clean.toUpperCase();
    if (up.indexOf('ST,') >= 0 || up.indexOf('ST ') === 0 || up.indexOf(' S ') >= 0 || up.indexOf('S S') === 0 || up.indexOf('STABLE') >= 0) {
      res.HasStabilityFlag = true;
      res.ProtocolStable = true;
    } else if (up.indexOf('US,') >= 0 || up.indexOf('US ') === 0 || up.indexOf(' S D') >= 0 || up.indexOf('S D') === 0 || up.indexOf('UNSTABLE') >= 0 || up.indexOf('OL') >= 0) {
      res.HasStabilityFlag = true;
      res.ProtocolStable = false;
    }

    var preset = (cfg && cfg.ProtocolPreset) || 'auto';
    var rev = (cfg && cfg.ReverseDigits) || preset === 'yaohua_rev';

    if (preset === 'custom' && cfg && cfg.CustomRegex) {
      try {
        var re = new RegExp(cfg.CustomRegex);
        var m = re.exec(clean);
        if (m) {
          var s = (m[1] !== undefined ? m[1] : m[0]).replace(/[\s,]/g, '');
          if (rev) s = reverseNum(s);
          var n = Number(s);
          if (!isNaN(n)) { res.Success = true; res.RawNumeric = n; return res; }
        }
        res.ErrorMessage = 'Regex ไม่ตรงกับข้อมูล';
        return res;
      } catch (e) {
        res.ErrorMessage = 'Regex ผิดพลาด: ' + e.message;
        return res;
      }
    }

    if (preset === 'yaohua' || preset === 'yaohua_rev' || clean[0] === '=') {
      var ym = /=([+-]?[\d.\s]+[+-]?)/.exec(clean);
      if (ym) {
        var ys = ym[1].replace(/\s/g, '');
        if (rev) ys = reverseNum(ys);
        var yn = Number(ys);
        if (!isNaN(yn)) { res.Success = true; res.RawNumeric = yn; return res; }
      }
    }

    var gm = /([+-]?\s*\d[\d,]*(?:\.\d+)?)/.exec(clean);
    if (gm) {
      var gs = gm[1].replace(/[\s,]/g, '');
      if (rev) gs = reverseNum(gs);
      var gn = Number(gs);
      if (!isNaN(gn)) { res.Success = true; res.RawNumeric = gn; return res; }
    }

    res.ErrorMessage = 'ไม่พบตัวเลขน้ำหนักในสัญญาณ';
    return res;
  }

  function convertToKg(rawVal, unit) {
    if (unit === 'g') return rawVal / 1000;
    if (unit === '10kg') return rawVal * 10;
    if (unit === 't') return rawVal * 1000;
    if (unit === 'lb') return rawVal * 0.45359237;
    return rawVal;
  }

  function applyCalibration(rawVal, cfg, swZero, swTare) {
    var unitKg = convertToKg(rawVal, (cfg && cfg.InputUnit) || 'kg');
    if (cfg && cfg.InvertSign) unitKg = -unitKg;
    var mult = (cfg && cfg.CalibrationMultiplier > 0) ? Number(cfg.CalibrationMultiplier) : 1.0;
    var calKg = (unitKg * mult) + (Number(cfg && cfg.OffsetKg) || 0);
    var net = calKg - (swZero || 0) - (swTare || 0);

    var step = Number(cfg && cfg.RoundingStepKg) || 1;
    if (step > 1) {
      var ratio = net / step;
      if (cfg.RoundingMode === 'floor') net = Math.floor(ratio) * step;
      else if (cfg.RoundingMode === 'ceil') net = Math.ceil(ratio) * step;
      else net = Math.round(ratio) * step;
    } else {
      net = Math.round(net * 100) / 100;
    }
    if (Math.abs(net) < 0.0001) net = 0;
    return { unitKg: Math.round(unitKg * 1000) / 1000, calibratedKg: Math.round(calKg * 1000) / 1000, displayedKg: net };
  }

  var db = null;
  var listeners = [];
  var swZeroKg = 0;
  var swTareKg = 0;
  var simTargetKg = 0;
  var simCurrentKg = 0;
  var simBouncing = false;
  var simStep = 0;
  var simTimer = null;
  var stabilityWindow = [];

  var serialPort = null;
  var serialReader = null;
  var serialClosing = false;
  var pollTimer = null;

  var current = {
    RawNumeric: 0,
    UnitConvertedKg: 0,
    CalibratedKg: 0,
    DisplayedKg: 0,
    SoftwareZeroKg: 0,
    SoftwareTareKg: 0,
    IsStable: true,
    ProtocolStable: true,
    ParseOk: true,
    RawLine: '',
    RawHex: '',
    ConnectionState: 'simulator',
    StatusMessage: 'โหมดเว็บสาธารณะ (จำลองตราชั่ง / พร้อมเสียบ USB ผ่าน Chrome-Edge)',
    Mode: 'simulator',
    PortName: 'VIRTUAL',
    RxCount: 0,
    LastPacketEpochMs: Date.now(),
    RecentLines: []
  };

  function loadDb() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.Scale && parsed.Yard) {
          if (!parsed.Sync) parsed.Sync = defaultDb().Sync;
          if (!parsed.YardLocations) parsed.YardLocations = [];
          if (!parsed.DeletedRecords) parsed.DeletedRecords = {};
          if (parsed.Yard.ActiveYardId === undefined) parsed.Yard.ActiveYardId = '';
          if (parsed.Yard.YardName === 'ลานไม้เจริญทรัพย์') {
            parsed.Yard.YardName = '';
            if (parsed.Yard.BranchName && parsed.Yard.BranchName.indexOf('สาขาหลัก') === 0) parsed.Yard.BranchName = '';
            if (parsed.Yard.Address === '99 หมู่ 4 ถ.สายหลัก ต.ไม้ใหญ่ อ.เมือง') parsed.Yard.Address = '';
            if (parsed.Yard.Phone === '081-234-5678') parsed.Yard.Phone = '';
            localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
          }
          db = parsed;
          return;
        }
      }
    } catch (e) {}
    db = defaultDb();
    saveDb();
  }

  function saveDb() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch (e) {}
  }

  function notify() {
    var snap = clone(current);
    listeners.forEach(function (fn) {
      try { fn(snap); } catch (e) {}
    });
  }

  function recomputeReading() {
    var r = applyCalibration(current.RawNumeric, db.Scale, swZeroKg, swTareKg);
    current.UnitConvertedKg = r.unitKg;
    current.CalibratedKg = r.calibratedKg;
    current.DisplayedKg = r.displayedKg;
    current.SoftwareZeroKg = swZeroKg;
    current.SoftwareTareKg = swTareKg;

    var nowMs = Date.now();
    stabilityWindow.push({ t: nowMs, v: r.displayedKg });
    var dur = Math.max(300, Number(db.Scale.StabilityDurationMs) || 1200);
    stabilityWindow = stabilityWindow.filter(function (x) { return nowMs - x.t <= dur + 1000; });

    if (current.Mode === 'manual') {
      current.IsStable = true;
      return;
    }

    var inRange = stabilityWindow.filter(function (x) { return nowMs - x.t <= dur; });
    if (inRange.length >= 2) {
      var span = nowMs - inRange[0].t;
      var minV = Math.min.apply(null, inRange.map(function (x) { return x.v; }));
      var maxV = Math.max.apply(null, inRange.map(function (x) { return x.v; }));
      var tol = Math.max(0, Number(db.Scale.StabilityToleranceKg) || 5);
      current.IsStable = (span >= dur * 0.7) && ((maxV - minV) <= tol) && current.ProtocolStable;
    } else {
      current.IsStable = false;
    }
  }

  function processFrame(text, bytes) {
    var pr = parseLine(text, db.Scale);
    var hex = Array.from(bytes || []).map(function (b) { return b.toString(16).toUpperCase().padStart(2, '0'); }).join(' ');
    current.RawLine = text;
    current.RawHex = hex;
    current.RxCount++;
    current.LastPacketEpochMs = Date.now();
    current.ParseOk = pr.Success;
    if (pr.Success) {
      current.RawNumeric = pr.RawNumeric;
      current.ProtocolStable = pr.HasStabilityFlag ? pr.ProtocolStable : true;
      recomputeReading();
    }
    var d = new Date();
    var ts = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0') + '.' + String(d.getMilliseconds()).padStart(3, '0');
    current.RecentLines.unshift({ Time: ts, Text: text, Hex: hex, Parsed: pr.Success, Value: pr.Success ? current.DisplayedKg : 0 });
    if (current.RecentLines.length > 25) current.RecentLines.length = 25;
    notify();
  }

  function formatSimFrame(kg, stable, cfg) {
    var val = kg;
    if (cfg.InputUnit === 'g') val = kg * 1000;
    else if (cfg.InputUnit === '10kg') val = kg / 10;
    else if (cfg.InputUnit === 't') val = kg / 1000;
    else if (cfg.InputUnit === 'lb') val = kg / 0.45359237;
    var rounded = Math.round(val);
    if (cfg.ProtocolPreset === 'yaohua_rev' || cfg.ReverseDigits) {
      var padded = String(Math.abs(rounded)).padStart(6, '0');
      return '=' + padded.split('').reverse().join('');
    }
    if (cfg.ProtocolPreset === 'yaohua') {
      return '=' + String(Math.abs(rounded)).padStart(6, '0');
    }
    return (stable ? 'ST' : 'US') + ',GS,' + (rounded < 0 ? '-' : '+') + String(Math.abs(rounded)).padStart(7, ' ') + ' ' + (cfg.InputUnit === 't' ? 't' : 'kg');
  }

  function stopWorkers() {
    if (simTimer) { clearInterval(simTimer); simTimer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  async function closeWebSerial() {
    serialClosing = true;
    try { if (serialReader) await serialReader.cancel(); } catch (e) {}
    try { if (serialPort) await serialPort.close(); } catch (e) {}
    serialReader = null;
    serialPort = null;
    serialClosing = false;
  }

  function startSimulator() {
    stopWorkers();
    current.Mode = 'simulator';
    current.PortName = 'VIRTUAL';
    current.ConnectionState = 'simulator';
    current.StatusMessage = 'โหมดเว็บสาธารณะ (จำลองตราชั่ง - ทดสอบได้ทันที)';
    simTimer = setInterval(function () {
      if (db.Scale.Mode !== 'simulator') return;
      var val, stable;
      if (simBouncing) {
        simStep++;
        var decay = Math.exp(-simStep * 0.35);
        simCurrentKg = simTargetKg + (Math.random() - 0.5) * 320 * decay;
        if (simStep >= 10) { simBouncing = false; simCurrentKg = simTargetKg; }
        val = simCurrentKg;
        stable = false;
      } else {
        val = simTargetKg;
        stable = true;
      }
      var line = formatSimFrame(val, stable, db.Scale);
      var bytes = new TextEncoder().encode(line);
      processFrame(line, bytes);
    }, 180);
  }

  async function pickAndConnectWebSerial(cfg) {
    if (!('serial' in navigator)) {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับ Web Serial API กรุณาใช้ Chrome หรือ Microsoft Edge บน HTTPS หรือดาวน์โหลด WoodScale.exe');
    }
    await closeWebSerial();
    stopWorkers();

    var port = await navigator.serial.requestPort();
    var parityMap = { None: 'none', Even: 'even', Odd: 'odd' };
    await port.open({
      baudRate: Number(cfg.BaudRate) || 9600,
      dataBits: Number(cfg.DataBits) || 8,
      parity: parityMap[cfg.Parity] || 'none',
      stopBits: cfg.StopBits === 'Two' ? 2 : 1
    });

    serialPort = port;
    db.Scale = Object.assign({}, cfg, { Mode: 'serial', PortName: 'WEB-SERIAL' });
    saveDb();

    current.Mode = 'serial';
    current.PortName = 'WEB-SERIAL';
    current.ConnectionState = 'connected';
    current.StatusMessage = 'เชื่อมต่อตราชั่งผ่าน Web Serial (' + db.Scale.BaudRate + ' bps) สำเร็จ';
    notify();

    if (db.Scale.PollCommand) {
      pollTimer = setInterval(async function () {
        if (!serialPort || !serialPort.writable) return;
        try {
          var w = serialPort.writable.getWriter();
          var cmd = db.Scale.PollCommand.replace(/\\r/g, '\r').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
          await w.write(new TextEncoder().encode(cmd));
          w.releaseLock();
        } catch (e) {}
      }, Math.max(100, Number(db.Scale.PollIntervalMs) || 500));
    }

    (async function readLoop() {
      var buf = [];
      try {
        while (serialPort && serialPort.readable && !serialClosing) {
          serialReader = serialPort.readable.getReader();
          try {
            while (true) {
              var chunk = await serialReader.read();
              if (chunk.done) break;
              var bytes = chunk.value;
              for (var i = 0; i < bytes.length; i++) {
                var b = bytes[i];
                if (b === 13 || b === 10 || b === 3) {
                  if (buf.length > 0) {
                    var arr = new Uint8Array(buf);
                    buf = [];
                    processFrame(new TextDecoder().decode(arr), arr);
                  }
                } else if (b === 61 && buf.length > 0) {
                  var arr2 = new Uint8Array(buf);
                  buf = [b];
                  processFrame(new TextDecoder().decode(arr2), arr2);
                } else {
                  buf.push(b);
                  if (buf.length > 256) {
                    var arr3 = new Uint8Array(buf);
                    buf = [];
                    processFrame(new TextDecoder().decode(arr3), arr3);
                  }
                }
              }
            }
          } finally {
            serialReader.releaseLock();
          }
        }
      } catch (err) {
        if (!serialClosing) {
          current.ConnectionState = 'error';
          current.StatusMessage = 'สัญญาณ Web Serial ขาดการเชื่อมต่อ: ' + err.message;
          notify();
        }
      }
    })();

    return clone(current);
  }

  function nextTicketNo() {
    var today = todayCompact();
    if (db.Yard.LastSeqDate !== today) {
      db.Yard.LastSeqDate = today;
      db.Yard.NextTicketSeq = 1;
    }
    var seq = db.Yard.NextTicketSeq || 1;
    db.Yard.NextTicketSeq = seq + 1;
    var prefix = (db.Yard.TicketPrefix || 'TW').trim();
    return prefix + '-' + today + '-' + String(seq).padStart(4, '0');
  }

  function computeFinancials(t) {
    t.GrossWeightKg = Math.max(t.FirstWeightKg || 0, t.SecondWeightKg || 0);
    t.TareWeightKg = Math.min(t.FirstWeightKg || 0, t.SecondWeightKg || 0);
    t.NetWeightKg = Math.max(0, t.GrossWeightKg - t.TareWeightKg);
    var dedVal = Math.max(0, Number(t.DeductionValue) || 0);
    var dedKg = t.DeductionMode === 'kg' ? dedVal : Math.round((t.NetWeightKg * (dedVal / 100)) * 100) / 100;
    if (dedKg > t.NetWeightKg) dedKg = t.NetWeightKg;
    t.DeductionKg = Math.round(dedKg * 100) / 100;
    t.PayableWeightKg = Math.round(Math.max(0, t.NetWeightKg - t.DeductionKg) * 100) / 100;
    var rawAmt = t.PayableWeightKg * Math.max(0, Number(t.UnitPricePerKg) || 0);
    t.TotalAmount = db.Yard.AmountRounding === 'satang' ? Math.round(rawAmt * 100) / 100 : Math.round(rawAmt);
  }

  async function applyModeFromConfig(cfg) {
    db.Scale = Object.assign({}, db.Scale, cfg);
    saveDb();
    if (db.Scale.Mode === 'simulator') {
      await closeWebSerial();
      startSimulator();
    } else if (db.Scale.Mode === 'manual') {
      await closeWebSerial();
      stopWorkers();
      current.Mode = 'manual';
      current.ConnectionState = 'manual';
      current.StatusMessage = 'โหมดกรอกน้ำหนักด้วยตนเอง';
      notify();
    } else if (db.Scale.Mode === 'tcp') {
      await closeWebSerial();
      stopWorkers();
      current.Mode = 'tcp';
      current.ConnectionState = 'error';
      current.StatusMessage = 'TCP/IP ต้องใช้ผ่านโปรแกรม WoodScale.exe บน Windows (หน้าเว็บสาธารณะรองรับสาย USB/RS-232 ผ่าน Web Serial)';
      notify();
    } else if (db.Scale.Mode === 'serial') {
      if (!serialPort) {
        await pickAndConnectWebSerial(db.Scale);
      }
    }
  }

  global.WoodScaleBrowserEngine = {
    init: function () {
      loadDb();
      if (db.Scale.Mode === 'serial' || db.Scale.Mode === 'tcp') {
        // On fresh browser page load, ports cannot auto-open without user gesture
        db.Scale.Mode = 'simulator';
      }
      startSimulator();
    },
    onReading: function (fn) {
      listeners.push(fn);
    },
    pickAndConnectSerial: pickAndConnectWebSerial,
    handle: async function (method, url, body) {
      if (!db) loadDb();

      if (url === '/api/state') {
        return { ok: true, db: clone(db), reading: clone(current), ports: [] };
      }
      if (url === '/api/ports') {
        return { ok: true, ports: [], reading: clone(current) };
      }
      if (url === '/api/ports/autoscan') {
        return { ok: true, found: false, message: 'บนเว็บสาธารณะ กรุณากดปุ่ม "เลือกพอร์ตตราชั่งผ่านเบราว์เซอร์ (Web Serial)" เพื่ออนุญาตสิทธิ์พอร์ต COM' };
      }
      if (url === '/api/weight') {
        return clone(current);
      }
      if (url === '/api/scale/connect') {
        await applyModeFromConfig(body);
        return { ok: true, data: clone(current) };
      }
      if (url === '/api/scale/disconnect') {
        await applyModeFromConfig({ Mode: 'manual' });
        return { ok: true, data: clone(current) };
      }
      if (url === '/api/scale/zero') {
        swZeroKg = (body && body.clear) ? 0 : (current.CalibratedKg - swTareKg);
        recomputeReading();
        notify();
        return { ok: true, data: clone(current) };
      }
      if (url === '/api/scale/tare') {
        swTareKg = Math.abs(swTareKg) > 0.001 ? 0 : (current.CalibratedKg - swZeroKg);
        recomputeReading();
        notify();
        return { ok: true, data: clone(current) };
      }
      if (url === '/api/scale/manual') {
        current.Mode = 'manual';
        current.ConnectionState = 'manual';
        current.RawNumeric = Number(body && body.kg) || 0;
        current.ProtocolStable = true;
        current.RxCount++;
        recomputeReading();
        notify();
        return { ok: true, data: clone(current) };
      }
      if (url === '/api/scale/sim') {
        simTargetKg = Math.max(0, Number(body && body.kg) || 0);
        simBouncing = !!(body && body.bounce && simTargetKg > 10);
        simStep = 0;
        if (!simBouncing) simCurrentKg = simTargetKg;
        return { ok: true, data: clone(current) };
      }
      if (url === '/api/scale/test-parse') {
        var cfg = (body && body.scaleConfig) || db.Scale;
        var pr = parseLine(body && body.rawLine, cfg);
        var cal = pr.Success ? applyCalibration(pr.RawNumeric, cfg, 0, 0) : { unitKg: 0, calibratedKg: 0, displayedKg: 0 };
        return {
          ok: true,
          success: pr.Success,
          rawNumeric: pr.RawNumeric,
          unitKg: cal.unitKg,
          calibratedKg: cal.calibratedKg,
          displayedKg: cal.displayedKg,
          protocolStable: pr.ProtocolStable,
          errorMessage: pr.ErrorMessage
        };
      }
      if (url === '/api/config/scale') {
        db.Scale = Object.assign({}, db.Scale, body);
        saveDb();
        recomputeReading();
        notify();
        return { ok: true, data: clone(db.Scale) };
      }
      if (url === '/api/config/sync') {
        db.Sync = Object.assign({}, db.Sync || {}, body);
        saveDb();
        return { ok: true, data: clone(db.Sync) };
      }
      if (url === '/api/sync/apply') {
        var rem = body || {};
        if (!db.DeletedRecords) db.DeletedRecords = {};
        if (rem.DeletedRecords) {
          Object.keys(rem.DeletedRecords).forEach(function (k) {
            var rTs = Number(rem.DeletedRecords[k]) || 0;
            if (!db.DeletedRecords[k] || rTs > db.DeletedRecords[k]) db.DeletedRecords[k] = rTs;
          });
        }
        if (rem.Yard && (Number(rem.Yard.UpdatedAt) || 0) > (Number(db.Yard.UpdatedAt) || 0)) {
          db.Yard = clone(rem.Yard);
        }
        var mergeList = function (localArr, remoteArr, prefix) {
          var map = {};
          (localArr || []).forEach(function (it) { if (it && it.Id) map[it.Id] = it; });
          (remoteArr || []).forEach(function (rit) {
            if (!rit || !rit.Id) return;
            var cur = map[rit.Id];
            if (!cur || (Number(rit.UpdatedAt) || 0) > (Number(cur.UpdatedAt) || 0)) {
              map[rit.Id] = clone(rit);
            }
          });
          var out = [];
          Object.keys(map).forEach(function (id) {
            var item = map[id];
            var delTs = Number(db.DeletedRecords[prefix + ':' + id]) || 0;
            if (delTs >= (Number(item.UpdatedAt) || 0) && delTs > 0) return;
            out.push(item);
          });
          return out;
        };
        db.YardLocations = mergeList(db.YardLocations, rem.YardLocations, 'yardLocations');
        db.WoodTypes = mergeList(db.WoodTypes, rem.WoodTypes, 'woodTypes');
        db.Vehicles = mergeList(db.Vehicles, rem.Vehicles, 'vehicles');
        db.Customers = mergeList(db.Customers, rem.Customers, 'customers');
        db.Tickets = mergeList(db.Tickets, rem.Tickets, 'tickets').sort(function (a, b) {
          return String(b.CreatedAt || '').localeCompare(String(a.CreatedAt || ''));
        });
        if (!db.Sync) db.Sync = defaultDb().Sync;
        db.Sync.LastSyncAt = Date.now();
        saveDb();
        return { ok: true, data: clone(db) };
      }
      if (url === '/api/config/yard') {
        var tsY = Date.now();
        db.Yard = Object.assign({}, db.Yard, body, { UpdatedAt: tsY });
        if (db.Yard.ActiveYardId && db.YardLocations) {
          var activeLoc = db.YardLocations.find(function (x) { return x.Id === db.Yard.ActiveYardId; });
          if (activeLoc) {
            activeLoc.YardName = db.Yard.YardName || '';
            activeLoc.BranchName = db.Yard.BranchName || '';
            activeLoc.Address = db.Yard.Address || '';
            activeLoc.Phone = db.Yard.Phone || '';
            activeLoc.TaxId = db.Yard.TaxId || '';
            activeLoc.TicketPrefix = db.Yard.TicketPrefix || '';
            activeLoc.UpdatedAt = tsY;
          }
        }
        saveDb();
        return { ok: true, data: clone(db.Yard) };
      }
      if (url === '/api/yards/save') {
        if (!db.YardLocations) db.YardLocations = [];
        if (!db.DeletedRecords) db.DeletedRecords = {};
        var tsL = Date.now();
        var loc = clone((body && body.location) || body || {});
        loc.UpdatedAt = tsL;
        if (!loc.Id) {
          loc.Id = uid('yard');
          db.YardLocations.push(loc);
        } else {
          var yi = db.YardLocations.findIndex(function (x) { return x.Id === loc.Id; });
          if (yi >= 0) db.YardLocations[yi] = loc;
          else db.YardLocations.push(loc);
        }
        delete db.DeletedRecords['yardLocations:' + loc.Id];
        if ((body && body.setActive) || db.Yard.ActiveYardId === loc.Id || db.YardLocations.length === 1) {
          db.Yard.ActiveYardId = loc.Id;
          db.Yard.YardName = loc.YardName || '';
          db.Yard.BranchName = loc.BranchName || '';
          db.Yard.Address = loc.Address || '';
          db.Yard.Phone = loc.Phone || '';
          db.Yard.TaxId = loc.TaxId || '';
          if (loc.TicketPrefix) db.Yard.TicketPrefix = loc.TicketPrefix;
          db.Yard.UpdatedAt = tsL;
        }
        saveDb();
        return { ok: true, data: { Yard: clone(db.Yard), YardLocations: clone(db.YardLocations) } };
      }
      if (url === '/api/yards/activate') {
        if (!db.YardLocations) db.YardLocations = [];
        var aid = (body && body.id) || '';
        if (!aid) {
          db.Yard.ActiveYardId = '';
        } else {
          var aloc = db.YardLocations.find(function (x) { return x.Id === aid; });
          if (!aloc) throw new Error('ไม่พบข้อมูลลานที่เลือก');
          db.Yard.ActiveYardId = aloc.Id;
          db.Yard.YardName = aloc.YardName || '';
          db.Yard.BranchName = aloc.BranchName || '';
          db.Yard.Address = aloc.Address || '';
          db.Yard.Phone = aloc.Phone || '';
          db.Yard.TaxId = aloc.TaxId || '';
          if (aloc.TicketPrefix) db.Yard.TicketPrefix = aloc.TicketPrefix;
        }
        db.Yard.UpdatedAt = Date.now();
        saveDb();
        return { ok: true, data: { Yard: clone(db.Yard), YardLocations: clone(db.YardLocations) } };
      }
      if (url === '/api/yards/delete') {
        if (!db.DeletedRecords) db.DeletedRecords = {};
        var did = (body && body.id) || '';
        db.YardLocations = (db.YardLocations || []).filter(function (x) { return x.Id !== did; });
        db.DeletedRecords['yardLocations:' + did] = Date.now();
        if (db.Yard.ActiveYardId === did) {
          db.Yard.ActiveYardId = '';
          db.Yard.UpdatedAt = Date.now();
        }
        saveDb();
        return { ok: true, data: { Yard: clone(db.Yard), YardLocations: clone(db.YardLocations) } };
      }
      if (url === '/api/wood-types/save') {
        if (!db.DeletedRecords) db.DeletedRecords = {};
        var w = clone(body);
        w.UpdatedAt = Date.now();
        if (!w.Id) { w.Id = uid('wood'); db.WoodTypes.push(w); }
        else {
          var wi = db.WoodTypes.findIndex(function (x) { return x.Id === w.Id; });
          if (wi >= 0) db.WoodTypes[wi] = w; else db.WoodTypes.push(w);
        }
        delete db.DeletedRecords['woodTypes:' + w.Id];
        saveDb();
        return { ok: true, data: clone(db.WoodTypes) };
      }
      if (url === '/api/wood-types/delete') {
        if (!db.DeletedRecords) db.DeletedRecords = {};
        db.WoodTypes = db.WoodTypes.filter(function (x) { return x.Id !== body.id; });
        db.DeletedRecords['woodTypes:' + body.id] = Date.now();
        saveDb();
        return { ok: true, data: clone(db.WoodTypes) };
      }
      if (url === '/api/vehicles/save') {
        if (!db.DeletedRecords) db.DeletedRecords = {};
        var v = clone(body);
        v.UpdatedAt = Date.now();
        if (!v.Id) { v.Id = uid('veh'); db.Vehicles.push(v); }
        else {
          var vi = db.Vehicles.findIndex(function (x) { return x.Id === v.Id; });
          if (vi >= 0) db.Vehicles[vi] = v; else db.Vehicles.push(v);
        }
        delete db.DeletedRecords['vehicles:' + v.Id];
        saveDb();
        return { ok: true, data: clone(db.Vehicles) };
      }
      if (url === '/api/vehicles/delete') {
        if (!db.DeletedRecords) db.DeletedRecords = {};
        db.Vehicles = db.Vehicles.filter(function (x) { return x.Id !== body.id; });
        db.DeletedRecords['vehicles:' + body.id] = Date.now();
        saveDb();
        return { ok: true, data: clone(db.Vehicles) };
      }
      if (url === '/api/customers/save') {
        if (!db.DeletedRecords) db.DeletedRecords = {};
        var c = clone(body);
        c.UpdatedAt = Date.now();
        if (!c.Id) { c.Id = uid('cust'); db.Customers.push(c); }
        else {
          var ci = db.Customers.findIndex(function (x) { return x.Id === c.Id; });
          if (ci >= 0) db.Customers[ci] = c; else db.Customers.push(c);
        }
        delete db.DeletedRecords['customers:' + c.Id];
        saveDb();
        return { ok: true, data: clone(db.Customers) };
      }
      if (url === '/api/customers/delete') {
        if (!db.DeletedRecords) db.DeletedRecords = {};
        db.Customers = db.Customers.filter(function (x) { return x.Id !== body.id; });
        db.DeletedRecords['customers:' + body.id] = Date.now();
        saveDb();
        return { ok: true, data: clone(db.Customers) };
      }
      if (url === '/api/tickets/weigh-in') {
        var now = nowIsoLocal();
        var ti = Object.assign({
          Id: uid('tkt'),
          TicketNo: nextTicketNo(),
          Status: 'open',
          WeighMode: 'two_pass',
          FirstWeighAt: now,
          CreatedAt: now,
          UpdatedAt: Date.now(),
          DeviceTag: (db.Sync && db.Sync.DeviceName) || '',
          OperatorName: db.Yard.OperatorName,
          YardId: db.Yard.ActiveYardId || '',
          YardName: db.Yard.YardName || '',
          YardBranch: db.Yard.BranchName || '',
          YardAddress: db.Yard.Address || '',
          YardPhone: db.Yard.Phone || '',
          YardTaxId: db.Yard.TaxId || '',
          GrossWeightKg: body.FirstWeightKg || 0,
          TareWeightKg: 0,
          NetWeightKg: 0,
          DeductionKg: 0,
          PayableWeightKg: 0,
          TotalAmount: 0
        }, body);
        ti.UpdatedAt = Date.now();
        db.Tickets.unshift(ti);
        saveDb();
        return { ok: true, data: clone(ti) };
      }
      if (url === '/api/tickets/weigh-out') {
        var t = db.Tickets.find(function (x) { return x.Id === body.ticketId; });
        if (!t) throw new Error('ไม่พบรายการรถรอชั่งออก');
        var now2 = nowIsoLocal();
        t.SecondWeightKg = Number(body.secondWeightKg) || 0;
        t.SecondWeighAt = now2;
        t.SecondIsSimulated = !!body.secondIsSimulated;
        t.Status = 'completed';
        t.CompletedAt = now2;
        t.UpdatedAt = Date.now();
        if (body.deductionMode) t.DeductionMode = body.deductionMode;
        t.DeductionValue = Number(body.deductionValue) || 0;
        t.UnitPricePerKg = Number(body.unitPricePerKg) || 0;
        if (body.notes !== undefined && body.notes !== null) t.Notes = body.notes;
        if (body.woodTypeId) t.WoodTypeId = body.woodTypeId;
        if (body.woodTypeName) t.WoodTypeName = body.woodTypeName;
        if (body.customerId) t.CustomerId = body.customerId;
        if (body.customerName) t.CustomerName = body.customerName;
        if (body.driverName !== undefined && body.driverName !== null) t.DriverName = body.driverName;
        computeFinancials(t);
        saveDb();
        return { ok: true, data: clone(t) };
      }
      if (url === '/api/tickets/quick') {
        var now3 = nowIsoLocal();
        var tq = Object.assign({
          Id: uid('tkt'),
          TicketNo: nextTicketNo(),
          Status: 'completed',
          WeighMode: 'quick',
          FirstWeighAt: now3,
          SecondWeighAt: now3,
          CreatedAt: now3,
          CompletedAt: now3,
          UpdatedAt: Date.now(),
          DeviceTag: (db.Sync && db.Sync.DeviceName) || '',
          OperatorName: db.Yard.OperatorName,
          YardId: db.Yard.ActiveYardId || '',
          YardName: db.Yard.YardName || '',
          YardBranch: db.Yard.BranchName || '',
          YardAddress: db.Yard.Address || '',
          YardPhone: db.Yard.Phone || '',
          YardTaxId: db.Yard.TaxId || ''
        }, body);
        tq.UpdatedAt = Date.now();
        computeFinancials(tq);
        db.Tickets.unshift(tq);
        saveDb();
        return { ok: true, data: clone(tq) };
      }
      if (url === '/api/tickets/update-header') {
        var th = db.Tickets.find(function (x) { return x.Id === body.ticketId; });
        if (!th) throw new Error('ไม่พบเลขที่บิล');
        th.YardName = body.yardName || '';
        th.YardBranch = body.yardBranch || '';
        th.YardAddress = body.yardAddress || '';
        th.YardPhone = body.yardPhone || '';
        th.YardTaxId = body.yardTaxId || '';
        th.UpdatedAt = Date.now();
        saveDb();
        return { ok: true, data: clone(th) };
      }
      if (url === '/api/tickets/void') {
        var tv = db.Tickets.find(function (x) { return x.Id === body.ticketId; });
        if (!tv) throw new Error('ไม่พบเลขที่บิล');
        tv.Status = 'void';
        tv.VoidReason = body.reason || 'ยกเลิกรายการ';
        tv.UpdatedAt = Date.now();
        saveDb();
        return { ok: true, data: clone(tv) };
      }
      throw new Error('Unknown API: ' + url);
    },
    downloadCsv: function (from, to, flow, wood, status) {
      var escCsv = function (v) { return '"' + String(v || '').replace(/"/g, '""') + '"'; };
      var lines = ['เลขที่บิล,สถานะ,ประเภท,ลานไม้,ทะเบียนรถ,ลูกค้า/สายส่ง,ชนิดไม้,Gross(กก.),Tare(กก.),Net(กก.),หัก(กก.),สุทธิคิดเงิน(กก.),ราคา/กก.,ยอดเงิน(บาท),หมายเหตุ'];
      db.Tickets.forEach(function (t) {
        var d = (t.CreatedAt || '').substring(0, 10);
        if (from && d < from) return;
        if (to && d > to) return;
        if (flow && flow !== 'all' && t.FlowType !== flow) return;
        if (wood && wood !== 'all' && t.WoodTypeId !== wood) return;
        if (status && status !== 'all' && t.Status !== status) return;
        lines.push([
          escCsv(t.TicketNo), escCsv(t.Status), escCsv(t.FlowType), escCsv(t.YardName), escCsv(t.Plate),
          escCsv(t.CustomerName), escCsv(t.WoodTypeName),
          t.GrossWeightKg || 0, t.TareWeightKg || 0, t.NetWeightKg || 0,
          t.DeductionKg || 0, t.PayableWeightKg || 0, t.UnitPricePerKg || 0, t.TotalAmount || 0, escCsv(t.Notes)
        ].join(','));
      });
      var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'woodscale-report.csv';
      a.click();
    },
    downloadWoodSummaryCsv: function (from, to, flow, wood) {
      var escCsv = function (v) { return '"' + String(v || '').replace(/"/g, '""') + '"'; };
      var map = {};
      db.Tickets.forEach(function (t) {
        if (t.Status !== 'completed') return;
        var d = (t.CreatedAt || '').substring(0, 10);
        if (from && d < from) return;
        if (to && d > to) return;
        if (flow && flow !== 'all' && t.FlowType !== flow) return;
        if (wood && wood !== 'all' && t.WoodTypeId !== wood) return;
        var key = t.WoodTypeName || '(ไม่ระบุชนิดไม้)';
        if (!map[key]) {
          map[key] = { Name: key, BuyCount: 0, SellCount: 0, ServiceCount: 0, GrossKg: 0, TareKg: 0, NetKg: 0, DedKg: 0, PayableKg: 0, BuyBaht: 0, SellBaht: 0 };
        }
        var r = map[key];
        if (t.FlowType === 'buy') { r.BuyCount++; r.BuyBaht += Number(t.TotalAmount) || 0; }
        else if (t.FlowType === 'sell') { r.SellCount++; r.SellBaht += Number(t.TotalAmount) || 0; }
        else r.ServiceCount++;
        r.GrossKg += Number(t.GrossWeightKg) || 0;
        r.TareKg += Number(t.TareWeightKg) || 0;
        r.NetKg += Number(t.NetWeightKg) || 0;
        r.DedKg += Number(t.DeductionKg) || 0;
        r.PayableKg += Number(t.PayableWeightKg) || 0;
      });
      var list = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return b.PayableKg - a.PayableKg; });
      var lines = ['ชนิดไม้,จำนวนเที่ยวรวม,เที่ยวรับซื้อ,เที่ยวขายออก,Gross รวม(กก.),Tare รวม(กก.),Net รวม(กก.),หักรวม(กก.),สุทธิคิดเงินรวม(กก.),สุทธิคิดเงินรวม(ตัน),ยอดรับซื้อ(บาท),ยอดขายออก(บาท)'];
      list.forEach(function (r) {
        var cnt = r.BuyCount + r.SellCount + r.ServiceCount;
        lines.push([
          escCsv(r.Name), cnt, r.BuyCount, r.SellCount,
          Math.round(r.GrossKg * 100) / 100, Math.round(r.TareKg * 100) / 100,
          Math.round(r.NetKg * 100) / 100, Math.round(r.DedKg * 100) / 100,
          Math.round(r.PayableKg * 100) / 100, (r.PayableKg / 1000).toFixed(3),
          Math.round(r.BuyBaht * 100) / 100, Math.round(r.SellBaht * 100) / 100
        ].join(','));
      });
      var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'woodscale-by-wood-type.csv';
      a.click();
    },
    downloadBackup: function () {
      var blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json;charset=utf-8;' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'woodscale-backup-' + todayCompact() + '.json';
      a.click();
    },
    importBackup: function (text) {
      var parsed = JSON.parse(text);
      if (!parsed || !parsed.Scale || !parsed.Yard) throw new Error('ไฟล์สำรองข้อมูลไม่ถูกต้อง');
      db = parsed;
      saveDb();
      recomputeReading();
      notify();
      return clone(db);
    }
  };
})(window);
