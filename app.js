(() => {
  'use strict';
  const C = window.Chess;
  const { opp, legalMoves, inCheck, kingPos, positionKey, initialState, gameResult, playMove, findMove } = C;
  const VAL = C.VAL;
  const PIECE_FILE = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' };
  const DEFAULT_AVATAR = 'assets/default-avatar.svg';
  function pieceImage(piece, className) {
    const img = document.createElement('img');
    const color = piece[0] === 'w' ? 'white' : 'black';
    const standardSrc = `assets/pieces/${color}_${PIECE_FILE[piece[1]]}.png`;
    const isShnailPiece = mode === 'ai' && cfg.bonusBot === 'shnail' && piece[0] === opp(cfg.side);
    img.className = className || '';
    img.src = isShnailPiece ? `assets/bonus-shnail/${PIECE_FILE[piece[1]]}.png` : standardSrc;
    img.onerror = () => {
      img.onerror = null;
      img.src = standardSrc;
    };
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    return img;
  }
  const LEVELS = { 1: 'Easy', 2: 'Medium', 3: 'Hard', 4: 'Expert' };
  const $ = id => document.getElementById(id);
  const boardEl = $('board');

  /* ----------------------------- storage / prefs ----------------------------- */
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const SHNAIL_UNLOCK_KEY = 'chess.bonus.shnail.unlocked';
  function shnailUnlocked() { return store.get(SHNAIL_UNLOCK_KEY) === '1'; }
  function refreshBonusBots() {
    const card = $('bonusBotCard');
    if (card) card.classList.toggle('hidden', !shnailUnlocked());
  }
  let prefs = { theme: 'classic', sound: true, hints: true };
  try { Object.assign(prefs, JSON.parse(store.get('chess.prefs') || '{}')); } catch (e) { /* ignore */ }
  function savePrefs() {
    store.set('chess.prefs', JSON.stringify(prefs));
    document.body.dataset.theme = prefs.theme;
  }
  savePrefs();

  /* --------------------------------- sound --------------------------------- */
  let actx = null;
  function tone(freq, dur, type = 'sine', vol = 0.15, delay = 0, slideTo) {
    if (!prefs.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const t = actx.currentTime + delay;
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + dur + 0.03);
    } catch (e) { /* audio unavailable */ }
  }
  const sfx = {
    move: () => tone(540, 0.07, 'triangle', 0.18, 0, 300),
    capture: () => { tone(220, 0.13, 'square', 0.1, 0, 90); tone(430, 0.07, 'triangle', 0.16); },
    check: () => { tone(660, 0.1, 'sine', 0.15); tone(880, 0.16, 'sine', 0.15, 0.09); },
    end: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.4, 'sine', 0.13, i * 0.12)),
    msg: () => tone(920, 0.06, 'sine', 0.1),
    join: () => { tone(500, 0.08, 'sine', 0.14); tone(750, 0.12, 'sine', 0.14, 0.08); },
  };
  function sfxForLast() {
    const san = G.sans[G.sans.length - 1] || '';
    if (san.endsWith('+') || san.endsWith('#')) sfx.check();
    else if (san.includes('x')) sfx.capture();
    else sfx.move();
  }

  /* ---------------------------------- toast ---------------------------------- */
  function toast(msg, kind) {
    const t = document.createElement('div');
    t.className = 'toast ' + (kind || '');
    t.textContent = msg;
    $('toasts').appendChild(t);
    setTimeout(() => t.classList.add('out'), 2800);
    setTimeout(() => t.remove(), 3300);
  }

  /* ----------------------------------- state ---------------------------------- */
  let mode = null;                 // 'online' | 'ai' | 'local' | null
  let G = null;                    // current game
  let ui = newUi();
  const cfg = { level: 2, side: 'w', bonusBot: null };
  let online = null;
  let aiWorker = null, aiToken = 0, aiReq = 0;
  let lastAnnounced = null;
  let gameCounter = 0;
  let resignArmed = false, resignTimer = null;

  function newUi() { return { flipped: false, view: null, selected: null, drag: null, anim: null, aiThinking: false }; }

  function freshGame() {
    const st = initialState();
    return { id: 'g' + (++gameCounter), states: [st], moves: [], sans: [], keys: [positionKey(st)], info: null };
  }
  const cur = () => G.states[G.states.length - 1];
  function analyze() {
    const s = cur();
    const legal = legalMoves(s);
    const check = inCheck(s.board, s.turn);
    G.info = { legal, check, result: gameResult(s, legal, check, G.keys) };
  }
  function append(m) {
    const r = playMove(cur(), m, G.info.legal);
    G.states.push(r.state); G.moves.push(m); G.sans.push(r.san); G.keys.push(positionKey(r.state));
    analyze();
  }
  function popMove() { G.states.pop(); G.moves.pop(); G.sans.pop(); G.keys.pop(); }

  const viewIdx = () => (ui.view === null ? G.states.length - 1 : Math.min(ui.view, G.states.length - 1));
  const viewingLive = () => viewIdx() === G.states.length - 1;
  function setView(i) {
    const last = G.states.length - 1;
    i = Math.max(0, Math.min(last, i));
    ui.view = i === last ? null : i;
    ui.selected = null;
    render();
  }

  const colName = c => (c === 'w' ? 'White' : 'Black');
  const serverResult = () => (mode === 'online' && online && online.snap ? online.snap.result : null);
  const resultNow = () => serverResult() || (G ? G.info.result : null);
  const bothSeated = () => !!(online && online.snap && online.snap.players.w && online.snap.players.b);
  const myOnlineColor = () => (online && (online.role === 'w' || online.role === 'b') ? online.role : null);

  function canInteract() {
    if (!G || resultNow() || !viewingLive()) return false;
    const t = cur().turn;
    if (mode === 'local') return true;
    if (mode === 'ai') return !ui.aiThinking && t === cfg.side;
    if (mode === 'online') return bothSeated() && online.role === t;
    return false;
  }

  /* --------------------------------- screens --------------------------------- */
  function showScreen(name) {
    $('home').classList.toggle('hidden', name !== 'home');
    $('game').classList.toggle('hidden', name !== 'game');
    window.scrollTo(0, 0);
  }
  const show = id => $(id).classList.remove('hidden');
  const hide = id => $(id).classList.add('hidden');

  /* -------------------------- Supabase SQL/RPC API -------------------------- */
  const sb = window.chessSupabase;
  async function api(path, body) {
    if (!sb) throw new Error('Supabase is not configured');
    let name, args;
    if (path === '/api/create') {
      name = 'chess_create_room';
      args = { p_color: body.color, p_base: body.tc.base, p_inc: body.tc.inc, p_name: body.name };
    } else if (path === '/api/join') {
      name = 'chess_join_room';
      args = { p_code: body.code, p_token: body.token || '', p_name: body.name };
    } else if (path === '/api/move') {
      name = 'chess_room_action';
      args = { p_code: body.code, p_token: body.token, p_action: { type: 'move', move: body.move } };
    } else if (path === '/api/action') {
      name = 'chess_room_action';
      args = { p_code: body.code, p_token: body.token, p_action: body };
    } else {
      throw new Error('Unsupported multiplayer request');
    }
    const { data, error } = await sb.rpc(name, args);
    if (error) throw new Error(error.message || 'Database request failed');
    return data;
  }
  async function getRoomSnapshot(code, token) {
    const { data, error } = await sb.rpc('chess_get_room', { p_code: code, p_token: token || '' });
    if (error) throw new Error(error.message || 'Room unavailable');
    return data;
  }
  // Guests get one persistent, simple display name per browser profile.
  // Signed-in players always use the username saved on their account.
  function guestDisplayName() {
    let name = store.get('chess.guestName');
    if (!name) {
      const next = (Number(store.get('chess.guestSequence')) || 0) + 1;
      store.set('chess.guestSequence', String(next));
      name = `guest-${next}`;
      store.set('chess.guestName', name);
    }
    return name;
  }
  function accountDisplayName(user = accountUser, profile = accountProfile) {
    const name = profile?.username || user?.user_metadata?.username || user?.email?.split('@')[0];
    return String(name || 'Player').trim().slice(0, 20) || 'Player';
  }
  const currentDisplayName = () => accountUser ? accountDisplayName() : guestDisplayName();
  const myName = () => currentDisplayName();
  function refreshDisplayName() {
    const name = currentDisplayName();
    const display = $('currentDisplayName');
    if (display) display.textContent = name;
    if ($('accountToggleName')) $('accountToggleName').textContent = name;
    if ($('accountToggle')) $('accountToggle').setAttribute('aria-label', `Open account panel: ${name}`);
    return name;
  }

  /* -------------------------- accounts / ratings / friends -------------------------- */
  let accountUser = null, accountProfile = null;
  const accountNotice = msg => toast(msg, 'ok');

  function setAccountShortcut(user, profile) {
    const avatar = $('accountToggleAvatar');
    avatar.src = (profile && profile.avatar_url) || DEFAULT_AVATAR;
    avatar.onerror = () => { avatar.onerror = null; avatar.src = DEFAULT_AVATAR; };
    const name = user ? accountDisplayName(user, profile) : guestDisplayName();
    $('accountToggleName').textContent = name;
    $('accountToggle').setAttribute('aria-label', `Open account panel: ${name}`);
    const display = $('currentDisplayName');
    if (display) display.textContent = name;
  }
  function openAccountDrawer() {
    $('accountDrawer').classList.remove('hidden');
    $('accountBackdrop').classList.remove('hidden');
    $('accountToggle').setAttribute('aria-expanded', 'true');
    document.body.classList.add('account-drawer-open');
    setTimeout(() => ($('authControls').classList.contains('hidden') ? $('accountClose') : $('authEmail')).focus(), 30);
  }
  function closeAccountDrawer() {
    $('accountDrawer').classList.add('hidden');
    $('accountBackdrop').classList.add('hidden');
    $('accountToggle').setAttribute('aria-expanded', 'false');
    document.body.classList.remove('account-drawer-open');
    $('accountToggle').focus();
  }
  $('accountToggle').addEventListener('click', openAccountDrawer);
  $('accountClose').addEventListener('click', closeAccountDrawer);
  $('accountBackdrop').addEventListener('click', closeAccountDrawer);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('accountDrawer').classList.contains('hidden')) closeAccountDrawer(); });
  async function loadAccount() {
    if (!sb) { refreshDisplayName(); setAccountShortcut(null, null); return; }
    const { data: { user } } = await sb.auth.getUser();
    accountUser = user || null;
    $('authControls').classList.toggle('hidden', !!user);
    $('profileControls').classList.toggle('hidden', !user);
    if (!user) {
      accountProfile = null;
      $('accountHeading').textContent = guestDisplayName();
      $('accountSummary').textContent = 'Sign in to save your rating, profile and friends.';
      $('profileAvatar').src = DEFAULT_AVATAR;
      setAccountShortcut(null, null);
      refreshDisplayName();
      if (G) renderPlayers();
      return;
    }
    setAccountShortcut(user, accountProfile);
    $('accountHeading').textContent = accountDisplayName(user, accountProfile);
    refreshDisplayName();
    const { data, error } = await sb.from('chess_profiles').select('*').eq('id', user.id).maybeSingle();
    if (error) { toast('Account tables need the SQL setup: ' + error.message, 'err'); return; }
    accountProfile = data || { username: user.user_metadata?.username || user.email?.split('@')[0] || 'Player' };
    $('accountHeading').textContent = accountDisplayName(user, accountProfile);
    $('accountSummary').textContent = user.email;
    $('profileRating').textContent = data?.rating ?? 1200;
    $('profileGames').textContent = data?.games_played ?? 0;
    $('profileAvatar').src = data?.avatar_url || DEFAULT_AVATAR;
    setAccountShortcut(user, accountProfile);
    refreshDisplayName();
    await loadFriends();
    if (G) renderPlayers();
  }
  async function loadFriends() {
    if (!accountUser) return;
    const box = $('friendsList'); box.textContent = 'Loading…';
    const { data, error } = await sb.from('chess_friendships')
      .select('id, requester_id, addressee_id, status, requester:chess_profiles!chess_friendships_requester_id_fkey(username,rating,avatar_url), addressee:chess_profiles!chess_friendships_addressee_id_fkey(username,rating,avatar_url)')
      .or(`requester_id.eq.${accountUser.id},addressee_id.eq.${accountUser.id}`).order('created_at', { ascending: false });
    if (error) { box.textContent = error.message; return; }
    box.textContent = '';
    (data || []).forEach(f => {
      const incoming = f.addressee_id === accountUser.id && f.status === 'pending';
      const person = f.requester_id === accountUser.id ? f.addressee : f.requester;
      const row = document.createElement('div'); row.className = 'friend-row';
      const label = document.createElement('span');
      label.textContent = `${person?.username || 'Player'} · ${person?.rating ?? 1200} ELO · ${f.status}`;
      row.appendChild(label);
      if (incoming) {
        const accept = document.createElement('button'); accept.className='btn small'; accept.textContent='Accept';
        accept.onclick=async()=>{const {error}=await sb.from('chess_friendships').update({status:'accepted'}).eq('id',f.id); if(error)toast(error.message,'err'); else loadFriends();};
        row.appendChild(accept);
      } else if (f.status === 'accepted') {
        const remove=document.createElement('button'); remove.className='btn small'; remove.textContent='Remove';
        remove.onclick=async()=>{const {error}=await sb.from('chess_friendships').delete().eq('id',f.id);if(error)toast(error.message,'err');else loadFriends();};
        row.appendChild(remove);
      }
      box.appendChild(row);
    });
    if (!box.children.length) box.textContent = 'No friends yet. Add someone by username.';
  }
  async function signIn(signUp) {
    const email=$('authEmail').value.trim(), password=$('authPassword').value, username=$('authUsername').value.trim().slice(0,20);
    if (!email || !password) return toast('Enter your email and password','err');
    if (signUp && !username) return toast('Choose a username for your account','err');
    const result = signUp
      ? await sb.auth.signUp({email,password,options:{data:{username}}})
      : await sb.auth.signInWithPassword({email,password});
    if (result.error) return toast(result.error.message,'err');
    if (signUp && !result.data.session) toast('Check your email to confirm your account.','ok');
    else { await loadAccount(); accountNotice(signUp?'Account created':'Signed in'); }
  }
  $('signInBtn').addEventListener('click',()=>signIn(false));
  $('signUpBtn').addEventListener('click',()=>signIn(true));
  $('signOutBtn').addEventListener('click',async()=>{await sb.auth.signOut();accountUser=null;accountProfile=null;await loadAccount();});
  $('addFriendBtn').addEventListener('click',async()=>{
    if(!accountUser)return;
    const username=$('friendUsername').value.trim(); if(!username)return;
    const {data:person,error}=await sb.from('chess_profiles').select('id').ilike('username',username).maybeSingle();
    if(error||!person)return toast(error?.message||'Username not found','err');
    if(person.id===accountUser.id)return toast("You can't add yourself",'err');
    const {error:e}=await sb.from('chess_friendships').insert({requester_id:accountUser.id,addressee_id:person.id,status:'pending'});
    if(e)toast(e.message,'err');else{$('friendUsername').value='';accountNotice('Friend request sent');loadFriends();}
  });
  $('avatarUpload').addEventListener('change',async e=>{
    const file=e.target.files?.[0]; if(!file||!accountUser)return;
    if(file.size>2*1024*1024)return toast('Choose an image under 2 MB','err');
    if(!/^image\/(png|jpeg|webp)$/.test(file.type))return toast('Use PNG, JPG or WebP','err');
    const ext=file.type==='image/jpeg'?'jpg':file.type.split('/')[1], path=`${accountUser.id}/avatar.${ext}`;
    const {error:upErr}=await sb.storage.from('chess-avatars').upload(path,file,{upsert:true,contentType:file.type});
    if(upErr)return toast(upErr.message,'err');
    const {data}=sb.storage.from('chess-avatars').getPublicUrl(path);
    const url=data.publicUrl+'?v='+Date.now();
    const {error}=await sb.from('chess_profiles').update({avatar_url:url}).eq('id',accountUser.id);
    if(error)toast(error.message,'err');else{accountProfile={...(accountProfile||{}),avatar_url:url};$('profileAvatar').src=url;setAccountShortcut(accountUser,accountProfile);if(G)renderPlayers();accountNotice('Profile picture updated');}
  });
  if (sb) {
    sb.auth.onAuthStateChange((_event, session)=>{accountUser=session?.user||null;accountProfile=null;refreshDisplayName();setTimeout(loadAccount,0);});
    loadAccount();
  }

  async function refreshRoomProfiles(o) {
    if (!sb || !accountUser || !o || online !== o) return;
    try {
      const { data, error } = await sb.rpc('chess_get_room_profiles', { p_code: o.code, p_token: o.token || '' });
      if (error) { console.warn('Room profile lookup unavailable:', error.message); return; }
      const profiles = data || {};
      const signature = JSON.stringify(profiles);
      if (signature !== o.profileSignature) {
        o.profileSignature = signature;
        o.playerProfiles = profiles;
        if (G && online === o) renderPlayers();
      }
    } catch (e) { console.warn('Room profile lookup failed:', e); }
  }


  /* ------------------------------- starting games ------------------------------ */
  function resetUi() {
    aiToken++;
    leaveOnline();
    ui = newUi();
    resignArmed = false;
  }

  function startLocal() {
    resetUi();
    mode = 'local';
    G = freshGame(); analyze();
    showScreen('game'); render();
  }

  function startAI(keepSide) {
    resetUi();
    mode = 'ai';
    cfg.bonusBot = null;
    if (!keepSide) {
      cfg.level = +$('aiLevel').dataset.value;
      const s = $('aiColor').dataset.value;
      cfg.side = s === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : s;
    }
    ui.flipped = cfg.side === 'b';
    G = freshGame(); analyze();
    showScreen('game'); render();
    maybeAI();
  }

  function startShnailBot(keepSide) {
    if (!shnailUnlocked()) return toast('Beat the computer to unlock Shnail.', 'err');
    resetUi();
    mode = 'ai';
    cfg.bonusBot = 'shnail';
    cfg.level = 2;
    if (!keepSide) {
      const s = $('aiColor').dataset.value;
      cfg.side = s === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : s;
    }
    ui.flipped = cfg.side === 'b';
    G = freshGame(); analyze();
    showScreen('game'); render();
    maybeAI();
  }

  async function createOnline() {
    const [base, inc] = $('onlineTime').value.split('+').map(Number);
    try {
      const j = await api('/api/create', { color: $('onlineColor').dataset.value, tc: { base, inc }, name: myName() });
      store.set('chess.tok.' + j.code, j.token);
      enterRoom(j.code, j.token);
    } catch (e) { toast(e.message, 'err'); }
  }


  async function joinOnline(code, fromLink) {
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) return toast('Enter the 5 character game code', 'err');
    const token = store.get('chess.tok.' + code) || '';
    const name = currentDisplayName();
    try {
      const j = await api('/api/join', { code, token, name });
      if (j.token) store.set('chess.tok.' + code, j.token);
      enterRoom(code, j.token || '');
      if (j.role === 's') toast("The game is full – you're watching", 'ok');
    } catch (e) {
      toast(e.message, 'err');
      if (/not found/i.test(e.message)) { store.del('chess.tok.' + code); if (store.get('chess.last') === code) store.del('chess.last'); }
      if (fromLink) goHome();
    }
  }

  function enterRoom(code, token) {
    resetUi();
    mode = 'online';
    online = {
      code, token, role: 's', snap: null, es: null, connected: false, gameNo: null, chatCount: -1, playerProfiles: {}, profileSignature: '', profileRefreshAt: 0,
      clock: { w: 0, b: 0, running: false, turn: 'w', at: 0 },
    };
    G = freshGame(); analyze();
    store.set('chess.last', code);
    if (new URLSearchParams(location.search).get('room') !== code) history.replaceState(null, '', location.pathname + '?room=' + code);
    showScreen('game');
    connect();
    render();
  }

  function connect() {
    const o = online;
    o.polling = true;
    o.connected = false;
    const poll = async () => {
      if (online !== o) return;
      try {
        const snap = await getRoomSnapshot(o.code, o.token);
        if (online !== o) return;
        o.connected = true;
        applySnapshot(snap);
      } catch (e) {
        if (online !== o) return;
        o.connected = false;
        renderConn();
      }
      if (online === o) o.pollTimer = setTimeout(poll, 1200);
    };
    poll();
    // Polling uses the protected RPC; the raw room table is intentionally not public.
  }

  function leaveOnline() {
    if (online && online.pollTimer) clearTimeout(online.pollTimer);
    online = null;
  }

  function goHome(skipPush) {
    resetUi();
    mode = null; G = null;
    hide('resultModal'); hide('promoModal');
    if (!skipPush && location.search) history.pushState(null, '', location.pathname);
    showScreen('home');
    refreshResume();
  }

  function refreshResume() {
    const last = store.get('chess.last');
    if (last && store.get('chess.tok.' + last)) {
      $('resumeCode').textContent = last;
      show('resumeBox');
    } else hide('resumeBox');
  }

  /* ----------------------------- online snapshots ----------------------------- */
  function rebuild(list) {
    const id = G && G.id;
    G = freshGame(); G.id = id || G.id;
    analyze();
    for (const mc of list) {
      const m = findMove(G.info.legal, mc);
      if (!m) break;
      append(m);
    }
  }

  function animFor(m) {
    const a = [{ fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc }];
    if (m.castle) a.push(m.tc === 6 ? { fr: m.tr, fc: 7, tr: m.tr, tc: 5 } : { fr: m.tr, fc: 0, tr: m.tr, tc: 3 });
    return a;
  }

  function applySnapshot(s) {
    const o = online;
    const prev = o.snap;
    o.snap = s;
    o.role = s.you;
    if (accountUser && o.token && (s.you === 'w' || s.you === 'b') && !o.accountLinked) {
      o.accountLinked = true;
      sb.rpc('chess_link_room_account',{p_code:o.code,p_token:o.token}).then(({error})=>{
        if(error){o.accountLinked=false;console.warn('Could not link account to match:',error.message);}
        else refreshRoomProfiles(o);
      });
    }
    if (accountUser && Date.now() - (o.profileRefreshAt || 0) > 5000) {
      o.profileRefreshAt = Date.now();
      refreshRoomProfiles(o);
    }

    o.clock = { w: s.clock.w, b: s.clock.b, running: s.clock.running, turn: s.clock.turn, at: performance.now() };

    if (s.gameNo !== o.gameNo) {
      const isNewGame = o.gameNo !== null;
      o.gameNo = s.gameNo;
      rebuild(s.moves);
      G.id = 'o' + s.gameNo;
      ui.flipped = s.you === 'b';
      ui.view = null; ui.selected = null;
      if (isNewGame) {
        hide('resultModal');
        toast(s.you === 'w' || s.you === 'b' ? `New game – you play ${colName(s.you)}` : 'New game started', 'ok');
        sfx.join();
      }
    } else {
      const n = Math.min(G.moves.length, s.moves.length);
      let i = 0;
      while (i < n && C.sameMove(G.moves[i], s.moves[i])) i++;
      if (i < n) {
        rebuild(s.moves);
      } else if (s.moves.length > G.moves.length) {
        for (let k = G.moves.length; k < s.moves.length; k++) {
          const m = findMove(G.info.legal, s.moves[k]);
          if (!m) { rebuild(s.moves); break; }
          const wasLive = viewingLive();
          append(m);
          if (wasLive) { ui.view = null; ui.anim = animFor(m); }
          ui.selected = null;
          if (k === s.moves.length - 1) sfxForLast();
        }
      }
    }

    // presence / chat cues
    if (prev) {
      const joined = !prev.players[opp(o.role === 'b' ? 'b' : 'w')] && s.players[opp(o.role === 'b' ? 'b' : 'w')];
      if (joined && (o.role === 'w' || o.role === 'b')) { toast('Your opponent joined!', 'ok'); sfx.join(); }
      if (!prev.drawOffer && s.drawOffer && s.drawOffer !== o.role && (o.role === 'w' || o.role === 'b')) toast('Your opponent offers a draw');
    }
    const last = s.chat[s.chat.length - 1];
    if (o.chatCount >= 0 && s.chat.length > o.chatCount && last && last.role !== o.role) sfx.msg();
    render();
    o.chatCount = s.chat.length;
  }

  async function sendMove(m) {
    const o = online;
    try {
      await api('/api/move', { code: o.code, token: o.token, move: C.compact(m) });
      if (G && G.info && G.info.result) await api('/api/action', { code: o.code, token: o.token, type: 'result', result: G.info.result });
    } catch (e) {
      toast(e.message, 'err');
      try {
        const s = await getRoomSnapshot(o.code, o.token);
        if (online === o) { o.gameNo = null; applySnapshot(s); }
      } catch (e2) { /* ignore */ }
    }
  }

  function postAction(type, extra) {
    if (!online) return;
    api('/api/action', Object.assign({ code: online.code, token: online.token, type }, extra || {})).catch(e => toast(e.message, 'err'));
  }

  // optimistic local clock update after our own move
  function clockSwitch(mover) {
    const o = online;
    if (!o.snap || !o.snap.tc.base) return;
    const now = performance.now();
    const c = o.clock;
    if (c.running) { c[mover] = Math.max(0, c[mover] - (now - c.at) + o.snap.tc.inc * 1000); }
    c.running = true;
    c.turn = opp(mover);
    c.at = now;
  }

  /* -------------------------------- making moves ------------------------------ */
  function commit(m, opts = {}) {
    append(m);
    ui.view = null; ui.selected = null;
    if (opts.animate) ui.anim = animFor(m);
    sfxForLast();
    if (mode === 'online') { clockSwitch(m.piece[0]); sendMove(m); }
    render();
    if (mode === 'ai') maybeAI();
  }

  function tryPlay(from, to, opts) {
    if (!canInteract()) return false;
    const ms = G.info.legal.filter(m => m.fr === from[0] && m.fc === from[1] && m.tr === to[0] && m.tc === to[1]);
    if (!ms.length) return false;
    if (ms[0].promo) { askPromotion(ms, opts); return true; }
    commit(ms[0], opts);
    return true;
  }

  function askPromotion(ms, opts) {
    const col = ms[0].piece[0];
    const box = $('promoChoices');
    box.textContent = '';
    for (const t of ['Q', 'R', 'B', 'N']) {
      const b = document.createElement('button');
      b.title = { Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight' }[t];
      const sp = document.createElement('span');
      sp.className = 'pcx ' + col;
      sp.appendChild(pieceImage(col + t, 'promo-sprite'));
      b.appendChild(sp);
      b.onclick = () => { hide('promoModal'); commit(ms.find(m => m.promo === t), opts); };
      box.appendChild(b);
    }
    show('promoModal');
  }

  /* ---------------------------------- computer --------------------------------- */
  function runAI(state, depth) {
    return new Promise(resolve => {
      const fallback = () => setTimeout(() => resolve(C.bestMove(state, depth)), 20);
      try {
        if (!aiWorker) aiWorker = new Worker('/ai-worker.js');
        const id = ++aiReq;
        aiWorker.onmessage = e => { if (e.data.id === id) resolve(e.data.move); };
        aiWorker.onerror = () => { aiWorker = null; fallback(); };
        aiWorker.postMessage({ id, state, depth });
      } catch (e) { fallback(); }
    });
  }

  function maybeAI() {
    if (mode !== 'ai' || resultNow() || cur().turn === cfg.side || ui.aiThinking) return;
    ui.aiThinking = true;
    const token = ++aiToken;
    renderStatus(); renderPlayers();
    const started = Date.now();
    runAI(cur(), cfg.bonusBot === 'shnail' ? 2 : cfg.level).then(mc => {
      const wait = Math.max(0, 450 - (Date.now() - started));
      setTimeout(() => {
        if (token !== aiToken || mode !== 'ai') return;
        ui.aiThinking = false;
        const m = mc && findMove(G.info.legal, mc);
        if (m) {
          if (!viewingLive()) ui.view = null;
          commit(m, { animate: true });
        } else render();
      }, wait);
    });
  }

  function undo() {
    if (mode === 'online' || ui.aiThinking || G.states.length < 2) return;
    popMove();
    if (mode === 'ai' && cur().turn !== cfg.side && G.states.length > 1) popMove();
    ui.view = null; ui.selected = null;
    analyze();
    render();
    maybeAI();
  }

  /* ---------------------------------- rendering --------------------------------- */
  function render() {
    if (!G) return;
    renderBoard();
    renderStatus();
    renderPlayers();
    renderMoves();
    renderSide();
    renderConn();
    tickClocks();

    const res = resultNow();
    if (res && mode === 'ai' && cfg.bonusBot !== 'shnail' && res.type === 'mate' && res.winner === cfg.side && !shnailUnlocked()) {
      store.set(SHNAIL_UNLOCK_KEY, '1');
      refreshBonusBots();
      toast('Bonus bot unlocked: Shnail!', 'ok');
    }
    if (res && mode === 'online' && online && accountUser && online.token && !online.ratingSubmitted) {
      online.ratingSubmitted = true;
      sb.rpc('chess_record_elo_result',{p_code:online.code,p_token:online.token,p_result:res}).then(({data,error})=>{
        if(error){online.ratingSubmitted=false;toast('Rating update failed: '+error.message,'err');}
        else {toast(`Rating updated: ${data?.rating ?? 'saved'} ELO`,'ok');loadAccount();}
      });
    }
    if (res && lastAnnounced !== G.id) {
      lastAnnounced = G.id;
      sfx.end();
      setTimeout(() => { if (resultNow()) showResult(); }, 500);
    }
    if (!res && lastAnnounced === G.id) lastAnnounced = null;
  }

  const sqIndex = (r, c) => (ui.flipped ? 7 - r : r) * 8 + (ui.flipped ? 7 - c : c);

  function renderBoard() {
    const idx = viewIdx();
    const s = G.states[idx];
    const live = idx === G.states.length - 1;
    const lastM = idx > 0 ? G.moves[idx - 1] : null;
    const interact = canInteract();
    const sel = interact ? ui.selected : null;
    const targets = sel ? G.info.legal.filter(m => m.fr === sel[0] && m.fc === sel[1]) : [];
    const checked = (live ? G.info.check : inCheck(s.board, s.turn)) ? kingPos(s.board, s.turn) : null;

    boardEl.textContent = '';
    boardEl.classList.toggle('can-move', interact);
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        const r = ui.flipped ? 7 - i : i, c = ui.flipped ? 7 - j : j;
        const sq = document.createElement('div');
        sq.className = 'sq ' + ((r + c) % 2 ? 'd' : 'l');
        if (lastM && ((lastM.fr === r && lastM.fc === c) || (lastM.tr === r && lastM.tc === c))) sq.classList.add('last');
        if (sel && sel[0] === r && sel[1] === c) sq.classList.add('sel');
        if (checked && checked[0] === r && checked[1] === c) sq.classList.add('check');
        if (j === 0) { const e = document.createElement('span'); e.className = 'co rank'; e.textContent = 8 - r; sq.appendChild(e); }
        if (i === 7) { const e = document.createElement('span'); e.className = 'co file'; e.textContent = C.FILES[c]; sq.appendChild(e); }
        const p = s.board[r][c];
        if (p) {
          sq.classList.add('has-piece');
          const pc = document.createElement('div');
          pc.className = 'pc ' + p[0];
          pc.appendChild(pieceImage(p, 'pc-sprite'));
          if (ui.drag && ui.drag.moved && ui.drag.from[0] === r && ui.drag.from[1] === c) pc.classList.add('dragging');
          sq.appendChild(pc);
        }
        if (prefs.hints) {
          const t = targets.find(m => m.tr === r && m.tc === c);
          if (t) { const h = document.createElement('div'); h.className = 'hint' + (t.capture ? ' cap' : ''); sq.appendChild(h); }
        }
        frag.appendChild(sq);
      }
    }
    boardEl.appendChild(frag);

    if (ui.anim && live) {
      for (const a of ui.anim) {
        const el = boardEl.children[sqIndex(a.tr, a.tc)];
        const pc = el && el.querySelector('.pc');
        if (!pc) continue;
        const dx = (ui.flipped ? 7 - a.fc : a.fc) - (ui.flipped ? 7 - a.tc : a.tc);
        const dy = (ui.flipped ? 7 - a.fr : a.fr) - (ui.flipped ? 7 - a.tr : a.tr);
        pc.style.transform = `translate(${dx * 100}%, ${dy * 100}%)`;
        void pc.offsetWidth;
        pc.classList.add('anim');
        pc.style.transform = '';
      }
    }
    ui.anim = null;
  }

  function resultInfo(res) {
    switch (res.type) {
      case 'mate': return { title: 'Checkmate', text: `${colName(res.winner)} wins`, winner: res.winner };
      case 'resign': return { title: `${colName(opp(res.winner))} resigned`, text: `${colName(res.winner)} wins`, winner: res.winner };
      case 'timeout': return { title: 'Time out', text: `${colName(opp(res.winner))} ran out of time – ${colName(res.winner)} wins`, winner: res.winner };
      case 'aborted': return { title: 'Game aborted', text: 'No result', winner: null };
      default: return { title: 'Draw', text: res.reason || 'Drawn game', winner: null };
    }
  }

  function renderStatus() {
    const card = $('statusCard');
    card.classList.remove('alert', 'mine', 'end');
    let main = '', sub = '';
    const res = resultNow();
    const s = cur();
    const check = G.info.check;
    if (res) {
      const ri = resultInfo(res);
      main = ri.title; sub = ri.text;
      card.classList.add('end');
    } else if (mode === 'online' && !bothSeated()) {
      main = 'Waiting for opponent…';
      sub = myOnlineColor() ? 'Share the invite link to start the game.' : '';
    } else if (mode === 'online') {
      const me = myOnlineColor();
      if (me) {
        const mine = s.turn === me;
        main = mine ? 'Your move' : "Opponent's move";
        sub = check ? (mine ? 'You are in check!' : 'Opponent is in check') : `You are playing ${colName(me)}`;
        if (mine) card.classList.add('mine');
      } else {
        main = `${colName(s.turn)} to move`;
        sub = 'You are watching' + (online.snap.spectators > 1 ? ` with ${online.snap.spectators - 1} other${online.snap.spectators > 2 ? 's' : ''}` : '');
      }
    } else if (mode === 'ai') {
      const opponentName = cfg.bonusBot === 'shnail' ? 'Shnail' : 'Computer';
      if (ui.aiThinking) main = `${opponentName} is thinking…`;
      else { main = s.turn === cfg.side ? 'Your move' : `${opponentName}'s move`; if (s.turn === cfg.side) card.classList.add('mine'); }
      sub = check ? (s.turn === cfg.side ? 'You are in check!' : `${opponentName} is in check`) : '';
    } else {
      main = `${colName(s.turn)} to move`;
      sub = check ? 'Check!' : '';
    }
    if (check && !res) card.classList.add('alert');
    if (!viewingLive()) sub = `Reviewing move ${viewIdx()} of ${G.states.length - 1} – press ▸▸ for the latest`;
    $('statusMain').textContent = main;
    $('statusSub').textContent = sub;
  }

  function playerInfo(col) {
    if (mode === 'online') {
      const p = online.snap && online.snap.players[col];
      const profile = online.playerProfiles && online.playerProfiles[col];
      const avatar = p?.avatar_url || profile?.avatar_url || (online.role === col ? accountProfile?.avatar_url : null) || DEFAULT_AVATAR;
      const isMe = online.role === col;
      return { name: isMe ? currentDisplayName() : (profile?.username || p?.name || 'Waiting…'), avatar, you: isMe, conn: p ? p.connected : false, waiting: !p };
    }
    if (mode === 'ai') {
      if (col === cfg.side) {
        return { name: currentDisplayName(), avatar: accountProfile?.avatar_url || DEFAULT_AVATAR, you: true };
      }
      if (cfg.bonusBot === 'shnail') {
        return { name: 'Shnail', avatar: 'assets/bots/shnailboy.png', you: false, thinking: ui.aiThinking };
      }
      return { name: `Computer · ${LEVELS[cfg.level]}`, avatar: DEFAULT_AVATAR, you: false, thinking: ui.aiThinking };
    }
    return { name: colName(col), avatar: DEFAULT_AVATAR };
  }

  function capturedData(board) {
    const start = { P: 8, N: 2, B: 2, R: 2, Q: 1 };
    const cnt = { w: { P: 0, N: 0, B: 0, R: 0, Q: 0 }, b: { P: 0, N: 0, B: 0, R: 0, Q: 0 } };
    for (const row of board) for (const p of row) if (p && p[1] !== 'K') cnt[p[0]][p[1]]++;
    const lost = col => {
      const arr = []; let value = 0;
      for (const t of ['Q', 'R', 'B', 'N', 'P']) {
        const n = Math.max(0, start[t] - cnt[col][t]);
        for (let i = 0; i < n; i++) { arr.push(t); value += VAL[t]; }
      }
      return { arr, value };
    };
    return { w: lost('w'), b: lost('b') };
  }

  const bottomColor = () => (ui.flipped ? 'b' : 'w');
  const topColor = () => opp(bottomColor());

  function renderPlayers() {
    const cap = capturedData(G.states[viewIdx()].board);
    const res = resultNow();
    for (const [pre, col] of [['top', topColor()], ['bot', bottomColor()]]) {
      const info = playerInfo(col);
      const av = $(pre + 'Avatar');
      av.className = 'avatar ' + col;
      av.textContent = '';
      const avatarImg = document.createElement('img');
      avatarImg.className = 'game-avatar-image';
      avatarImg.src = info.avatar || DEFAULT_AVATAR;
      avatarImg.alt = `${info.name || 'Player'} profile picture`;
      avatarImg.draggable = false;
      avatarImg.onerror = () => { avatarImg.onerror = null; avatarImg.src = DEFAULT_AVATAR; };
      av.appendChild(avatarImg);
      $(pre + 'Name').textContent = info.name;
      $(pre + 'Tag').textContent = info.thinking ? 'thinking…' : (info.you && mode !== 'local' ? 'you' : '');
      const dot = $(pre + 'Dot');
      dot.className = 'pdot' + (mode === 'online' && !info.waiting ? ' show' : '') + (info.conn ? ' on' : '');
      dot.title = info.conn ? 'Connected' : 'Disconnected';
      $(pre + 'Card').classList.toggle('turn', !res && cur().turn === col && (mode !== 'online' || bothSeated()));

      // pieces this player has captured = opponent pieces that are missing
      const mine = cap[opp(col)], theirs = cap[col];
      const box = $(pre + 'Cap');
      box.textContent = '';
      for (const t of mine.arr) {
        const sp = document.createElement('span');
        sp.className = 'cp ' + opp(col);
        sp.appendChild(pieceImage(opp(col) + t, 'captured-sprite'));
        box.appendChild(sp);
      }
      const diff = mine.value - theirs.value;
      if (diff > 0) {
        const a = document.createElement('span');
        a.className = 'adv';
        a.textContent = '+' + Math.round(diff / 100);
        box.appendChild(a);
      }
    }
  }

  function renderMoves() {
    const el = $('moves');
    const idx = viewIdx();
    if (!G.sans.length) {
      el.innerHTML = '<div class="empty">No moves yet</div>';
    } else {
      let h = '';
      const mv = i => `<button class="mv${idx === i + 1 ? ' active' : ''}" data-ply="${i + 1}">${G.sans[i]}</button>`;
      for (let i = 0; i < G.sans.length; i += 2) {
        h += `<div class="row"><span class="num">${i / 2 + 1}.</span>${mv(i)}${i + 1 < G.sans.length ? mv(i + 1) : '<span></span>'}</div>`;
      }
      el.innerHTML = h;
      const active = el.querySelector('.mv.active');
      if (viewingLive()) el.scrollTop = el.scrollHeight;
      else if (active) active.scrollIntoView({ block: 'nearest' });
    }
    const last = G.states.length - 1;
    $('navStart').disabled = idx === 0;
    $('navPrev').disabled = idx === 0;
    $('navNext').disabled = idx === last;
    $('navEnd').disabled = idx === last;
  }

  function renderSide() {
    const res = resultNow();
    const online_ = mode === 'online';
    const player = online_ && myOnlineColor();
    const snap = online_ ? online.snap : null;

    $('barTitle').textContent = online_ ? 'Online game' : mode === 'ai' ? (cfg.bonusBot === 'shnail' ? 'Vs Shnail' : 'Vs computer') : 'Pass & play';
    $('barSub').textContent = online_ ? online.code : mode === 'ai' ? (cfg.bonusBot === 'shnail' ? 'Bonus bot · Mildly smart' : LEVELS[cfg.level]) : '';

    // invite card
    const needInvite = online_ && player && snap && !bothSeated() && !res;
    $('inviteCard').classList.toggle('hidden', !needInvite);
    if (needInvite) {
      const link = location.origin + location.pathname + '?room=' + online.code;
      if ($('inviteLink').value !== link) $('inviteLink').value = link;
      $('inviteCode').textContent = online.code;
      $('shareBtn').classList.toggle('hidden', !navigator.share);
    }

    // draw offer
    const offered = online_ && player && snap && snap.drawOffer && snap.drawOffer !== online.role && !res;
    $('offerBox').classList.toggle('hidden', !offered);

    // action buttons
    const started = online_ && snap && bothSeated();
    $('undoBtn').classList.toggle('hidden', online_);
    $('undoBtn').disabled = ui.aiThinking || G.states.length < 2;
    $('newBtn').classList.toggle('hidden', online_);
    $('drawBtn').classList.toggle('hidden', !(online_ && player));
    $('resignBtn').classList.toggle('hidden', !(online_ && player));
    $('rematchBtn').classList.toggle('hidden', !(online_ && player && res));
    if (online_ && player) {
      const iOffered = snap && snap.drawOffer === online.role;
      $('drawBtn').textContent = iOffered ? 'Draw offered' : 'Offer draw';
      $('drawBtn').disabled = !!res || !started || G.moves.length < 1 || iOffered;
      const abort = G.moves.length < 2;
      $('resignBtn').textContent = resignArmed ? 'Sure?' : (abort ? 'Abort game' : 'Resign');
      $('resignBtn').classList.toggle('confirm', resignArmed);
      $('resignBtn').disabled = !!res || !started;
      if (res) {
        const mine = snap.rematch[online.role], theirs = snap.rematch[opp(online.role)];
        $('rematchBtn').textContent = mine ? 'Rematch requested…' : theirs ? 'Accept rematch' : 'Rematch';
        $('rematchBtn').disabled = !!mine || !bothSeated();
      }
    }

    // chat
    $('chatCard').classList.toggle('hidden', !online_);
    if (online_ && snap) {
      const log = $('chatLog');
      if (log.dataset.n !== String(snap.chat.length) || log.dataset.g !== String(snap.gameNo)) {
        log.dataset.n = snap.chat.length; log.dataset.g = snap.gameNo;
        log.textContent = '';
        if (!snap.chat.length) {
          const n = document.createElement('div'); n.className = 'none'; n.textContent = 'No messages yet'; log.appendChild(n);
        }
        for (const m of snap.chat) {
          const d = document.createElement('div');
          d.className = 'msg' + (m.role === online.role && m.role !== 's' ? ' me' : '');
          const b = document.createElement('b'); b.textContent = m.name;
          const t = document.createElement('span'); t.textContent = m.text;
          d.appendChild(b); d.appendChild(t);
          log.appendChild(d);
        }
        log.scrollTop = log.scrollHeight;
      }
    }
  }

  function renderConn() {
    const d = $('connDot');
    d.classList.toggle('hidden', mode !== 'online');
    d.classList.toggle('ok', !!(online && online.connected));
    d.title = online && online.connected ? 'Connected' : 'Reconnecting…';
  }

  /* ---------------------------------- clocks ---------------------------------- */
  function clockMs(col) {
    const c = online.clock;
    let ms = c[col];
    if (c.running && c.turn === col && !resultNow()) ms -= performance.now() - c.at;
    return Math.max(0, ms);
  }
  function fmtClock(ms) {
    if (ms < 10000) return (ms / 1000).toFixed(1);
    const s = Math.ceil(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function tickClocks() {
    if (!G) return;
    const timed = mode === 'online' && online && online.snap && online.snap.tc.base > 0;
    for (const [pre, col] of [['top', topColor()], ['bot', bottomColor()]]) {
      $(pre + 'Card').classList.toggle('no-clock', !timed);
      if (!timed) continue;
      const ms = clockMs(col);
      const active = online.clock.running && online.clock.turn === col && !resultNow();
      const el = $(pre + 'Clock');
      el.textContent = fmtClock(ms);
      el.classList.toggle('active', active);
      el.classList.toggle('low', (active && ms < 20000) || ms === 0);
    }
  }
  setInterval(tickClocks, 100);

  /* ------------------------------- result modal ------------------------------- */
  function showResult() {
    const res = resultNow();
    if (!res) return;
    const ri = resultInfo(res);
    let icon = '🏁';
    if (mode === 'online' || mode === 'ai') {
      const me = mode === 'ai' ? cfg.side : myOnlineColor();
      if (res.type === 'aborted') icon = '🚫';
      else if (!ri.winner) icon = '🤝';
      else if (me) icon = ri.winner === me ? '🏆' : '💔';
    } else if (!ri.winner) icon = '🤝';
    $('resultIcon').textContent = icon;
    $('resultTitle').textContent = ri.title;
    $('resultText').textContent = ri.text;
    const isOnline = mode === 'online';
    const player = isOnline && myOnlineColor();
    $('resultRematch').classList.toggle('hidden', !player);
    $('resultNew').textContent = isOnline ? 'Home' : 'New game';
    if (player) {
      const mine = online.snap.rematch[online.role];
      $('resultRematch').textContent = mine ? 'Waiting for opponent…' : online.snap.rematch[opp(online.role)] ? 'Accept rematch' : 'Rematch';
      $('resultRematch').disabled = !!mine;
    }
    show('resultModal');
  }

  /* --------------------------------- board input -------------------------------- */
  function sqAt(e) {
    const rect = boardEl.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * 8, y = (e.clientY - rect.top) / rect.height * 8;
    if (x < 0 || x >= 8 || y < 0 || y >= 8) return null;
    let c = Math.floor(x), r = Math.floor(y);
    if (ui.flipped) { c = 7 - c; r = 7 - r; }
    return [r, c];
  }

  boardEl.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button !== 0) return;
    if (!canInteract()) return;
    const sq = sqAt(e);
    if (!sq) return;
    e.preventDefault();
    const [r, c] = sq;
    const s = cur();
    const p = s.board[r][c];
    const sel = ui.selected;
    if (sel && tryPlay(sel, sq, { animate: true })) return;
    if (p && p[0] === s.turn) {
      const was = !!(sel && sel[0] === r && sel[1] === c);
      ui.selected = [r, c];
      ui.drag = { from: [r, c], sx: e.clientX, sy: e.clientY, moved: false, was, ghost: null };
      renderBoard();
      window.addEventListener('pointermove', onDragMove);
      window.addEventListener('pointerup', onDragEnd);
      window.addEventListener('pointercancel', onDragEnd);
    } else {
      ui.selected = null;
      renderBoard();
    }
  });

  function onDragMove(e) {
    const d = ui.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 5) {
      d.moved = true;
      const p = cur().board[d.from[0]][d.from[1]];
      const size = boardEl.getBoundingClientRect().width / 8;
      const g = document.createElement('div');
      g.className = 'ghost ' + p[0];
      g.appendChild(pieceImage(p, 'ghost-sprite'));
      g.style.width = g.style.height = size + 'px';
      document.body.appendChild(g);
      d.ghost = g;
      const src = boardEl.children[sqIndex(d.from[0], d.from[1])].querySelector('.pc');
      if (src) src.classList.add('dragging');
    }
    if (d.ghost) { d.ghost.style.left = e.clientX + 'px'; d.ghost.style.top = e.clientY + 'px'; }
  }

  function onDragEnd(e) {
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragEnd);
    window.removeEventListener('pointercancel', onDragEnd);
    const d = ui.drag;
    ui.drag = null;
    if (!d) return;
    if (d.ghost) d.ghost.remove();
    if (d.moved && e.type === 'pointerup') {
      const to = sqAt(e);
      if (to && !(to[0] === d.from[0] && to[1] === d.from[1]) && tryPlay(d.from, to, { animate: false })) return;
    } else if (!d.moved && d.was) {
      ui.selected = null;
    }
    renderBoard();
  }

  /* --------------------------------- controls --------------------------------- */
  function initSeg(id) {
    const seg = $(id);
    seg.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      seg.dataset.value = b.dataset.value;
      seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    });
  }
  ['onlineColor', 'aiLevel', 'aiColor'].forEach(initSeg);

  refreshDisplayName();
  refreshBonusBots();
  $('shnailBotBtn').addEventListener('click', startShnailBot);
  $('createBtn').addEventListener('click', createOnline);
  $('joinBtn').addEventListener('click', () => joinOnline($('joinCode').value, false));
  $('joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') joinOnline($('joinCode').value, false); });
  $('joinCode').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  $('aiBtn').addEventListener('click', () => startAI(false));
  $('localBtn').addEventListener('click', startLocal);
  $('resumeBtn').addEventListener('click', () => joinOnline(store.get('chess.last'), false));

  $('homeBtn').addEventListener('click', () => goHome());
  $('flipBtn').addEventListener('click', () => { ui.flipped = !ui.flipped; render(); });
  $('undoBtn').addEventListener('click', undo);
  $('newBtn').addEventListener('click', () => { if (mode === 'ai') { if (cfg.bonusBot === 'shnail') startShnailBot(true); else startAI(true); } else startLocal(); });
  $('drawBtn').addEventListener('click', () => postAction('draw-offer'));
  $('acceptDraw').addEventListener('click', () => postAction('draw-accept'));
  $('declineDraw').addEventListener('click', () => postAction('draw-decline'));
  $('rematchBtn').addEventListener('click', () => postAction('rematch'));
  $('resignBtn').addEventListener('click', () => {
    if (!resignArmed) {
      resignArmed = true; renderSide();
      clearTimeout(resignTimer);
      resignTimer = setTimeout(() => { resignArmed = false; if (G) renderSide(); }, 3000);
      return;
    }
    resignArmed = false;
    postAction(G.moves.length < 2 ? 'abort' : 'resign');
    renderSide();
  });

  $('navStart').addEventListener('click', () => setView(0));
  $('navPrev').addEventListener('click', () => setView(viewIdx() - 1));
  $('navNext').addEventListener('click', () => setView(viewIdx() + 1));
  $('navEnd').addEventListener('click', () => setView(G.states.length - 1));
  $('moves').addEventListener('click', e => {
    const b = e.target.closest('.mv');
    if (b) setView(+b.dataset.ply);
  });

  $('copyBtn').addEventListener('click', async () => {
    const link = $('inviteLink').value;
    try { await navigator.clipboard.writeText(link); }
    catch (e) { $('inviteLink').select(); document.execCommand('copy'); }
    toast('Invite link copied', 'ok');
  });
  $('inviteLink').addEventListener('focus', e => e.target.select());
  $('shareBtn').addEventListener('click', () => {
    navigator.share({ title: 'Play chess with me', text: 'Join my chess game!', url: $('inviteLink').value }).catch(() => {});
  });

  $('chatForm').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('chatInput').value.trim();
    if (!v) return;
    postAction('chat', { text: v });
    $('chatInput').value = '';
  });

  $('resultClose').addEventListener('click', () => hide('resultModal'));
  $('resultNew').addEventListener('click', () => {
    hide('resultModal');
    if (mode === 'online') goHome();
    else if (mode === 'ai') { if (cfg.bonusBot === 'shnail') startShnailBot(true); else startAI(true); }
    else startLocal();
  });
  $('resultRematch').addEventListener('click', () => { postAction('rematch'); $('resultRematch').disabled = true; $('resultRematch').textContent = 'Waiting for opponent…'; });
  $('promoModal').addEventListener('click', e => { if (e.target.id === 'promoModal') hide('promoModal'); });
  $('resultModal').addEventListener('click', e => { if (e.target.id === 'resultModal') hide('resultModal'); });

  // settings
  function syncSettingsUi() {
    $('optSound').checked = prefs.sound;
    $('optHints').checked = prefs.hints;
    document.querySelectorAll('#themeSwatches button').forEach(b => b.classList.toggle('on', b.dataset.theme === prefs.theme));
  }
  $('settingsBtn').addEventListener('click', () => { syncSettingsUi(); show('settingsModal'); });
  $('settingsClose').addEventListener('click', () => hide('settingsModal'));
  $('settingsModal').addEventListener('click', e => { if (e.target.id === 'settingsModal') hide('settingsModal'); });
  $('themeSwatches').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    prefs.theme = b.dataset.theme; savePrefs(); syncSettingsUi();
  });
  $('optSound').addEventListener('change', e => { prefs.sound = e.target.checked; savePrefs(); if (prefs.sound) sfx.move(); });
  $('optHints').addEventListener('change', e => { prefs.hints = e.target.checked; savePrefs(); if (G) renderBoard(); });

  // keyboard
  document.addEventListener('keydown', e => {
    if (!G || $('game').classList.contains('hidden')) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === 'Escape') {
      hide('promoModal'); hide('settingsModal'); hide('resultModal');
      ui.selected = null; renderBoard();
    } else if (e.key === 'ArrowLeft') { e.preventDefault(); setView(viewIdx() - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); setView(viewIdx() + 1); }
    else if (e.key === 'ArrowUp' || e.key === 'Home') { e.preventDefault(); setView(0); }
    else if (e.key === 'ArrowDown' || e.key === 'End') { e.preventDefault(); setView(G.states.length - 1); }
    else if (e.key === 'f' || e.key === 'F') { ui.flipped = !ui.flipped; render(); }
  });

  /* ---------------------------------- routing ---------------------------------- */
  function route() {
    const codeParam = new URLSearchParams(location.search).get('room');
    if (codeParam && /^[A-Za-z0-9]{5}$/.test(codeParam)) {
      const code = codeParam.toUpperCase();
      if (!(mode === 'online' && online && online.code === code)) joinOnline(code, true);
    } else if (mode) {
      goHome(true);
    } else {
      showScreen('home');
      refreshResume();
    }
  }
  window.addEventListener('popstate', route);
  route();
})();
