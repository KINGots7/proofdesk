import { redirect } from "next/navigation";

/**
 * Phase 3A: campaigns are created in the cloud only (sign-in first). Local, in-browser campaign creation was removed;
 * the static demo (/demo, /c/demo) is unchanged. /cloud sends signed-out visitors to /signin and back.
 */
export default function NewCampaign() {
  redirect("/cloud");
}
