import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Dialog } from "../../components/Dialog";
import { showToast } from "../../core/toast";
import { ago, looksLikeClientId, whenLabel, type GcalStatus } from "./google";
import type { SpanEvent } from "./span";

const SETUP_DOC = "https://github.com/yujia-cha/deskboard/blob/main/docs/GOOGLE_CALENDAR.md";

/**
 * 구글 캘린더 연결 — 상태에 따라 한 대화상자가 모양을 바꾼다:
 * 미연결(입력) → 진행 중(브라우저 승인 대기) → 연결됨(계정·동기화·해제). 만료는 미연결 + 오류 문장.
 * 상태는 `gcal://status` 로 오므로 브라우저에서 승인하면 저절로 "연결됨" 으로 넘어간다.
 */
export function GoogleConnectDialog({ status, onClose, onRefresh }: {
  status: GcalStatus | null;
  onClose(): void;
  onRefresh(): void;
}) {
  const [clientId, setClientId] = useState(status?.client_id ?? "");
  const [secret, setSecret] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (status?.client_id) setClientId((c) => c || status.client_id); }, [status?.client_id]);
  // "N분 전" 이 대화상자를 열어 둔 동안에도 맞도록
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const connect = async () => {
    setErr(null);
    try { await invoke("gcal_login", { clientId: clientId.trim(), clientSecret: secret.trim() || null }); setSecret(""); }
    catch (e) { setErr(String(e)); }
  };
  const disconnect = async () => {
    try {
      await invoke("gcal_logout");
      onClose();
      showToast({ message: "구글 캘린더 연결을 해제했어요" });
    } catch (e) { setErr(String(e)); }
  };

  if (status?.login_in_progress) {
    return (
      <Dialog title="구글 캘린더 연결" onClose={onClose}
        description="열린 브라우저에서 구글 계정을 고르고 허용해 주세요. 3분 안에 끝내지 않으면 취소돼요."
        actions={<>
          <button type="button" onClick={() => invoke("gcal_cancel_login")}>연결 취소</button>
          <button type="button" className="primary" onClick={onClose}>닫기</button>
        </>}>
        <p className="gcal-wait" role="status" aria-live="polite">브라우저의 승인을 기다리는 중…</p>
      </Dialog>
    );
  }

  if (status?.connected) {
    const error = err ?? status.error;
    return (
      <Dialog title="구글 캘린더" onClose={onClose} initialFocus=".primary"
        description={<>{status.account || "구글 계정"}의 일정을 <b>읽기 전용</b>으로 함께 보여 줘요. 고치거나 지우는 일은 구글 캘린더에서 해 주세요.</>}
        actions={<>
          <button type="button" className="danger" onClick={disconnect}>연결 해제</button>
          <span className="spacer" />
          <button type="button" onClick={onRefresh}>지금 새로고침</button>
          <button type="button" className="primary" onClick={onClose}>닫기</button>
        </>}>
        <dl className="gcal-meta">
          <dt>계정</dt><dd>{status.account || "확인 중…"}</dd>
          <dt>마지막 동기화</dt><dd>{status.last_sync ? ago(status.last_sync, now) : "아직 없음"}</dd>
          <dt>보이는 캘린더</dt><dd>구글 캘린더에서 체크해 둔 캘린더</dd>
        </dl>
        {error && <p className="gcal-error" role="alert">{error}</p>}
      </Dialog>
    );
  }

  const idOk = looksLikeClientId(clientId);
  const error = err ?? status?.error ?? null;
  return (
    <Dialog title="구글 캘린더 연결" onClose={onClose} initialFocus={clientId ? ".primary" : "#gcal-client-id"}
      description={<>구글 계정의 일정을 이 위젯에 <b>읽기 전용</b>으로 함께 보여 줘요. 직접 만든 OAuth 클라이언트(데스크톱 앱)가 필요해요.{" "}
        <button type="button" className="gcal-link" onClick={() => openUrl(SETUP_DOC).catch(console.warn)}>설정 방법 보기</button></>}
      actions={<>
        <button type="button" onClick={onClose}>취소</button>
        <button type="button" className="primary" onClick={connect} disabled={!idOk}>브라우저로 연결</button>
      </>}>
      <form className="gcal-form" onSubmit={(e) => { e.preventDefault(); if (idOk) connect(); }}>
        <label htmlFor="gcal-client-id">Client ID</label>
        <input id="gcal-client-id" type="text" value={clientId} spellCheck={false} autoComplete="off"
          placeholder="1234-abc.apps.googleusercontent.com" aria-invalid={!!clientId && !idOk}
          onChange={(e) => setClientId(e.target.value)} />
        {clientId && !idOk && <span className="gcal-hint">….apps.googleusercontent.com 으로 끝나야 해요</span>}
        <label htmlFor="gcal-client-secret">Client Secret</label>
        <input id="gcal-client-secret" type="password" value={secret} spellCheck={false} autoComplete="off"
          placeholder={status?.has_secret ? "저장돼 있어요 — 바꿀 때만 입력" : "GOCSPX-…"}
          onChange={(e) => setSecret(e.target.value)} />
        <span className="gcal-hint">이 PC 에 암호화해 저장해요 (Windows 계정으로만 열림)</span>
        {/* Enter 로 제출되게 — 버튼은 아래 줄에 있다 */}
        <button type="submit" hidden />
      </form>
      {error && <p className="gcal-error" role="alert">{error}</p>}
    </Dialog>
  );
}

/** 구글 일정 읽기 전용 보기 — 고치기·지우기 대신 구글 캘린더로 보낸다. */
export function GoogleEventDialog({ ev, onClose }: { ev: SpanEvent; onClose(): void }) {
  return (
    <Dialog title={ev.title} onClose={onClose} initialFocus=".primary" description={whenLabel(ev)}
      actions={<>
        <button type="button" onClick={onClose}>닫기</button>
        {ev.html_link && (
          <button type="button" className="primary" onClick={() => { openUrl(ev.html_link!).catch(console.warn); onClose(); }}>
            구글 캘린더에서 열기
          </button>
        )}
      </>}>
      <p className="gcal-cal"><i style={{ background: ev.color || "var(--accent)" }} aria-hidden />{ev.calendar_name || "구글 캘린더"} · 읽기 전용</p>
      {ev.note && <p className="gcal-note">{ev.note}</p>}
    </Dialog>
  );
}
