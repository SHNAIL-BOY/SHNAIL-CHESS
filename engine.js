/* =========================================================
   Chess engine – shared by the browser and the Node server.
   Board: board[r][c], r = 0 is rank 8 (top), c = 0 is file a.
   Pieces: 'wK', 'bP', ... (colour + type)
   ========================================================= */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Chess = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FILES = 'abcdefgh';
  const VAL = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };
  const opp = c => (c === 'w' ? 'b' : 'w');
  const inb = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

  const KN = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
  const KG = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
  const RD = [[-1,0],[1,0],[0,-1],[0,1]];
  const BD = [[-1,-1],[-1,1],[1,-1],[1,1]];

  function initialState() {
    const back = ['R','N','B','Q','K','B','N','R'];
    const board = Array.from({ length: 8 }, () => Array(8).fill(null));
    for (let c = 0; c < 8; c++) {
      board[0][c] = 'b' + back[c];
      board[1][c] = 'bP';
      board[6][c] = 'wP';
      board[7][c] = 'w' + back[c];
    }
    return { board, turn: 'w', castling: { wK: true, wQ: true, bK: true, bQ: true }, ep: null, half: 0, full: 1 };
  }

  function cloneState(s) {
    return {
      board: s.board.map(r => r.slice()),
      turn: s.turn,
      castling: { ...s.castling },
      ep: s.ep ? [...s.ep] : null,
      half: s.half,
      full: s.full,
    };
  }

  function attacked(b, r, c, by) {
    const pr = by === 'w' ? r + 1 : r - 1;
    for (const dc of [-1, 1]) {
      if (inb(pr, c + dc) && b[pr][c + dc] === by + 'P') return true;
    }
    for (const [dr, dc] of KN) {
      const rr = r + dr, cc = c + dc;
      if (inb(rr, cc) && b[rr][cc] === by + 'N') return true;
    }
    for (const [dr, dc] of KG) {
      const rr = r + dr, cc = c + dc;
      if (inb(rr, cc) && b[rr][cc] === by + 'K') return true;
    }
    for (const [dr, dc] of RD) {
      let rr = r + dr, cc = c + dc;
      while (inb(rr, cc)) {
        const q = b[rr][cc];
        if (q) { if (q[0] === by && (q[1] === 'R' || q[1] === 'Q')) return true; break; }
        rr += dr; cc += dc;
      }
    }
    for (const [dr, dc] of BD) {
      let rr = r + dr, cc = c + dc;
      while (inb(rr, cc)) {
        const q = b[rr][cc];
        if (q) { if (q[0] === by && (q[1] === 'B' || q[1] === 'Q')) return true; break; }
        rr += dr; cc += dc;
      }
    }
    return false;
  }

  function kingPos(b, col) {
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (b[r][c] === col + 'K') return [r, c];
    return null;
  }

  function inCheck(b, col) {
    const k = kingPos(b, col);
    return k ? attacked(b, k[0], k[1], opp(col)) : false;
  }

  function pseudo(s, r, c, list) {
    const b = s.board, p = b[r][c], col = p[0], t = p[1];
    const add = (tr, tc, extra) => list.push({ fr: r, fc: c, tr, tc, piece: p, ...extra });

    if (t === 'P') {
      const d = col === 'w' ? -1 : 1, start = col === 'w' ? 6 : 1, last = col === 'w' ? 0 : 7;
      const push = (tr, tc, extra) => {
        if (tr === last) for (const pr of ['Q', 'R', 'B', 'N']) add(tr, tc, { ...extra, promo: pr });
        else add(tr, tc, extra);
      };
      if (inb(r + d, c) && !b[r + d][c]) {
        push(r + d, c, {});
        if (r === start && !b[r + 2 * d][c]) add(r + 2 * d, c, { double: true });
      }
      for (const dc of [-1, 1]) {
        const tr = r + d, tc = c + dc;
        if (!inb(tr, tc)) continue;
        const q = b[tr][tc];
        if (q && q[0] !== col) push(tr, tc, { capture: q });
        else if (!q && s.ep && s.ep[0] === tr && s.ep[1] === tc) add(tr, tc, { capture: opp(col) + 'P', enpassant: true });
      }
      return;
    }

    if (t === 'N' || t === 'K') {
      for (const [dr, dc] of (t === 'N' ? KN : KG)) {
        const tr = r + dr, tc = c + dc;
        if (!inb(tr, tc)) continue;
        const q = b[tr][tc];
        if (!q) add(tr, tc, {});
        else if (q[0] !== col) add(tr, tc, { capture: q });
      }
      if (t === 'K') {
        const row = col === 'w' ? 7 : 0, en = opp(col);
        if (r === row && c === 4 && !attacked(b, row, 4, en)) {
          if (s.castling[col + 'K'] && !b[row][5] && !b[row][6] && b[row][7] === col + 'R' &&
              !attacked(b, row, 5, en) && !attacked(b, row, 6, en)) add(row, 6, { castle: true });
          if (s.castling[col + 'Q'] && !b[row][1] && !b[row][2] && !b[row][3] && b[row][0] === col + 'R' &&
              !attacked(b, row, 3, en) && !attacked(b, row, 2, en)) add(row, 2, { castle: true });
        }
      }
      return;
    }

    const dirs = t === 'R' ? RD : t === 'B' ? BD : RD.concat(BD);
    for (const [dr, dc] of dirs) {
      let rr = r + dr, cc = c + dc;
      while (inb(rr, cc)) {
        const q = b[rr][cc];
        if (!q) add(rr, cc, {});
        else { if (q[0] !== col) add(rr, cc, { capture: q }); break; }
        rr += dr; cc += dc;
      }
    }
  }

  function legalMoves(s, color = s.turn) {
    const b = s.board, out = [];
    const kp = kingPos(b, color);
    const en = opp(color);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p || p[0] !== color) continue;
        const list = [];
        pseudo(s, r, c, list);
        for (const m of list) {
          const saved = b[m.tr][m.tc];
          let epSaved = null;
          b[m.fr][m.fc] = null;
          if (m.enpassant) { epSaved = b[m.fr][m.tc]; b[m.fr][m.tc] = null; }
          b[m.tr][m.tc] = p;
          const k = p[1] === 'K' ? [m.tr, m.tc] : kp;
          const ok = !k || !attacked(b, k[0], k[1], en);
          b[m.tr][m.tc] = saved;
          b[m.fr][m.fc] = p;
          if (m.enpassant) b[m.fr][m.tc] = epSaved;
          if (ok) out.push(m);
        }
      }
    }
    return out;
  }

  function applyMove(s, m) {
    const n = cloneState(s), b = n.board, p = m.piece, col = p[0], t = p[1];
    b[m.fr][m.fc] = null;
    if (m.enpassant) b[m.fr][m.tc] = null;
    b[m.tr][m.tc] = m.promo ? col + m.promo : p;
    if (m.castle) {
      const row = m.tr;
      if (m.tc === 6) { b[row][5] = b[row][7]; b[row][7] = null; }
      else { b[row][3] = b[row][0]; b[row][0] = null; }
    }
    if (t === 'K') { n.castling[col + 'K'] = false; n.castling[col + 'Q'] = false; }
    const corner = (r, c) => {
      if (r === 7 && c === 0) n.castling.wQ = false;
      if (r === 7 && c === 7) n.castling.wK = false;
      if (r === 0 && c === 0) n.castling.bQ = false;
      if (r === 0 && c === 7) n.castling.bK = false;
    };
    corner(m.fr, m.fc); corner(m.tr, m.tc);
    n.ep = m.double ? [(m.fr + m.tr) / 2, m.fc] : null;
    n.half = (t === 'P' || m.capture) ? 0 : s.half + 1;
    if (col === 'b') n.full++;
    n.turn = opp(col);
    return n;
  }

  function positionKey(s) {
    const cs = ['wK', 'wQ', 'bK', 'bQ'].filter(k => s.castling[k]).join('');
    return s.board.map(r => r.map(x => x || '-').join('')).join('/') + ' ' + s.turn + cs + (s.ep ? s.ep.join('') : '');
  }

  function insufficient(b) {
    const minors = [];
    for (const row of b) for (const p of row) {
      if (!p || p[1] === 'K') continue;
      if (p[1] === 'B' || p[1] === 'N') minors.push(p); else return false;
    }
    return minors.length <= 1;
  }

  // null while the game goes on, otherwise a result object
  function gameResult(s, legal, check, keys) {
    if (!legal.length) return check ? { type: 'mate', winner: opp(s.turn) } : { type: 'draw', reason: 'Stalemate' };
    if (insufficient(s.board)) return { type: 'draw', reason: 'Insufficient material' };
    if (s.half >= 100) return { type: 'draw', reason: 'Fifty-move rule' };
    const k = keys[keys.length - 1];
    let n = 0;
    for (let i = 0; i < keys.length; i++) if (keys[i] === k) n++;
    if (n >= 3) return { type: 'draw', reason: 'Threefold repetition' };
    return null;
  }

  function sanBase(m, legal) {
    if (m.castle) return m.tc === 6 ? 'O-O' : 'O-O-O';
    const t = m.piece[1], dest = FILES[m.tc] + (8 - m.tr);
    let out = '';
    if (t === 'P') {
      if (m.capture) out += FILES[m.fc] + 'x';
      out += dest;
      if (m.promo) out += '=' + m.promo;
      return out;
    }
    out += t;
    const others = legal.filter(x => x !== m && x.piece === m.piece && x.tr === m.tr && x.tc === m.tc);
    if (others.length) {
      const sameFile = others.some(x => x.fc === m.fc);
      const sameRank = others.some(x => x.fr === m.fr);
      if (!sameFile) out += FILES[m.fc];
      else if (!sameRank) out += (8 - m.fr);
      else out += FILES[m.fc] + (8 - m.fr);
    }
    if (m.capture) out += 'x';
    return out + dest;
  }

  // Apply a move and produce its full SAN (with + / #)
  function playMove(s, m, legal) {
    const ns = applyMove(s, m);
    let san = sanBase(m, legal || legalMoves(s));
    if (inCheck(ns.board, ns.turn)) san += legalMoves(ns).length ? '+' : '#';
    return { state: ns, san };
  }

  // Compact form used on the wire
  const compact = m => (m.promo ? { fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc, promo: m.promo } : { fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc });
  const sameMove = (a, b) => a.fr === b.fr && a.fc === b.fc && a.tr === b.tr && a.tc === b.tc && (a.promo || null) === (b.promo || null);
  const findMove = (legal, mc) => legal.find(x => sameMove(x, mc)) || null;

  /* ---------------------- Computer player ---------------------- */
  function pieceSquareValue(t, col, r, c) {
    const adv = col === 'w' ? 7 - r : r;
    const cd = Math.max(Math.abs(r - 3.5), Math.abs(c - 3.5));
    switch (t) {
      case 'P': return adv * 6 + (cd < 1.5 ? 12 : 0);
      case 'N': return (3.5 - cd) * 10 - (adv === 0 ? 8 : 0);
      case 'B': return (3.5 - cd) * 6 - (adv === 0 ? 6 : 0);
      case 'R': return (adv === 6 ? 15 : 0);
      case 'Q': return (3.5 - cd) * 2;
      case 'K': return Math.abs(c - 3.5) * 8 - adv * 12;
    }
    return 0;
  }

  function evaluate(s) {
    let score = 0;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = s.board[r][c];
      if (!p) continue;
      const v = VAL[p[1]] + pieceSquareValue(p[1], p[0], r, c);
      score += p[0] === 'w' ? v : -v;
    }
    return score;
  }

  function orderMoves(ms) {
    const sc = m => (m.capture ? 10 * VAL[m.capture[1]] - VAL[m.piece[1]] / 10 : 0) + (m.promo ? 800 : 0);
    return ms.sort((a, b) => sc(b) - sc(a));
  }

  function quiesce(s, a, b, qd) {
    const stand = evaluate(s) * (s.turn === 'w' ? 1 : -1);
    if (stand >= b) return b;
    if (qd === 0) return Math.max(stand, a);
    if (stand > a) a = stand;
    const caps = orderMoves(legalMoves(s).filter(m => m.capture || m.promo));
    for (const m of caps) {
      const v = -quiesce(applyMove(s, m), -b, -a, qd - 1);
      if (v >= b) return b;
      if (v > a) a = v;
    }
    return a;
  }

  function negamax(s, d, a, b, ply) {
    if (d === 0) return quiesce(s, a, b, 3);
    const ms = orderMoves(legalMoves(s));
    if (!ms.length) return inCheck(s.board, s.turn) ? -100000 + ply : 0;
    for (const m of ms) {
      const v = -negamax(applyMove(s, m), d - 1, -b, -a, ply + 1);
      if (v >= b) return b;
      if (v > a) a = v;
    }
    return a;
  }

  function bestMove(s, depth) {
    const ms = orderMoves(legalMoves(s));
    if (!ms.length) return null;
    const noise = depth === 1 ? 60 : 8;
    let best = null, bv = -Infinity;
    for (const m of ms) {
      const alpha = depth > 1 && bv > -Infinity ? bv - 20 : -Infinity;
      const v = -negamax(applyMove(s, m), depth - 1, -Infinity, -alpha, 1) + Math.random() * noise;
      if (v > bv) { bv = v; best = m; }
    }
    return best ? compact(best) : null;
  }

  return {
    FILES, VAL, opp, initialState, cloneState, attacked, kingPos, inCheck, legalMoves, applyMove,
    positionKey, insufficient, gameResult, sanBase, playMove, compact, sameMove, findMove, evaluate, bestMove,
  };
});
