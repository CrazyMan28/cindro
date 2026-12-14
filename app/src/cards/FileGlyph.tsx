import { FileText } from "lucide-react";
import { tokens } from "../design/tokens";
import * as s from "./cards.css";

/** The small file icon on file cards. */
export function FileGlyph() {
  return <FileText className={s.glyph} size={tokens.size.glyph} aria-hidden="true" data-icon="file" />;
}
