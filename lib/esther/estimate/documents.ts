import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

/**
 * The client's document while an Esther estimate waits to be finished
 * ("Save and finish later"). Private bucket, admins + managers only (0057).
 * Kept until she drafts or the waiting estimate is deleted — never longer.
 */
export const ESTHER_DOCUMENTS_BUCKET = "esther-documents";

/** Upload; returns the stored path, or null when it couldn't be kept (the coordinator drops it again later). */
export async function storeEstherDocument(file: File): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const safe = file.name.replace(/[^\w.\- ]+/g, "_").slice(-120) || "document";
  const path = `${crypto.randomUUID()}/${safe}`;
  const { error } = await createClient().storage.from(ESTHER_DOCUMENTS_BUCKET).upload(path, file, {
    contentType: file.type || "application/octet-stream",
    upsert: false,
  });
  if (error) {
    console.warn("[esther] couldn't keep the document", error.message);
    return null;
  }
  return path;
}

/** Download it back as a File, or null when it's gone. */
export async function loadEstherDocument(path: string, name: string): Promise<File | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await createClient().storage.from(ESTHER_DOCUMENTS_BUCKET).download(path);
  if (error || !data) return null;
  return new File([data], name || path.split("/").pop() || "document", { type: data.type });
}

export async function removeEstherDocument(path: string | null | undefined): Promise<void> {
  if (!path || !isSupabaseConfigured) return;
  const { error } = await createClient().storage.from(ESTHER_DOCUMENTS_BUCKET).remove([path]);
  if (error) console.warn("[esther] couldn't remove the stored document", error.message);
}
