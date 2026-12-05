// Nocent SDK v1. 게임에서는 nocent.* 로 부른다 (옛 이름 tinyverse.*·steam.* 도 그대로 된다). 게임 안에서 부르면 postMessage 로 부모(도서관 플레이 화면)에 부탁한다.
// 로그인 안 했으면 save·scores 는 이 게임 자기 localStorage 에 대신 저장한다.
(function () {
  if (window.nocent) return;
  var SITE = '__SITE_ORIGIN__';
  var inFrame = window.parent !== window;
  var pending = {}, seq = 0;
  // 부모(도서관 화면)가 듣기 시작하기 전에 보낸 부탁은 사라진다. 부모가 "준비됐어" 할 때까지 줄 세워 둔다
  var ready = false, queue = [];
  // 온라인 대전: Nocent 대전 화면(/duel)이 게임을 띄우면 hello 답장에 대전 정보(match)를 실어 준다. 그 밖에서는 null
  var matchInfo = null, matchDone, matchP = new Promise(function (res) { matchDone = res; }), netCbs = [];
  if (!inFrame) matchDone(null); else setTimeout(function () { matchDone(null); }, 4000);   // 답이 없는 옛 화면
  function hello() { if (!ready) { window.parent.postMessage({ __steam: 1, hello: true }, SITE); setTimeout(hello, 250); } }
  if (inFrame) hello();

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window.parent || e.origin !== SITE || !d || d.__steam !== 1) return;
    if (d.hello) {
      if (!ready) { ready = true; matchInfo = d.match || null; matchDone(matchInfo); queue.forEach(function (m) { window.parent.postMessage(m, SITE); }); queue = []; }
      return;
    }
    if (d.net === 'msg') { netCbs.forEach(function (cb) { try { cb(d.data); } catch (er) { setTimeout(function () { throw er; }); } }); return; }
    if (!pending[d.id]) return;
    var p = pending[d.id]; delete pending[d.id];
    if (d.error) { var err = new Error(d.error); err.code = d.error; p.reject(err); } else p.resolve(d.result);
  });

  function call(fn, args) {
    if (!inFrame) { var e = new Error('login'); e.code = 'login'; return Promise.reject(e); }
    return new Promise(function (resolve, reject) {
      var id = ++seq; pending[id] = { resolve: resolve, reject: reject };
      var msg = { __steam: 1, id: id, fn: fn, args: args };
      if (ready) window.parent.postMessage(msg, SITE); else queue.push(msg);
    });
  }
  // 로그인 안 했을 때만 로컬로 대신
  function orLocal(p, local) {
    return p.catch(function (e) { if (e.code === 'login') return local(); throw e; });
  }
  function ls(key, val) {
    try {
      if (arguments.length === 1) { var v = localStorage.getItem('steam.' + key); return v == null ? null : JSON.parse(v); }
      localStorage.setItem('steam.' + key, JSON.stringify(val));
    } catch (e) { return null; }
  }

  function netPost(kind, data) { if (ready && matchInfo) window.parent.postMessage({ __steam: 1, net: kind, data: data }, SITE); }

  // 여러 명 방: 비밀 표(token)와 폴링은 여기서 맡고, 게임은 create·join·send·on 만 쓴다
  var P = null, partyCbs = [], partyTimer = null;
  function partyStart(r) {
    P = { code: r.code, token: r.token, me: r.me, since: r.since, host: r.host, members: r.members };
    clearTimeout(partyTimer); partyTick();
    return { code: r.code, me: r.me, host: r.host, members: r.members };
  }
  function partyEmit(ev) { partyCbs.forEach(function (cb) { try { cb(ev); } catch (er) { setTimeout(function () { throw er; }); } }); }
  function partyTick() {
    if (!P) return;
    var cur = P;
    call('party.poll', { code: cur.code, token: cur.token, since: cur.since }).then(function (r) {
      if (P !== cur) return;
      var changed = r.host !== cur.host || JSON.stringify(r.members) !== JSON.stringify(cur.members);
      cur.since = r.since; cur.host = r.host; cur.members = r.members;
      if (changed) partyEmit({ type: 'members', host: r.host, members: r.members });
      r.msgs.forEach(function (m) { partyEmit({ type: 'msg', from: m.from, data: m.data, to: m.to || null }); });
      partyTimer = setTimeout(partyTick, 900);
    }, function (e) {
      if (P !== cur) return;
      if (e.code === 'gone') { P = null; partyEmit({ type: 'gone' }); return; }
      partyTimer = setTimeout(partyTick, 2000);
    });
  }

  var api = {
    // 여러 명 방 (3~10명). create(이름) → { code, me, host, members }, join(코드, 이름) → 같음 (없거나 꽉 차면 gone·full 에러)
    // send(data, 받는사람id?) 는 방 모두에게(나 포함) — 받는 사람을 주면 귓속말. on(cb) 로 { type: 'msg'|'members'|'gone', ... } 를 받는다
    party: {
      create: function (name) { return call('party.create', { name: name }).then(partyStart); },
      join: function (code, name) { return call('party.join', { code: String(code || '').toUpperCase().trim(), name: name }).then(partyStart); },
      send: function (data, to) { if (!P) return Promise.reject(new Error('gone')); return call('party.send', { code: P.code, token: P.token, data: data, to: to }); },
      on: function (cb) { if (typeof cb === 'function') partyCbs.push(cb); },
      leave: function () { if (!P) return; var cur = P; P = null; clearTimeout(partyTimer); call('party.leave', { code: cur.code, token: cur.token }).catch(function () {}); },
      info: function () { return P && { code: P.code, me: P.me, host: P.host, members: P.members }; },
    },
    // 온라인 1대1. match() → { side: 0|1, seed, me, other } 또는 null(온라인이 아님). send 는 상대 게임의 on 으로 그대로 간다
    // (순서대로·빠짐없이 도착한다. JSON 으로 바꿀 수 있는 값만). end() 는 대전을 마치고 대기실로 돌아간다
    net: {
      match: function () { return matchP; },
      send: function (data) { netPost('send', data); },
      on: function (cb) { if (typeof cb === 'function') netCbs.push(cb); },
      end: function () { netPost('end', null); },
    },
    ready: function () { return call('ready', {}).catch(function () { return { loggedIn: false, name: null }; }); },
    // 한 판이 끝났을 때 부른다. 다른 사람이 끝까지 하면 만든 사람에게 크레딧이 쌓인다. 실패해도 게임은 그대로
    end: function () { return call('end', {}).catch(function () { return false; }); },
    ai: {
      chat: function (req) { return call('ai.chat', { system: req && req.system, messages: req && req.messages }); },
    },
    save: {
      set: function (slot, data) { return orLocal(call('save.set', { slot: slot, data: data }), function () { ls('save.' + slot, data); return true; }); },
      get: function (slot) { return orLocal(call('save.get', { slot: slot }), function () { return ls('save.' + slot); }); },
      // 남의 저장 읽기. 'pub-' 로 시작하는 칸만 된다
      peek: function (handle, slot) { return call('save.peek', { handle: handle, slot: slot }); },
    },
    // 다른 사람과 주고받기. 로그인 안 했으면 쓰기는 login 에러 (읽기는 된다)
    players: { recent: function (n) { return call('players.recent', { n: n }); } },
    mail: {
      send: function (handle, data, days) { return call('mail.send', { handle: handle, data: data, days: days }); },
      list: function () { return call('mail.list', {}); },
      take: function (id) { return call('mail.take', { id: id }); },
    },
    board: {
      post: function (board, data) { return call('board.post', { board: board, data: data }); },
      list: function (board, opts) { return call('board.list', { board: board, opts: opts }); },
      like: function (board, id) { return call('board.like', { board: board, id: id }); },
      take: function (board, id) { return call('board.take', { board: board, id: id }); },
      remove: function (board, id) { return call('board.remove', { board: board, id: id }); },
    },
    market: {
      sell: function (data, start, hours) { return call('market.sell', { data: data, start: start, hours: hours }); },
      list: function () { return call('market.list', {}); },
      bid: function (id, amount) { return call('market.bid', { id: id, amount: amount }); },
    },
    scores: {
      submit: function (board, value) {
        return orLocal(call('scores.submit', { board: board, value: value }), function () {
          var list = ls('scores.' + board) || []; list.push({ name: '나', value: value });
          list.sort(function (a, b) { return b.value - a.value; }); ls('scores.' + board, list.slice(0, 50)); return true;
        });
      },
      top: function (board, n) {
        return orLocal(call('scores.top', { board: board, n: n || 10 }), function () { return (ls('scores.' + board) || []).slice(0, n || 10); });
      },
    },
  };
  window.nocent = window.tinyverse = window.steam = api;
})();
