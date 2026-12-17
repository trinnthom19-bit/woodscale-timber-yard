(function (global) {
  'use strict';

  var GIST_FILENAME = 'woodscale-cloud-db.json';
  var GIST_DESC = 'WoodScale Online Sync Database (auto-managed)';

  var syncInFlight = false;
  var pendingPush = false;
  var lastEtag = '';
  var autoTimer = null;
  var pushDebounce = null;
  var callbacks = {
    getDb: null,
    applyMerged: null,
    saveSyncCfg: null,
    onStatus: null
  };

  function emitStatus(stateName, text, detail) {
    if (callbacks.onStatus) {
      callbacks.onStatus({ state: stateName, text: text, detail: detail || '' });
    }
  }

  function buildSharedPayload(db) {
    var syncCfg = (db && db.Sync) || {};
    return {
      version: 1,
      updatedAt: Date.now(),
      lastDevice: syncCfg.DeviceName || '',
      Yard: db.Yard || {},
      YardLocations: db.YardLocations || [],
      WoodTypes: db.WoodTypes || [],
      Vehicles: db.Vehicles || [],
      Customers: db.Customers || [],
      Tickets: db.Tickets || [],
      DeletedRecords: db.DeletedRecords || {}
    };
  }

  function hasLocalChangesNotInRemote(localDb, remoteObj) {
    if (!remoteObj) return true;
    var checkNewerList = function (locArr, remArr) {
      var rMap = {};
      (remArr || []).forEach(function (x) { if (x && x.Id) rMap[x.Id] = Number(x.UpdatedAt) || 0; });
      for (var i = 0; i < (locArr || []).length; i++) {
        var it = locArr[i];
        if (!it || !it.Id) continue;
        if (rMap[it.Id] === undefined || (Number(it.UpdatedAt) || 0) > rMap[it.Id]) {
          return true;
        }
      }
      return false;
    };
    if ((Number(localDb.Yard && localDb.Yard.UpdatedAt) || 0) > (Number(remoteObj.Yard && remoteObj.Yard.UpdatedAt) || 0)) return true;
    if (checkNewerList(localDb.Tickets, remoteObj.Tickets)) return true;
    if (checkNewerList(localDb.WoodTypes, remoteObj.WoodTypes)) return true;
    if (checkNewerList(localDb.Vehicles, remoteObj.Vehicles)) return true;
    if (checkNewerList(localDb.Customers, remoteObj.Customers)) return true;
    if (checkNewerList(localDb.YardLocations, remoteObj.YardLocations)) return true;

    var lDel = localDb.DeletedRecords || {};
    var rDel = remoteObj.DeletedRecords || {};
    var keys = Object.keys(lDel);
    for (var j = 0; j < keys.length; j++) {
      if ((Number(lDel[keys[j]]) || 0) > (Number(rDel[keys[j]]) || 0)) return true;
    }
    return false;
  }

  async function ghHeaders(token) {
    return {
      'Accept': 'application/vnd.github+json',
      'Authorization': 'Bearer ' + token.trim(),
      'Content-Type': 'application/json'
    };
  }

  async function findOrCreateGist(syncCfg, localDb) {
    var token = (syncCfg.GithubToken || '').trim();
    if (!token) throw new Error('กรุณากรอก GitHub Token');

    var listRes = await fetch('https://api.github.com/gists?per_page=50', {
      headers: await ghHeaders(token)
    });
    if (listRes.status === 401 || listRes.status === 403) {
      throw new Error('GitHub Token ไม่ถูกต้องหรือไม่มีสิทธิ์ gist');
    }
    if (!listRes.ok) {
      throw new Error('เชื่อมต่อ GitHub API ไม่สำเร็จ (' + listRes.status + ')');
    }
    var gists = await listRes.json();
    for (var i = 0; i < gists.length; i++) {
      if (gists[i].files && gists[i].files[GIST_FILENAME]) {
        return gists[i].id;
      }
    }

    // Create a new Secret Gist
    var payload = buildSharedPayload(localDb);
    var filesObj = {};
    filesObj[GIST_FILENAME] = { content: JSON.stringify(payload, null, 2) };
    var createRes = await fetch('https://api.github.com/gists', {
      method: 'POST',
      headers: await ghHeaders(token),
      body: JSON.stringify({
        description: GIST_DESC,
        public: false,
        files: filesObj
      })
    });
    if (!createRes.ok) {
      var errTxt = await createRes.text();
      throw new Error('สร้างฐานข้อมูล Gist ไม่สำเร็จ: ' + errTxt);
    }
    var created = await createRes.json();
    lastEtag = createRes.headers.get('ETag') || '';
    return created.id;
  }

  async function syncGithubGist(syncCfg, forcePush) {
    var token = (syncCfg.GithubToken || '').trim();
    if (!token) throw new Error('กรุณากรอก GitHub Token');
    var localDb = callbacks.getDb();

    var gistId = (syncCfg.GistId || '').trim();
    if (!gistId) {
      gistId = await findOrCreateGist(syncCfg, localDb);
      syncCfg.GistId = gistId;
      await callbacks.saveSyncCfg(syncCfg);
    }

    var headers = await ghHeaders(token);
    if (!forcePush && lastEtag) {
      headers['If-None-Match'] = lastEtag;
    }

    var getRes = await fetch('https://api.github.com/gists/' + encodeURIComponent(gistId), { headers: headers });
    if (getRes.status === 304) {
      if (!forcePush) {
        return { changed: false, gistId: gistId };
      }
    } else if (getRes.status === 404) {
      throw new Error('ไม่พบ Gist ID นี้บน GitHub (' + gistId + ')');
    } else if (getRes.status === 401 || getRes.status === 403) {
      throw new Error('GitHub Token ไม่มีสิทธิ์เข้าถึง Gist นี้');
    } else if (!getRes.ok) {
      throw new Error('ดึงข้อมูลจาก GitHub ไม่สำเร็จ (' + getRes.status + ')');
    }

    var remoteObj = null;
    if (getRes.status === 200) {
      lastEtag = getRes.headers.get('ETag') || '';
      var gistJson = await getRes.json();
      var fileEntry = gistJson.files && gistJson.files[GIST_FILENAME];
      if (fileEntry) {
        var rawContent = fileEntry.content;
        if (fileEntry.truncated && fileEntry.raw_url) {
          var rawResp = await fetch(fileEntry.raw_url);
          rawContent = await rawResp.text();
        }
        if (rawContent) {
          remoteObj = JSON.parse(rawContent);
        }
      }
    }

    var mergedDb = localDb;
    if (remoteObj) {
      mergedDb = await callbacks.applyMerged(remoteObj);
    }

    var needPush = forcePush || hasLocalChangesNotInRemote(mergedDb, remoteObj);
    if (needPush) {
      var patchPayload = buildSharedPayload(mergedDb);
      var patchFiles = {};
      patchFiles[GIST_FILENAME] = { content: JSON.stringify(patchPayload) };
      var patchRes = await fetch('https://api.github.com/gists/' + encodeURIComponent(gistId), {
        method: 'PATCH',
        headers: await ghHeaders(token),
        body: JSON.stringify({ files: patchFiles })
      });
      if (!patchRes.ok) {
        throw new Error('อัปโหลดข้อมูลขึ้น GitHub ไม่สำเร็จ (' + patchRes.status + ')');
      }
      lastEtag = patchRes.headers.get('ETag') || '';
    }

    return { changed: !!remoteObj || needPush, pushed: needPush, gistId: gistId, db: mergedDb };
  }

  function buildFirebaseEndpoint(syncCfg) {
    var base = (syncCfg.FirebaseUrl || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('กรุณากรอก Firebase Realtime Database URL');
    var url = base + '/woodscale_db.json';
    var sec = (syncCfg.FirebaseSecret || '').trim();
    if (sec) url += '?auth=' + encodeURIComponent(sec);
    return url;
  }

  async function syncFirebase(syncCfg, forcePush) {
    var endpoint = buildFirebaseEndpoint(syncCfg);
    var localDb = callbacks.getDb();

    var getRes = await fetch(endpoint);
    if (!getRes.ok) {
      throw new Error('เชื่อมต่อ Firebase ไม่สำเร็จ (' + getRes.status + ')');
    }
    var remoteObj = await getRes.json();
    var mergedDb = localDb;
    if (remoteObj && typeof remoteObj === 'object') {
      mergedDb = await callbacks.applyMerged(remoteObj);
    }

    var needPush = forcePush || !remoteObj || hasLocalChangesNotInRemote(mergedDb, remoteObj);
    if (needPush) {
      var putRes = await fetch(endpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildSharedPayload(mergedDb))
      });
      if (!putRes.ok) {
        throw new Error('บันทึกข้อมูลขึ้น Firebase ไม่สำเร็จ (' + putRes.status + ')');
      }
    }
    return { changed: true, pushed: needPush, db: mergedDb };
  }

  async function runSync(forcePush) {
    var db = callbacks.getDb ? callbacks.getDb() : null;
    var cfg = (db && db.Sync) || {};
    if (!cfg.Enabled) {
      emitStatus('off', 'ซิงก์ออนไลน์: ปิดอยู่', 'เปิดใช้งานได้ที่แท็บ "ตั้งค่าลานไม้ & ใบชั่ง" เพื่อเชื่อมข้อมูลทุกเครื่อง');
      return null;
    }

    if (syncInFlight) {
      if (forcePush) pendingPush = true;
      return null;
    }

    syncInFlight = true;
    emitStatus('syncing', 'กำลังซิงก์ออนไลน์...', 'กำลังเชื่อมต่อข้อมูลระหว่างเครื่อง');
    try {
      var res;
      if (cfg.Provider === 'firebase') {
        res = await syncFirebase(cfg, forcePush);
      } else {
        res = await syncGithubGist(cfg, forcePush);
      }
      var tStr = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      var latestDb = callbacks.getDb();
      var cnt = (latestDb && latestDb.Tickets) ? latestDb.Tickets.length : 0;
      var msg = (cfg.Provider === 'firebase' ? 'ซิงก์ Firebase แล้ว' : 'ซิงก์ GitHub แล้ว') + ' (' + tStr + ')';
      var detail = (cfg.Provider === 'github_gist' && res && res.gistId ? ('Gist ID: ' + res.gistId + ' | ') : '') +
        'บิลทั้งหมด ' + cnt + ' รายการ • อัปเดตล่าสุด ' + tStr;
      emitStatus('ok', msg, detail);
      return res;
    } catch (err) {
      emitStatus('error', 'ซิงก์ขัดข้อง', err.message || 'ไม่สามารถเชื่อมต่อได้ (บันทึกในเครื่องไว้แล้ว)');
      throw err;
    } finally {
      syncInFlight = false;
      if (pendingPush) {
        pendingPush = false;
        setTimeout(function () { runSync(true).catch(function () {}); }, 300);
      }
    }
  }

  function restartTimer() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    var db = callbacks.getDb ? callbacks.getDb() : null;
    var cfg = (db && db.Sync) || {};
    if (!cfg.Enabled) return;
    var sec = Math.max(5, Number(cfg.AutoSyncSec) || 10);
    autoTimer = setInterval(function () {
      if (document.hidden) return;
      runSync(false).catch(function () {});
    }, sec * 1000);
  }

  global.WoodScaleCloudSync = {
    configure: function (opts) {
      callbacks = Object.assign(callbacks, opts);
      restartTimer();
      var db = callbacks.getDb ? callbacks.getDb() : null;
      if (db && db.Sync && db.Sync.Enabled) {
        runSync(false).catch(function () {});
      } else {
        emitStatus('off', 'ซิงก์ออนไลน์: ปิดอยู่', 'ยังไม่ได้เปิดใช้งานการซิงก์ข้ามเครื่อง');
      }
    },
    syncNow: function (forcePush) {
      return runSync(!!forcePush);
    },
    queuePush: function () {
      var db = callbacks.getDb ? callbacks.getDb() : null;
      if (!db || !db.Sync || !db.Sync.Enabled) return;
      if (pushDebounce) clearTimeout(pushDebounce);
      pushDebounce = setTimeout(function () {
        runSync(true).catch(function () {});
      }, 250);
    },
    restartTimer: restartTimer,
    resetEtag: function () {
      lastEtag = '';
    }
  };
})(window);
