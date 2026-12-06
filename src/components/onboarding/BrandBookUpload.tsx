import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Upload, Link, Loader2, FileText, X, CheckCircle2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { fileKey, useQuietUpload } from "@/hooks/useQuietUpload";
import { invokeResendable, sendQuietly } from "@/lib/quietSend";
import { BRAND_BOOK_MAX_BYTES, BRAND_BOOK_MAX_TEXT, BRAND_BOOK_TYPES } from "../../../supabase/functions/_shared/brand/brandBookLimits";

// The reader (extract-brand-from-file) decides a file's type by its extension
// and holds the same size limit, so the screen checks exactly what it checks.
const NOT_A_BRAND_BOOK_TYPE = "is not a PDF, PNG or JPG file, the only types that are read.";
const extensionOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

interface BrandBookUploadProps {
  clientId?: string;
  clientName: string;
  brandBookUrl: string;
  brandBookFilePath: string;
  onBrandBookUrlChange: (url: string) => void;
  onBrandBookFilePathChange: (path: string) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onBrandIdentityExtracted: (identity: any) => void;
}

/**
 * An optional brand book: a file or a page. Reading it fills the brand
 * identity fields above, which a person can still change; the design
 * references step reads the file too. Every request is sent again quietly
 * when it does not get through, and the card says what has and has not been
 * read, never a failure.
 */
export function BrandBookUpload({
  clientId,
  clientName,
  brandBookUrl,
  brandBookFilePath,
  onBrandBookUrlChange,
  onBrandBookFilePathChange,
  onBrandIdentityExtracted,
}: BrandBookUploadProps) {
  const [extracting, setExtracting] = useState(false);
  const [notRead, setNotRead] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const uploadedFileName = brandBookFilePath ? brandBookFilePath.split("/").pop() || null : null;
  const folder = clientName.replace(/[^a-zA-Z0-9]/g, "-");
  const pathFor = (file: File) => `${folder}/${clientId || "new"}-${fileKey(file)}`;
  const upload = useCallback((file: File) => supabase.storage.from("brand-books").upload(pathFor(file), file, { upsert: true }), [folder, clientId]);
  const done = useCallback((file: File) => {
    onBrandBookFilePathChange(pathFor(file));
    toast.success("Brand book uploaded");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onBrandBookFilePathChange, folder, clientId]);
  const { send, again, uploading, pending } = useQuietUpload(upload, done);

  const choose = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!(extensionOf(file.name) in BRAND_BOOK_TYPES)) { setRefused(`${file.name} ${NOT_A_BRAND_BOOK_TYPE}`); return; }
    if (file.size > BRAND_BOOK_MAX_BYTES) { setRefused(`${file.name} is over ${BRAND_BOOK_MAX_TEXT}, the most that is read.`); return; }
    setRefused(null);
    void send(file);
  };

  const handleRemoveFile = () => {
    // The stored file stays: the client row may still point at it until the form is saved.
    onBrandBookFilePathChange("");
  };

  const read = async (fn: "extract-brand-from-file" | "research-brand-identity", body: Record<string, unknown>, from: string) => {
    setExtracting(true);
    setNotRead(null);
    // QA 2 Dec 2026, F1-06 and F1-07: both reads are paid model calls. They
    // name the client they are for (a new client has no id yet), so the
    // spend is the client's, and they are sent again only when the call never
    // reached the reader: a reader that failed after its model call would be
    // paid for again on every resend.
    const { data, error } = await sendQuietly(
      () => supabase.functions.invoke(fn, { body: clientId ? { ...body, client_id: clientId } : body }),
      { again: (e) => invokeResendable(e) },
    );
    setExtracting(false);
    const identity = fn === "extract-brand-from-file" ? data?.brand_identity : data?.brand_identity ?? data;
    if (error || data?.error || !identity || typeof identity !== "object") {
      // The reader says when the file itself stopped it: its size or its type.
      setNotRead(data?.not_read === "too_large" ? `The ${from} is over ${BRAND_BOOK_MAX_TEXT}, the most that is read. Choose a smaller file.`
        : data?.not_read === "type" ? `The ${from} ${NOT_A_BRAND_BOOK_TYPE}`
        : `The ${from} has not been read yet.`);
      return;
    }
    onBrandIdentityExtracted(identity);
    toast.success(`Brand identity read from the ${from}`);
  };

  return (
    <div className="glass-inner p-inner space-y-4">
        <Label className="t-body font-semibold">Brand book or style guide</Label>

        <div className="space-y-2">
          <Label className="t-secondary">{`Upload a file (PDF, PNG or JPG, up to ${BRAND_BOOK_MAX_TEXT})`}</Label>
          {uploadedFileName ? (
            <div className="glass-inner flex flex-wrap items-center gap-2 p-3">
              <FileText className="h-4 w-4 shrink-0 text-primary" />
              <span className="t-body min-w-[8rem] flex-1 break-all">{uploadedFileName}</span>
              <Button variant="ghost" size="sm" onClick={handleRemoveFile} aria-label="Remove the uploaded brand book">
                <X className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button size="sm" onClick={() => void read("extract-brand-from-file", { file_path: brandBookFilePath, bucket: "brand-books", client_name: clientName }, "brand book")} disabled={extracting}>
                {extracting ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <CheckCircle2 className="h-3 w-3 mr-1" />}
                Read the brand book
              </Button>
            </div>
          ) : (
            <label className="block">
              <div className="flex items-center gap-2 p-3 border border-dashed border-white/15 rounded-[12px] cursor-pointer hover:border-primary/50 transition-colors">
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4 text-muted-foreground" />}
                <span className="t-secondary">{uploading ? "Uploading..." : "Click to upload a brand book"}</span>
              </div>
              <input type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg" onChange={choose} disabled={uploading} />
            </label>
          )}
          {refused && <p className="t-secondary" role="status">{refused}</p>}
          {pending && !uploading && (
            <div className="flex flex-wrap items-center gap-2" role="status">
              <span className="t-secondary min-w-0 break-words">{pending.name} is not uploaded yet.</span>
              <Button variant="outline" size="sm" onClick={() => void again()}>Upload</Button>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="brand-book-url" className="t-secondary">Or enter a brand book URL</Label>
          <div className="flex gap-2">
            <div className="flex-1 relative">
              <Link className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="brand-book-url"
                value={brandBookUrl}
                onChange={(e) => onBrandBookUrlChange(e.target.value)}
                placeholder="https://brand.example.com/guidelines"
                className="pl-9"
              />
            </div>
            <Button onClick={() => void read("research-brand-identity", { website_url: brandBookUrl.trim(), client_name: clientName }, "brand book page")} disabled={extracting || !brandBookUrl.trim()} why={!brandBookUrl.trim() ? "Paste the page's link first." : null} size="sm">
              {extracting ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <CheckCircle2 className="h-3 w-3 mr-1" />}
              Read the page
            </Button>
          </div>
        </div>
        {notRead && <p className="t-secondary" role="status">{notRead}</p>}
    </div>
  );
}
