import {
  Bell, Boxes, ClipboardList, Factory, FilePlus2, Files, Gauge, History, House, Inbox, List, MapPin,
  Printer, ScanLine, Settings, Sheet, ShieldCheck, Tags, Truck, Users, Wrench,
} from "lucide-react";
import type { IconName } from "@/lib/nav";

const MAP = {
  boxes: Boxes, "file-plus": FilePlus2, files: Files, bell: Bell, inbox: Inbox, factory: Factory, home: House,
  scan: ScanLine, wrench: Wrench, list: List, gauge: Gauge, clipboard: ClipboardList, history: History,
  shield: ShieldCheck, users: Users, "map-pin": MapPin, tags: Tags, settings: Settings, truck: Truck,
  printer: Printer, sheet: Sheet,
} as const;

export function NavIcon({ name, className }: { name: IconName; className?: string }) {
  const C = MAP[name];
  return <C aria-hidden className={className ?? "size-5"} />;
}
