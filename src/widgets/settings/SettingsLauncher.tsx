import { useSettings } from "../../core/settings";
import { UpdateDot } from "../../components/UpdateDot";
import "./SettingsLauncher.css";

/**
 * 설정 위젯 — 톱니바퀴 아이콘만 있는 정사각형. **클릭하면 설정 패널이 열린다.**
 *
 * 예전에는 편집 모드(잠금) 토글이었다. 처음 쓰는 사람은 톱니를 "설정" 으로 읽기 때문에
 * 눌렀을 때 위젯 테두리만 바뀌면 고장 난 것처럼 보였다. 편집 모드는 설정의 "일반" 탭,
 * 편집 바의 🔒 잠금, 트레이 메뉴에서 켜고 끈다.
 */
export function SettingsLauncher() {
  const openSettings = useSettings((s) => s.openSettings);

  return (
    <button className="launcher" title="설정" aria-label="설정 열기" onClick={() => openSettings(null)}>
      ⚙
      <UpdateDot className="corner" />
    </button>
  );
}
