import type { TFunction } from "i18next";
import { AttachmentRefusedError } from "@/attachments/refused-error";
import type { AttachmentFailure } from "./pending";

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One text for all the failures, also when they come from more than one paste, drop or pick. */
export function describeAttachmentFailures(
  failures: readonly AttachmentFailure[],
  t: TFunction,
): string {
  const refusals = new Set<string>();
  const names: string[] = [];
  const reasons = new Set<string>();
  for (const { fileName, error } of failures) {
    if (error instanceof AttachmentRefusedError) {
      refusals.add(error.message);
      continue;
    }
    names.push(fileName);
    reasons.add(reasonOf(error));
  }
  if (names.length === 0) return [...refusals].join("\n");
  const failed = t("composer.errors.attachFailed", {
    names: names.join(", "),
    reason: [...reasons].join(", "),
  });
  return [...refusals, failed].join("\n");
}
