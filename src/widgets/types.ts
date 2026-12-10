import type { ComponentType } from "react";

/**
 * 모든 필드가 함께 갖는 것.
 *
 * `showIf` 는 **같은 위젯의 다른 설정값**을 보고 이 줄을 보일지 정한다. 서로 배타적인 모드를
 * 하나의 폼에 섞어 두면(예: 폴더의 "새로 만들기" 와 "기존 폴더 연결") 어느 칸이 지금 의미가
 * 있는지 알 수 없다 — 안 쓰는 칸은 감춘다.
 */
interface FieldBase {
  key: string;
  label: string;
  showIf?: { key: string; equals: string | number | boolean };
}

export type SettingField = FieldBase &
  (
    | { type: "boolean"; default: boolean }
    | { type: "number"; default: number; min?: number; max?: number; step?: number }
    | { type: "text"; default: string; placeholder?: string }
    | { type: "select"; default: string; options: { value: string; label: string }[] }
    | { type: "path"; pick: "image" | "directory"; default: string }
    /** 값이 없는 설명 줄 — `label` 이 곧 본문이다. 모드가 무엇을 하는지 적는 데 쓴다. */
    | { type: "note" }
  );

export type WidgetSettings = Record<string, unknown>;

export interface WidgetProps<S extends WidgetSettings = WidgetSettings> {
  instanceId: string;
  settings: S;
  /** 위젯 크기(px). 반응형 레이아웃에 쓴다. */
  size: { w: number; h: number };
  /** 편집 모드 여부 */
  editing: boolean;
}

export interface WidgetDefinition<S extends WidgetSettings = WidgetSettings> {
  /** 고유 id. 인스턴스 설정 키와 이벤트 접두사로도 쓰인다. */
  id: string;
  title: string;
  /** 설정의 "위젯" 탭에서 제목 아래 한 줄로 보여 준다. 로그인·키가 필요하면 여기에 적는다. */
  description?: string;
  icon?: string;
  component: ComponentType<WidgetProps<S>>;
  defaultSize: { w: number; h: number };
  minSize: { w: number; h: number };
  /** 선언하면 설정 패널이 자동 생성된다. */
  settingsSchema?: SettingField[];
  /** 항상 정확히 하나만 존재하고 제거할 수 없다 (설정 위젯). */
  singleton?: boolean;
  /**
   * 위젯을 추가한 **직후** 한 번 띄우는 단계 (예: 폴더 — 새로 만들기/기존 폴더 연결).
   * 위젯은 이미 캔버스에 놓인 상태다. `cancel` 하면 추가 자체가 없던 일이 된다.
   * 컴포넌트가 직접 `components/Dialog` 를 그린다 — 생김새는 위젯마다 다르다.
   */
  addFlow?: ComponentType<AddFlowProps<S>>;
  /**
   * 지우기 **전에** 띄우는 단계 (예: 메모 — 보관/내보내기). 없으면 바로 지우고
   * 실행 취소 토스트를 보여 준다. 있어도 `confirm` 뒤에는 같은 토스트가 뜬다.
   */
  removeFlow?: ComponentType<RemoveFlowProps<S>>;
}

export interface AddFlowProps<S extends WidgetSettings = WidgetSettings> {
  instanceId: string;
  settings: S;
  /** 설정을 덮어쓰고 끝낸다. 바꿀 것이 없으면 빈 객체. */
  done(patch: Partial<S>): void;
  /** 추가를 취소한다 — 위젯이 사라진다. */
  cancel(): void;
}

export interface RemoveFlowProps<S extends WidgetSettings = WidgetSettings> {
  instanceId: string;
  settings: S;
  /** 지운다. `undo: false` 면 실행 취소를 보여 주지 않는다 (이미 되돌릴 수 없는 일을 했을 때). */
  confirm(opts?: { undo?: boolean }): void;
  /** 지우지 않는다. */
  cancel(): void;
}

export function defaultsOf(schema?: SettingField[]): WidgetSettings {
  const out: WidgetSettings = {};
  // 설명 줄(note)은 값이 아니다 — 저장값에 undefined 키를 만들지 않는다.
  for (const f of schema ?? []) if (f.type !== "note") out[f.key] = f.default;
  return out;
}

/** `showIf` 를 현재 설정값으로 평가한다. 조건이 없으면 항상 보인다. */
export function fieldVisible(f: SettingField, settings: WidgetSettings): boolean {
  return !f.showIf || settings[f.showIf.key] === f.showIf.equals;
}
