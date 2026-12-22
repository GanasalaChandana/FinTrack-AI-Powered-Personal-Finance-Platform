import { redirect } from "next/navigation";

/** The old importer's address; importing now happens on the dashboard. */
export default function UploadPage() {
  redirect("/dashboard?import=1");
}
