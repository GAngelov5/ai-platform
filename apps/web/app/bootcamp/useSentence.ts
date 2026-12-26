import type { BootcampMap, MapLink } from "@platform/contracts";
import { useT } from "@platform/ui";

/** A connection as a sentence; people's own ones also say how many: "One Customer places many Orders". */
export function useSentence(map: BootcampMap) {
  const { t } = useT();
  const name = (id: string) => map.items.find((i) => i.id === id)?.name ?? "";
  return (l: MapLink): string =>
    l.kind === "relation"
      ? t("bootcamp.sentence", { fromCount: t(l.fromMany ? "bootcamp.many" : "bootcamp.one"), from: name(l.from), verb: l.verb, toCount: t(l.toMany ? "bootcamp.manyLower" : "bootcamp.oneLower"), to: name(l.to) })
      : `${name(l.from)} ${l.verb} ${name(l.to)}`;
}
