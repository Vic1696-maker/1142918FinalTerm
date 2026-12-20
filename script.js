/* ============================================================================
 * 1142918FinalTerm - 寒霜峽谷九路圍棋 (3D Low-Poly Ice Valley 9x9 Go)
 * 效能優化版：
 * 1. Web Worker 背景執行緒 AI（含分時段非同步備援），徹底消除落子卡頓
 * 2. 共用 3D 幾何體 / 材質快取與啟動著色器預編譯，保持穩定 60fps
 * 3. Web Audio API 程序化音效系統 + BGM 管理（左上獨立視角與音訊控制）
 * 4. 完整九路圍棋規則 + 高棋力 MCTS AI + PLAYER/BOSS 電影感運鏡與終局大招
 * ========================================================================== */

(function () {
  "use strict";

  const BOARD_SIZE = 9;
  const TOTAL_CELLS = BOARD_SIZE * BOARD_SIZE;
  const EMPTY = 0;
  const BLACK = 1; // 玩家：冰原騎士
  const WHITE = 2; // 電腦：寒霜魔王
  const KOMI = 5.5;

  // 預計算 9x9 鄰點與斜點表
  const NEIGHBORS = new Array(TOTAL_CELLS);
  const DIAGONALS = new Array(TOTAL_CELLS);
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const idx = r * BOARD_SIZE + c;
      const nb = [];
      if (r > 0) nb.push(idx - BOARD_SIZE);
      if (r < BOARD_SIZE - 1) nb.push(idx + BOARD_SIZE);
      if (c > 0) nb.push(idx - 1);
      if (c < BOARD_SIZE - 1) nb.push(idx + 1);
      NEIGHBORS[idx] = nb;

      const dg = [];
      if (r > 0 && c > 0) dg.push(idx - BOARD_SIZE - 1);
      if (r > 0 && c < BOARD_SIZE - 1) dg.push(idx - BOARD_SIZE + 1);
      if (r < BOARD_SIZE - 1 && c > 0) dg.push(idx + BOARD_SIZE - 1);
      if (r < BOARD_SIZE - 1 && c < BOARD_SIZE - 1) dg.push(idx + BOARD_SIZE + 1);
      DIAGONALS[idx] = dg;
    }
  }

  /* ==========================================================================
   * 一、Web Audio API 程序化音效引擎 + BGM 管理
   * ======================================================================== */
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.sfxEnabled = true;
      this.bgmEnabled = true;
      this.bgmEl = document.getElementById("bgm-audio");
      if (this.bgmEl) {
        this.bgmEl.volume = 0.35;
        this.bgmEl.loop = true;
        this.bgmEl.addEventListener("ended", () => {
          if (this.bgmEnabled) {
            this.bgmEl.currentTime = 0;
            this.bgmEl.play().catch(() => {});
          }
        });
      }
    }

    ensureContext() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    }

    playBGM() {
      if (!this.bgmEnabled || !this.bgmEl) return;
      this.bgmEl.play().catch(() => {});
    }

    toggleBGM() {
      this.bgmEnabled = !this.bgmEnabled;
      if (this.bgmEnabled) {
        this.playBGM();
      } else if (this.bgmEl) {
        this.bgmEl.pause();
      }
      return this.bgmEnabled;
    }

    setBGMVolume(vol) {
      if (this.bgmEl) this.bgmEl.volume = vol;
    }

    toggleSFX() {
      this.sfxEnabled = !this.sfxEnabled;
      return this.sfxEnabled;
    }

    playCharacterIntro(isBoss) {
      if (!this.sfxEnabled) return;
      this.ensureContext();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = isBoss ? "sawtooth" : "triangle";

      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(isBoss ? 520 : 1200, now);

      osc.frequency.setValueAtTime(isBoss ? 110 : 260, now);
      osc.frequency.exponentialRampToValueAtTime(isBoss ? 68 : 390, now + 0.45);
      gain.gain.setValueAtTime(0.01, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.58);
    }

    playStonePlace(isPlayer) {
      if (!this.sfxEnabled) return;
      this.ensureContext();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "triangle";
      const baseFreq = isPlayer ? 295 : 235;
      osc.frequency.setValueAtTime(baseFreq * 1.9, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.45, now + 0.085);
      gain.gain.setValueAtTime(0.36, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);

      const chime = this.ctx.createOscillator();
      const chimeGain = this.ctx.createGain();
      chime.type = "sine";
      chime.frequency.setValueAtTime(isPlayer ? 1320 : 980, now);
      chime.frequency.exponentialRampToValueAtTime(isPlayer ? 1760 : 780, now + 0.12);
      chimeGain.gain.setValueAtTime(0.1, now);
      chimeGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      chime.connect(chimeGain);
      chimeGain.connect(this.ctx.destination);
      chime.start(now);
      chime.stop(now + 0.15);
    }

    playCapture(count) {
      if (!this.sfxEnabled) return;
      this.ensureContext();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const notes = [660, 880, 1175, 1568];
      const steps = Math.min(4, Math.max(2, count + 1));
      for (let i = 0; i < steps; i++) {
        const t = now + i * 0.075;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(notes[i], t);
        osc.frequency.exponentialRampToValueAtTime(notes[i] * 1.35, t + 0.16);
        gain.gain.setValueAtTime(0.16, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + 0.2);
      }
    }

    playBoardEmerge() {
      if (!this.sfxEnabled) return;
      this.ensureContext();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sawtooth";
      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(140, now);
      filter.frequency.exponentialRampToValueAtTime(640, now + 1.05);

      osc.frequency.setValueAtTime(62, now);
      osc.frequency.linearRampToValueAtTime(112, now + 1.15);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.32);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.3);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 1.35);
    }

    playJumpLand() {
      if (!this.sfxEnabled) return;
      this.ensureContext();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(155, now);
      osc.frequency.exponentialRampToValueAtTime(38, now + 0.22);
      gain.gain.setValueAtTime(0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    }

    playUltimateSkill(isPlayerWin) {
      if (!this.sfxEnabled) return;
      this.ensureContext();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;

      const charge = this.ctx.createOscillator();
      const cGain = this.ctx.createGain();
      charge.type = "sawtooth";
      const cFilter = this.ctx.createBiquadFilter();
      cFilter.type = "bandpass";
      cFilter.frequency.setValueAtTime(280, now);
      cFilter.frequency.exponentialRampToValueAtTime(1600, now + 0.75);

      charge.frequency.setValueAtTime(isPlayerWin ? 180 : 120, now);
      charge.frequency.exponentialRampToValueAtTime(isPlayerWin ? 720 : 440, now + 0.75);
      cGain.gain.setValueAtTime(0.02, now);
      cGain.gain.linearRampToValueAtTime(0.2, now + 0.7);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
      charge.connect(cFilter);
      cFilter.connect(cGain);
      cGain.connect(this.ctx.destination);
      charge.start(now);
      charge.stop(now + 0.92);

      const blastTime = now + 0.72;
      const boom = this.ctx.createOscillator();
      const bGain = this.ctx.createGain();
      boom.type = "triangle";
      boom.frequency.setValueAtTime(190, blastTime);
      boom.frequency.exponentialRampToValueAtTime(32, blastTime + 0.65);
      bGain.gain.setValueAtTime(0.45, blastTime);
      bGain.gain.exponentialRampToValueAtTime(0.001, blastTime + 0.7);
      boom.connect(bGain);
      bGain.connect(this.ctx.destination);
      boom.start(blastTime);
      boom.stop(blastTime + 0.72);

      const bufferSize = this.ctx.sampleRate * 0.65;
      const noiseBuf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
      const noise = this.ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const nFilter = this.ctx.createBiquadFilter();
      nFilter.type = "lowpass";
      nFilter.frequency.setValueAtTime(2200, blastTime);
      nFilter.frequency.exponentialRampToValueAtTime(220, blastTime + 0.6);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.3, blastTime);
      nGain.gain.exponentialRampToValueAtTime(0.001, blastTime + 0.62);
      noise.connect(nFilter);
      nFilter.connect(nGain);
      nGain.connect(this.ctx.destination);
      noise.start(blastTime);
    }

    playError() {
      if (!this.sfxEnabled) return;
      this.ensureContext();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.setValueAtTime(125, now + 0.08);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    }
  }

  /* ==========================================================================
   * 二、九路圍棋規則與高棋力 MCTS + 戰術 AI 引擎（支援 Web Worker 與分時備援）
   * ======================================================================== */
  function boardToHash(board) {
    let s = "";
    for (let i = 0; i < TOTAL_CELLS; i++) s += board[i];
    return s;
  }

  function getGroupAndLiberties(board, startIdx) {
    const color = board[startIdx];
    const stones = [startIdx];
    const visited = new Uint8Array(TOTAL_CELLS);
    const libMark = new Uint8Array(TOTAL_CELLS);
    visited[startIdx] = 1;
    let liberties = 0;
    let head = 0;

    while (head < stones.length) {
      const cur = stones[head++];
      const nbs = NEIGHBORS[cur];
      for (let i = 0; i < nbs.length; i++) {
        const nb = nbs[i];
        const v = board[nb];
        if (v === EMPTY) {
          if (!libMark[nb]) {
            libMark[nb] = 1;
            liberties++;
          }
        } else if (v === color && !visited[nb]) {
          visited[nb] = 1;
          stones.push(nb);
        }
      }
    }
    return { stones, liberties };
  }

  function tryPlayMove(board, idx, color, koIdx, superkoSet) {
    if (idx < 0 || idx >= TOTAL_CELLS || board[idx] !== EMPTY || idx === koIdx) {
      return { legal: false, reason: "此處不可落子" };
    }

    const nextBoard = new Int8Array(board);
    nextBoard[idx] = color;
    const opp = color === BLACK ? WHITE : BLACK;
    const captured = [];
    const checkedOpp = new Uint8Array(TOTAL_CELLS);

    const nbs = NEIGHBORS[idx];
    for (let i = 0; i < nbs.length; i++) {
      const nb = nbs[i];
      if (nextBoard[nb] === opp && !checkedOpp[nb]) {
        const grp = getGroupAndLiberties(nextBoard, nb);
        for (let k = 0; k < grp.stones.length; k++) checkedOpp[grp.stones[k]] = 1;
        if (grp.liberties === 0) {
          for (let k = 0; k < grp.stones.length; k++) {
            nextBoard[grp.stones[k]] = EMPTY;
            captured.push(grp.stones[k]);
          }
        }
      }
    }

    const selfGrp = getGroupAndLiberties(nextBoard, idx);
    if (selfGrp.liberties === 0) {
      return { legal: false, reason: "禁著點（不可自殺）" };
    }

    if (superkoSet) {
      const hash = boardToHash(nextBoard);
      if (superkoSet.has(hash)) {
        return { legal: false, reason: "打劫禁著（全局同形禁止）" };
      }
    }

    let nextKo = -1;
    if (captured.length === 1 && selfGrp.stones.length === 1 && selfGrp.liberties === 1) {
      nextKo = captured[0];
    }

    return {
      legal: true,
      board: nextBoard,
      captured,
      nextKo,
      selfLiberties: selfGrp.liberties,
      selfSize: selfGrp.stones.length
    };
  }

  function isTrueEye(board, idx, color) {
    if (board[idx] !== EMPTY) return false;
    const nbs = NEIGHBORS[idx];
    for (let i = 0; i < nbs.length; i++) {
      if (board[nbs[i]] !== color) return false;
    }
    const dgs = DIAGONALS[idx];
    const opp = color === BLACK ? WHITE : BLACK;
    let oppDiag = 0;
    for (let i = 0; i < dgs.length; i++) {
      if (board[dgs[i]] === opp) oppDiag++;
    }
    return dgs.length < 4 ? oppDiag === 0 : oppDiag <= 1;
  }

  function computeChineseScore(board) {
    let blackScore = 0;
    let whiteScore = KOMI;
    let blackStones = 0;
    let whiteStones = 0;
    let blackTerr = 0;
    let whiteTerr = 0;

    const visited = new Uint8Array(TOTAL_CELLS);
    for (let i = 0; i < TOTAL_CELLS; i++) {
      if (board[i] === BLACK) {
        blackStones++;
        blackScore++;
      } else if (board[i] === WHITE) {
        whiteStones++;
        whiteScore++;
      } else if (!visited[i]) {
        const queue = [i];
        visited[i] = 1;
        let head = 0;
        let touchesBlack = false;
        let touchesWhite = false;
        while (head < queue.length) {
          const cur = queue[head++];
          const nbs = NEIGHBORS[cur];
          for (let k = 0; k < nbs.length; k++) {
            const nb = nbs[k];
            const v = board[nb];
            if (v === EMPTY) {
              if (!visited[nb]) {
                visited[nb] = 1;
                queue.push(nb);
              }
            } else if (v === BLACK) {
              touchesBlack = true;
            } else if (v === WHITE) {
              touchesWhite = true;
            }
          }
        }
        if (touchesBlack && !touchesWhite) {
          blackTerr += queue.length;
          blackScore += queue.length;
        } else if (touchesWhite && !touchesBlack) {
          whiteTerr += queue.length;
          whiteScore += queue.length;
        }
      }
    }

    return {
      blackScore,
      whiteScore,
      blackStones,
      whiteStones,
      blackTerr,
      whiteTerr,
      winner: blackScore > whiteScore ? BLACK : WHITE
    };
  }

  class StrongGoAI {
    scoreCandidate(board, idx, color, koIdx, lastMove, moveCount, superkoSet) {
      if (isTrueEye(board, idx, color)) return -999;

      const res = tryPlayMove(board, idx, color, koIdx, superkoSet);
      if (!res.legal) return -9999;

      const opp = color === BLACK ? WHITE : BLACK;
      let score = 0;

      if (res.captured.length > 0) {
        score += 36 + res.captured.length * 24;
      }

      const nbs = NEIGHBORS[idx];
      let savedAtariSize = 0;
      let putOppInAtari = 0;
      let adjOwn = 0;
      let adjOpp = 0;

      const seenOwn = new Uint8Array(TOTAL_CELLS);
      const seenOpp = new Uint8Array(TOTAL_CELLS);
      for (let i = 0; i < nbs.length; i++) {
        const nb = nbs[i];
        if (board[nb] === color) {
          adjOwn++;
          if (!seenOwn[nb]) {
            const oldGrp = getGroupAndLiberties(board, nb);
            for (let k = 0; k < oldGrp.stones.length; k++) seenOwn[oldGrp.stones[k]] = 1;
            if (oldGrp.liberties === 1 && res.selfLiberties >= 2) {
              savedAtariSize += oldGrp.stones.length;
            }
          }
        } else if (board[nb] === opp) {
          adjOpp++;
          if (!seenOpp[nb] && res.board[nb] === opp) {
            const newOppGrp = getGroupAndLiberties(res.board, nb);
            for (let k = 0; k < newOppGrp.stones.length; k++) seenOpp[newOppGrp.stones[k]] = 1;
            if (newOppGrp.liberties === 1) {
              putOppInAtari += newOppGrp.stones.length;
            }
          }
        }
      }

      if (savedAtariSize > 0) score += 34 + savedAtariSize * 18;
      if (putOppInAtari > 0) score += 18 + putOppInAtari * 9;

      if (res.selfLiberties === 1 && res.captured.length === 0) {
        score -= res.selfSize >= 2 ? 48 : 26;
      } else if (res.selfLiberties >= 3) {
        score += 4;
      }

      const r = (idx / BOARD_SIZE) | 0;
      const c = idx % BOARD_SIZE;
      const minEdge = Math.min(Math.min(r, BOARD_SIZE - 1 - r), Math.min(c, BOARD_SIZE - 1 - c));

      if (moveCount < 14) {
        if (minEdge === 0) score -= 18;
        else if (minEdge === 1) score -= 5;
        else if (minEdge === 2 || minEdge === 3) score += 11;
        if (r === 4 && c === 4) score += 13;
        if ((r === 2 || r === 6) && (c === 2 || c === 6)) score += 9;
        if ((r === 3 || r === 5) && (c === 3 || c === 5)) score += 8;
      } else {
        if (minEdge === 0 && adjOpp === 0 && res.captured.length === 0) score -= 10;
      }

      if (lastMove >= 0) {
        const lr = (lastMove / BOARD_SIZE) | 0;
        const lc = lastMove % BOARD_SIZE;
        const dr = Math.abs(r - lr);
        const dc = Math.abs(c - lc);
        const dist = dr + dc;
        if (dist === 1) score += 10;
        else if (dr === 1 && dc === 1) score += 11;
        else if (dist === 2) score += 6;
        else if (dist === 3) score += 3;
      }

      if (adjOpp > 0 && adjOwn > 0) score += 9;
      else if (adjOpp > 0) score += 4;

      if (adjOwn >= 3 && adjOpp === 0 && res.captured.length === 0) {
        score -= 12;
      }

      return score;
    }

    simulatePlayout(startBoard, startColor, startKo, startLastMove) {
      let board = new Int8Array(startBoard);
      let color = startColor;
      let ko = startKo;
      let lastMove = startLastMove;
      let passes = 0;

      for (let ply = 0; ply < 78 && passes < 2; ply++) {
        let chosen = -1;

        if (lastMove >= 0 && Math.random() < 0.72) {
          const lr = (lastMove / BOARD_SIZE) | 0;
          const lc = lastMove % BOARD_SIZE;
          let bestLocal = -1;
          let bestLocalScore = -999;

          for (let dr = -2; dr <= 2; dr++) {
            const nr = lr + dr;
            if (nr < 0 || nr >= BOARD_SIZE) continue;
            for (let dc = -2; dc <= 2; dc++) {
              const nc = lc + dc;
              if (nc < 0 || nc >= BOARD_SIZE) continue;
              const idx = nr * BOARD_SIZE + nc;
              if (board[idx] !== EMPTY || idx === ko) continue;
              if (isTrueEye(board, idx, color)) continue;

              const res = tryPlayMove(board, idx, color, ko, null);
              if (!res.legal) continue;

              let s = Math.random() * 4;
              if (res.captured.length > 0) s += 30 + res.captured.length * 10;
              if (res.selfLiberties === 1 && res.captured.length === 0) s -= 22;
              if (Math.abs(dr) <= 1 && Math.abs(dc) <= 1) s += 5;

              if (s > bestLocalScore) {
                bestLocalScore = s;
                bestLocal = idx;
              }
            }
          }
          if (bestLocal >= 0 && bestLocalScore > 2) chosen = bestLocal;
        }

        if (chosen === -1) {
          const offset = (Math.random() * TOTAL_CELLS) | 0;
          for (let step = 0; step < TOTAL_CELLS; step++) {
            const idx = (offset + step) % TOTAL_CELLS;
            if (board[idx] !== EMPTY || idx === ko) continue;
            if (isTrueEye(board, idx, color)) continue;
            const res = tryPlayMove(board, idx, color, ko, null);
            if (res.legal) {
              if (res.selfLiberties === 1 && res.captured.length === 0 && step < 40) continue;
              board = res.board;
              ko = res.nextKo;
              chosen = idx;
              break;
            }
          }
        } else {
          const res = tryPlayMove(board, chosen, color, ko, null);
          if (res.legal) {
            board = res.board;
            ko = res.nextKo;
          } else {
            chosen = -1;
          }
        }

        if (chosen === -1) {
          passes++;
          ko = -1;
          lastMove = -1;
        } else {
          passes = 0;
          lastMove = chosen;
        }
        color = color === BLACK ? WHITE : BLACK;
      }

      return computeChineseScore(board).winner;
    }

    prepareCandidates(board, color, koIdx, lastMove, moveCount, superkoSet, opponentPassed) {
      const candidates = [];
      for (let i = 0; i < TOTAL_CELLS; i++) {
        if (board[i] !== EMPTY || i === koIdx) continue;
        const prior = this.scoreCandidate(board, i, color, koIdx, lastMove, moveCount, superkoSet);
        if (prior > -900) {
          const res = tryPlayMove(board, i, color, koIdx, superkoSet);
          if (res.legal) {
            candidates.push({ idx: i, prior, res, visits: 0, wins: 0 });
          }
        }
      }

      if (candidates.length === 0) return { pass: true };

      candidates.sort((a, b) => b.prior - a.prior);
      if (opponentPassed) {
        const curScore = computeChineseScore(board);
        const aiAhead = color === WHITE
          ? curScore.whiteScore > curScore.blackScore
          : curScore.blackScore > curScore.whiteScore;
        if (aiAhead && candidates[0].prior < 25) return { pass: true };
      }

      const topK = candidates.slice(0, Math.min(18, candidates.length));
      const maxPrior = topK[0].prior;
      const minPrior = topK[topK.length - 1].prior;
      const priorSpan = Math.max(1, maxPrior - minPrior);
      return { pass: false, topK, minPrior, priorSpan };
    }

    pickBestFromTopK(topK, minPrior, priorSpan, totalSims, moveCount) {
      let chosen = topK[0];
      let bestFinal = -Infinity;
      for (let i = 0; i < topK.length; i++) {
        const node = topK[i];
        const winRate = node.visits > 0 ? node.wins / node.visits : 0;
        const normPrior = (node.prior - minPrior) / priorSpan;
        const score = winRate * 0.72 + (node.visits / Math.max(1, totalSims)) * 0.20 + normPrior * 0.08;
        if (score > bestFinal) {
          bestFinal = score;
          chosen = node;
        }
      }
      if (moveCount > 55 && chosen.prior < -15 && chosen.res.captured.length === 0) return -1;
      return chosen.idx;
    }

    runSingleSim(topK, minPrior, priorSpan, totalSims, color, opp) {
      let bestNode = topK[0];
      let bestUct = -Infinity;
      const logTotal = Math.log(totalSims + 1);

      for (let i = 0; i < topK.length; i++) {
        const node = topK[i];
        const normPrior = (node.prior - minPrior) / priorSpan;
        const uct = node.visits === 0
          ? 1000 + normPrior * 10
          : (node.wins / node.visits)
            + 0.72 * Math.sqrt(logTotal / node.visits)
            + (0.55 * normPrior) / (node.visits * 0.18 + 1);
        if (uct > bestUct) {
          bestUct = uct;
          bestNode = node;
        }
      }

      const winner = this.simulatePlayout(bestNode.res.board, opp, bestNode.res.nextKo, bestNode.idx);
      bestNode.visits++;
      if (winner === color) bestNode.wins++;
    }

    // 同步版本（供背景 Web Worker 滿速執行，不影響主畫面）
    chooseMove(board, color, koIdx, lastMove, moveCount, superkoSet, opponentPassed) {
      const prep = this.prepareCandidates(board, color, koIdx, lastMove, moveCount, superkoSet, opponentPassed);
      if (prep.pass) return -1;

      const { topK, minPrior, priorSpan } = prep;
      const opp = color === BLACK ? WHITE : BLACK;
      const startTime = performance.now();
      const timeBudgetMs = 460;
      const maxSims = 860;
      let totalSims = 0;

      while (totalSims < maxSims && performance.now() - startTime < timeBudgetMs) {
        this.runSingleSim(topK, minPrior, priorSpan, totalSims, color, opp);
        totalSims++;
      }

      return this.pickBestFromTopK(topK, minPrior, priorSpan, totalSims, moveCount);
    }

    // 分時段非同步備援版本（若環境不支援 Worker，每幀僅算 6ms 絕不卡頓）
    chooseMoveAsync(board, color, koIdx, lastMove, moveCount, superkoSet, opponentPassed, shouldCancel, onDone) {
      const prep = this.prepareCandidates(board, color, koIdx, lastMove, moveCount, superkoSet, opponentPassed);
      if (prep.pass) {
        onDone(-1);
        return;
      }

      const { topK, minPrior, priorSpan } = prep;
      const opp = color === BLACK ? WHITE : BLACK;
      const maxSims = 680;
      const overallStart = performance.now();
      let totalSims = 0;

      const step = () => {
        if (shouldCancel()) return;
        const sliceStart = performance.now();
        while (totalSims < maxSims && performance.now() - sliceStart < 6) {
          this.runSingleSim(topK, minPrior, priorSpan, totalSims, color, opp);
          totalSims++;
        }
        if (totalSims >= maxSims || performance.now() - overallStart > 620) {
          onDone(this.pickBestFromTopK(topK, minPrior, priorSpan, totalSims, moveCount));
        } else {
          requestAnimationFrame(step);
        }
      };

      requestAnimationFrame(step);
    }
  }

  // 建立內嵌式背景 Web Worker（零額外檔案、GitHub Pages 直接支援）
  function createAIWorker() {
    if (typeof Worker === "undefined" || typeof Blob === "undefined") return null;
    try {
      const workerCode = `
        const BOARD_SIZE = ${BOARD_SIZE};
        const TOTAL_CELLS = ${TOTAL_CELLS};
        const EMPTY = ${EMPTY};
        const BLACK = ${BLACK};
        const WHITE = ${WHITE};
        const KOMI = ${KOMI};
        const NEIGHBORS = ${JSON.stringify(NEIGHBORS)};
        const DIAGONALS = ${JSON.stringify(DIAGONALS)};
        ${boardToHash.toString()}
        ${getGroupAndLiberties.toString()}
        ${tryPlayMove.toString()}
        ${isTrueEye.toString()}
        ${computeChineseScore.toString()}
        ${StrongGoAI.toString()}
        const ai = new StrongGoAI();
        self.onmessage = function(e) {
          const d = e.data;
          const board = new Int8Array(d.board);
          const superkoSet = new Set(d.superkoArr);
          const moveIdx = ai.chooseMove(
            board, d.color, d.koIdx, d.lastMove, d.moveCount, superkoSet, d.opponentPassed
          );
          self.postMessage({ requestId: d.requestId, moveIdx: moveIdx });
        };
      `;
      const blob = new Blob([workerCode], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      return new Worker(url);
    } catch (e) {
      return null;
    }
  }

  /* ==========================================================================
   * 三、3D 低面數冰雪山谷場景、角色與動畫系統 (Three.js r128)
   * ======================================================================== */
  class IceValleyScene {
    constructor(container, onBoardClick) {
      this.container = container;
      this.onBoardClick = onBoardClick;

      this.boardSpacing = 0.94;
      this.boardSpan = (BOARD_SIZE - 1) * this.boardSpacing;
      this.boardSurfaceY = 0.74;

      this.clock = new THREE.Clock();
      this.elapsed = 0;
      this.cameraMode = "tactical";
      this.phase = "lobby";
      this.introStage = "none";
      this.introTimers = [];

      this.camPos = new THREE.Vector3(-4, 17, 36);
      this.camTargetPos = new THREE.Vector3(-4, 17, 36);
      this.lookAt = new THREE.Vector3(0, 1.5, 0);
      this.lookAtTarget = new THREE.Vector3(0, 1.5, 0);
      this.cameraShake = 0;

      this.stoneMeshes = new Array(TOTAL_CELLS).fill(null);
      this.flyingAnimations = [];
      this.particles = [];
      this.brazierLights = [];
      this.floatingRocks = [];
      this.banners = [];
      this.skillObjects = [];

      this.raycaster = new THREE.Raycaster();
      this.mouseNDC = new THREE.Vector2(-99, -99);
      this.hoverIndex = -1;
      this.canInteract = false;

      this.initRenderer();
      this.initSharedResources();
      this.initLights();
      this.buildSkyAndMountains();
      this.buildArenaAndProps();
      this.buildGoBoard();
      this.buildCharacters();
      this.buildSnowfall();
      this.prewarmShaders();
      this.bindEvents();
      this.animate();
    }

    initRenderer() {
      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x111c2d);
      this.scene.fog = new THREE.FogExp2(0x142238, 0.0112);

      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera = new THREE.PerspectiveCamera(44, w / h, 0.2, 260);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.lookAt);

      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      this.renderer.setSize(w, h);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.12;
      this.container.appendChild(this.renderer.domElement);
    }

    // 預先建立共用棋子與粒子幾何/材質，避免對局中重複配置造成 GPU 掉幀
    initSharedResources() {
      this.shared = {
        stoneBodyGeo: new THREE.CylinderGeometry(0.28, 0.38, 0.24, 6),
        stoneCrestGeo: new THREE.OctahedronGeometry(0.14, 0),
        particleGeo: new THREE.OctahedronGeometry(0.14, 0),
        blackBodyMat: new THREE.MeshStandardMaterial({
          color: 0x0b1220,
          emissive: 0x07263d,
          emissiveIntensity: 0.45,
          flatShading: true,
          roughness: 0.28,
          metalness: 0.42
        }),
        whiteBodyMat: new THREE.MeshStandardMaterial({
          color: 0xf4fbff,
          emissive: 0x5d8aa8,
          emissiveIntensity: 0.22,
          flatShading: true,
          roughness: 0.22,
          metalness: 0.15
        }),
        ghostBodyMat: new THREE.MeshStandardMaterial({
          color: 0x0b1220,
          emissive: 0x07263d,
          emissiveIntensity: 0.45,
          flatShading: true,
          roughness: 0.28,
          metalness: 0.42,
          transparent: true,
          opacity: 0.48
        }),
        blackCrestMat: new THREE.MeshStandardMaterial({
          color: 0x4ce3ff,
          emissive: 0x0ea5e9,
          emissiveIntensity: 0.85,
          flatShading: true,
          transparent: true,
          opacity: 0.95
        }),
        whiteCrestMat: new THREE.MeshStandardMaterial({
          color: 0xff5ca8,
          emissive: 0xe11d48,
          emissiveIntensity: 0.85,
          flatShading: true,
          transparent: true,
          opacity: 0.95
        }),
        ghostCrestMat: new THREE.MeshStandardMaterial({
          color: 0x4ce3ff,
          emissive: 0x0ea5e9,
          emissiveIntensity: 0.5,
          flatShading: true,
          transparent: true,
          opacity: 0.55
        }),
        particleMats: new Map()
      };
    }

    getParticleMaterial(colorHex) {
      let mat = this.shared.particleMats.get(colorHex);
      if (!mat) {
        mat = new THREE.MeshBasicMaterial({ color: colorHex });
        this.shared.particleMats.set(colorHex, mat);
      }
      return mat;
    }

    // 預編譯所有棋子與粒子著色器，防止首次落子出現微卡頓
    prewarmShaders() {
      const dummyB = this.createCrystalStone(BLACK);
      const dummyW = this.createCrystalStone(WHITE);
      const dummyP = new THREE.Mesh(this.shared.particleGeo, this.getParticleMaterial(0x4ce3ff));
      dummyB.position.set(0, -100, 0);
      dummyW.position.set(0, -100, 0);
      dummyP.position.set(0, -100, 0);
      this.scene.add(dummyB, dummyW, dummyP);
      this.renderer.compile(this.scene, this.camera);
      this.scene.remove(dummyB, dummyW, dummyP);
    }

    initLights() {
      const hemi = new THREE.HemisphereLight(0xa5d8ff, 0x1b2940, 0.88);
      this.scene.add(hemi);

      const dirLight = new THREE.DirectionalLight(0xdbeafe, 1.08);
      dirLight.position.set(-16, 28, 18);
      dirLight.castShadow = true;
      dirLight.shadow.mapSize.width = 1024;
      dirLight.shadow.mapSize.height = 1024;
      dirLight.shadow.camera.near = 2;
      dirLight.shadow.camera.far = 90;
      const d = 18;
      dirLight.shadow.camera.left = -d;
      dirLight.shadow.camera.right = d;
      dirLight.shadow.camera.top = d;
      dirLight.shadow.camera.bottom = -d;
      dirLight.shadow.bias = -0.0005;
      this.scene.add(dirLight);

      const rimLight = new THREE.DirectionalLight(0xf59e0b, 0.38);
      rimLight.position.set(18, 10, -28);
      this.scene.add(rimLight);
    }

    buildSkyAndMountains() {
      const skyCanvas = document.createElement("canvas");
      skyCanvas.width = 32;
      skyCanvas.height = 256;
      const ctx = skyCanvas.getContext("2d");
      const grad = ctx.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0.0, "#091120");
      grad.addColorStop(0.38, "#182b47");
      grad.addColorStop(0.56, "#444c5e");
      grad.addColorStop(0.66, "#8c6d56");
      grad.addColorStop(0.78, "#22344c");
      grad.addColorStop(1.0, "#0d1726");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 32, 256);

      const skyTex = new THREE.CanvasTexture(skyCanvas);
      const skyGeo = new THREE.SphereGeometry(145, 24, 16);
      const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false });
      this.scene.add(new THREE.Mesh(skyGeo, skyMat));

      const terrainGeo = new THREE.PlaneGeometry(170, 170, 56, 56);
      terrainGeo.rotateX(-Math.PI / 2);
      const pos = terrainGeo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const cSnow = new THREE.Color(0xeaf5ff);
      const cIce = new THREE.Color(0x8bb6d6);
      const cRock = new THREE.Color(0x233044);
      const tmpColor = new THREE.Color();

      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        const dist = Math.hypot(x, z);

        let y = -1.2;
        if (dist > 11.5) {
          const t = (dist - 11.5) / 48;
          const canyonMask = z > 10 && Math.abs(x) < 16 ? 0.32 : 1.0;
          const ridge = Math.pow(t, 1.55) * 34 * canyonMask;
          const noise1 = Math.sin(x * 0.14) * Math.cos(z * 0.13) * 4.5;
          const noise2 = Math.sin(x * 0.31 + z * 0.27) * 2.1;
          const jagged = Math.abs(Math.sin(x * 0.08 - z * 0.09)) * 6.5;
          y = -1.0 + ridge + (noise1 + noise2 + jagged) * Math.min(1, t * 2.2);
        } else {
          y = -0.85 + Math.sin(x * 0.4) * Math.cos(z * 0.4) * 0.25;
        }
        pos.setY(i, y);

        if (y > 8.5) {
          tmpColor.copy(cSnow).lerp(cIce, ((i * 17) % 10) * 0.025);
        } else if (y > 2.2) {
          const rockMix = (Math.sin(x * 0.25 + z * 0.2) + 1) * 0.5;
          tmpColor.copy(cRock).lerp(cSnow, rockMix * 0.72 + 0.18);
        } else {
          tmpColor.copy(cIce).lerp(cSnow, 0.55);
        }
        colors[i * 3] = tmpColor.r;
        colors[i * 3 + 1] = tmpColor.g;
        colors[i * 3 + 2] = tmpColor.b;
      }

      terrainGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      terrainGeo.computeVertexNormals();
      const terrain = new THREE.Mesh(
        terrainGeo,
        new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.88, metalness: 0.08 })
      );
      terrain.receiveShadow = true;
      this.scene.add(terrain);

      const rockMat = new THREE.MeshStandardMaterial({ color: 0x263449, flatShading: true, roughness: 0.92 });
      [
        { x: -24, y: 27, z: -48, s: 5.5 },
        { x: 6, y: 31, z: -56, s: 7.2 },
        { x: 28, y: 24, z: -44, s: 4.8 },
        { x: -40, y: 22, z: -36, s: 4.2 }
      ].forEach((cfg, idx) => {
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(cfg.s, 0), rockMat);
        rock.position.set(cfg.x, cfg.y, cfg.z);
        rock.scale.set(1.1, 1.45, 0.9);
        rock.rotation.set(idx * 0.7, idx * 1.1, 0.3);
        this.scene.add(rock);
        this.floatingRocks.push({ mesh: rock, baseY: cfg.y, phase: idx * 1.6 });
      });

      const treeLocations = [
        [-14, -11], [-17, -6], [-19, 6], [-10, 12], [-20, -1],
        [14, -12], [17, -6], [19, 6], [10, 12], [20, -2],
        [-7, -15], [0, -17], [8, -16], [-11, -15], [11, -15],
        [-21, -13], [21, -14], [-21, 10], [21, 10]
      ];
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b2f2f, flatShading: true });
      const leafMat = new THREE.MeshStandardMaterial({ color: 0x1e3a4c, flatShading: true });
      const snowCapMat = new THREE.MeshStandardMaterial({ color: 0xe6f4ff, flatShading: true });

      treeLocations.forEach(([tx, tz], i) => {
        const tree = new THREE.Group();
        const scale = 0.8 + (i % 4) * 0.24;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 1.2, 5), trunkMat);
        trunk.position.y = 0.6;
        tree.add(trunk);

        const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.2, 6), leafMat);
        c1.position.y = 1.9;
        c1.castShadow = true;
        tree.add(c1);

        const c2 = new THREE.Mesh(new THREE.ConeGeometry(0.85, 1.8, 6), snowCapMat);
        c2.position.y = 2.9;
        c2.castShadow = true;
        tree.add(c2);

        const dist = Math.hypot(tx, tz);
        const approxY = dist > 12 ? (dist - 12) * 0.24 - 0.6 : -0.7;
        tree.position.set(tx, approxY, tz);
        tree.scale.setScalar(scale);
        this.scene.add(tree);
      });
    }

    buildArenaAndProps() {
      const stoneMat = new THREE.MeshStandardMaterial({ color: 0x3b4d63, flatShading: true, roughness: 0.85 });
      const snowDeckMat = new THREE.MeshStandardMaterial({ color: 0xd9ecfa, flatShading: true, roughness: 0.72 });

      const baseTier = new THREE.Mesh(new THREE.CylinderGeometry(11.6, 13.0, 1.4, 8), stoneMat);
      baseTier.position.y = -0.65;
      baseTier.rotation.y = Math.PI / 8;
      baseTier.receiveShadow = true;
      this.scene.add(baseTier);

      const topDeck = new THREE.Mesh(new THREE.CylinderGeometry(10.6, 11.2, 0.42, 8), snowDeckMat);
      topDeck.position.y = 0.05;
      topDeck.rotation.y = Math.PI / 8;
      topDeck.receiveShadow = true;
      this.scene.add(topDeck);

      const runeRingGeo = new THREE.RingGeometry(6.35, 6.68, 8);
      runeRingGeo.rotateX(-Math.PI / 2);
      runeRingGeo.rotateY(Math.PI / 8);
      const runeRingMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.36,
        side: THREE.DoubleSide
      });
      this.arenaRuneRing = new THREE.Mesh(runeRingGeo, runeRingMat);
      this.arenaRuneRing.position.y = 0.28;
      this.scene.add(this.arenaRuneRing);

      const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1e2c3e, flatShading: true });
      const bannerMat = new THREE.MeshStandardMaterial({
        color: 0x22d3ee,
        emissive: 0x0891b2,
        emissiveIntensity: 0.75,
        flatShading: true,
        side: THREE.DoubleSide
      });

      for (let i = 0; i < 5; i++) {
        const g = new THREE.Group();
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 6.2, 5), pillarMat);
        pole.position.y = 3.1;
        g.add(pole);

        const cross = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.16, 0.16), pillarMat);
        cross.position.y = 5.6;
        g.add(cross);

        const cloth = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 3.2, 1, 3), bannerMat);
        cloth.position.set(0, 3.9, 0.08);
        g.add(cloth);

        g.position.set(-14.5 + i * 2.1, 1.8 - i * 0.15, -13.5 - (i % 2) * 0.5);
        g.rotation.y = 0.38;
        this.scene.add(g);
        this.banners.push({ mesh: cloth, phase: i * 0.9 });
      }

      const gateGroup = new THREE.Group();
      const leftCol = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6.8, 1.1), stoneMat);
      leftCol.position.set(-2.3, 3.4, 0);
      const rightCol = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6.8, 1.1), stoneMat);
      rightCol.position.set(2.3, 3.4, 0);
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.9, 1.3), stoneMat);
      topBeam.position.set(0, 6.6, 0);
      gateGroup.add(leftCol, rightCol, topBeam);
      gateGroup.position.set(0, 0.2, -16.5);
      this.scene.add(gateGroup);

      const metalMat = new THREE.MeshStandardMaterial({ color: 0x1e2530, flatShading: true, metalness: 0.6 });
      const flameMat = new THREE.MeshBasicMaterial({ color: 0xff7b24 });
      [
        [-8.6, 0.25, -5.6],
        [8.6, 0.25, -5.6],
        [-8.6, 0.25, 5.6],
        [8.6, 0.25, 5.6]
      ].forEach(([bx, by, bz], idx) => {
        const bGroup = new THREE.Group();
        const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.32, 1.0, 6), metalMat);
        stand.position.y = 0.5;
        bGroup.add(stand);

        const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), flameMat);
        flame.position.y = 1.25;
        bGroup.add(flame);

        const light = new THREE.PointLight(0xff7722, 1.5, 13);
        light.position.y = 1.65;
        bGroup.add(light);

        bGroup.position.set(bx, by, bz);
        this.scene.add(bGroup);
        this.brazierLights.push({ light, flame, phase: idx * 1.4 });
      });

      const ledgeGeo = new THREE.CylinderGeometry(2.1, 2.9, 3.6, 6);
      const leftLedge = new THREE.Mesh(ledgeGeo, stoneMat);
      leftLedge.position.set(-13.8, 1.4, -1.0);
      leftLedge.receiveShadow = true;
      this.scene.add(leftLedge);

      const rightLedge = new THREE.Mesh(ledgeGeo, stoneMat);
      rightLedge.position.set(13.8, 1.4, -1.0);
      rightLedge.receiveShadow = true;
      this.scene.add(rightLedge);

      const playerSpot = new THREE.PointLight(0x38e8ff, 1.6, 12);
      playerSpot.position.set(-13.8, 5.8, 2.2);
      this.scene.add(playerSpot);

      const bossSpot = new THREE.PointLight(0xff4da6, 1.8, 13);
      bossSpot.position.set(13.8, 6.2, 2.4);
      this.scene.add(bossSpot);
    }

    buildGoBoard() {
      this.boardGroup = new THREE.Group();
      this.boardHiddenY = -2.2;
      this.boardShownY = 0;
      this.boardGroup.position.y = this.boardHiddenY;
      this.boardGroup.scale.set(0.75, 0.75, 0.75);
      this.boardGroup.visible = false;

      const texCanvas = document.createElement("canvas");
      texCanvas.width = 1024;
      texCanvas.height = 1024;
      const ctx = texCanvas.getContext("2d");

      const bgGrad = ctx.createLinearGradient(0, 0, 1024, 1024);
      bgGrad.addColorStop(0, "#759cb8");
      bgGrad.addColorStop(0.5, "#6086a3");
      bgGrad.addColorStop(1, "#4c728f");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, 1024, 1024);

      ctx.strokeStyle = "rgba(224, 244, 255, 0.14)";
      ctx.lineWidth = 3;
      for (let i = 0; i < 18; i++) {
        ctx.beginPath();
        ctx.moveTo((i * 137) % 1024, 0);
        ctx.lineTo(((i * 293) + 210) % 1024, 1024);
        ctx.stroke();
      }

      const boardOuterSize = 9.0;
      const pxPerUnit = 1024 / boardOuterSize;
      const margin = (boardOuterSize - this.boardSpan) * 0.5 * pxPerUnit;
      const step = this.boardSpacing * pxPerUnit;

      ctx.strokeStyle = "rgba(186, 230, 253, 0.65)";
      ctx.lineWidth = 8;
      ctx.strokeRect(20, 20, 984, 984);

      ctx.strokeStyle = "#102234";
      ctx.lineWidth = 4.5;
      for (let i = 0; i < BOARD_SIZE; i++) {
        const p = margin + i * step;
        ctx.beginPath();
        ctx.moveTo(margin, p);
        ctx.lineTo(margin + (BOARD_SIZE - 1) * step, p);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(p, margin);
        ctx.lineTo(p, margin + (BOARD_SIZE - 1) * step);
        ctx.stroke();
      }

      const stars = [[2, 2], [2, 6], [6, 2], [6, 6], [4, 4]];
      ctx.fillStyle = "#0b1929";
      stars.forEach(([r, c]) => {
        ctx.beginPath();
        ctx.arc(margin + c * step, margin + r * step, 10, 0, Math.PI * 2);
        ctx.fill();
      });

      const boardTex = new THREE.CanvasTexture(texCanvas);
      boardTex.anisotropy = 8;

      const sideMat = new THREE.MeshStandardMaterial({ color: 0x263b52, flatShading: true, roughness: 0.7 });
      const topMat = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.58, metalness: 0.1 });

      const boardMesh = new THREE.Mesh(
        new THREE.BoxGeometry(boardOuterSize, 0.52, boardOuterSize),
        [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]
      );
      boardMesh.position.y = 0.48;
      boardMesh.castShadow = true;
      boardMesh.receiveShadow = true;
      this.boardGroup.add(boardMesh);

      const trimMesh = new THREE.Mesh(
        new THREE.BoxGeometry(boardOuterSize + 0.34, 0.24, boardOuterSize + 0.34),
        new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0284c7,
          emissiveIntensity: 0.55,
          flatShading: true
        })
      );
      trimMesh.position.y = 0.24;
      this.boardGroup.add(trimMesh);

      const hitPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(boardOuterSize, boardOuterSize),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitPlane.rotation.x = -Math.PI / 2;
      hitPlane.position.y = this.boardSurfaceY + 0.02;
      this.boardGroup.add(hitPlane);
      this.boardHitPlane = hitPlane;

      this.hoverMarker = this.createCrystalStone(BLACK, true);
      this.hoverMarker.visible = false;
      this.boardGroup.add(this.hoverMarker);

      const lastRingGeo = new THREE.RingGeometry(0.32, 0.42, 6);
      lastRingGeo.rotateX(-Math.PI / 2);
      this.lastMoveRing = new THREE.Mesh(
        lastRingGeo,
        new THREE.MeshBasicMaterial({
          color: 0xfacc15,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.92
        })
      );
      this.lastMoveRing.visible = false;
      this.boardGroup.add(this.lastMoveRing);

      this.stonesContainer = new THREE.Group();
      this.boardGroup.add(this.stonesContainer);
      this.scene.add(this.boardGroup);
    }

    // 使用共用快取幾何與材質快速產生棋子
    createCrystalStone(color, isGhost = false) {
      const group = new THREE.Group();
      const isBlack = color === BLACK;

      const bodyMat = isGhost
        ? this.shared.ghostBodyMat
        : (isBlack ? this.shared.blackBodyMat : this.shared.whiteBodyMat);
      const body = new THREE.Mesh(this.shared.stoneBodyGeo, bodyMat);
      body.position.y = 0.12;
      if (!isGhost) {
        body.castShadow = true;
        body.receiveShadow = true;
      }
      group.add(body);

      const crestMat = isGhost
        ? this.shared.ghostCrestMat
        : (isBlack ? this.shared.blackCrestMat : this.shared.whiteCrestMat);
      const crest = new THREE.Mesh(this.shared.stoneCrestGeo, crestMat);
      crest.scale.set(1.0, 0.55, 1.0);
      crest.position.y = 0.25;
      group.add(crest);

      return group;
    }

    buildCharacters() {
      this.playerChar = this.createKnightCharacter();
      this.bossChar = this.createBossCharacter();

      this.playerLedgePos = new THREE.Vector3(-13.8, 3.2, -1.0);
      this.bossLedgePos = new THREE.Vector3(13.8, 3.2, -1.0);
      this.playerBattlePos = new THREE.Vector3(-5.95, 0.26, 0.75);
      this.bossBattlePos = new THREE.Vector3(5.95, 0.26, -0.75);

      this.playerChar.group.position.copy(this.playerLedgePos);
      this.playerChar.group.rotation.y = 0;
      this.playerChar.group.visible = false;

      this.bossChar.group.position.copy(this.bossLedgePos);
      this.bossChar.group.rotation.y = 0;
      this.bossChar.group.visible = false;

      this.scene.add(this.playerChar.group);
      this.scene.add(this.bossChar.group);
    }

    createKnightCharacter() {
      const group = new THREE.Group();
      const armorMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, flatShading: true, metalness: 0.45, roughness: 0.35 });
      const darkMat = new THREE.MeshStandardMaterial({ color: 0x162438, flatShading: true, roughness: 0.7 });
      const capeMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, flatShading: true, side: THREE.DoubleSide });
      const glowMat = new THREE.MeshBasicMaterial({ color: 0x7be6ff });

      const legGeo = new THREE.BoxGeometry(0.32, 0.95, 0.32);
      const legL = new THREE.Mesh(legGeo, darkMat);
      legL.position.set(-0.26, 0.48, 0);
      legL.castShadow = true;
      const legR = new THREE.Mesh(legGeo, darkMat);
      legR.position.set(0.26, 0.48, 0);
      legR.castShadow = true;
      group.add(legL, legR);

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.15, 0.56), armorMat);
      torso.position.y = 1.48;
      torso.castShadow = true;
      group.add(torso);

      const cape = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.35, 0.1), capeMat);
      cape.position.set(0, 1.35, -0.36);
      cape.rotation.x = 0.18;
      group.add(cape);

      const pauldronGeo = new THREE.DodecahedronGeometry(0.34, 0);
      const pL = new THREE.Mesh(pauldronGeo, armorMat);
      pL.position.set(-0.65, 1.92, 0);
      const pR = new THREE.Mesh(pauldronGeo, armorMat);
      pR.position.set(0.65, 1.92, 0);
      group.add(pL, pR);

      const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), darkMat);
      head.position.y = 2.42;
      head.castShadow = true;
      group.add(head);

      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.35), glowMat);
      visor.position.set(0, 2.42, 0.25);
      group.add(visor);

      const crest = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.55, 4), glowMat);
      crest.position.set(0, 2.86, 0);
      group.add(crest);

      const leftArmPivot = new THREE.Group();
      leftArmPivot.position.set(-0.68, 1.85, 0);
      const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.9, 0.26), darkMat);
      leftArm.position.y = -0.38;
      leftArmPivot.add(leftArm);
      group.add(leftArmPivot);

      const rightArmPivot = new THREE.Group();
      rightArmPivot.position.set(0.68, 1.85, 0);
      const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.9, 0.26), darkMat);
      rightArm.position.y = -0.38;
      rightArmPivot.add(rightArm);

      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.15, 1.35, 4), glowMat);
      blade.position.set(0, -0.78, 0.52);
      blade.rotation.x = Math.PI * 0.45;
      rightArmPivot.add(blade);
      group.add(rightArmPivot);

      return {
        group,
        leftArm: leftArmPivot,
        rightArm: rightArmPivot,
        castTimer: 0,
        captureTimer: 0,
        defeated: false,
        defeatProgress: 0,
        baseRotY: Math.PI * 0.44
      };
    }

    createBossCharacter() {
      const group = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1e1b2e, flatShading: true, metalness: 0.55, roughness: 0.35 });
      const frostMat = new THREE.MeshStandardMaterial({ color: 0xcbe9ff, flatShading: true, roughness: 0.3 });
      const crimsonMat = new THREE.MeshBasicMaterial({ color: 0xff5ca8 });

      const robe = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.85, 6), bodyMat);
      robe.position.y = 0.95;
      robe.castShadow = true;
      group.add(robe);

      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.5, 1.35, 6), bodyMat);
      torso.position.y = 2.1;
      torso.castShadow = true;
      group.add(torso);

      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), crimsonMat);
      core.position.set(0, 2.15, 0.54);
      group.add(core);

      const spikeGeo = new THREE.ConeGeometry(0.32, 1.05, 5);
      const spL = new THREE.Mesh(spikeGeo, frostMat);
      spL.position.set(-0.92, 2.75, 0);
      spL.rotation.z = 0.48;
      const spR = new THREE.Mesh(spikeGeo, frostMat);
      spR.position.set(0.92, 2.75, 0);
      spR.rotation.z = -0.48;
      group.add(spL, spR);

      const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.48, 0), frostMat);
      head.position.y = 3.18;
      head.castShadow = true;
      group.add(head);

      const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.14), crimsonMat);
      eyeL.position.set(-0.16, 3.22, 0.42);
      const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.14), crimsonMat);
      eyeR.position.set(0.16, 3.22, 0.42);
      group.add(eyeL, eyeR);

      for (let i = 0; i < 4; i++) {
        const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.65, 4), crimsonMat);
        horn.position.set(Math.cos(angle) * 0.34, 3.72, Math.sin(angle) * 0.34);
        horn.rotation.z = -Math.cos(angle) * 0.3;
        horn.rotation.x = Math.sin(angle) * 0.3;
        group.add(horn);
      }

      const leftArmPivot = new THREE.Group();
      leftArmPivot.position.set(-0.92, 2.45, 0);
      const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.05, 0.3), bodyMat);
      leftArm.position.y = -0.45;
      leftArmPivot.add(leftArm);
      group.add(leftArmPivot);

      const rightArmPivot = new THREE.Group();
      rightArmPivot.position.set(0.92, 2.45, 0);
      const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.05, 0.3), bodyMat);
      rightArm.position.y = -0.45;
      rightArmPivot.add(rightArm);

      const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.4, 5), frostMat);
      staff.position.set(0, -0.55, 0.42);
      staff.rotation.x = 0.25;
      rightArmPivot.add(staff);

      const staffOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), crimsonMat);
      staffOrb.position.set(0, 0.65, 0.72);
      rightArmPivot.add(staffOrb);
      group.add(rightArmPivot);

      return {
        group,
        leftArm: leftArmPivot,
        rightArm: rightArmPivot,
        castTimer: 0,
        captureTimer: 0,
        defeated: false,
        defeatProgress: 0,
        baseRotY: -Math.PI * 0.56
      };
    }

    buildSnowfall() {
      const count = 750;
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        positions[i * 3] = (Math.random() - 0.5) * 75;
        positions[i * 3 + 1] = Math.random() * 34;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 75;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({ color: 0xe6f6ff, size: 0.22, transparent: true, opacity: 0.78 });
      this.snowPoints = new THREE.Points(geo, mat);
      this.scene.add(this.snowPoints);
    }

    gridToWorld(idx) {
      const r = (idx / BOARD_SIZE) | 0;
      const c = idx % BOARD_SIZE;
      const half = this.boardSpan * 0.5;
      return new THREE.Vector3(
        c * this.boardSpacing - half,
        this.boardSurfaceY,
        r * this.boardSpacing - half
      );
    }

    getGameplayCameraPose() {
      const isNarrow = window.innerWidth <= 900;
      const shiftRight = isNarrow ? 0 : 3.0;
      if (this.cameraMode === "topdown") {
        return {
          pos: new THREE.Vector3(shiftRight * 0.94, 17.0, 4.4),
          look: new THREE.Vector3(shiftRight * 0.94, 0.3, 0.55)
        };
      }
      return {
        pos: new THREE.Vector3(shiftRight, 14.0, 13.0),
        look: new THREE.Vector3(shiftRight, 0.35, 0.35)
      };
    }

    toggleCameraMode() {
      this.cameraMode = this.cameraMode === "tactical" ? "topdown" : "tactical";
      if (this.phase === "playing") {
        const pose = this.getGameplayCameraPose();
        this.camTargetPos.copy(pose.pos);
        this.lookAtTarget.copy(pose.look);
      }
      return this.cameraMode;
    }

    clearIntroTimers() {
      this.introTimers.forEach((id) => clearTimeout(id));
      this.introTimers = [];
    }

    playIntroSequence(sound, onStageChange, onComplete) {
      this.clearIntroTimers();
      this.phase = "intro";
      this.introStage = "player";
      this.clearBoardVisuals();
      this.clearSkillObjects();
      this.resetCharacterStances();

      this.boardGroup.visible = false;
      this.playerChar.group.visible = true;
      this.bossChar.group.visible = true;
      this.playerChar.group.position.copy(this.playerLedgePos);
      this.bossChar.group.position.copy(this.bossLedgePos);
      this.playerChar.group.rotation.set(0, 0, 0);
      this.bossChar.group.rotation.set(0, 0, 0);

      // 步驟 1：特寫玩家（面對鏡頭，下方顯示 PLAYER）
      this.camTargetPos.set(this.playerLedgePos.x, this.playerLedgePos.y + 1.85, this.playerLedgePos.z + 5.6);
      this.lookAtTarget.set(this.playerLedgePos.x, this.playerLedgePos.y + 1.45, this.playerLedgePos.z);
      this.playerChar.castTimer = 0.6;
      sound.playCharacterIntro(false);
      if (onStageChange) onStageChange("player");

      // 步驟 2：特寫 BOSS（面對鏡頭，下方顯示 BOSS）
      this.introTimers.push(setTimeout(() => {
        if (this.phase !== "intro") return;
        this.introStage = "boss";
        this.camTargetPos.set(this.bossLedgePos.x, this.bossLedgePos.y + 2.35, this.bossLedgePos.z + 6.4);
        this.lookAtTarget.set(this.bossLedgePos.x, this.bossLedgePos.y + 1.9, this.bossLedgePos.z);
        this.bossChar.castTimer = 0.65;
        sound.playCharacterIntro(true);
        if (onStageChange) onStageChange("boss");
      }, 2200));

      // 步驟 3：鏡頭緩慢滑回山谷中央石台（電影感運鏡，停留 2 秒後再浮現棋盤）
      this.introTimers.push(setTimeout(() => {
        if (this.phase !== "intro") return;
        this.introStage = "board";
        if (onStageChange) onStageChange("hide");
        this.camTargetPos.set(0, 10.6, 16.4);
        this.lookAtTarget.set(0, 0.7, 0);
      }, 4500));

      // 步驟 3.5：經過 2 秒（6500ms）後，棋盤從中央石台浮現
      this.introTimers.push(setTimeout(() => {
        if (this.phase !== "intro") return;
        this.boardGroup.visible = true;
        this.boardGroup.position.y = this.boardHiddenY;
        this.boardGroup.scale.set(0.72, 0.72, 0.72);
        sound.playBoardEmerge();
        this.spawnBurst(new THREE.Vector3(0, 0.6, 0), 0x4ce3ff, 30, 4.8);
        this.introBoardAnim = { t: 0, duration: 1.2 };
      }, 6500));

      // 步驟 4：棋盤浮現完成後，雙角色同時跳上棋盤兩側
      this.introTimers.push(setTimeout(() => {
        if (this.phase !== "intro") return;
        this.introStage = "jump";
        this.playerChar.group.rotation.y = this.playerChar.baseRotY;
        this.bossChar.group.rotation.y = this.bossChar.baseRotY;

        this.introJumpAnim = { t: 0, duration: 0.95, soundPlayed: false, sound };
        const pose = this.getGameplayCameraPose();
        this.camTargetPos.copy(pose.pos);
        this.lookAtTarget.copy(pose.look);
      }, 7850));

      // 步驟 5：開戰
      this.introTimers.push(setTimeout(() => {
        if (this.phase !== "intro") return;
        this.introStage = "none";
        this.phase = "playing";
        this.canInteract = true;
        if (onComplete) onComplete();
      }, 8950));
    }

    resetForRematch() {
      this.clearIntroTimers();
      this.clearBoardVisuals();
      this.clearSkillObjects();
      this.resetCharacterStances();

      this.boardGroup.visible = true;
      this.boardGroup.position.y = this.boardShownY;
      this.boardGroup.scale.set(1, 1, 1);

      this.playerChar.group.visible = true;
      this.bossChar.group.visible = true;
      this.playerChar.group.position.copy(this.playerBattlePos);
      this.bossChar.group.position.copy(this.bossBattlePos);
      this.playerChar.group.rotation.set(0, this.playerChar.baseRotY, 0);
      this.bossChar.group.rotation.set(0, this.bossChar.baseRotY, 0);

      const pose = this.getGameplayCameraPose();
      this.camTargetPos.copy(pose.pos);
      this.lookAtTarget.copy(pose.look);

      this.introStage = "none";
      this.phase = "playing";
      this.canInteract = true;
    }

    returnToLobby() {
      this.clearIntroTimers();
      this.phase = "lobby";
      this.introStage = "none";
      this.canInteract = false;
      this.hoverMarker.visible = false;
      this.clearBoardVisuals();
      this.clearSkillObjects();
      this.resetCharacterStances();

      this.boardGroup.visible = false;
      this.playerChar.group.visible = false;
      this.bossChar.group.visible = false;
      this.camTargetPos.set(-4, 17, 36);
      this.lookAtTarget.set(0, 1.5, 0);
    }

    resetCharacterStances() {
      [this.playerChar, this.bossChar].forEach((ch) => {
        ch.defeated = false;
        ch.defeatProgress = 0;
        ch.castTimer = 0;
        ch.captureTimer = 0;
        ch.group.rotation.set(0, ch.baseRotY, 0);
      });
    }

    clearBoardVisuals() {
      for (let i = 0; i < TOTAL_CELLS; i++) {
        if (this.stoneMeshes[i]) {
          this.stonesContainer.remove(this.stoneMeshes[i]);
          this.stoneMeshes[i] = null;
        }
      }
      this.flyingAnimations.forEach((a) => {
        if (a.mesh && a.mesh.parent) a.mesh.parent.remove(a.mesh);
        if (a.tether && a.tether.parent) {
          a.tether.parent.remove(a.tether);
          a.tether.geometry.dispose();
          a.tether.material.dispose();
        }
      });
      this.flyingAnimations = [];
      this.lastMoveRing.visible = false;
    }

    clearSkillObjects() {
      this.skillObjects.forEach((obj) => {
        if (obj.mesh && obj.mesh.parent) obj.mesh.parent.remove(obj.mesh);
      });
      this.skillObjects = [];
    }

    syncBoardImmediate(board, lastMove) {
      this.clearBoardVisuals();
      for (let i = 0; i < TOTAL_CELLS; i++) {
        if (board[i] !== EMPTY) {
          const stone = this.createCrystalStone(board[i]);
          stone.position.copy(this.gridToWorld(i));
          this.stonesContainer.add(stone);
          this.stoneMeshes[i] = stone;
        }
      }
      this.setLastMoveMarker(lastMove);
    }

    setLastMoveMarker(idx) {
      if (idx >= 0 && idx < TOTAL_CELLS) {
        const pos = this.gridToWorld(idx);
        this.lastMoveRing.position.set(pos.x, pos.y + 0.04, pos.z);
        this.lastMoveRing.visible = true;
      } else {
        this.lastMoveRing.visible = false;
      }
    }

    animatePlaceStone(idx, color) {
      const charObj = color === BLACK ? this.playerChar : this.bossChar;
      charObj.castTimer = 0.45;

      const stone = this.createCrystalStone(color);
      const targetPos = this.gridToWorld(idx);
      const startPos = charObj.group.position.clone().add(new THREE.Vector3(0, 2.0, 0));

      stone.position.copy(startPos);
      this.stonesContainer.add(stone);
      this.stoneMeshes[idx] = stone;
      this.setLastMoveMarker(idx);

      this.flyingAnimations.push({
        type: "place",
        mesh: stone,
        start: startPos,
        end: targetPos,
        t: 0,
        duration: 0.28,
        arcHeight: 2.1,
        color: color === BLACK ? 0x4ce3ff : 0xff5ca8
      });
    }

    animateCaptureStones(capturedIndices, captorColor) {
      const charObj = captorColor === BLACK ? this.playerChar : this.bossChar;
      charObj.captureTimer = 0.72;

      const handPos = charObj.group.position.clone().add(
        new THREE.Vector3(captorColor === BLACK ? 0.8 : -0.8, 2.15, 0.2)
      );
      const beamColor = captorColor === BLACK ? 0x4ce3ff : 0xff5ca8;

      capturedIndices.forEach((idx, order) => {
        const mesh = this.stoneMeshes[idx];
        if (!mesh) return;
        this.stoneMeshes[idx] = null;

        const tetherGeo = new THREE.BufferGeometry().setFromPoints([mesh.position.clone(), handPos.clone()]);
        const tetherMat = new THREE.LineBasicMaterial({ color: beamColor, transparent: true, opacity: 0.85 });
        const tether = new THREE.Line(tetherGeo, tetherMat);
        this.scene.add(tether);

        this.flyingAnimations.push({
          type: "capture",
          mesh,
          tether,
          start: mesh.position.clone(),
          end: handPos.clone(),
          t: -order * 0.06,
          duration: 0.62,
          arcHeight: 2.6,
          color: beamColor
        });
      });
    }

    playUltimateFinish(winnerColor, sound, onComplete) {
      this.phase = "ultimate";
      this.canInteract = false;
      this.hoverMarker.visible = false;

      const isPlayerWin = winnerColor === BLACK;
      const caster = isPlayerWin ? this.playerChar : this.bossChar;
      const target = isPlayerWin ? this.bossChar : this.playerChar;
      const mainColor = isPlayerWin ? 0x4ce3ff : 0xff5ca8;
      const coreColor = isPlayerWin ? 0xe0f7ff : 0xffd1e8;

      this.camTargetPos.set(0, 8.8, 15.8);
      this.lookAtTarget.set(0, 1.8, 0);

      caster.castTimer = 1.6;
      sound.playUltimateSkill(isPlayerWin);

      const startPos = caster.group.position.clone().add(new THREE.Vector3(isPlayerWin ? 1.1 : -1.1, 2.0, 0));
      const endPos = target.group.position.clone().add(new THREE.Vector3(0, 1.8, 0));

      const magicCircle = new THREE.Mesh(
        new THREE.RingGeometry(0.95, 1.32, 6),
        new THREE.MeshBasicMaterial({ color: mainColor, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
      );
      magicCircle.position.copy(startPos);
      magicCircle.lookAt(endPos);
      this.scene.add(magicCircle);
      this.skillObjects.push({ type: "circle", mesh: magicCircle, t: 0 });

      setTimeout(() => {
        if (this.phase !== "ultimate") return;

        const dir = new THREE.Vector3().subVectors(endPos, startPos);
        const dist = dir.length();
        const mid = new THREE.Vector3().addVectors(startPos, endPos).multiplyScalar(0.5);

        const beamOuter = new THREE.Mesh(
          new THREE.CylinderGeometry(0.68, 0.95, dist, 8, 1, true),
          new THREE.MeshBasicMaterial({ color: mainColor, transparent: true, opacity: 0.72, side: THREE.DoubleSide })
        );
        beamOuter.position.copy(mid);
        beamOuter.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
        this.scene.add(beamOuter);
        this.skillObjects.push({ type: "beam", mesh: beamOuter, t: 0 });

        const beamCore = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.36, dist, 6),
          new THREE.MeshBasicMaterial({ color: coreColor, transparent: true, opacity: 0.96 })
        );
        beamCore.position.copy(mid);
        beamCore.quaternion.copy(beamOuter.quaternion);
        this.scene.add(beamCore);
        this.skillObjects.push({ type: "beam", mesh: beamCore, t: 0 });

        const wave = new THREE.Mesh(
          new THREE.RingGeometry(0.4, 0.9, 12),
          new THREE.MeshBasicMaterial({ color: coreColor, side: THREE.DoubleSide, transparent: true, opacity: 0.95 })
        );
        wave.position.copy(endPos);
        wave.rotation.x = -Math.PI / 2;
        this.scene.add(wave);
        this.skillObjects.push({ type: "shockwave", mesh: wave, t: 0 });

        this.cameraShake = 0.55;
        this.spawnBurst(endPos, mainColor, 55, 9.5);
        this.spawnBurst(endPos, coreColor, 30, 6.5);
        target.defeated = true;
      }, 720);

      setTimeout(() => {
        this.phase = "ended";
        if (onComplete) onComplete();
      }, 2400);
    }

    // 使用快取幾何與材質產生粒子，完全零配置開銷
    spawnBurst(origin, colorHex, count, speed) {
      const geo = this.shared.particleGeo;
      const mat = this.getParticleMaterial(colorHex);
      for (let i = 0; i < count; i++) {
        const p = new THREE.Mesh(geo, mat);
        p.position.copy(origin);
        const vel = new THREE.Vector3(
          (Math.random() - 0.5) * 2,
          Math.random() * 1.4 + 0.3,
          (Math.random() - 0.5) * 2
        ).normalize().multiplyScalar(speed * (0.4 + Math.random() * 0.7));
        this.scene.add(p);
        this.particles.push({ mesh: p, vel, life: 0.55 + Math.random() * 0.45, maxLife: 1.0 });
      }
    }

    bindEvents() {
      const dom = this.renderer.domElement;

      dom.addEventListener("pointermove", (e) => {
        if (!this.canInteract) {
          this.hoverMarker.visible = false;
          return;
        }
        const rect = dom.getBoundingClientRect();
        this.mouseNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.mouseNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        this.raycaster.setFromCamera(this.mouseNDC, this.camera);
        const hits = this.raycaster.intersectObject(this.boardHitPlane);
        if (hits.length > 0) {
          const pt = hits[0].point;
          const half = this.boardSpan * 0.5;
          const c = Math.round((pt.x + half) / this.boardSpacing);
          const r = Math.round((pt.z + half) / this.boardSpacing);
          if (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE) {
            const idx = r * BOARD_SIZE + c;
            const gridPos = this.gridToWorld(idx);
            if (Math.hypot(pt.x - gridPos.x, pt.z - gridPos.z) < this.boardSpacing * 0.48) {
              this.hoverIndex = idx;
              if (!this.stoneMeshes[idx]) {
                this.hoverMarker.position.copy(gridPos);
                this.hoverMarker.visible = true;
                dom.style.cursor = "pointer";
                return;
              }
            }
          }
        }
        this.hoverIndex = -1;
        this.hoverMarker.visible = false;
        dom.style.cursor = "default";
      });

      dom.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || !this.canInteract) return;
        const rect = dom.getBoundingClientRect();
        this.mouseNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.mouseNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        this.raycaster.setFromCamera(this.mouseNDC, this.camera);
        const hits = this.raycaster.intersectObject(this.boardHitPlane);
        if (hits.length > 0) {
          const pt = hits[0].point;
          const half = this.boardSpan * 0.5;
          const c = Math.round((pt.x + half) / this.boardSpacing);
          const r = Math.round((pt.z + half) / this.boardSpacing);
          if (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE) {
            const idx = r * BOARD_SIZE + c;
            const gridPos = this.gridToWorld(idx);
            if (Math.hypot(pt.x - gridPos.x, pt.z - gridPos.z) < this.boardSpacing * 0.49) {
              this.onBoardClick(idx);
            }
          }
        }
      });

      window.addEventListener("resize", () => {
        const w = this.container.clientWidth || window.innerWidth;
        const h = this.container.clientHeight || window.innerHeight;
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h);
        if (this.phase === "playing") {
          const pose = this.getGameplayCameraPose();
          this.camTargetPos.copy(pose.pos);
          this.lookAtTarget.copy(pose.look);
        }
      });
    }

    animate() {
      requestAnimationFrame(() => this.animate());
      const dt = Math.min(this.clock.getDelta(), 0.05);
      this.elapsed += dt;

      if (this.phase === "lobby") {
        this.camTargetPos.set(
          Math.sin(this.elapsed * 0.14) * 9,
          16.5 + Math.sin(this.elapsed * 0.25) * 0.8,
          35.5 + Math.cos(this.elapsed * 0.14) * 3.5
        );
        this.lookAtTarget.set(0, 1.6, -2);
      }

      let lerpSpeed = 3.8;
      if (this.phase === "intro") {
        lerpSpeed = this.introStage === "board" ? 1.55 : 2.8;
      }
      this.camPos.lerp(this.camTargetPos, Math.min(1, lerpSpeed * dt));
      this.lookAt.lerp(this.lookAtTarget, Math.min(1, lerpSpeed * dt));

      if (this.cameraShake > 0.001) {
        this.camera.position.set(
          this.camPos.x + (Math.random() - 0.5) * this.cameraShake,
          this.camPos.y + (Math.random() - 0.5) * this.cameraShake,
          this.camPos.z + (Math.random() - 0.5) * this.cameraShake
        );
        this.cameraShake = Math.max(0, this.cameraShake - dt * 1.15);
      } else {
        this.camera.position.copy(this.camPos);
      }
      this.camera.lookAt(this.lookAt);

      if (this.introBoardAnim) {
        this.introBoardAnim.t += dt;
        const p = Math.min(1, this.introBoardAnim.t / this.introBoardAnim.duration);
        const ease = 1 - Math.pow(1 - p, 3);
        this.boardGroup.position.y = this.boardHiddenY + (this.boardShownY - this.boardHiddenY) * ease;
        const sc = 0.72 + 0.28 * ease;
        this.boardGroup.scale.set(sc, sc, sc);
        if (p >= 1) this.introBoardAnim = null;
      }

      if (this.introJumpAnim) {
        this.introJumpAnim.t += dt;
        const p = Math.min(1, this.introJumpAnim.t / this.introJumpAnim.duration);
        const arc = Math.sin(p * Math.PI) * 5.2;

        this.playerChar.group.position.lerpVectors(this.playerLedgePos, this.playerBattlePos, p);
        this.playerChar.group.position.y += arc;
        this.bossChar.group.position.lerpVectors(this.bossLedgePos, this.bossBattlePos, p);
        this.bossChar.group.position.y += arc;

        if (p >= 1) {
          if (!this.introJumpAnim.soundPlayed) {
            this.introJumpAnim.soundPlayed = true;
            this.introJumpAnim.sound.playJumpLand();
            this.spawnBurst(this.playerBattlePos.clone().add(new THREE.Vector3(0, 0.3, 0)), 0x4ce3ff, 18, 4.2);
            this.spawnBurst(this.bossBattlePos.clone().add(new THREE.Vector3(0, 0.3, 0)), 0xff5ca8, 18, 4.2);
          }
          this.introJumpAnim = null;
        }
      }

      this.updateCharacterAnim(this.playerChar, dt, 0);
      this.updateCharacterAnim(this.bossChar, dt, 1.8);

      for (let i = this.flyingAnimations.length - 1; i >= 0; i--) {
        const a = this.flyingAnimations[i];
        a.t += dt;
        if (a.t < 0) continue;
        const p = Math.min(1, a.t / a.duration);

        if (a.type === "place") {
          const ease = 1 - Math.pow(1 - p, 2);
          a.mesh.position.lerpVectors(a.start, a.end, ease);
          a.mesh.position.y += Math.sin(p * Math.PI) * a.arcHeight;
          a.mesh.rotation.y = p * Math.PI;
          if (p >= 1) {
            a.mesh.position.copy(a.end);
            a.mesh.rotation.y = 0;
            this.spawnBurst(a.end.clone().add(new THREE.Vector3(0, 0.15, 0)), a.color, 8, 2.2);
            this.flyingAnimations.splice(i, 1);
          }
        } else if (a.type === "capture") {
          const ease = p * p * (3 - 2 * p);
          a.mesh.position.lerpVectors(a.start, a.end, ease);
          a.mesh.position.y += Math.sin(p * Math.PI) * a.arcHeight;
          a.mesh.rotation.x += dt * 7;
          a.mesh.rotation.y += dt * 9;
          a.mesh.scale.setScalar(1 - ease * 0.72);

          if (a.tether) {
            const posAttr = a.tether.geometry.attributes.position;
            posAttr.setXYZ(0, a.mesh.position.x, a.mesh.position.y + 0.15, a.mesh.position.z);
            posAttr.setXYZ(1, a.end.x, a.end.y, a.end.z);
            posAttr.needsUpdate = true;
          }

          if (p >= 1) {
            if (a.mesh.parent) a.mesh.parent.remove(a.mesh);
            if (a.tether && a.tether.parent) {
              a.tether.parent.remove(a.tether);
              a.tether.geometry.dispose();
              a.tether.material.dispose();
            }
            this.spawnBurst(a.end, a.color, 12, 3.2);
            this.flyingAnimations.splice(i, 1);
          }
        }
      }

      for (let i = this.skillObjects.length - 1; i >= 0; i--) {
        const s = this.skillObjects[i];
        s.t += dt;
        if (s.type === "circle") {
          s.mesh.rotation.z += dt * 5.2;
          s.mesh.scale.setScalar(1 + Math.sin(s.t * 10) * 0.12);
          if (s.t > 1.65) s.mesh.material.opacity = Math.max(0, 1 - (s.t - 1.65) * 2.5);
        } else if (s.type === "beam") {
          const pulse = 1 + Math.sin(s.t * 36) * 0.18;
          s.mesh.scale.set(pulse, 1, pulse);
          if (s.t > 0.85) s.mesh.material.opacity = Math.max(0, 0.8 - (s.t - 0.85) * 1.4);
        } else if (s.type === "shockwave") {
          s.mesh.scale.setScalar(1 + s.t * 8.5);
          s.mesh.material.opacity = Math.max(0, 0.95 - s.t * 1.1);
        }
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.life -= dt;
        pt.vel.y -= 9.2 * dt;
        pt.mesh.position.addScaledVector(pt.vel, dt);
        pt.mesh.rotation.x += dt * 5;
        pt.mesh.scale.setScalar(Math.max(0.01, pt.life / pt.maxLife));
        if (pt.life <= 0) {
          this.scene.remove(pt.mesh);
          this.particles.splice(i, 1);
        }
      }

      const snowAttr = this.snowPoints.geometry.attributes.position;
      for (let i = 0; i < snowAttr.count; i++) {
        let y = snowAttr.getY(i) - dt * 2.4;
        let x = snowAttr.getX(i) + Math.sin(this.elapsed * 0.7 + i) * dt * 0.45;
        if (y < -1) y = 33;
        if (x > 38) x = -38;
        snowAttr.setXY(i, x, y);
      }
      snowAttr.needsUpdate = true;

      this.brazierLights.forEach((b) => {
        b.light.intensity = 1.45 + Math.sin(this.elapsed * 9 + b.phase) * 0.28;
        b.flame.scale.setScalar(0.9 + Math.sin(this.elapsed * 12 + b.phase) * 0.16);
        b.flame.rotation.y += dt * 2.5;
      });

      this.floatingRocks.forEach((r) => {
        r.mesh.position.y = r.baseY + Math.sin(this.elapsed * 0.55 + r.phase) * 0.75;
        r.mesh.rotation.y += dt * 0.06;
      });

      this.banners.forEach((b) => {
        b.mesh.rotation.x = Math.sin(this.elapsed * 2.4 + b.phase) * 0.09;
      });

      if (this.arenaRuneRing) {
        this.arenaRuneRing.rotation.y += dt * 0.14;
      }

      if (this.lastMoveRing.visible) {
        this.lastMoveRing.rotation.y += dt * 1.4;
      }

      this.renderer.render(this.scene, this.camera);
    }

    updateCharacterAnim(ch, dt, phaseOffset) {
      if (!ch.group.visible) return;

      if (ch.defeated) {
        ch.defeatProgress = Math.min(1, ch.defeatProgress + dt * 2.4);
        const ease = 1 - Math.pow(1 - ch.defeatProgress, 2);
        const dir = ch === this.playerChar ? -1 : 1;
        ch.group.rotation.z = -dir * ease * (Math.PI * 0.46);
        ch.group.position.y = 0.26 + Math.sin(ease * Math.PI) * 0.45 - ease * 0.15;
        return;
      }

      if (!this.introJumpAnim) {
        const onLedge = this.phase === "intro" && (this.introStage === "player" || this.introStage === "boss" || this.introStage === "board");
        const base = onLedge
          ? (ch === this.playerChar ? this.playerLedgePos : this.bossLedgePos)
          : (ch === this.playerChar ? this.playerBattlePos : this.bossBattlePos);
        const bob = ch === this.bossChar
          ? Math.sin(this.elapsed * 2.5 + phaseOffset) * 0.18 + 0.14
          : Math.sin(this.elapsed * 2.2 + phaseOffset) * 0.05;
        ch.group.position.y = base.y + bob;
      }

      if (ch.castTimer > 0) {
        ch.castTimer = Math.max(0, ch.castTimer - dt);
        const swing = Math.sin((ch.castTimer / 0.45) * Math.PI);
        ch.rightArm.rotation.x = -swing * 1.55;
      } else if (ch.captureTimer > 0) {
        ch.captureTimer = Math.max(0, ch.captureTimer - dt);
        const lift = Math.sin((ch.captureTimer / 0.72) * Math.PI);
        ch.leftArm.rotation.x = -lift * 1.45;
        ch.rightArm.rotation.x = -lift * 1.45;
      } else {
        ch.rightArm.rotation.x *= 0.85;
        ch.leftArm.rotation.x *= 0.85;
      }
    }
  }

  /* ==========================================================================
   * 四、遊戲流程控制器與 UI 串接
   * ======================================================================== */
  class GoGameController {
    constructor() {
      this.sound = new SoundEngine();
      this.ai = new StrongGoAI();
      this.aiWorker = createAIWorker();
      this.aiRequestId = 0;
      this.pendingAICallback = null;

      if (this.aiWorker) {
        this.aiWorker.onmessage = (e) => {
          const { requestId, moveIdx } = e.data;
          if (requestId === this.aiRequestId && this.pendingAICallback) {
            const cb = this.pendingAICallback;
            this.pendingAICallback = null;
            cb(moveIdx);
          }
        };
        this.aiWorker.onerror = () => {
          // 若背景 Worker 發生異常，自動降級為分時段非同步運算
          this.aiWorker = null;
        };
      }

      this.scene3D = new IceValleyScene(
        document.getElementById("canvas-container"),
        (idx) => this.handlePlayerMove(idx)
      );

      this.ui = {
        startScreen: document.getElementById("start-screen"),
        exitScreen: document.getElementById("exit-screen"),
        introBanner: document.getElementById("intro-banner"),
        introRoleTitle: document.getElementById("intro-role-title"),
        introRoleSub: document.getElementById("intro-role-sub"),
        topLeftControls: document.getElementById("top-left-controls"),
        hudPanel: document.getElementById("hud-panel"),
        gameoverModal: document.getElementById("gameover-modal"),
        toast: document.getElementById("toast-banner"),

        btnStart: document.getElementById("btn-start"),
        btnExit: document.getElementById("btn-exit"),
        btnReturnFromExit: document.getElementById("btn-return-from-exit"),

        playerCardWrap: document.getElementById("player-card-wrap"),
        bossCardWrap: document.getElementById("boss-card-wrap"),
        playerCaptures: document.getElementById("player-captures"),
        bossCaptures: document.getElementById("boss-captures"),
        statusMain: document.getElementById("status-main"),
        statusSub: document.getElementById("status-sub"),

        btnPass: document.getElementById("btn-pass"),
        btnUndo: document.getElementById("btn-undo"),
        btnResign: document.getElementById("btn-resign"),

        btnCamera: document.getElementById("btn-camera"),
        btnBgmToggle: document.getElementById("btn-bgm-toggle"),
        btnSfxToggle: document.getElementById("btn-sfx-toggle"),
        bgmVolume: document.getElementById("bgm-volume"),

        winnerTag: document.getElementById("winner-tag"),
        winnerTitle: document.getElementById("winner-title"),
        winnerSubtitle: document.getElementById("winner-subtitle"),
        endPlayerCaptures: document.getElementById("end-player-captures"),
        endBossCaptures: document.getElementById("end-boss-captures"),
        btnPlayAgain: document.getElementById("btn-play-again"),
        btnBackLobby: document.getElementById("btn-back-lobby")
      };

      this.toastTimer = null;
      this.resetGameState();
      this.bindUIEvents();
    }

    cancelPendingAI() {
      this.aiRequestId++;
      this.pendingAICallback = null;
    }

    resetGameState() {
      this.cancelPendingAI();
      this.board = new Int8Array(TOTAL_CELLS);
      this.currentTurn = BLACK;
      this.playerCaptures = 0;
      this.bossCaptures = 0;
      this.moveCount = 0;
      this.koIdx = -1;
      this.lastMove = -1;
      this.consecutivePasses = 0;
      this.superkoSet = new Set([boardToHash(this.board)]);
      this.history = [];
      this.isBusy = false;
      this.gameOver = false;
    }

    saveSnapshot() {
      this.history.push({
        board: new Int8Array(this.board),
        currentTurn: this.currentTurn,
        playerCaptures: this.playerCaptures,
        bossCaptures: this.bossCaptures,
        moveCount: this.moveCount,
        koIdx: this.koIdx,
        lastMove: this.lastMove,
        consecutivePasses: this.consecutivePasses,
        superkoArr: Array.from(this.superkoSet)
      });
    }

    showToast(msg, duration = 1800) {
      this.ui.toast.textContent = msg;
      this.ui.toast.classList.add("show");
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => {
        this.ui.toast.classList.remove("show");
      }, duration);
    }

    setIntroBanner(stage) {
      if (stage === "player") {
        this.ui.introBanner.classList.remove("boss-mode");
        this.ui.introRoleTitle.textContent = "PLAYER";
        this.ui.introRoleSub.textContent = "冰原騎士 · 黑曜霜晶先手";
        this.ui.introBanner.classList.add("show");
      } else if (stage === "boss") {
        this.ui.introBanner.classList.remove("show");
        setTimeout(() => {
          if (this.scene3D.phase !== "intro") return;
          this.ui.introBanner.classList.add("boss-mode");
          this.ui.introRoleTitle.textContent = "BOSS";
          this.ui.introRoleSub.textContent = "寒霜魔王 · 寒玉冰晶後手";
          this.ui.introBanner.classList.add("show");
        }, 180);
      } else {
        this.ui.introBanner.classList.remove("show");
      }
    }

    updateHUD(subMsg) {
      this.ui.playerCaptures.textContent = String(this.playerCaptures);
      this.ui.bossCaptures.textContent = String(this.bossCaptures);

      const isPlayerTurn = this.currentTurn === BLACK;

      this.ui.playerCardWrap.classList.toggle("active-turn", isPlayerTurn && !this.gameOver);
      this.ui.bossCardWrap.classList.toggle("active-turn", !isPlayerTurn && !this.gameOver);

      if (this.gameOver) {
        this.ui.statusMain.textContent = "對局已結束";
      } else if (isPlayerTurn) {
        this.ui.statusMain.textContent = "輪到玩家落子（請點擊交叉點）";
      } else {
        this.ui.statusMain.textContent = "寒霜魔王思考中...";
      }

      if (subMsg) {
        this.ui.statusSub.textContent = `第 ${this.moveCount} 手 · ${subMsg}`;
      }

      const lockPlayerBtns = this.isBusy || this.gameOver || !isPlayerTurn;
      this.ui.btnPass.disabled = lockPlayerBtns;
      this.ui.btnUndo.disabled = lockPlayerBtns || this.history.length === 0;
      this.ui.btnResign.disabled = this.isBusy || this.gameOver;
    }

    bindUIEvents() {
      this.ui.btnStart.addEventListener("click", () => {
        this.sound.ensureContext();
        this.sound.playBGM();
        this.ui.startScreen.classList.remove("active");
        this.resetGameState();

        this.scene3D.playIntroSequence(
          this.sound,
          (stage) => this.setIntroBanner(stage),
          () => {
            this.ui.hudPanel.classList.add("visible");
            this.ui.topLeftControls.classList.add("visible");
            this.updateHUD("冰谷對決開始，由玩家執黑先手");
            this.showToast("對決開始！輪到你落子", 1800);
          }
        );
      });

      this.ui.btnExit.addEventListener("click", () => {
        this.ui.startScreen.classList.remove("active");
        this.ui.exitScreen.classList.add("active");
      });

      this.ui.btnReturnFromExit.addEventListener("click", () => {
        this.ui.exitScreen.classList.remove("active");
        this.ui.startScreen.classList.add("active");
      });

      this.ui.btnPass.addEventListener("click", () => {
        if (this.isBusy || this.gameOver || this.currentTurn !== BLACK) return;
        this.saveSnapshot();
        this.consecutivePasses++;
        this.koIdx = -1;
        this.lastMove = -1;
        this.moveCount++;
        this.sound.playStonePlace(true);
        this.showToast("玩家選擇虛手 (Pass)", 1500);

        if (this.consecutivePasses >= 2) {
          this.finishByScoring();
        } else {
          this.currentTurn = WHITE;
          this.updateHUD("玩家虛手，輪到寒霜魔王回應");
          this.triggerAITurn(true, false);
        }
      });

      this.ui.btnUndo.addEventListener("click", () => {
        if (this.isBusy || this.gameOver || this.currentTurn !== BLACK || this.history.length === 0) return;

        let steps = this.history.length >= 2 ? 2 : 1;
        let snap = null;
        while (steps-- > 0 && this.history.length > 0) {
          snap = this.history.pop();
        }
        if (!snap) return;

        this.board = snap.board;
        this.currentTurn = BLACK;
        this.playerCaptures = snap.playerCaptures;
        this.bossCaptures = snap.bossCaptures;
        this.moveCount = snap.moveCount;
        this.koIdx = snap.koIdx;
        this.lastMove = snap.lastMove;
        this.consecutivePasses = snap.consecutivePasses;
        this.superkoSet = new Set(snap.superkoArr);

        this.scene3D.syncBoardImmediate(this.board, this.lastMove);
        this.sound.playStonePlace(true);
        this.updateHUD("已悔棋，請重新選擇落子位置");
        this.showToast("已退回上一回合", 1400);
      });

      this.ui.btnResign.addEventListener("click", () => {
        if (this.isBusy || this.gameOver) return;
        this.finishGame(WHITE, "玩家選擇認輸", "寒霜魔王施放極寒暗焰終結戰場！");
      });

      this.ui.btnCamera.addEventListener("click", () => {
        const mode = this.scene3D.toggleCameraMode();
        this.ui.btnCamera.textContent = mode === "tactical"
          ? "視角：3D 峽谷"
          : "視角：高空俯視";
      });

      this.ui.btnBgmToggle.addEventListener("click", () => {
        const on = this.sound.toggleBGM();
        this.ui.btnBgmToggle.textContent = on ? "BGM：開" : "BGM：關";
      });

      this.ui.btnSfxToggle.addEventListener("click", () => {
        const on = this.sound.toggleSFX();
        this.ui.btnSfxToggle.textContent = on ? "音效：開" : "音效：關";
      });

      this.ui.bgmVolume.addEventListener("input", (e) => {
        this.sound.setBGMVolume(parseFloat(e.target.value));
      });

      this.ui.btnPlayAgain.addEventListener("click", () => {
        this.ui.gameoverModal.classList.remove("active");
        this.resetGameState();
        this.scene3D.resetForRematch();
        this.ui.hudPanel.classList.add("visible");
        this.ui.topLeftControls.classList.add("visible");
        this.updateHUD("新一局開始，請點擊棋盤落子");
        this.showToast("新對局開始！", 1700);
      });

      this.ui.btnBackLobby.addEventListener("click", () => {
        this.ui.gameoverModal.classList.remove("active");
        this.ui.hudPanel.classList.remove("visible");
        this.ui.topLeftControls.classList.remove("visible");
        this.setIntroBanner("hide");
        this.resetGameState();
        this.scene3D.returnToLobby();
        this.ui.startScreen.classList.add("active");
      });
    }

    handlePlayerMove(idx) {
      if (this.isBusy || this.gameOver || this.currentTurn !== BLACK) return;

      const res = tryPlayMove(this.board, idx, BLACK, this.koIdx, this.superkoSet);
      if (!res.legal) {
        this.sound.playError();
        this.showToast(res.reason, 1400);
        return;
      }

      this.saveSnapshot();
      this.applyMoveResult(idx, BLACK, res);

      this.currentTurn = WHITE;
      this.isBusy = true;
      this.scene3D.canInteract = false;
      this.updateHUD(
        res.captured.length > 0
          ? `玩家漂亮提走魔王 ${res.captured.length} 子！`
          : "寒霜魔王正在推演應手"
      );
      this.triggerAITurn(false, res.captured.length > 0);
    }

    // 平行在背景執行 AI，同時讓玩家的落子與提子動畫順暢播完，完全不掉幀
    triggerAITurn(playerJustPassed, hadCapture) {
      this.isBusy = true;
      this.scene3D.canInteract = false;
      this.updateHUD();

      const reqId = ++this.aiRequestId;
      const startTime = performance.now();
      const minAnimDelay = hadCapture ? 760 : 440;

      const commitAIMove = (moveIdx) => {
        if (this.gameOver || reqId !== this.aiRequestId) return;
        const waitMs = Math.max(0, minAnimDelay - (performance.now() - startTime));

        setTimeout(() => {
          if (this.gameOver || reqId !== this.aiRequestId) return;

          if (moveIdx === -1) {
            this.saveSnapshot();
            this.consecutivePasses++;
            this.koIdx = -1;
            this.lastMove = -1;
            this.moveCount++;
            this.sound.playStonePlace(false);
            this.showToast("寒霜魔王選擇虛手 (Pass)", 1800);

            if (this.consecutivePasses >= 2) {
              this.finishByScoring();
              return;
            }
            this.currentTurn = BLACK;
            this.isBusy = false;
            this.scene3D.canInteract = true;
            this.updateHUD("魔王虛手；若你亦虛手將立即結算");
            return;
          }

          const res = tryPlayMove(this.board, moveIdx, WHITE, this.koIdx, this.superkoSet);
          if (!res.legal) {
            this.consecutivePasses++;
            this.currentTurn = BLACK;
            this.isBusy = false;
            this.scene3D.canInteract = true;
            this.updateHUD("寒霜魔王虛手，輪到玩家落子");
            return;
          }

          this.saveSnapshot();
          this.applyMoveResult(moveIdx, WHITE, res);

          this.currentTurn = BLACK;
          this.isBusy = false;
          this.scene3D.canInteract = true;

          const r = ((moveIdx / BOARD_SIZE) | 0) + 1;
          const c = (moveIdx % BOARD_SIZE) + 1;
          this.updateHUD(
            res.captured.length > 0
              ? `魔王落子 (${c},${r}) 並提走你 ${res.captured.length} 子！`
              : `魔王落子於 (${c},${r})，輪到玩家反擊`
          );
        }, waitMs);
      };

      // 優先丟給背景 Web Worker 執行（零主執行緒負擔）
      if (this.aiWorker) {
        this.pendingAICallback = commitAIMove;
        this.aiWorker.postMessage({
          requestId: reqId,
          board: Array.from(this.board),
          color: WHITE,
          koIdx: this.koIdx,
          lastMove: this.lastMove,
          moveCount: this.moveCount,
          superkoArr: Array.from(this.superkoSet),
          opponentPassed: playerJustPassed
        });
      } else {
        // 備援：分時段非同步運算（每幀只用 6ms，同樣不卡畫面）
        this.ai.chooseMoveAsync(
          this.board,
          WHITE,
          this.koIdx,
          this.lastMove,
          this.moveCount,
          this.superkoSet,
          playerJustPassed,
          () => this.gameOver || reqId !== this.aiRequestId,
          commitAIMove
        );
      }
    }

    applyMoveResult(idx, color, res) {
      this.board = res.board;
      this.koIdx = res.nextKo;
      this.lastMove = idx;
      this.consecutivePasses = 0;
      this.moveCount++;
      this.superkoSet.add(boardToHash(this.board));

      this.scene3D.animatePlaceStone(idx, color);
      this.sound.playStonePlace(color === BLACK);

      if (res.captured.length > 0) {
        if (color === BLACK) this.playerCaptures += res.captured.length;
        else this.bossCaptures += res.captured.length;

        setTimeout(() => {
          this.scene3D.animateCaptureStones(res.captured, color);
          this.sound.playCapture(res.captured.length);
          this.showToast(
            color === BLACK
              ? `玩家提子 ×${res.captured.length}`
              : `寒霜魔王提子 ×${res.captured.length}`,
            1500
          );
        }, 210);
      }
    }

    finishByScoring() {
      const score = computeChineseScore(this.board);
      const diff = Math.abs(score.blackScore - score.whiteScore).toFixed(1);
      const subtitle = score.winner === BLACK
        ? `雙方虛手終局 · 玩家以 ${diff} 目優勢勝出（${score.blackScore.toFixed(1)} : ${score.whiteScore.toFixed(1)}）`
        : `雙方虛手終局 · 寒霜魔王以 ${diff} 目優勢勝出（${score.whiteScore.toFixed(1)} : ${score.blackScore.toFixed(1)}）`;
      this.finishGame(score.winner, "雙方虛手 · 數目結算", subtitle);
    }

    finishGame(winnerColor, tagText, subtitle) {
      this.cancelPendingAI();
      this.gameOver = true;
      this.isBusy = true;
      this.scene3D.canInteract = false;
      this.ui.hudPanel.classList.remove("visible");
      this.ui.topLeftControls.classList.remove("visible");

      const isPlayerWin = winnerColor === BLACK;
      this.showToast(
        isPlayerWin ? "冰原騎士施放【極光碎冰斬】" : "寒霜魔王施放【深淵冰焰砲】",
        2300
      );

      this.scene3D.playUltimateFinish(winnerColor, this.sound, () => {
        this.ui.winnerTag.textContent = tagText;
        this.ui.winnerTitle.textContent = isPlayerWin ? "冰原騎士勝利！" : "寒霜魔王勝利！";
        this.ui.winnerSubtitle.textContent = subtitle;
        this.ui.endPlayerCaptures.textContent = String(this.playerCaptures);
        this.ui.endBossCaptures.textContent = String(this.bossCaptures);
        this.ui.gameoverModal.classList.add("active");
      });
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    new GoGameController();
  });
})();
