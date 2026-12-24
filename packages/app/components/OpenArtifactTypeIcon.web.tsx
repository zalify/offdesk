import React from "react";
import {
  BarChart3,
  FileText,
  Film,
  Globe,
  Layout,
  Palette,
  PenTool,
  Presentation,
  Table2,
} from "lucide-react";
export function OpenArtifactTypeIcon({
  type,
  size = 14,
  className,
}: {
  type: string;
  size?: number;
  className?: string;
}) {
  switch (type) {
    case "slides":
      return <Presentation size={size} className={className} />;
    case "design":
      return <Layout size={size} className={className} />;
    case "design-system":
      return <Palette size={size} className={className} />;
    case "whiteboard":
      return <PenTool size={size} className={className} />;
    case "sheets":
      return <Table2 size={size} className={className} />;
    case "data":
      return <BarChart3 size={size} className={className} />;
    case "docs":
      return <FileText size={size} className={className} />;
    case "motion":
      return <Film size={size} className={className} />;
    default:
      return <Globe size={size} className={className} />;
  }
}
