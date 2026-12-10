import { useSettings } from "../core/settings";
import { widgetById } from "../widgets/registry";

/**
 * 위젯 추가/삭제 단계(`WidgetDefinition.addFlow`/`removeFlow`)를 띄우는 자리.
 * 단계 컴포넌트가 직접 `Dialog` 를 그린다 — 여기서는 연결만 한다.
 */
export function WidgetFlowHost() {
  const flow = useSettings((s) => s.flow);
  const inst = useSettings((s) => s.instances.find((i) => i.id === s.flow?.instanceId));
  const finishAdd = useSettings((s) => s.finishAdd);
  const cancelAdd = useSettings((s) => s.cancelAdd);
  const removeWidget = useSettings((s) => s.removeWidget);
  const cancelRemove = useSettings((s) => s.cancelRemove);
  if (!flow || !inst) return null;
  const def = widgetById(inst.widgetId);
  const id = inst.id;

  if (flow.kind === "add" && def?.addFlow) {
    const Add = def.addFlow;
    return <Add key={id} instanceId={id} settings={inst.settings} done={(patch) => finishAdd(id, patch)} cancel={() => cancelAdd(id)} />;
  }
  if (flow.kind === "remove" && def?.removeFlow) {
    const Remove = def.removeFlow;
    return <Remove key={id} instanceId={id} settings={inst.settings} confirm={(o) => removeWidget(id, o)} cancel={cancelRemove} />;
  }
  return null;
}
