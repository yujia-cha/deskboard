/** 원형 게이지 (0~100). 값에 따라 ok/warn/danger 색으로 바뀐다. */
import type { ReactNode } from "react";
import "./Fill.css";

/**
 * `size` 를 주면 그 크기(px)로, 안 주면 **남은 칸을 채운다**(`Fill.css`) — 부모가 세로 flex 여야 한다.
 */
export function Gauge({ value, label, sub, size, stroke, children }: {
  value: number | null; label: string; sub?: string; size?: number; stroke?: number;
  /** 라벨 아래에 붙일 줄(온도·리셋 시각 등) — 채우기 모드에서 게이지와 한 묶음으로 가운데 선다 */
  children?: ReactNode;
}) {
  const fill = size === undefined;
  if (fill) { size = 100; stroke = stroke ?? 9; } // viewBox 단위 — 화면 크기는 칸이 정한다
  size = size ?? 84; stroke = stroke ?? 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  const color = v >= 90 ? "var(--danger)" : v >= 70 ? "var(--warn)" : "var(--accent)";
  return (
    <div className={fill ? "gauge gauge-fill" : "gauge"} style={fill ? undefined : { width: size }}>
      <Slot fill={fill}>
      <svg width={fill ? undefined : size} height={fill ? undefined : size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: "stroke-dashoffset .6s, stroke .6s" }} />
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fill="var(--text)"
          fontSize={size * 0.24} fontWeight={500}>{value == null ? "—" : `${Math.round(v)}%`}</text>
      </svg>
      </Slot>
      <Text fill={fill}>
        <div className="gauge-label">{label}</div>
        {sub && <div className="gauge-sub">{sub}</div>}
        {children}
      </Text>
    </div>
  );
}

/** 채우기 모드의 글자 묶음 — 한 줄의 게이지들이 이 높이를 맞춘다(`core/useEqualHeights`) */
function Text({ fill, children }: { fill: boolean; children: ReactNode }) {
  return fill ? <div className="gauge-text">{children}</div> : <>{children}</>;
}

function Slot({ fill, children }: { fill: boolean; children: ReactNode }) {
  return fill ? <div className="fill-slot"><div className="fill-square">{children}</div></div> : <>{children}</>;
}
