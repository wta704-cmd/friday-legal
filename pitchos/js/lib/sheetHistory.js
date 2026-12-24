// 시트·모달·피커 오버레이의 히스토리 스택 — DOM·history API와 떨어진 순수 로직.
//
// 규칙
//  · 오버레이 한 장 = 히스토리 항목 하나. 열 때 `pushState({ jokbalSheet: token })`.
//    겹쳐 열면(팀원 시트 위 바텀 피커, 시트 위 확인 모달) 한 항목씩 더 쌓인다.
//  · 기기 뒤로가기(popstate): 새 상태의 토큰이 스택에 있으면 그 위의 오버레이만,
//    상태가 비었으면(null) 전부 닫는다.
//  · X·배경·Esc·코드 close(): 지금 히스토리 항목이 그 오버레이의 토큰이면
//    history.back() 한 단계를 예약해 항목을 지운다(pendingBacks).
//  · close() 직후 같은 호출에서 다른 오버레이를 열면(경기 수정, 팀 만들기/참여)
//    back() 대신 지금 항목을 새 토큰으로 바꿔치기한다(reclaim) — 비동기 popstate와
//    새 pushState가 엇갈리지 않는다.
//  · close()가 겹치면(확인 모달 → 곧바로 아래 시트 close) pendingBacks가 2가 되고,
//    popstate가 도착할 때마다 다음 back()을 이어 부른다.

export const SHEET_STATE_KEY = 'jokbalSheet';

/** history.state에서 이 오버레이 항목의 토큰을 읽는다. 없으면 null. */
export function sheetTokenFromState(state) {
  if (!state || typeof state !== 'object') return null;
  const token = state[SHEET_STATE_KEY];
  return token === undefined || token === null ? null : token;
}

export function createSheetHistory() {
  let seq = 0;
  let entries = []; // 열린 오버레이 토큰, 아래 → 위
  let pendingBacks = 0; // close()가 예약한 history.back() 단계 수

  return {
    get entries() {
      return [...entries];
    },
    get top() {
      return entries.length ? entries[entries.length - 1] : null;
    },
    get pendingBacks() {
      return pendingBacks;
    },

    /**
     * 새 오버레이를 연다 — 토큰을 발급하고 히스토리 동작을 정한다.
     * 직전 close()의 back()이 아직 나가지 않았으면 그 항목을 이어받아(replace) 쓴다.
     * @returns {{ token: number, history: 'push' | 'replace' }}
     */
    open() {
      seq += 1;
      const token = seq;
      entries.push(token);
      if (pendingBacks > 0) {
        pendingBacks -= 1;
        return { token, history: 'replace' };
      }
      return { token, history: 'push' };
    },

    /**
     * close() — 스택에서 뺀다. 지금 항목이 이 오버레이 것이거나 앞서 예약한
     * back이 아직 남아 있으면 history.back() 한 단계를 예약한다.
     * @returns {{ history: 'back' | 'none', pendingBacks: number }}
     */
    close(token, currentToken) {
      if (!entries.includes(token)) return { history: 'none', pendingBacks };
      entries = entries.filter((item) => item !== token);
      if (currentToken === token || pendingBacks > 0) {
        pendingBacks += 1;
        return { history: 'back', pendingBacks };
      }
      return { history: 'none', pendingBacks };
    },

    /** close({ to }) — 항목을 새 화면 해시로 바꿔치기하므로 back을 예약하지 않는다. */
    closeWithReplace(token) {
      entries = entries.filter((item) => item !== token);
      return { history: 'replace', pendingBacks };
    },

    /** 예약된 back 한 단계를 꺼낸다. true면 호출자가 history.back()을 부른다. */
    takeBack() {
      if (pendingBacks <= 0) return false;
      pendingBacks -= 1;
      return true;
    },

    /** 예약된 back을 버린다(방금 닫은 항목을 새 해시로 바꿔치기할 때). */
    cancelBacks() {
      pendingBacks = 0;
    },

    /**
     * popstate 처리 — 새 상태의 토큰을 보고 닫을 오버레이(위에서부터)를 정한다.
     *  · 스택에 있는 토큰 → 그 위 항목들만 (그 토큰의 오버레이는 남는다)
     *  · null → 전부
     *  · 모르는 토큰(이미 닫힌 항목·앞으로 가기) → 아무것도 닫지 않고,
     *    resync로 지금 스택의 맨 위 토큰을 돌려준다
     * @returns {{ close: number[], resync: number | null }}
     */
    pop(stateToken) {
      const idx = stateToken === null ? -1 : entries.lastIndexOf(stateToken);
      if (idx >= 0) {
        const close = entries.slice(idx + 1).reverse();
        entries = entries.slice(0, idx + 1);
        return { close, resync: null };
      }
      if (stateToken === null) {
        const close = [...entries].reverse();
        entries = [];
        return { close, resync: null };
      }
      return { close: [], resync: entries.length ? entries[entries.length - 1] : null };
    },
  };
}
